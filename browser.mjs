import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import net from 'node:net';
import http from 'node:http';
import { lookup } from 'node:dns/promises';

const require = createRequire(import.meta.url);
const SEARCH_URL = 'https://duckduckgo.com/?q=';
const PRIVATE_HOSTS = /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|::1|\[::1\]|0\.0\.0\.0)/i;
const KEY_PATTERN = /^(?:(?:Control|Shift|Alt|Meta)\+)*(?:[A-Za-z0-9]|Enter|Tab|Escape|Backspace|Delete|Space|Insert|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|F(?:[1-9]|1[0-2]))$/;

export class BrowserError extends Error {
  constructor(message, code = 'browser_error') {
    super(message);
    this.name = 'BrowserError';
    this.code = code;
  }
}

function isPrivateHost(hostname) {
  return PRIVATE_HOSTS.test(String(hostname || '').toLowerCase());
}

/**
 * Normaliza una dirección introducida por un humano o por el agente.
 * - Acepta http/https, dominios sin esquema y (opcional) búsquedas en DuckDuckGo.
 * - Bloquea esquemas peligrosos, credenciales en la URL, redes privadas y navegación externa en modo demo.
 */
export function normalizeUrl(input, config, { search = false } = {}) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new BrowserError('La dirección está vacía.', 'invalid_url');
  if (raw.length > 2048) throw new BrowserError('La dirección es demasiado larga.', 'invalid_url');
  if (/^(?:javascript|file|data|chrome|devtools|about|view-source|blob):/i.test(raw)) {
    throw new BrowserError('Solo se permite navegar a direcciones HTTP o HTTPS.', 'blocked_scheme');
  }
  const looksLikeUrl = /^https?:\/\//i.test(raw) ||
    /^(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i.test(raw) ||
    /^[\w.-]+:\d+(?:[/?#].*)?$/.test(raw);
  let candidate = raw;
  if (!looksLikeUrl) {
    if (!search) throw new BrowserError('La dirección «' + raw.slice(0, 80) + '» no es válida.', 'invalid_url');
    candidate = SEARCH_URL + encodeURIComponent(raw);
  }
  if (!/^https?:\/\//i.test(candidate)) candidate = 'https://' + candidate;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new BrowserError('La dirección no es válida.', 'invalid_url');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new BrowserError('Solo se permite HTTP o HTTPS.', 'blocked_scheme');
  if (search && !url.hostname.includes('.') && !/^\d+$/.test(url.hostname) && !/^(localhost|\[::1\])$/i.test(url.hostname)) {
    // «google» o «https://google» se interpretan como búsqueda, no como un dominio inválido.
    return SEARCH_URL + encodeURIComponent(raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '').trim());
  }
  if (url.username || url.password) throw new BrowserError('No incluyas credenciales en la dirección.', 'blocked_credentials');
  if (config?.hostedReadOnly && !hostedUrlAllowed(url, config)) {
    throw new BrowserError('Este sitio no está autorizado en el servicio alojado.', 'host_not_allowed');
  }
  if (config && !config.allowPrivate && isPrivateHost(url.hostname)) {
    let ownHost = '';
    try { ownHost = new URL(config.startUrl || config.demo.url).host; } catch {}
    if (url.host !== ownHost) {
      throw new BrowserError('La navegación a la red privada está bloqueada en esta instalación.', 'blocked_private');
    }
  }
  if (config && !config.allowExternal) {
    const demo = new URL(config.demo.url);
    if (url.host !== demo.host || url.pathname !== demo.pathname) {
      throw new BrowserError('Esta instalación está en modo demo aislado; solo puede abrir el formulario de prueba.', 'demo_only');
    }
  }
  return url.href;
}

function hostedUrlAllowed(url, config) {
  if (url.href === config.startUrl || url.href === config.demo.url) return true;
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && config.allowedHosts.has(url.hostname);
}

const blockedIPv4 = new net.BlockList();
for (const [address, bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.168.0.0',16],['198.18.0.0',15],['224.0.0.0',3]]) {
  blockedIPv4.addSubnet(address, bits, 'ipv4');
}

async function startHostedProxy(config) {
  const sockets = new Set();
  const track = socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); };
  const proxy = http.createServer((req, res) => {
    // El proxy no sale por HTTP. Solo sirve estas dos vistas estáticas propias.
    const page = req.url === config.startUrl ? 'inicio.html' : req.url === config.demo.url ? 'demo.html' : null;
    if (!page || !['GET','HEAD'].includes(req.method)) { res.writeHead(403); return res.end(); }
    try {
      const body = fs.readFileSync(path.join(config.publicDir, page));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch { res.writeHead(404); return res.end(); }
  });
  proxy.on('connection', track);
  proxy.on('connect', async (req, socket, bytes) => {
    socket.on('error', () => socket.destroy());
    const host = String(req.url || '').replace(/:443$/, '').toLowerCase();
    if (req.url.toLowerCase() !== host + ':443' || !config.allowedHosts.has(host)) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    try {
      const addresses = await lookup(host, { family: 4, all: true });
      if (socket.destroyed) return;
      if (!addresses.length || addresses.some(a => blockedIPv4.check(a.address, 'ipv4'))) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      const target = net.connect(443, addresses[0].address);
      track(target);
      target.setTimeout(30000, () => target.destroy());
      target.on('error', () => socket.destroy());
      socket.on('close', () => target.destroy());
      target.on('close', () => socket.destroy());
      target.once('connect', () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (bytes.length) target.write(bytes);
        socket.pipe(target).pipe(socket);
      });
    } catch { socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); }
  });
  await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolve); });
  return { address: 'http://127.0.0.1:' + proxy.address().port, close: () => { for (const s of sockets) s.destroy(); proxy.close(); } };
}

function sanitizeFileName(name) {
  return String(name || 'archivo.bin').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180) || 'archivo.bin';
}

function uniquePath(dir, name) {
  const safe = sanitizeFileName(name);
  let candidate = path.join(dir, safe);
  if (!fs.existsSync(candidate)) return candidate;
  const ext = path.extname(safe);
  const base = safe.slice(0, safe.length - ext.length);
  for (let i = 1; i < 1000; i++) {
    candidate = path.join(dir, base + '-' + i + ext);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, Date.now() + '-' + safe);
}

function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

/** Compara valores tolerando formato de moneda, teléfono o fecha (p. ej. "200000" vs "$ 200 000"). */
export function valuesMatch(expected, actual) {
  const left = String(expected ?? '');
  const right = String(actual ?? '');
  if (left === right) return true;
  const normalize = value => value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (normalize(left) === normalize(right)) return true;
  const digits = value => value.replace(/[^\d]/g, '');
  const leftDigits = digits(left);
  const rightDigits = digits(right);
  if (leftDigits && leftDigits === rightDigits && /^[\s$€£.,\dA-Za-z-]+$/.test(right)) return true;
  if (/^\d{7,}$/.test(left) && /^[\d+\s().-]+$/.test(right) && rightDigits.endsWith(leftDigits)) return true;
  const alnum = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return Boolean(alnum(left)) && alnum(left) === alnum(right);
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));

