/**
 * Utilidades compartidas por las pruebas E2E. No es un archivo de pruebas:
 * solo exporta helpers.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const API_TOKEN = 'test-token-3200';

/** true si el módulo (ruta relativa a la raíz) existe en el checkout. */
export function moduleAvailable(relativePath) {
  return existsSync(resolve(projectRoot, relativePath));
}

/** Devuelve un puerto libre del sistema (siempre >= 3200). */
export async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolveClose => server.close(resolveClose));
  if (port < 3200) throw new Error('El sistema asignó un puerto inesperado: ' + port);
  return port;
}

/**
 * Lanza `server.mjs` con un DATA_DIR temporal y espera /healthz.
 * @param {{port?: number, env?: Record<string,string>, label?: string}} [options]
 * @returns {Promise<{
 *   child: import('node:child_process').ChildProcess,
 *   baseUrl: string, port: number, dataDir: string,
 *   log: () => string, stop: () => Promise<void>
 * }>}
 */
export async function startApp({ port, env = {}, label = 'app' } = {}) {
  const actualPort = port ?? await freePort();
  const dataDir = env.DATA_DIR ?? await mkdtemp(join(tmpdir(), 'navegador-agente-' + label + '-'));
  const childEnv = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(actualPort),
    DATA_DIR: dataDir,
    APP_PASSWORD: '',
    ALLOW_EXTERNAL_BROWSING: '1',
    ALLOW_PRIVATE_NETWORK: '1',
    HEADLESS: '1',
    CHROME_CHANNEL: process.env.CHROME_CHANNEL || 'chrome',
    AUTO_START_BROWSER: '0',
    AGENT_API_TOKEN: API_TOKEN,
    LLM_API_KEY: '',
    DEEPSEEK_API_KEY: '',
    ...env
  };
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: projectRoot,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  const append = tag => chunk => { log += '[' + tag + '] ' + chunk; };
  child.stdout?.on('data', append('out'));
  child.stderr?.on('data', append('err'));
  child.on('error', error => { log += '[spawn] ' + error.message + '\n'; });

  let exited = false;
  child.once('exit', () => { exited = true; });

  const baseUrl = 'http://127.0.0.1:' + actualPort;
  const deadline = Date.now() + 90000;
  let healthy = false;
  while (Date.now() < deadline) {
    if (exited) throw new Error('el servidor terminó durante el arranque.\n' + log);
    try {
      const response = await fetch(baseUrl + '/healthz', { signal: AbortSignal.timeout(2000) });
      if (response.ok) {
        const body = await response.json().catch(() => ({}));
        if (body.ok === true) { healthy = true; break; }
      }
    } catch {}
    await delay(120);
  }
  if (!healthy) {
    child.kill('SIGKILL');
    throw new Error('el servidor no respondió /healthz en 90 s.\n' + log);
  }

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGINT');
      await Promise.race([once(child, 'exit'), delay(10000)]).catch(() => {});
    }
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      try {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } catch {}
      await Promise.race([once(child, 'exit'), delay(5000)]).catch(() => {});
    }
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        await rm(dataDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 150 });
        return;
      } catch {
        await delay(250);
      }
    }
  }

  return { child, baseUrl, port: actualPort, dataDir, log: () => log, stop };
}

/** Espera a que `fn` devuelva un valor truthy. */
export async function waitFor(fn, { timeoutMs = 20000, intervalMs = 75, message = 'condición' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }
  throw new Error('Tiempo de espera agotado para ' + message + (lastError ? ': ' + lastError.message : ''));
}

/** Petición JSON (o binaria si se usa `raw`) con informe de estado. */
export async function httpJson(url, { method = 'GET', body, headers = {}, token, timeoutMs = 60000 } = {}) {
  const requestHeaders = { ...headers };
  if (body !== undefined) requestHeaders['content-type'] = 'application/json';
  if (token) requestHeaders.authorization = 'Bearer ' + token;
  const response = await fetch(url, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: response.status, ok: response.ok, headers: response.headers, json, text };
}

/**
 * Abre un stream SSE y expone los eventos recibidos.
 * @param {string} url
 * @returns {Promise<{events: object[], close: () => void, waitFor: (predicate: Function|string, timeoutMs?: number) => Promise<object>}>}
 */
export async function openSse(url) {
  const controller = new AbortController();
  const response = await fetch(url, {
    headers: { accept: 'text/event-stream' },
    signal: controller.signal
  });
  if (!response.ok || !response.body) {
    controller.abort();
    throw new Error('SSE falló con HTTP ' + response.status + ': ' + await response.text().catch(() => ''));
  }
  const events = [];
  const listeners = new Set();
  const dispatch = event => {
    events.push(event);
    for (const listener of [...listeners]) {
      try { listener(event); } catch {}
    }
  };
  (async () => {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          let name = 'message';
          let data = '';
          for (const line of block.split('\n')) {
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('event:')) name = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trimStart();
          }
          if (!data) continue;
          let parsed = data;
          try { parsed = JSON.parse(data); } catch {}
          dispatch({ event: name, data: parsed, time: Date.now() });
        }
      }
    } catch {
      // stream cerrado o abortado
    }
  })();

  return {
    events,
    close() { controller.abort(); },
    async waitFor(predicate, timeoutMs = 20000) {
      const check = typeof predicate === 'string'
        ? event => event.event === predicate
        : predicate;
      const existing = events.find(check);
      if (existing) return existing;
      return new Promise((resolvePromise, rejectPromise) => {
        const timer = setTimeout(() => {
          listeners.delete(listener);
          rejectPromise(new Error('SSE: no llegó el evento esperado. Recibidos: ' +
            events.map(event => event.event).join(', ')));
        }, timeoutMs);
        function listener(event) {
          let matches = false;
          try { matches = check(event); } catch {}
          if (matches) {
            clearTimeout(timer);
            listeners.delete(listener);
            resolvePromise(event);
          }
        }
        listeners.add(listener);
      });
    }
  };
}

/** Lanza Google Chrome real para controlar la UI u otro navegador de prueba. */
export async function launchChrome({ headless = true, viewport = { width: 1440, height: 950 } } = {}) {
  const { chromium } = await import('playwright');
  const options = { headless, viewport, args: ['--disable-dev-shm-usage', '--no-first-run'] };
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const channel = process.env.CHROME_CHANNEL || 'chrome';
  if (executablePath) options.executablePath = executablePath;
  else if (channel !== 'chromium') options.channel = channel;
  return chromium.launch(options);
}

/** Sondea una tarea v1 hasta que alcance un estado terminal. */
export async function waitForTask(baseUrl, token, id, { timeoutMs = 120000 } = {}) {
  const terminal = new Set(['done', 'failed', 'cancelled', 'interrupted']);
  return waitFor(async () => {
    const response = await httpJson(baseUrl + '/api/v1/tasks/' + encodeURIComponent(id), { token });
    if (response.status !== 200) throw new Error('GET tarea devolvió ' + response.status + ': ' + response.text);
    const task = response.json?.task;
    if (task && terminal.has(task.status)) return task;
    return null;
  }, { timeoutMs, intervalMs: 250, message: 'la tarea ' + id + ' terminara' });
}