/**
 * Controlador real de Chrome: pestañas, formularios, diálogos, descargas, uploads y observación del DOM.
 * Las acciones se serializan en una cola interna; expone `onChange` para que el servidor propague estado.
 */
export class BrowserController {
  constructor({ config, onChange = () => {} }) {
    this.config = config;
    this.onChange = onChange;
    this.context = null;
    this.starting = null;
    this.chain = Promise.resolve();
    this.pending = 0;
    this.pageIds = new Map();
    this.titles = new Map();
    this.tabCounter = 0;
    this.activeId = null;
    this.dialogs = [];
    this.downloads = [];
    this.consoleErrors = [];
    this.refFrames = new Map();
    this.lastNewTab = null;
    this.closed = false;
    this.playwright = null;
    this.cdpSessions = new WeakMap();
    this.streamHandler = null;
    this.streamClient = null;
    this.streamPage = null;
    this.streaming = false;
  }

  get ready() {
    return Boolean(this.context && this.page && !this.page.isClosed());
  }

  get page() {
    if (!this.activeId) return null;
    for (const [page, id] of this.pageIds) {
      if (id === this.activeId && !page.isClosed()) return page;
    }
    return null;
  }

  get state() {
    const page = this.page;
    return {
      ready: Boolean(page),
      url: page ? page.url() : '',
      title: page ? (this.titles.get(page) || '') : '',
      tabs: this.tabList()
    };
  }

  tabList() {
    return [...this.pageIds.entries()]
      .filter(([page]) => !page.isClosed())
      .map(([page, id]) => ({
        id,
        url: page.url(),
        title: this.titles.get(page) || '',
        active: id === this.activeId
      }));
  }

  findPage(id) {
    for (const [page, pageId] of this.pageIds) if (pageId === id && !page.isClosed()) return page;
    return null;
  }

  run(fn) {
    this.pending++;
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => {}).finally(() => { this.pending--; });
    return next;
  }

  async sync() {
    if (!this.context) return;
    await Promise.all([...this.pageIds.keys()].filter(page => !page.isClosed()).map(async page => {
      try {
        const title = await page.title();
        if (title !== this.titles.get(page)) this.titles.set(page, title);
      } catch {}
    }));
    this.onChange();
  }

  activatePage(page) {
    const id = this.pageIds.get(page);
    if (!id) return;
    this.activeId = id;
    this.lastNewTab = { id, url: page.url(), title: this.titles.get(page) || '' };
    if (this.streamHandler) this.restartStreaming().catch(() => {});
  }

  registerPage(page, { activate = true } = {}) {
    if (!page || this.pageIds.has(page)) return this.pageIds.get(page);
    const id = 'tab-' + (++this.tabCounter);
    this.pageIds.set(page, id);
    this.titles.set(page, '');
    this.bindPage(page);
    if (activate) this.activatePage(page);
    return id;
  }

  unregisterPage(page) {
    if (!this.pageIds.has(page)) return;
    const id = this.pageIds.get(page);
    this.pageIds.delete(page);
    this.titles.delete(page);
    if (this.activeId === id) {
      const remaining = [...this.pageIds.keys()].filter(item => !item.isClosed());
      this.activeId = remaining.length ? this.pageIds.get(remaining[remaining.length - 1]) : null;
      if (this.streamHandler) this.restartStreaming().catch(() => {});
    }
    this.onChange();
  }

  bindPage(page) {
    page.on('dialog', dialog => {
      const entry = { type: dialog.type(), message: dialog.message().slice(0, 500), time: Date.now() };
      this.dialogs.push(entry);
      this.dialogs = this.dialogs.slice(-10);
      try {
        if (this.config.dialogPolicy === 'dismiss') dialog.dismiss().catch(() => {});
        else dialog.accept().catch(() => {});
      } catch {}
      this.onChange();
    });
    page.on('download', download => {
      const target = uniquePath(this.config.downloadDir, download.suggestedFilename());
      download.saveAs(target).then(() => {
        let size = 0;
        try { size = fs.statSync(target).size; } catch {}
        this.downloads.push({ id: 'dl-' + Date.now() + '-' + this.downloads.length, name: path.basename(target), size, time: Date.now() });
        this.downloads = this.downloads.slice(-10);
        this.onChange();
      }).catch(() => {});
    });
    page.on('close', () => this.unregisterPage(page));
    page.on('framenavigated', frameInfo => {
      if (frameInfo === page.mainFrame()) this.sync();
    });
    page.on('console', message => {
      if (message.type() !== 'error') return;
      this.consoleErrors.push({ message: message.text().slice(0, 300), url: page.url(), time: Date.now() });
      this.consoleErrors = this.consoleErrors.slice(-20);
    });
    page.on('pageerror', error => {
      this.consoleErrors.push({ message: String(error.message || error).slice(0, 300), url: page.url(), time: Date.now() });
      this.consoleErrors = this.consoleErrors.slice(-20);
    });
  }

  async start() {
    if (this.ready) return this;
    if (this.starting) return this.starting;
    this.starting = this.launch().finally(() => { this.starting = null; });
    return this.starting;
  }

  async launch() {
    const { chromium } = this.playwright || (this.playwright = require('playwright'));
    const options = {
      headless: this.config.chrome.headless,
      viewport: { width: 1280, height: 800 },
      acceptDownloads: !this.config.hostedReadOnly,
      ignoreHTTPSErrors: !this.config.hostedReadOnly,
      ...(this.config.hostedReadOnly ? { serviceWorkers: 'block' } : {}),
      args: [
        '--disable-dev-shm-usage',
        ...(!this.config.hostedReadOnly ? ['--disable-blink-features=AutomationControlled'] : ['--disable-quic', '--disable-background-networking', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']),
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--window-size=1280,900'
      ]
    };
    if (this.config.chrome.executablePath) options.executablePath = this.config.chrome.executablePath;
    else if (this.config.chrome.channel && this.config.chrome.channel !== 'chromium') options.channel = this.config.chrome.channel;

    if (this.config.hostedReadOnly) {
      this.hostedProxy ||= await startHostedProxy(this.config);
      options.proxy = { server: this.hostedProxy.address };
    }
    const launch = async opts => {
      return chromium.launchPersistentContext(this.config.profileDir, opts);
    };
    let context;
    try {
      context = await launch(options);
    } catch (error) {
      const hint = 'No se pudo abrir Chrome. Verifica que esté instalado o ejecuta "npx playwright install chromium".';
      if (options.channel) {
        const fallback = { ...options };
        delete fallback.channel;
        try {
          context = await launch(fallback);
        } catch (second) {
          throw new BrowserError(hint + ' Detalle: ' + String(error.message).split('\n')[0] + ' / ' + String(second.message).split('\n')[0], 'browser_launch');
        }
      } else {
        throw new BrowserError(hint + ' Detalle: ' + String(error.message).split('\n')[0], 'browser_launch');
      }
    }

    this.context = context;
    this.closed = false;
    context.on('page', page => {
      this.registerPage(page, { activate: true });
      this.sync();
    });
    context.on('close', () => {
      this.context = null;
      this.pageIds.clear();
      this.titles.clear();
      this.activeId = null;
      this.refFrames.clear();
      this.streamClient = null;
      this.streamPage = null;
      this.streaming = false;
      this.onChange();
    });
    if (this.config.hostedReadOnly) {
      await context.routeWebSocket('**/*', ws => ws.close());
      await context.route('**/*', route => {
        const request = route.request();
        const url = new URL(request.url());
        const allowed = ['GET', 'HEAD'].includes(request.method()) && hostedUrlAllowed(url, this.config);
        return allowed ? route.continue() : route.abort('blockedbyclient');
      });
    }
    if (!this.config.allowExternal) {
      await context.route('**/*', route => {
        const url = route.request().url();
        const allowed = url === this.config.demo.url || url.startsWith('data:') || url.startsWith('about:');
        return allowed ? route.continue() : route.abort('blockedbyclient');
      });
    }
    const existing = context.pages().filter(page => !page.isClosed());
    let page = existing[0] || null;
    // Chrome puede restaurar pestañas de una sesión anterior: dejamos una sola y abrimos la página de inicio.
    for (const extra of existing.slice(1)) await extra.close().catch(() => {});
    if (!page) page = await context.newPage();
    this.registerPage(page, { activate: true });
    const target = this.config.allowExternal ? this.config.startUrl : this.config.demo.url;
    try {
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: this.config.limits.navTimeout });
    } catch {}
    await this.sync();
    return this;
  }

  async ensure() {
    await this.start();
    if (!this.page) {
      const page = await this.context.newPage();
      this.registerPage(page, { activate: true });
    }
    return this.page;
  }

  async stop() {
    if (this.hostedProxy) { this.hostedProxy.close(); this.hostedProxy = null; }
    await this.stopStreaming();
    const context = this.context;
    this.context = null;
    this.activeId = null;
    this.pageIds.clear();
    this.titles.clear();
    if (context) await context.close().catch(() => {});
    this.onChange();
  }

  /** Retransmisión por CDP screencast: frames solo cuando la página cambia (mucho más fluido). */
  async startStreaming(handler) {
    this.streamHandler = handler;
    await this.start();
    return this.restartStreaming();
  }

  async restartStreaming() {
    if (!this.streamHandler) return false;
    const previous = this.streamClient;
    this.streaming = false;
    this.streamClient = null;
    if (previous) {
      try { await previous.send('Page.stopScreencast'); } catch {}
      try { await previous.detach(); } catch {}
    }
    const page = this.page;
    if (!page || page.isClosed()) return false;
    try {
      const client = await page.context().newCDPSession(page);
      this.streamClient = client;
      this.streamPage = page;
      client.on('Page.screencastFrame', event => {
        if (this.streamClient !== client) return;
        try { this.streamHandler?.(event.data, event.metadata || {}); } catch {}
        client.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => {});
      });
      client.on('Page.screencastFrameStopped', () => {
        if (this.streamClient === client) this.streaming = false;
      });
      await client.send('Page.startScreencast', {
        format: 'jpeg',
        quality: this.config.limits.captureQuality,
        maxWidth: 1280,
        maxHeight: 800,
        everyNthFrame: 1
      });
      this.streaming = true;
    } catch {
      this.streamClient = null;
      this.streaming = false;
    }
    return this.streaming;
  }

  async stopStreaming() {
    this.streamHandler = null;
    this.streaming = false;
    const client = this.streamClient;
    this.streamClient = null;
    this.streamPage = null;
    if (client) {
      try { await client.send('Page.stopScreencast'); } catch {}
      try { await client.detach(); } catch {}
    }
  }

  async syncPage() {
    const page = this.page;
    if (!page) return;
    try {
      this.titles.set(page, await page.title());
    } catch {}
    this.onChange();
  }

  async prepare() {
    const page = await this.ensure();
    if (page.isClosed()) throw new BrowserError('La pestaña activa se cerró. Abre una nueva para continuar.', 'closed');
    let ready = 'loading';
    try {
      ready = await page.evaluate(() => document.readyState);
    } catch {}
    if (ready === 'loading') {
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
    }
    return page;
  }

  refFrame(ref) {
    const frame = this.refFrames.get(ref);
    if (!frame) throw new BrowserError('La referencia «' + ref + '» ya no está disponible. Observa la página de nuevo.', 'stale_ref');
    return frame;
  }

  async locatorFor(target, { timeout, allowHidden = false } = {}) {
    const wait = timeout || this.config.limits.actionTimeout;
    if (target.ref) {
      const ref = String(target.ref);
      if (!/^(?:f\d+)?e\d+$/.test(ref)) throw new BrowserError('Referencia de elemento inválida: ' + ref, 'invalid_ref');
      const frame = this.refFrame(ref);
      const locator = frame.locator('[data-agent-ref="' + ref + '"]').first();
      if (allowHidden) {
        await locator.waitFor({ state: 'attached', timeout: wait }).catch(() => {
          throw new BrowserError('El elemento «' + ref + '» ya no está en la página.', 'stale_ref');
        });
      } else {
        await locator.waitFor({ state: 'visible', timeout: wait }).catch(() => {
          throw new BrowserError('El elemento «' + ref + '» ya no está visible en la página.', 'stale_ref');
        });
      }
      return locator;
    }
    if (target.selector) {
      const selector = String(target.selector);
      if (selector.length > 500) throw new BrowserError('Selector demasiado largo.', 'invalid_selector');
      const locator = this.page.locator(selector).first();
      const count = await this.page.locator(selector).count();
      if (!count) throw new BrowserError('Ningún elemento coincide con el selector «' + selector + '».', 'not_found');
      return locator;
    }
    if (target.text) {
      const text = String(target.text).slice(0, 200);
      const locator = target.role
        ? this.page.getByRole(String(target.role), { name: text, exact: false }).first()
        : this.page.getByText(text, { exact: false }).first();
      if (await locator.count() === 0) throw new BrowserError('No encontré un elemento con el texto «' + text + '».', 'not_found');
      return locator;
    }
    throw new BrowserError('Indica un ref, un selector o un texto para localizar el elemento.', 'missing_target');
  }

  async waitSettled() {
    const page = this.page;
    if (!page) return;
    await sleep(this.config.limits.settleMs);
    await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
    await sleep(60);
  }

  async act(action = {}) {
    return this.run(async () => {
      const page = await this.prepare();
      const type = String(action.type || action.action || '');
      if (this.config.hostedReadOnly && !['goto','navigate','extract','scroll','wait','back','forward','reload','tab'].includes(type)) {
        throw new BrowserError('El agente alojado navega y consulta en modo de solo lectura.', 'read_only');
      }
      if (!type) throw new BrowserError('La acción no indica un tipo.', 'invalid_action');
      const before = { url: page.url(), tabId: this.activeId, tabCount: this.pageIds.size };
      this.lastNewTab = null;
      let extract;
      let saved = null;
      const timeout = this.config.limits.actionTimeout;
      const navTimeout = this.config.limits.navTimeout;
      let summary = '';

      const targetOf = value => ({ ref: value.ref, selector: value.selector, text: value.text, role: value.role });

      switch (type) {
        case 'goto': {
          const url = normalizeUrl(action.url, this.config);
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: navTimeout });
          summary = 'Navegó a ' + url;
          break;
        }
        case 'navigate': {
          const url = normalizeUrl(action.url, this.config, { search: true });
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: navTimeout });
          summary = 'Navegó a ' + url;
          break;
        }
        case 'search': {
          const query = String(action.query || action.text || '').trim().slice(0, 500);
          const url = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query);
          await page.goto(normalizeUrl(url, this.config, { search: false }), { waitUntil: 'domcontentloaded', timeout: navTimeout });
          await this.waitSettled();
          const results = await page.locator('.result').evaluateAll(nodes => nodes.slice(0, 12).map(node => {
            const link = node.querySelector('.result__a, a.result__url, h2 a');
            const snippet = node.querySelector('.result__snippet');
            const href = link?.href || '';
            return {
              title: String(link?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 220),
              url: href,
              snippet: String(snippet?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 500)
            };
          }).filter(result => result.title && /^https?:\/\//i.test(result.url)));
          const fallbackText = results.length ? '' : String(await page.locator('body').innerText().catch(() => '')).trim().slice(0, 5000);
          extract = { what: 'search_results', value: { query, results, fallbackText, source: page.url() } };
          summary = results.length
            ? 'Investigó la web y encontró ' + results.length + ' resultados para «' + query.slice(0, 90) + '»'
            : 'Abrió la búsqueda para «' + query.slice(0, 90) + '»; revisaré el contenido disponible';
          break;
        }
        case 'click':
        case 'dblclick': {
          const locator = await this.locatorFor(targetOf(action), { timeout });
          const options = { timeout };
          if (action.button) options.button = ['left', 'right', 'middle'].includes(action.button) ? action.button : 'left';
          if (Number.isFinite(Number(action.clickCount))) options.clickCount = clamp(action.clickCount, 1, 3, 1);
          if (type === 'dblclick') await locator.dblclick(options);
          else await locator.click(options);
          await this.waitSettled();
          summary = (type === 'dblclick' ? 'Doble clic en ' : 'Clic en ') + (action.ref ? '[' + action.ref + ']' : action.text ? '«' + action.text + '»' : action.selector || 'el elemento');
          break;
        }
        case 'drag': {
          const source = await this.locatorFor(targetOf(action), { timeout });
          const destination = await this.locatorFor({
            ref: action.toRef,
            selector: action.toSelector,
            text: action.toText,
            role: action.toRole
          }, { timeout });
          await source.dragTo(destination, { timeout });
          await this.waitSettled();
          summary = 'Arrastró el elemento hasta el destino indicado';
          break;
        }
        case 'fill': {
          const locator = await this.locatorFor(targetOf(action), { timeout });
          const value = String(action.value ?? '');
          if (value.length > 10000) throw new BrowserError('El texto es demasiado largo para un campo.', 'value_too_long');
          const tag = await locator.evaluate(el => el.tagName.toLowerCase()).catch(() => '');
          const inputType = await locator.getAttribute('type').catch(() => '');
          if (tag === 'input' && String(inputType).toLowerCase() === 'password' && !this.config.allowPasswords) {
            throw new BrowserError('El campo es una contraseña. Escribe el usuario la contraseña con control manual (o activa ALLOW_AGENT_PASSWORDS=1).', 'password_blocked');
          }
          if (tag === 'select') {
            await locator.selectOption({ label: value }, { timeout });
          } else {
            await locator.fill(value, { timeout });
            if (['input', 'textarea'].includes(tag)) {
              const actual = await locator.inputValue({ timeout }).catch(() => null);
              if (actual !== null && !valuesMatch(value, actual)) {
                throw new BrowserError('La página no confirmó el valor escrito en el campo (quedó «' + String(actual).slice(0, 80) + '»).', 'value_not_confirmed');
              }
            }
          }
          if (action.submit === true) await locator.press('Enter', { timeout }).catch(() => {});
          await this.waitSettled();
          summary = 'Escribió «' + value.slice(0, 60) + '»' + (action.ref ? ' en [' + action.ref + ']' : '');
          break;
        }
        case 'type': {
          const locator = await this.locatorFor(targetOf(action), { timeout });
          const value = String(action.value ?? '').slice(0, 5000);
          const inputType = await locator.getAttribute('type').catch(() => '');
          if (String(inputType).toLowerCase() === 'password' && !this.config.allowPasswords) {
            throw new BrowserError('El campo es una contraseña. Escribe el usuario la contraseña con control manual.', 'password_blocked');
          }
          await locator.click({ timeout });
          await locator.pressSequentially(value, { delay: clamp(action.delay, 0, 200, 20), timeout: Math.max(timeout, value.length * 120) });
          await this.waitSettled();
          summary = 'Tecleó «' + value.slice(0, 60) + '»';
          break;
        }
        case 'select': {
          const locator = await this.locatorFor(targetOf(action), { timeout });
          const tag = await locator.evaluate(el => el.tagName.toLowerCase()).catch(() => '');
          const option = {};
          if (action.value !== undefined) option.value = String(action.value);
          else if (action.label !== undefined) option.label = String(action.label);
          else if (action.index !== undefined) option.index = clamp(action.index, 0, 1000, 0);
          else throw new BrowserError('Para select indica value, label o index.', 'invalid_action');
          if (tag === 'select') {
            const selected = await locator.selectOption(option, { timeout });
            if (!selected || !selected.length) throw new BrowserError('No se pudo seleccionar la opción.', 'action_failed');
          } else {
            // Desplegable personalizado (Facebook y similares): abrir y pulsar la opción visible.
            const label = String(action.label ?? action.value ?? '');
            await locator.click({ timeout });
            await this.page.waitForTimeout(350);
            let optionLocator = null;
            if (label) {
              const byRole = this.page.getByRole('option', { name: label, exact: false }).filter({ visible: true }).first();
              if (await byRole.count()) optionLocator = byRole;
              if (!optionLocator) {
                const byText = this.page.locator('[role="option"], [role="menuitem"], li').filter({ hasText: label }).filter({ visible: true }).first();
                if (await byText.count()) optionLocator = byText;
              }
              if (!optionLocator) {
                // Facebook muestra las opciones como role="button" dentro del menú.
                const byButton = this.page.getByRole('button', { name: label, exact: false }).filter({ visible: true }).first();
                if (await byButton.count()) optionLocator = byButton;
              }
              if (!optionLocator) {
                const byAny = this.page.getByText(label, { exact: false }).filter({ visible: true }).first();
                if (await byAny.count()) optionLocator = byAny;
              }
            } else if (action.index !== undefined) {
              const byRole = this.page.getByRole('option').filter({ visible: true }).nth(clamp(action.index, 0, 100, 0));
              if (await byRole.count()) optionLocator = byRole;
            }
            if (!optionLocator) {
              await this.page.keyboard.press('Escape').catch(() => {});
              throw new BrowserError('No encontré la opción «' + (label || action.index) + '» en el desplegable. Abre el menú y observa las opciones disponibles.', 'option_not_found');
            }
            await optionLocator.click({ timeout });
            await this.waitSettled();
          }
          await this.waitSettled();
          summary = 'Seleccionó «' + (action.label ?? action.value ?? action.index) + '»';
          break;
        }
        case 'check':
        case 'uncheck': {
          const locator = await this.locatorFor(targetOf(action), { timeout });
          const tag = await locator.evaluate(el => el.tagName.toLowerCase()).catch(() => '');
          const inputType = String(await locator.getAttribute('type').catch(() => '')).toLowerCase();
          const native = tag === 'input' && ['checkbox', 'radio'].includes(inputType);
          if (native) {
            if (type === 'check') await locator.check({ timeout });
            else await locator.uncheck({ timeout });
            const checked = await locator.isChecked({ timeout });
            if (checked !== (type === 'check')) throw new BrowserError('La casilla no quedó en el estado esperado.', 'action_failed');
          } else {
            const before = await locator.getAttribute('aria-checked').catch(() => null);
            await locator.click({ timeout });
            await this.waitSettled();
            const after = await locator.getAttribute('aria-checked').catch(() => null);
            if (before !== null && after !== null && before === after) {
              throw new BrowserError('El control no cambió de estado al pulsarlo.', 'action_failed');
            }
          }
          await this.waitSettled();
          summary = type === 'check' ? 'Marcó la casilla o interruptor' : 'Desmarcó la casilla o interruptor';
          break;
        }
        case 'press': {
          const key = String(action.key || action.value || '');
          if (!key || key.length > 60 || !KEY_PATTERN.test(key)) throw new BrowserError('Tecla inválida: «' + key.slice(0, 40) + '».', 'invalid_key');
          if (action.ref || action.selector || action.text) {
            const locator = await this.locatorFor(targetOf(action), { timeout });
            await locator.press(key, { timeout });
          } else {
            await page.keyboard.press(key);
          }
          await this.waitSettled();
          summary = 'Pulsó ' + key;
          break;
        }
        case 'hover': {
          const locator = await this.locatorFor(targetOf(action), { timeout });
          await locator.hover({ timeout });
          summary = 'Pasó el cursor por el elemento';
          break;
        }
        case 'scroll': {
          if (action.ref || action.selector) {
            const locator = await this.locatorFor(targetOf(action), { timeout });
            await locator.scrollIntoViewIfNeeded({ timeout });
            summary = 'Desplazó hasta el elemento';
          } else if (action.to === 'top' || action.to === 'bottom') {
            await page.evaluate(position => window.scrollTo({ top: position === 'bottom' ? document.body.scrollHeight : 0, behavior: 'instant' }), action.to);
            summary = 'Desplazó al ' + action.to;
          } else {
            const deltaY = clamp(action.deltaY, -3000, 3000, 600);
            const deltaX = clamp(action.deltaX, -3000, 3000, 0);
            await page.mouse.wheel(deltaX, deltaY);
            summary = 'Desplazó ' + deltaY + 'px';
          }
          await sleep(200);
          break;
        }
        case 'wait': {
          if (action.selector) {
            const locator = page.locator(String(action.selector)).first();
            await locator.waitFor({ state: action.state || 'visible', timeout: Math.min(timeout * 3, 30000) });
            summary = 'Esperó al elemento ' + action.selector;
          } else if (action.url) {
            await page.waitForURL(String(action.url), { timeout: navTimeout });
            summary = 'Esperó la dirección ' + action.url;
          } else {
            const ms = clamp(action.ms, 0, 15000, 1000);
            await sleep(ms);
            summary = 'Esperó ' + ms + 'ms';
          }
          break;
        }
        case 'back':
        case 'forward': {
          const response = type === 'back'
            ? await page.goBack({ waitUntil: 'domcontentloaded', timeout: navTimeout })
            : await page.goForward({ waitUntil: 'domcontentloaded', timeout: navTimeout });
          if (!response) throw new BrowserError('No hay página en esa dirección del historial.', 'no_history');
          await this.waitSettled();
          summary = type === 'back' ? 'Volvió atrás' : 'Avanzó en el historial';
          break;
        }
        case 'reload': {
          await page.reload({ waitUntil: 'domcontentloaded', timeout: navTimeout });
          summary = 'Recargó la página';
          break;
        }
        case 'tab': {
          const op = String(action.op || 'list');
          if (op === 'new') {
            const newPage = await this.context.newPage();
            this.registerPage(newPage, { activate: true });
            if (action.url) await newPage.goto(normalizeUrl(action.url, this.config), { waitUntil: 'domcontentloaded', timeout: navTimeout });
            await this.waitSettled();
            summary = 'Abrió una pestaña nueva';
          } else if (op === 'switch') {
            const target = this.findPage(String(action.id || ''));
            if (!target) throw new BrowserError('No existe la pestaña «' + action.id + '».', 'tab_not_found');
            await target.bringToFront().catch(() => {});
            this.activatePage(target);
            summary = 'Cambió a la pestaña ' + action.id;
          } else if (op === 'close') {
            const target = action.id ? this.findPage(String(action.id)) : this.page;
            if (!target) throw new BrowserError('No existe la pestaña a cerrar.', 'tab_not_found');
            await target.close();
            if (!this.page) {
              const blank = await this.context.newPage();
              this.registerPage(blank, { activate: true });
            }
            await this.waitSettled();
            summary = 'Cerró una pestaña';
          } else if (op === 'list') {
            summary = 'Consultó las pestañas';
          } else {
            throw new BrowserError('Operación de pestaña desconocida: ' + op, 'invalid_action');
          }
          break;
        }
        case 'upload': {
          const locator = await this.locatorFor(targetOf(action), { timeout, allowHidden: true });
          const name = sanitizeFileName(action.name);
          const file = path.resolve(this.config.uploadDir, name);
          if (!file.startsWith(path.resolve(this.config.uploadDir) + path.sep)) throw new BrowserError('Archivo no permitido.', 'upload_blocked');
          if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
            throw new BrowserError('No existe el archivo «' + name + '» en la carpeta de subidas.', 'upload_missing');
          }
          const tag = await locator.evaluate(el => el.tagName.toLowerCase()).catch(() => '');
          const inputType = String(await locator.getAttribute('type').catch(() => '')).toLowerCase();
          if (tag === 'input' && inputType === 'file') {
            await locator.setInputFiles(file, { timeout });
          } else {
            // Botón/etiqueta que abre el selector de archivos del navegador.
            const [chooser] = await Promise.all([
              this.page.waitForEvent('filechooser', { timeout: 6000 }),
              locator.click({ timeout })
            ]);
            await chooser.setFiles(file);
          }
          await this.waitSettled();
          summary = 'Adjuntó el archivo ' + name;
          break;
        }
        case 'save': {
          const url = normalizeUrl(action.url, this.config, { search: false });
          let response;
          try {
            response = await fetch(url, {
              headers: { 'User-Agent': 'NavegadorAgente/1.0', Accept: 'image/*,*/*;q=0.8' },
              redirect: 'error',
              signal: AbortSignal.timeout(20000)
            });
          } catch (error) {
            throw new BrowserError('No pude descargar la imagen: ' + error.message, 'download_failed');
          }
          if (!response.ok) throw new BrowserError('La descarga de la imagen respondió ' + response.status + '.', 'download_failed');
          const mime = String(response.headers.get('content-type') || '').split(';')[0].toLowerCase();
          if (!/^image\//.test(mime)) throw new BrowserError('La URL no devolvió una imagen (' + (mime || 'desconocido') + ').', 'not_image');
          const buffer = Buffer.from(await response.arrayBuffer());
          if (!buffer.length) throw new BrowserError('La imagen descargada está vacía.', 'download_failed');
          if (buffer.length > 12 * 1024 * 1024) throw new BrowserError('La imagen supera el límite de 12 MB.', 'download_failed');
          const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif' };
          const extension = extensions[mime] || 'jpg';
          let fileName = action.name ? sanitizeFileName(action.name) : sanitizeFileName(decodeURIComponent(new URL(url).pathname.split('/').pop() || 'imagen'));
          if (!/\.(jpe?g|png|webp|gif|svg|avif)$/i.test(fileName)) fileName = fileName + '.' + extension;
          fs.mkdirSync(this.config.uploadDir, { recursive: true });
          const target = uniquePath(this.config.uploadDir, fileName);
          fs.writeFileSync(target, buffer);
          saved = { name: path.basename(target), size: buffer.length, mime };
          summary = 'Descargó la imagen «' + saved.name + '» (' + Math.round(buffer.length / 1024) + ' KB) y quedó lista para subir';
          break;
        }
        case 'extract': {
          const what = String(action.what || 'text');
          const limit = clamp(action.limit, 1, 20000, 4000);
          const frame = this.page.mainFrame();
          if (what === 'links') {
            const links = await frame.evaluate(max => {
              const seen = new Set();
              const result = [];
              for (const a of document.querySelectorAll('a[href]')) {
                const href = a.href;
                if (!href || seen.has(href)) continue;
                const text = (a.innerText || a.getAttribute('aria-label') || '').trim();
                if (!text) continue;
                seen.add(href);
                result.push({ text: text.slice(0, 160), href });
                if (result.length >= max) break;
              }
              return result;
            }, Math.min(limit, 300));
            extract = { what, value: links };
          } else if (what === 'images') {
            const images = await frame.evaluate(max => {
              const seen = new Set();
              const result = [];
              for (const image of document.querySelectorAll('img')) {
                const src = image.currentSrc || image.src;
                if (!src || seen.has(src)) continue;
                const rect = image.getBoundingClientRect();
                if (rect.width < 80 || rect.height < 80) continue;
                const style = getComputedStyle(image);
                if (style.visibility === 'hidden' || style.display === 'none') continue;
                seen.add(src);
                result.push({
                  src: src.slice(0, 1200),
                  alt: String(image.alt || '').slice(0, 160),
                  width: image.naturalWidth || Math.round(rect.width),
                  height: image.naturalHeight || Math.round(rect.height)
                });
                if (result.length >= max) break;
              }
              return result;
            }, Math.min(limit, 60));
            extract = { what, value: images };
          } else if (['forms', 'diagnostics', 'outline'].includes(what)) {
            const frameList = what === 'forms' ? this.page.frames().slice(0, 8) : [frame];
            const reports = [];
            for (const pageFrame of frameList) {
              try {
                const report = await pageFrame.evaluate(kind => {
                  const clean = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 260);
                  const visible = el => {
                    const rect = el.getBoundingClientRect();
                    const style = getComputedStyle(el);
                    return rect.width > 1 && rect.height > 1 && style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
                  };
                  const forms = [...document.forms].slice(0, 30).map((form, index) => ({
                    index,
                    name: clean(form.getAttribute('aria-label') || form.name || form.id || 'Formulario ' + (index + 1)),
                    action: form.action || location.href,
                    method: String(form.method || 'get').toUpperCase(),
                    fields: [...form.elements].filter(el => el instanceof HTMLElement && !['button', 'submit', 'reset'].includes(String(el.type || '').toLowerCase()))
                      .slice(0, 80).map(el => {
                        const type = String(el.type || el.tagName).toLowerCase();
                        const label = clean(el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || el.id);
                        const secret = ['password', 'file', 'hidden'].includes(type);
                        return {
                          label,
                          name: clean(el.name || el.id),
                          type,
                          required: Boolean(el.required || el.getAttribute('aria-required') === 'true'),
                          disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
                          readOnly: Boolean(el.readOnly || el.getAttribute('aria-readonly') === 'true'),
                          visible: visible(el),
                          valid: typeof el.checkValidity === 'function' ? el.checkValidity() : null,
                          validationMessage: clean(el.validationMessage),
                          value: secret ? '' : clean(el.value),
                          options: el.tagName === 'SELECT' ? [...el.options].slice(0, 40).map(option => ({
                            label: clean(option.label || option.textContent), value: option.value, selected: option.selected, disabled: option.disabled
                          })) : undefined
                        };
                      }),
                    submitButtons: [...form.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])')].slice(0, 20).map(button => ({
                      label: clean(button.innerText || button.value || button.getAttribute('aria-label')),
                      disabled: Boolean(button.disabled || button.getAttribute('aria-disabled') === 'true')
                    }))
                  }));
                  const headings = [...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible).slice(0, 60).map(el => ({
                    level: Number(el.getAttribute('aria-level') || el.tagName.slice(1)) || null,
                    text: clean(el.innerText || el.textContent)
                  })).filter(item => item.text);
                  if (kind === 'outline') return { headings, landmarks: [...document.querySelectorAll('main,nav,header,footer,[role="main"],[role="navigation"],[role="dialog"]')].filter(visible).slice(0, 30).map(el => ({
                    role: clean(el.getAttribute('role') || el.tagName.toLowerCase()), name: clean(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.innerText).slice(0, 120)
                  })) };
                  const alerts = [...document.querySelectorAll('[role="alert"],[role="status"],[aria-live="assertive"],[data-testid*="error" i],.error,.field-error')]
                    .filter(visible).slice(0, 40).map(el => clean(el.innerText || el.textContent)).filter(Boolean);
                  const invalidFields = [...document.querySelectorAll('input,textarea,select,[aria-invalid="true"]')]
                    .filter(el => el.getAttribute('aria-invalid') === 'true' || (typeof el.checkValidity === 'function' && !el.checkValidity()))
                    .slice(0, 40).map(el => ({ label: clean(el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.placeholder || el.name), message: clean(el.validationMessage || el.getAttribute('aria-description')) }));
                  return {
                    url: location.href,
                    title: document.title,
                    readyState: document.readyState,
                    headings,
                    alerts,
                    invalidFields,
                    forms,
                    disabledButtons: [...document.querySelectorAll('button:disabled,[role="button"][aria-disabled="true"]')].filter(visible).slice(0, 30).map(el => clean(el.innerText || el.getAttribute('aria-label'))),
                    text: kind === 'diagnostics' ? clean(document.body?.innerText).slice(0, 2500) : undefined,
                    scroll: kind === 'diagnostics' ? { y: Math.round(scrollY), height: document.documentElement.scrollHeight, viewport: innerHeight } : undefined
                  };
                }, what);
                reports.push({ frameUrl: pageFrame.url(), ...report });
              } catch (error) {
                reports.push({ frameUrl: pageFrame.url(), error: String(error.message || error).slice(0, 180) });
              }
            }
            extract = { what, value: what === 'forms' ? reports : reports[0] };
          } else if (what === 'html') {
            extract = {
              what,
              value: String(await frame.evaluate((selector) => {
                const el = selector ? document.querySelector(selector) : document.body;
                return el ? el.outerHTML : '';
              }, action.selector || null)).slice(0, limit)
            };
          } else {
            extract = {
              what: 'text',
              value: String(await frame.evaluate((selector) => {
                const el = selector ? document.querySelector(selector) : document.body;
                return el ? (el.innerText || el.textContent || '') : '';
              }, action.selector || null)).trim().slice(0, limit)
            };
          }
          summary = 'Extrajo ' + what + ' de la página';
          break;
        }
        default:
          throw new BrowserError('Acción desconocida: ' + type, 'unknown_action');
      }

      await this.syncPage();
      const activePage = this.page && !this.page.isClosed() ? this.page : page;
      const after = { url: activePage.url(), tabId: this.activeId, tabCount: this.pageIds.size };
      const newTab = after.tabId !== before.tabId
        ? { id: after.tabId, url: after.url, title: this.state.title }
        : null;
      return {
        ok: true,
        type,
        summary,
        url: after.url,
        title: this.titles.get(activePage) || '',
        navigated: after.url !== before.url,
        newTab,
        extract: extract || null,
        saved: saved || null
      };
    });
  }

  async observe({ maxElements, maxText } = {}) {
    return this.run(async () => {
      const page = await this.prepare();
      const limitElements = clamp(maxElements, 10, 400, this.config.limits.maxElements);
      const limitText = clamp(maxText, 500, 40000, this.config.limits.maxText);
      const frames = page.frames();
      const main = page.mainFrame();
      const ordered = [main, ...frames.filter(frame => frame !== main)].slice(0, 8);
      this.refFrames = new Map();
      const elements = [];
      const texts = [];
      let truncated = false;
      let scroll = { x: 0, y: 0, height: 0, clientHeight: 0 };
      const frameInfo = [];

      for (let index = 0; index < ordered.length; index++) {
        const frame = ordered[index];
        const isMain = frame === main;
        const prefix = isMain ? '' : 'f' + index;
        frameInfo.push({ id: isMain ? 'f0' : 'f' + index, url: frame.url() });
        if (elements.length >= limitElements) { truncated = true; break; }
        const remaining = limitElements - elements.length;
        try {
          const result = await frame.evaluate(({ max, maxTextLen, prefix: refPrefix }) => {
            const SELECTOR = [
              'a[href]', 'button', 'input', 'select', 'textarea',
              '[role="button"]', '[role="link"]', '[role="tab"]', '[role="checkbox"]', '[role="radio"]',
              '[role="combobox"]', '[role="menuitem"]', '[role="option"]', '[role="switch"]', '[role="listbox"]',
              '[role="slider"]', '[role="spinbutton"]', '[role="searchbox"]', '[role="textbox"]',
              '[aria-haspopup="listbox"]', '[aria-haspopup="menu"]', '[aria-haspopup="dialog"]',
              '[contenteditable="true"]'
            ].join(',');
            const roleFor = (el) => {
              const explicit = el.getAttribute('role');
              if (explicit) return explicit;
              const tag = el.tagName.toLowerCase();
              if (tag === 'a') return 'link';
              if (tag === 'button') return 'button';
              if (tag === 'select') return 'combobox';
              if (tag === 'textarea') return 'textbox';
              if (tag === 'input') {
                const type = (el.getAttribute('type') || 'text').toLowerCase();
                if (type === 'checkbox') return 'checkbox';
                if (type === 'radio') return 'radio';
                if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image') return 'button';
                if (type === 'range') return 'slider';
                if (type === 'file') return 'file';
                return 'textbox';
              }
              return tag;
            };
            const nameFor = (el) => {
              const labelledBy = el.getAttribute('aria-labelledby');
              if (labelledBy) {
                const text = labelledBy.split(/\s+/).map(id => document.getElementById(id)?.innerText || '').join(' ').trim();
                if (text) return text;
              }
              const labelText = el.labels?.[0]?.innerText || '';
              const candidates = [
                el.getAttribute('aria-label'), labelText, el.getAttribute('placeholder'),
                el.getAttribute('alt'), el.getAttribute('title'),
                el.innerText, el.value && ['submit', 'button'].includes((el.getAttribute('type') || '').toLowerCase()) ? el.value : '',
                el.getAttribute('name')
              ];
              for (const value of candidates) {
                const text = String(value || '').replace(/\s+/g, ' ').trim();
                if (text) return text.slice(0, 140);
              }
              return '';
            };
            const visible = (el) => {
              if (!(el instanceof Element)) return false;
              const rect = el.getBoundingClientRect();
              if (rect.width < 2 || rect.height < 2) return false;
              const style = getComputedStyle(el);
              if (style.visibility === 'hidden' || style.display === 'none') return false;
              if (Number(style.opacity) === 0) return false;
              if (el.closest('[hidden], [aria-hidden="true"]')) return false;
              return true;
            };
            const isFileInput = (el) => el.tagName === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'file';
            // Recorre también shadow roots abiertos (Facebook y otros usan componentes encapsulados).
            const roots = [document];
            const seenRoots = new Set(roots);
            for (let index = 0; index < roots.length; index++) {
              const root = roots[index];
              let elementsInRoot = [];
              try { elementsInRoot = [...root.querySelectorAll('*')]; } catch {}
              for (const element of elementsInRoot) {
                if (element.shadowRoot && !seenRoots.has(element.shadowRoot)) {
                  seenRoots.add(element.shadowRoot);
                  roots.push(element.shadowRoot);
                }
              }
            }
            for (const root of roots) {
              try {
                for (const old of root.querySelectorAll('[data-agent-ref]')) old.removeAttribute('data-agent-ref');
              } catch {}
            }
            const allNodes = [];
            const seenNodes = new Set();
            for (const root of roots) {
              try {
                for (const element of root.querySelectorAll(SELECTOR)) {
                  if (!seenNodes.has(element)) { seenNodes.add(element); allNodes.push(element); }
                }
              } catch {}
            }
            const nodes = allNodes.filter(el => isFileInput(el) || visible(el)).slice(0, max);
            const described = nodes.map((el, index) => {
              const ref = refPrefix + 'e' + index;
              el.setAttribute('data-agent-ref', ref);
              const rect = el.getBoundingClientRect();
              const tag = el.tagName.toLowerCase();
              const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
              const isVisible = visible(el);
              const accept = type === 'file' ? String(el.getAttribute('accept') || '') || null : null;
              const fallbackFileName = type === 'file'
                ? (/image/i.test(accept || '') ? 'Archivo de imagen' : /video/i.test(accept || '') ? 'Archivo de vídeo' : 'Archivo')
                : '';
              const name = nameFor(el) || fallbackFileName;
              const value = ['input', 'textarea', 'select'].includes(tag) && !['password', 'file', 'checkbox', 'radio'].includes(type)
                ? String(el.value || '').slice(0, 200) : '';
              const ariaChecked = el.getAttribute('aria-checked');
              const checked = ['checkbox', 'radio'].includes(type) ? Boolean(el.checked)
                : (ariaChecked === null ? null : ariaChecked === 'true');
              return {
                ref,
                role: roleFor(el),
                tag,
                type,
                name,
                value,
                checked,
                selected: el.getAttribute('aria-selected') === 'true' ? true : null,
                expanded: el.getAttribute('aria-expanded') === null ? null : el.getAttribute('aria-expanded') === 'true',
                required: Boolean(el.required || el.getAttribute('aria-required') === 'true'),
                readonly: Boolean(el.readOnly || el.getAttribute('aria-readonly') === 'true'),
                disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
                hidden: !isVisible,
                href: tag === 'a' ? String(el.getAttribute('href') || '').slice(0, 500) : null,
                placeholder: String(el.getAttribute('placeholder') || '') || null,
                accept,
                multiple: type === 'file' ? Boolean(el.multiple) : null,
                inViewport: rect.top < innerHeight && rect.bottom > 0 && rect.left < innerWidth && rect.right > 0,
                rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
              };
            });
            return {
              elements: described,
              text: (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, maxTextLen),
              scroll: { x: Math.round(scrollX), y: Math.round(scrollY), height: Math.round(document.documentElement.scrollHeight), clientHeight: innerHeight },
              title: document.title,
              url: location.href,
              textLength: (document.body?.innerText || '').length
            };
          }, { max: remaining, maxTextLen: limitText, prefix });
          for (const element of result.elements) {
            elements.push({ ...element, frame: isMain ? 'f0' : 'f' + index });
            this.refFrames.set(element.ref, frame);
          }
          if (result.text) texts.push(isMain ? result.text : ('--- iframe ' + frame.url() + ' ---\n' + result.text));
          if (isMain) {
            scroll = result.scroll;
            if (result.textLength > limitText) truncated = true;
          }
        } catch {
          // Un iframe puede destruirse o no ser inspeccionable; la observación continúa.
        }
      }
      if (elements.length >= limitElements) truncated = true;
      const text = texts.join('\n\n').slice(0, limitText);
      const tabs = this.tabList();
      const observation = {
        url: page.url(),
        title: this.titles.get(page) || '',
        readyState: await page.evaluate(() => document.readyState).catch(() => 'unknown'),
        viewport: { width: 1280, height: 800 },
        scroll,
        tabs,
        frames: frameInfo,
        dialogs: this.dialogs.slice(-3),
        downloads: this.downloads.slice(-3).map(({ name, size, time }) => ({ name, size, time })),
        consoleErrors: this.consoleErrors.slice(-5),
        elements,
        text,
        truncated
      };
      await this.syncPage();
      return observation;
    });
  }

  async cdpSession(page) {
    let client = this.cdpSessions.get(page);
    if (!client) {
      client = await page.context().newCDPSession(page);
      this.cdpSessions.set(page, client);
    }
    return client;
  }

  async screenshot({ format = 'jpeg', quality = 70 } = {}) {
    const page = this.page;
    if (!page || page.isClosed()) return null;
    const type = format === 'png' ? 'png' : 'jpeg';
    // CDP con optimizeForSpeed es ~4 veces más rápido que page.screenshot (clave para el control manual).
    try {
      const client = await this.cdpSession(page);
      const options = { format: type, fromSurface: true, optimizeForSpeed: true };
      if (type === 'jpeg') options.quality = clamp(quality, 10, 95, 70);
      let timer;
      const result = await Promise.race([
        client.send('Page.captureScreenshot', options),
        new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error('CDP screenshot timeout')), 1200);
        })
      ]).finally(() => clearTimeout(timer));
      if (result?.data) return Buffer.from(result.data, 'base64');
    } catch {}
    const options = { type, timeout: 1500, animations: 'disabled' };
    if (type === 'jpeg') options.quality = clamp(quality, 10, 95, 70);
    try {
      return await page.screenshot(options);
    } catch {
      return null;
    }
  }

  async navigate(input, { search = true } = {}) {
    return this.run(async () => {
      const page = await this.prepare();
      const url = normalizeUrl(input, this.config, { search });
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.config.limits.navTimeout });
      await this.syncPage();
      return { url: page.url(), title: this.titles.get(page) || '', status: response?.status() ?? null };
    });
  }

  async humanCommand(command = {}) {
    return this.run(async () => {
      const page = await this.prepare();
      const kind = String(command.kind || '');
      const x = clamp(command.x, 0, 1279, 0);
      const y = clamp(command.y, 0, 799, 0);
      const button = ['left', 'right', 'middle'].includes(command.button) ? command.button : 'left';
      if (kind === 'click') {
        await page.mouse.click(x, y, { button });
      } else if (kind === 'move') {
        await page.mouse.move(x, y);
      } else if (kind === 'down') {
        await page.mouse.move(x, y);
        await page.mouse.down({ button });
      } else if (kind === 'up') {
        await page.mouse.move(x, y);
        await page.mouse.up({ button });
      } else if (kind === 'type') {
        await page.keyboard.insertText(String(command.text || '').slice(0, 5000));
      } else if (kind === 'press') {
        const key = String(command.key || '');
        if (!key || !KEY_PATTERN.test(key)) throw new BrowserError('Tecla inválida.', 'invalid_key');
        await page.keyboard.press(key);
      } else if (kind === 'scroll') {
        await page.mouse.wheel(clamp(command.deltaX, -3000, 3000, 0), clamp(command.deltaY, -3000, 3000, 0));
      } else if (kind === 'back') {
        await page.goBack({ waitUntil: 'domcontentloaded', timeout: this.config.limits.navTimeout }).catch(() => {});
      } else if (kind === 'forward') {
        await page.goForward({ waitUntil: 'domcontentloaded', timeout: this.config.limits.navTimeout }).catch(() => {});
      } else if (kind === 'reload') {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: this.config.limits.navTimeout });
      } else {
        throw new BrowserError('Comando manual desconocido.', 'invalid_action');
      }
      if (kind !== 'move') await this.syncPage();
      return { ok: true };
    });
  }

  async humanUpload({ name, mimeType, buffer }) {
    return this.run(async () => {
      const page = await this.prepare();
      const safe = sanitizeFileName(name);
      const fields = page.locator('input[type="file"]:visible:enabled');
      if (await fields.count() !== 1) throw new BrowserError('Necesito un único campo de archivo visible y habilitado.', 'upload_field');
      await fields.setInputFiles({ name: safe, mimeType: mimeType || 'application/octet-stream', buffer }, { timeout: this.config.limits.actionTimeout });
      return { ok: true, name: safe };
    });
  }

  async tabs() {
    return this.run(async () => {
      await this.ensure();
      await this.sync();
      return this.tabList();
    });
  }
}

