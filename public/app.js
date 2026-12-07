const byId = id => document.getElementById(id);
const $ = selector => document.querySelector(selector);

const HANDOFF_PATTERN = /(necesito (que )?(tu )?intervenci[oó]n|necesito que (completes|inicies|introduzcas|resuelvas)|toma(r)? (el )?control|inicia(r)? sesi[oó]n|inicio de sesi[oó]n|captcha|verificaci[oó]n|autenticaci[oó]n|2fa)/i;
const TASK_LABELS = {
  queued: 'En cola',
  running: 'En ejecución',
  done: 'Completada',
  failed: 'Falló',
  cancelled: 'Cancelada',
  interrupted: 'Interrumpida'
};
const TASK_MARKS = {
  queued: '•',
  running: '↻',
  done: '✓',
  failed: '✕',
  cancelled: '⊘',
  interrupted: '!'
};

const clockFormat = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' });

const stage = byId('browser-stage');
const frameImg = byId('browser-frame');
const remoteCursor = byId('remote-cursor');
const clickLayer = byId('click-layer');
const manualHint = byId('manual-hint');
const addressInput = byId('address');
const messagesBox = byId('messages');
const chatInput = byId('chat-input');
const settingsModal = byId('settings-modal');
const loginModal = byId('login-modal');
const manualTools = byId('manual-tools');
const controlButton = byId('control-button');
const settingsStatus = byId('settings-status');
const tokenInput = byId('api-token');
const restartNote = byId('restart-note');
const loginError = byId('login-error');
const verifyResult = byId('verify-result');

const view = {
  state: null,
  frame: null,
  stream: null,
  connected: false,
  messagesKey: '',
  stepsKey: '',
  tasksKey: '',
  tabsKey: '',
  downloadsKey: '',
  handoffDismissed: '',
  settingsDirty: false,
  toastTimer: 0,
  probeTimer: 0,
  lastWheel: 0,
  lastFocus: null,
  controlBusy: false,
  autoStartRequested: false,
  autoStarting: false,
  startPromise: null,
  pointerDown: null,
  pendingMove: null,
  moveBusy: false,
  typingBuffer: '',
  typingTimer: 0
};

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function toast(text, tone = 'info', duration = 4200) {
  const node = byId('toast');
  node.textContent = text;
  node.className = 'toast ' + tone;
  node.hidden = false;
  clearTimeout(view.toastTimer);
  view.toastTimer = setTimeout(() => { node.hidden = true; }, duration);
}

async function api(route, payload) {
  const options = { credentials: 'same-origin', method: payload === undefined ? 'GET' : 'POST' };
  if (payload !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(payload);
  }
  let response;
  try {
    response = await fetch(route, options);
  } catch {
    throw new Error('No se pudo conectar con el servidor.');
  }
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok) {
    const error = new Error(data.error || 'El servidor respondió con código ' + response.status + '.');
    error.status = response.status;
    if (response.status === 401 && route !== '/api/login') showLogin();
    throw error;
  }
  return data;
}

function safe(action) {
  return Promise.resolve().then(action).catch(error => {
    const message = error.status === 409
      ? error.message + ' Toma el control manual para continuar.'
      : (error.message || 'Error inesperado.');
    toast(message, 'error', error.status === 409 ? 6500 : 4800);
    if (error.status === 401) showLogin();
  });
}

function clock(time) {
  const date = new Date(Number(time) || Date.now());
  return clockFormat.format(date);
}

function fullDate(time) {
  const date = new Date(Number(time) || Date.now());
  return dateFormat.format(date);
}

function hostOf(url) {
  try { return new URL(url).host || url; } catch { return url || ''; }
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function mergeById(list, item, limit) {
  if (!item || !item.id) return Array.isArray(list) ? list : [];
  const next = Array.isArray(list) ? list.slice() : [];
  const index = next.findIndex(entry => entry.id === item.id);
  if (index >= 0) next[index] = { ...next[index], ...item };
  else next.push(item);
  return next.slice(-limit);
}

function focusStage() {
  try { stage.focus({ preventScroll: true }); } catch { stage.focus(); }
}

function maybeOpenSettings(error) {
  if (error?.status === 400 && /(clave|api|configur|ajust)/i.test(error.message || '')) openSettings(true);
}

/** Detecta un token que parece una contraseña para no enviarlo al modelo ni guardarlo. */
function findSecretToken(text) {
  const tokens = String(text || '').split(/\s+/);
  for (const token of tokens) {
    if (token.length < 8) continue;
    if (/^https?:/i.test(token)) continue;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(token)) continue;
    if (!/[A-Z]/.test(token) || !/[a-z]/.test(token)) continue;
    if (!/[^A-Za-z0-9]/.test(token)) continue;
    if (!/[0-9]/.test(token) && !/[#*!$%&?@]/.test(token)) continue;
    return token;
  }
  return '';
}

/* ------------------------------------------------------------------ */
/* Conexión: estado inicial + SSE                                      */
/* ------------------------------------------------------------------ */

function setConnected(connected) {
  view.connected = connected;
  byId('connection-label').textContent = connected ? 'En vivo' : 'Reconectando…';
  byId('connection-pill').classList.toggle('offline', !connected);
  byId('live-indicator').classList.toggle('dead', !connected);
}

async function connect() {
  try {
    const data = await api('/api/state');
    view.state = data;
    view.autoStarting = !data.browserReady;
    hideLogin();
    render();
    openStream();
    maybeAutoStartBrowser();
  } catch (error) {
    setConnected(false);
    if (error.status !== 401) toast(error.message, 'error');
    scheduleReconnect();
  }
}

async function ensureBrowserStarted() {
  if (view.state?.browserReady) return view.state;
  if (!view.startPromise) {
    view.startPromise = api('/api/browser/start', {}).finally(() => { view.startPromise = null; });
  }
  const result = await view.startPromise;
  applyBrowserStart(result);
  return result;
}

async function maybeAutoStartBrowser() {
  if (!view.state || view.state.browserReady || view.startPromise) return;
  if (view.autoStartRequested && Date.now() - (view.lastAutoStart || 0) < 15000) return;
  view.autoStartRequested = true;
  view.lastAutoStart = Date.now();
  view.autoStarting = true;
  renderBrowser(view.state);
  try {
    const result = await ensureBrowserStarted();
    if (view.state && result?.url) view.state.url = result.url;
    if (view.state && result?.title) view.state.title = result.title;
    renderBrowser(view.state);
    toast('Chrome listo. Ya puedes navegar o pedir una tarea.', 'success', 3200);
  } catch (error) {
    view.autoStartRequested = false;
    toast('No pude iniciar Chrome automáticamente: ' + error.message, 'error', 7000);
    renderBrowser(view.state);
  } finally {
    view.autoStarting = false;
    if (view.state) renderBrowser(view.state);
  }
}

function openStream() {
  if (view.stream) view.stream.close();
  const stream = new EventSource('/api/events');
  view.stream = stream;
  stream.addEventListener('open', () => setConnected(true));
  stream.addEventListener('error', () => {
    setConnected(false);
    if (stream.readyState === EventSource.CLOSED) scheduleReconnect();
    else probeSession();
  });
  stream.addEventListener('state', event => {
    try {
      view.state = JSON.parse(event.data);
      render();
      setConnected(true);
    } catch { /* fotograma corrupto: se ignora */ }
  });
  stream.addEventListener('frame', event => {
    try {
      view.frame = JSON.parse(event.data);
      paintFrame();
    } catch { /* se ignora */ }
  });
  stream.addEventListener('step', event => {
    try {
      const step = JSON.parse(event.data);
      if (!view.state) return;
      view.state.steps = mergeById(view.state.steps, step, 60);
      renderSteps(view.state);
    } catch { /* se ignora */ }
  });
  stream.addEventListener('message', event => {
    try {
      const message = JSON.parse(event.data);
      if (!view.state) return;
      view.state.messages = mergeById(view.state.messages, message, 80);
      renderMessages(view.state);
      renderHandoff(view.state);
    } catch { /* se ignora */ }
  });
  stream.addEventListener('task', event => {
    try {
      const task = JSON.parse(event.data);
      if (!view.state) return;
      view.state.tasks = mergeById(view.state.tasks, task, 30);
      renderTasks(view.state);
    } catch { /* se ignora */ }
  });
}

function probeSession() {
  if (view.probeTimer) return;
  view.probeTimer = setTimeout(async () => {
    view.probeTimer = 0;
    try {
      const data = await api('/api/state');
      view.state = data;
      render();
      setConnected(true);
      if (!view.stream || view.stream.readyState === EventSource.CLOSED) openStream();
    } catch (error) {
      if (error.status === 401) {
        view.stream?.close();
        view.stream = null;
        showLogin();
      } else {
        scheduleReconnect();
      }
    }
  }, 2500);
}

function scheduleReconnect() {
  if (view.probeTimer) return;
  view.probeTimer = setTimeout(() => {
    view.probeTimer = 0;
    connect();
  }, 4000);
}

/* ------------------------------------------------------------------ */
/* Render                                                              */
/* ------------------------------------------------------------------ */

function render() {
  const state = view.state;
  if (!state) return;
  renderHeader(state);
  renderBrowser(state);
  renderTabs(state);
  renderMessages(state);
  renderTasks(state);
  renderSteps(state);
  renderDownloads(state);
  renderHandoff(state);
  syncSettings();
}

function renderHeader(state) {
  const memoryStatus = byId('memory-status');
  memoryStatus.hidden = !state.memory?.objective;
  if (state.memory?.objective) {
    memoryStatus.textContent = 'Memoria: ' + state.memory.objective;
    memoryStatus.title = state.memory.objective;
  }
  const mode = state.mode === 'manual' ? 'manual' : 'agent';
  const modePill = byId('mode-pill');
  modePill.textContent = mode === 'manual' ? 'MODO MANUAL' : 'MODO AGENTE';
  modePill.className = 'mode-pill ' + mode;
  modePill.title = mode === 'manual'
    ? 'El agente está pausado y la pantalla responde a tu control.'
    : 'El agente controla el navegador. Toma el control para intervenir.';
  const real = state.realBrowsing !== false;
  const hosted = state.hostedDemo || state.hostedReadOnly;
  byId('real-test-button').hidden = !real;
  byId('meta-ads-shortcut').hidden = !state.hostedReadOnly;
  if (state.hostedReadOnly) byId('real-test-button').textContent = 'Abrir sitio autorizado ↗';
  byId('demo-ai-button').hidden = Boolean(hosted);
  byId('file-input').closest('.upload-row').hidden = Boolean(hosted);
  byId('chat-form').hidden = Boolean(state.hostedDemo);
  byId('demo-button').hidden = Boolean(state.hostedReadOnly);
  renderChatProgress(state);
  byId('chat-settings').hidden = Boolean(hosted);
  byId('rail-settings').hidden = Boolean(hosted);
  byId('settings-button').hidden = Boolean(hosted);
  const realBadge = byId('real-badge');
  realBadge.textContent = state.hostedReadOnly ? 'WEB · SOLO LECTURA' : real ? 'NAVEGADOR REAL' : 'DEMO AISLADA';
  realBadge.className = 'real-badge ' + (real ? 'real' : 'demo');
  realBadge.title = real
    ? 'Chrome real con navegación externa permitida.'
    : 'ALLOW_EXTERNAL_BROWSING=0: esta instancia solo abre el formulario demo local.';
  const version = state.version || '—';
  byId('version-pill').textContent = 'v' + version;
  byId('version-pill').title = 'Versión del servidor: ' + version;
  const active = (state.tasks || []).find(task => task.id === state.activeTaskId);
  byId('team-status').textContent = (state.mode === 'manual' && active)
    ? 'Esperando tu control…'
    : active
      ? (active.assistant ? 'Escribiendo…' : 'Trabajando en el navegador…')
      : state.configured ? 'Listo para conversar y navegar' : state.hostedReadOnly ? 'Navegación de solo lectura' : state.hostedDemo ? 'Formulario de prueba · sin IA' : 'IA sin configurar';
  byId('typing-indicator').hidden = !(active && active.assistant);
  byId('chat-hint').hidden = Boolean(hosted || state.configured);
  byId('chat-input').placeholder = state.hostedReadOnly && !state.configured
    ? 'Escribe «Abre ParqueoPro»…'
    : state.configured
    ? 'Escríbeme lo que necesites: conversar o pedir una tarea...'
    : 'Configura la IA para pedir tareas… o usa la demo de abajo';
}

function renderBrowser(state) {
  const ready = Boolean(state.browserReady);
  const manual = state.mode === 'manual';
  const placeholder = byId('stage-placeholder');
  const showPlaceholder = !ready || !view.frame;

  placeholder.hidden = !showPlaceholder;
  if (showPlaceholder) {
    const starting = view.autoStarting || Boolean(view.startPromise);
    byId('placeholder-title').textContent = ready
      ? 'Conectando con Chrome…'
      : starting ? 'Iniciando Chrome…' : 'Tu navegador está listo';
    byId('placeholder-text').textContent = ready
      ? 'La pantalla aparecerá al recibir el primer fotograma del navegador.'
      : starting
        ? 'Se está abriendo automáticamente. En unos segundos verás la pantalla en vivo.'
        : 'Pulsa Abrir navegador o escribe una dirección en la barra superior.';
    byId('open-browser').hidden = ready || starting;
    const hint = byId('placeholder-hint');
    hint.hidden = !ready;
    hint.textContent = ready ? 'Puedes empezar por la barra de direcciones o con una prueba del chat.' : '';
  }
  frameImg.hidden = !ready || !view.frame;
  byId('manual-overlay').hidden = !(manual && ready);
  manualHint.hidden = !(manual && ready);
  if (!(manual && ready)) remoteCursor.hidden = true;
  stage.classList.toggle('manual', manual && ready);

  if (document.activeElement !== addressInput) addressInput.value = state.url || '';

  const title = ready ? (state.title || 'Página abierta') : 'Navegador en espera';
  let subtitle = ready ? (state.url || 'Sin dirección') : 'La pantalla aparecerá aquí al abrirlo.';
  if (manual && state.activeTaskId) subtitle = 'Tarea pausada · pulsa «Devolver al agente» para continuar';
  else if (ready && state.realBrowsing === false) subtitle += ' · demo aislada';
  const titleNode = byId('browser-status-title');
  const subtitleNode = byId('browser-status-subtitle');
  titleNode.textContent = title;
  titleNode.title = title;
  subtitleNode.textContent = subtitle;
  subtitleNode.title = subtitle;

  controlButton.classList.toggle('active', manual);
  controlButton.setAttribute('aria-pressed', String(manual));
  controlButton.querySelector('span').textContent = manual ? 'Devolver al agente' : 'Tomar control';
  controlButton.title = manual
    ? 'El agente se reanudará y volverá a controlar el navegador.'
    : 'Pausa al agente y te cede la pantalla para interactuar.';
  manualTools.hidden = !manual;
  byId('mobile-keyboard').hidden = !(manual && ready);
}

function paintFrame() {
  if (!view.frame?.image) return;
  if (frameImg.src !== view.frame.image) frameImg.src = view.frame.image;
  frameImg.hidden = false;
  byId('stage-placeholder').hidden = true;
  byId('manual-overlay').hidden = !(view.state?.mode === 'manual' && view.state?.browserReady);
  stage.classList.toggle('manual', view.state?.mode === 'manual' && Boolean(view.state?.browserReady));
}

function renderTabs(state) {
  const tabs = Array.isArray(state.tabs) ? state.tabs : [];
  const key = tabs.map(tab => `${tab.id}|${tab.active ? 1 : 0}|${tab.title || ''}|${tab.url || ''}`).join('~');
  if (key === view.tabsKey) return;
  view.tabsKey = key;
  const list = byId('tab-list');
  list.replaceChildren();
  if (!tabs.length) {
    const empty = document.createElement('span');
    empty.className = 'tab-empty';
    empty.textContent = state.browserReady ? 'Sin pestañas abiertas' : 'El navegador aún no está abierto';
    list.append(empty);
  }
  let activeMain = null;
  for (const tab of tabs) {
    const item = document.createElement('div');
    item.className = 'tab' + (tab.active ? ' active' : '');
    item.setAttribute('role', 'presentation');

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'tab-main';
    main.setAttribute('role', 'tab');
    main.setAttribute('aria-selected', String(Boolean(tab.active)));
    const label = document.createElement('span');
    label.className = 'tab-label';
    label.textContent = (tab.title || '').trim() || hostOf(tab.url) || 'Nueva pestaña';
    main.title = tab.title ? tab.title + '\n' + (tab.url || '') : (tab.url || '');
    main.append(label);
    main.addEventListener('click', () => safe(async () => {
      const result = await tabOperation({ op: 'switch', id: tab.id });
      applyTabs(result);
    }));
    main.addEventListener('auxclick', event => {
      if (event.button === 1) {
        event.preventDefault();
        safe(async () => applyTabs(await tabOperation({ op: 'close', id: tab.id })));
      }
    });

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Cerrar pestaña ' + label.textContent);
    close.title = 'Cerrar pestaña';
    close.addEventListener('click', event => {
      event.stopPropagation();
      safe(async () => applyTabs(await tabOperation({ op: 'close', id: tab.id })));
    });

    item.append(main, close);
    list.append(item);
    if (tab.active) activeMain = item;
  }
  if (activeMain) {
    const left = activeMain.offsetLeft;
    const right = left + activeMain.offsetWidth;
    if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth + 8;
    else if (left < list.scrollLeft) list.scrollLeft = Math.max(0, left - 8);
  }
}

function renderChatProgress(state) {
  const task = state.tasks?.find(item => item.id === state.activeTaskId)
    || state.tasks?.find(item => item.status === 'queued');
  const progress = byId('chat-progress');
  progress.hidden = !task;
  if (task) byId('chat-progress-text').textContent = (state.mode === 'manual' ? 'Control manual' : TASK_LABELS[task.status] || 'En curso') + ': ' + task.text;
}

const compactLayout = matchMedia('(max-width: 900px)');
function setMobileView(selection) {
  if (document.body.classList.contains('focus-mode') && selection === 'chat') setFocusMode(false);
  if (selection === 'browser' && document.activeElement === chatInput) chatInput.blur();
  document.body.dataset.mobileView = selection;
  byId('mobile-chat-tab').setAttribute('aria-pressed', String(selection === 'chat'));
  byId('mobile-browser-tab').setAttribute('aria-pressed', String(selection === 'browser'));
  if (selection === 'chat' && compactLayout.matches) requestAnimationFrame(() => { messagesBox.scrollTop = messagesBox.scrollHeight; });
}
byId('mobile-chat-tab').addEventListener('click', () => setMobileView('chat'));
byId('mobile-browser-tab').addEventListener('click', () => setMobileView('browser'));
byId('chat-open-browser').addEventListener('click', () => {
  if (compactLayout.matches) setMobileView('browser');
  else byId('browser-card').scrollIntoView({block:'nearest'});
});
function fitMobileViewport() {
  if (window.visualViewport?.scale === 1) document.documentElement.style.setProperty('--mobile-height', Math.round(window.visualViewport.height) + 'px');
}
window.visualViewport?.addEventListener('resize', fitMobileViewport);
fitMobileViewport();

function renderMessages(state) {
  const list = Array.isArray(state.messages) ? state.messages : [];
  const key = list.map(message => message.id).join('|');
  const displayKey = key || (state.hostedReadOnly ? 'empty-hosted-' + state.configured : 'empty-local');
  if (displayKey === view.messagesKey) return;
  view.messagesKey = displayKey;
  const nearBottom = messagesBox.scrollHeight - messagesBox.scrollTop - messagesBox.clientHeight < 140;
  messagesBox.replaceChildren();
  if (!list.length) messagesBox.append(buildWelcome());
  for (const message of list) messagesBox.append(buildMessage(message));
  if (nearBottom) messagesBox.scrollTop = messagesBox.scrollHeight;
}

function buildWelcome() {
  const card = document.createElement('div');
  card.className = 'welcome-card';
  const icon = document.createElement('div');
  icon.className = 'welcome-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '✦';
  const title = document.createElement('h3');
  title.textContent = 'Habla conmigo o pídeme una tarea';
  const description = document.createElement('p');
  description.textContent = view.state?.hostedReadOnly
    ? 'Puedo abrir sitios autorizados y comprobar qué página cargó. Usa «Navegador» para ver la pantalla sin salir del chat. Esta instalación es de solo lectura.'
    : 'Escribe una tarea y sigue el resultado aquí. Usa «Navegador» para ver la pantalla.';
  const example = document.createElement('div');
  example.className = 'welcome-example';
  const first = view.state?.allowedWebHosts?.[0];
  example.textContent = first ? 'Prueba: «Abre ' + first + '» o «¿Qué página está abierta?»' : 'Prueba: «Hola, ¿qué puedes hacer?»';
  card.append(icon, title, description, example);
  return card;
}

function buildMessage(message) {
  const isUser = message.role === 'user';
  const row = document.createElement('div');
  row.className = 'message ' + (isUser ? 'user' : 'agent');
  const icon = document.createElement('div');
  icon.className = 'message-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = isUser ? 'TÚ' : (message.actor?.[0] || '✦');
  const content = document.createElement('div');
  content.className = 'message-content';
  if (message.actor) {
    const label = document.createElement('div');
    label.className = 'message-label';
    label.textContent = message.actor;
    content.append(label);
  }
  const bubble = document.createElement('div');
  bubble.className = 'message-bubble';
  bubble.textContent = message.text;
  const time = document.createElement('div');
  time.className = 'message-time';
  time.textContent = clock(message.time);
  time.title = fullDate(message.time);
  content.append(bubble, time);
  row.append(icon, content);
  return row;
}

function renderTasks(state) {
  const tasks = Array.isArray(state.tasks) ? state.tasks : [];
  const key = tasks
    .map(task => `${task.id}|${task.status}|${task.steps || 0}|${task.result?.summary || ''}`)
    .join('~');
  if (key === view.tasksKey) return;
  view.tasksKey = key;

  const list = byId('task-list');
  list.replaceChildren();
  const pending = tasks.filter(task => task.status === 'queued' || task.status === 'running').length;
  byId('queue-counter').textContent = pending
    ? `${pending} tarea${pending === 1 ? '' : 's'} activa${pending === 1 ? '' : 's'}`
    : 'Sin tareas pendientes';
  byId('cancel-all').hidden = pending === 0;

  const visible = tasks.slice(-5).reverse();
  if (!visible.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-activity';
    empty.textContent = 'Las tareas aparecerán aquí mientras el agente trabaja.';
    list.append(empty);
    return;
  }
  for (const task of visible) {
    const row = document.createElement('div');
    row.className = 'task-item ' + (task.status || '');
    if (task.id === state.activeTaskId) row.classList.add('active-task');
    const mark = document.createElement('span');
    mark.className = 'task-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = TASK_MARKS[task.status] || '•';
    const copy = document.createElement('div');
    copy.className = 'task-copy';
    const title = document.createElement('strong');
    title.textContent = task.text || 'Tarea sin texto';
    title.title = task.text || '';
    const status = document.createElement('small');
    status.textContent = (TASK_LABELS[task.status] || task.status || 'Desconocida') + (task.steps ? ' · ' + task.steps + ' pasos' : '');
    copy.append(title, status);
    if (task.status === 'done' && task.result?.summary) {
      const result = document.createElement('small');
      result.className = 'task-result';
      result.textContent = 'Resultado: ' + task.result.summary;
      result.title = task.result.summary;
      copy.append(result);
    }
    row.append(mark, copy);
    if (task.status === 'queued' || task.status === 'running') {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'cancel-task';
      cancel.textContent = 'Cancelar';
      cancel.setAttribute('aria-label', 'Cancelar tarea: ' + (task.text || ''));
      cancel.addEventListener('click', () => safe(async () => {
        await api('/api/tasks/cancel', { id: task.id });
        toast('Cancelación solicitada.', 'info', 2600);
      }));
      row.append(cancel);
    }
    list.append(row);
  }
}

function renderSteps(state) {
  const steps = Array.isArray(state.steps) ? state.steps : [];
  const key = steps.map(step => `${step.id}|${step.status}`).join('~');
  if (key === view.stepsKey) return;
  view.stepsKey = key;

  const list = byId('step-list');
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
  list.replaceChildren();
  byId('steps-counter').textContent = steps.length
    ? `${steps.length} paso${steps.length === 1 ? '' : 's'} · últimos 60`
    : 'Sin actividad';

  if (!steps.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-activity';
    empty.textContent = 'Los pasos del agente aparecerán aquí en cuanto empiece a navegar.';
    list.append(empty);
    return;
  }
  for (const step of steps) {
    const status = ['ok', 'error', 'info'].includes(step.status) ? step.status : 'info';
    const item = document.createElement('li');
    item.className = 'step-item ' + status;

    const dot = document.createElement('span');
    dot.className = 'step-dot';
    dot.setAttribute('aria-hidden', 'true');
    dot.textContent = status === 'ok' ? '✓' : status === 'error' ? '!' : 'i';

    const body = document.createElement('div');
    body.className = 'step-body';
    const top = document.createElement('div');
    top.className = 'step-top';
    const actor = document.createElement('strong');
    actor.className = 'step-actor';
    actor.textContent = step.actor || 'Agente';
    const action = document.createElement('span');
    action.className = 'step-action';
    action.textContent = step.action || 'acción';
    const time = document.createElement('time');
    time.className = 'step-time';
    time.textContent = clock(step.time);
    time.title = fullDate(step.time);
    time.dateTime = step.time ? new Date(Number(step.time)).toISOString() : '';
    top.append(actor, action, time);
    const summary = document.createElement('p');
    summary.className = 'step-summary';
    summary.textContent = step.summary || '';
    body.append(top, summary);

    const badge = document.createElement('span');
    badge.className = 'step-status ' + status;
    badge.textContent = status;

    item.append(dot, body, badge);
    list.append(item);
  }
  if (nearBottom) list.scrollTop = list.scrollHeight;
}

function renderDownloads(state) {
  const downloads = Array.isArray(state.downloads) ? state.downloads : [];
  const key = downloads.map(item => `${item.id || item.name}|${item.time || 0}|${item.size || 0}`).join('~');
  if (key === view.downloadsKey) return;
  view.downloadsKey = key;

  const block = byId('downloads-block');
  block.hidden = downloads.length === 0;
  byId('downloads-counter').textContent = downloads.length
    ? `${downloads.length} archivo${downloads.length === 1 ? '' : 's'}`
    : '';
  const list = byId('download-list');
  list.replaceChildren();
  for (const download of downloads.slice(-8).reverse()) {
    const item = document.createElement('li');
    item.className = 'download-item';
    const name = document.createElement('b');
    name.textContent = download.name || 'archivo';
    name.title = download.name || '';
    const size = document.createElement('small');
    size.textContent = formatBytes(download.size);
    const time = document.createElement('small');
    time.textContent = download.time ? clock(download.time) : '';
    item.append(name, size, time);
    list.append(item);
  }
}

function renderHandoff(state) {
  if (!state) return;
  const banner = byId('handoff-banner');
  const agentMessages = (state.messages || []).filter(message => message.role === 'agent');
  const last = agentMessages[agentMessages.length - 1];
  const asksForHelp = Boolean(last) && (last.kind === 'handoff' || HANDOFF_PATTERN.test(last.text || ''));
  const relevant = Boolean(last) &&
    asksForHelp &&
    last.id !== view.handoffDismissed &&
    Boolean(state.activeTaskId);
  banner.hidden = !relevant;
  if (relevant) {
    byId('handoff-text').textContent = last.text;
    byId('handoff-take').textContent = 'Tomar control';
  }
}

/* ------------------------------------------------------------------ */
/* Ajustes y sesión                                                    */
/* ------------------------------------------------------------------ */

function providerLabel(provider = {}) {
  return provider.name || 'DeepSeek';
}

const llmPresets = {
  deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  arena: { baseUrl: 'https://api.arena.ai/v1', model: 'coding-router-preview' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4.1-mini' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.1-8b-instant' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.2:3b' },
  custom: { baseUrl: '', model: '' }
};

function syncSettings() {
  if (settingsModal.hidden || !view.state) return;
  const state = view.state;
  const provider = state.provider || {};
  const configured = Boolean(state.configured);
  settingsStatus.textContent = configured
    ? `IA lista · ${providerLabel(provider)} · ${provider.model || 'deepseek-chat'} · clave configurada`
    : 'Falta solo la clave API. Pégala abajo y pulsa «Guardar y probar conexión»; el resto ya está configurado.';
  settingsStatus.classList.toggle('off', !configured);

  if (!view.settingsDirty) {
    byId('llm-provider').value = provider.id || 'deepseek';
    byId('api-key-label').textContent = provider.id === 'ollama' ? 'Clave API (no necesaria para Ollama)' : 'Clave API de ' + providerLabel(provider);
    if (document.activeElement !== byId('base-url')) byId('base-url').value = provider.baseUrl || 'https://api.deepseek.com';
    if (document.activeElement !== byId('model-input')) byId('model-input').value = provider.model || 'deepseek-chat';
    byId('headless-input').checked = Boolean(state.headless);
    byId('allow-passwords-input').checked = Boolean(state.allowPasswords);
    if (document.activeElement !== byId('api-key')) byId('api-key').value = '';
  }
  tokenInput.value = state.apiToken || '';

  const limits = state.limits || {};
  const parts = [
    'Versión ' + (state.version || '—'),
    state.realBrowsing !== false ? 'Navegador real' : 'Demo aislada',
    state.headless ? 'Headless' : 'Con ventana',
    state.mode === 'manual' ? 'Modo manual' : 'Modo agente'
  ];
  if (limits.maxSteps) parts.push('Máx. ' + limits.maxSteps + ' pasos');
  if (limits.navTimeout) parts.push('Nav ' + Math.round(Number(limits.navTimeout) / 1000) + 's');
  byId('settings-meta').textContent = parts.join(' · ') + ' · Proveedor: ' + (provider.baseUrl || 'https://api.deepseek.com');
}

function openSettings(open) {
  if (open && !settingsModal.hidden) {
    syncSettings();
    return;
  }
  if (open) {
    view.lastFocus = document.activeElement;
    view.settingsDirty = false;
    restartNote.hidden = true;
    verifyResult.hidden = true;
    verifyResult.className = 'verify-result';
    verifyResult.textContent = '';
    settingsModal.hidden = false;
    syncSettings();
    setTimeout(() => byId('api-key').focus(), 0);
  } else {
    settingsModal.hidden = true;
    if (view.lastFocus && typeof view.lastFocus.focus === 'function') view.lastFocus.focus();
  }
}

function showLogin() {
  if (!loginModal.hidden) return;
  loginModal.hidden = false;
  loginError.hidden = true;
  setTimeout(() => byId('login-password').focus(), 0);
}

function hideLogin() {
  loginModal.hidden = true;
  loginError.hidden = true;
}

function trapFocus(event, modal) {
  if (event.key !== 'Tab') return;
  const focusables = [...modal.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')]
    .filter(element => !element.disabled && !element.hidden && element.getClientRects().length > 0);
  if (!focusables.length) return;
  if (!modal.contains(document.activeElement)) {
    event.preventDefault();
    focusables[0].focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/* ------------------------------------------------------------------ */
/* Acciones del navegador                                              */
/* ------------------------------------------------------------------ */

function applyBrowserStart(result) {
  if (!view.state) return;
  view.state.browserReady = true;
  if (typeof result?.url === 'string') view.state.url = result.url;
  if (typeof result?.title === 'string') view.state.title = result.title;
  if (Array.isArray(result?.tabs)) view.state.tabs = result.tabs;
  renderBrowser(view.state);
  renderTabs(view.state);
}

async function navigate(raw) {
  const target = String(raw || '').trim();
  if (!target) return;
  if (!view.state?.browserReady) await ensureBrowserStarted();
  const result = await api('/api/browser/navigate', { url: target });
  if (view.state) {
    if (typeof result.url === 'string') view.state.url = result.url;
    if (typeof result.title === 'string') view.state.title = result.title;
    if (Array.isArray(result.tabs)) view.state.tabs = result.tabs;
    renderBrowser(view.state);
    renderTabs(view.state);
  }
  if (result.fallback) {
    toast(result.message || 'No se pudo abrir la dirección; se buscó en la web.', 'info', 6500);
  } else {
    toast('Navegando a ' + hostOf(result.url || target) + '…', 'info', 2600);
  }
  addressInput.blur();
  focusStage();
}

async function tabOperation(payload) {
  try {
    return await api('/api/browser/tab', payload);
  } catch (error) {
    if (error.status === 409) {
      toast('El agente tiene el control. Pulsa «Tomar control» para gestionar las pestañas.', 'error', 5200);
      return null;
    }
    throw error;
  }
}

function applyTabs(result) {
  if (!view.state || !result) return;
  if (Array.isArray(result.tabs)) view.state.tabs = result.tabs;
  if (typeof result.url === 'string') view.state.url = result.url;
  if (typeof result.title === 'string') view.state.title = result.title;
  renderTabs(view.state);
  renderBrowser(view.state);
}

async function toggleControl() {
  if (!view.state || view.controlBusy) return;
  view.controlBusy = true;
  try {
    if (view.state.mode === 'manual') {
      await api('/api/control', { mode: 'agent' });
      view.state.mode = 'agent';
      renderHeader(view.state);
      renderBrowser(view.state);
      renderHandoff(view.state);
      toast('Control devuelto al agente.', 'success', 2600);
      return;
    }
    if (!view.state.browserReady) {
      const started = await api('/api/browser/start', {});
      applyBrowserStart(started);
    }
    await api('/api/control', { mode: 'manual' });
    view.state.mode = 'manual';
    renderHeader(view.state);
    renderBrowser(view.state);
    renderHandoff(view.state);
    toast('Control manual activado. Mueve el ratón: verás el cursor sobre la pantalla; haz clic, arrastra o escribe.', 'success', 5200);
    focusStage();
  } finally {
    view.controlBusy = false;
  }
}

function stagePoint(event) {
  const pixelWidth = Number(view.frame?.width) || 1280;
  const pixelHeight = Number(view.frame?.height) || 800;
  const rect = stage.getBoundingClientRect();
  const scale = Math.min(rect.width / pixelWidth, rect.height / pixelHeight);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const width = pixelWidth * scale;
  const height = pixelHeight * scale;
  const left = rect.left + (rect.width - width) / 2;
  const top = rect.top + (rect.height - height) / 2;
  const x = (event.clientX - left) / scale;
  const y = (event.clientY - top) / scale;
  if (x < 0 || y < 0 || x >= pixelWidth || y >= pixelHeight) return null;
  return { x: Math.round(x), y: Math.round(y) };
}

function canUseKeyboard() {
  return view.state?.mode === 'manual' && Boolean(view.state?.browserReady);
}

function normalizeKey(key) {
  if (key === ' ') return 'Space';
  return key;
}

const REMOTE_KEY_PATTERN = /^(?:(?:Control|Shift|Alt|Meta)\+)*(?:[A-Za-z0-9]|Enter|Tab|Escape|Backspace|Delete|Space|Insert|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|F(?:[1-9]|1[0-2]))$/;

function isSendableKey(key) {
  if (typeof key !== 'string' || !key) return false;
  return REMOTE_KEY_PATTERN.test(key);
}

/* ------------------------------------------------------------------ */
/* Control manual: cursor, clics y teclado con baja latencia            */
/* ------------------------------------------------------------------ */

function placeCursor(clientX, clientY) {
  const rect = stage.getBoundingClientRect();
  remoteCursor.style.left = Math.round(clientX - rect.left) + 'px';
  remoteCursor.style.top = Math.round(clientY - rect.top) + 'px';
  remoteCursor.hidden = false;
}

function hideCursor() {
  remoteCursor.hidden = true;
}

function clickRipple(clientX, clientY) {
  const rect = stage.getBoundingClientRect();
  const ripple = document.createElement('span');
  ripple.className = 'click-ripple';
  ripple.style.left = Math.round(clientX - rect.left) + 'px';
  ripple.style.top = Math.round(clientY - rect.top) + 'px';
  clickLayer.append(ripple);
  setTimeout(() => ripple.remove(), 520);
}

async function pumpMoves() {
  if (view.moveBusy) return;
  view.moveBusy = true;
  try {
    while (view.pendingMove) {
      const point = view.pendingMove;
      view.pendingMove = null;
      try {
        await api('/api/browser/command', { kind: 'move', x: point.x, y: point.y });
      } catch { /* el movimiento se descarta si el modo cambió */ }
    }
  } finally {
    view.moveBusy = false;
  }
}

function sendMouseMove(point) {
  view.pendingMove = point;
  pumpMoves();
}

function flushTyping() {
  if (view.typingTimer) {
    clearTimeout(view.typingTimer);
    view.typingTimer = 0;
  }
  const text = view.typingBuffer;
  view.typingBuffer = '';
  if (!text) return;
  safe(() => api('/api/browser/command', { kind: 'type', text }));
}

function queueTyping(text) {
  view.typingBuffer += text;
  if (view.typingBuffer.length >= 1200) {
    flushTyping();
    return;
  }
  clearTimeout(view.typingTimer);
  view.typingTimer = setTimeout(flushTyping, 28);
}

function sendKey(key) {
  flushTyping();
  if (!isSendableKey(key)) return;
  safe(() => api('/api/browser/command', { kind: 'press', key }));
}

async function createTask(payload, successText) {
  const result = await api('/api/tasks', payload);
  if (result?.task && view.state) {
    view.state.tasks = mergeById(view.state.tasks, result.task, 30);
    renderTasks(view.state);
    renderChatProgress(view.state);
  }
  toast(successText || 'Tarea añadida a la cola.', 'success', 3200);
  return result?.task || null;
}

/* ------------------------------------------------------------------ */
/* Eventos de interfaz                                                 */
/* ------------------------------------------------------------------ */

// Barra de dirección
byId('address-form').addEventListener('submit', event => {
  event.preventDefault();
  const raw = addressInput.value.trim();
  if (!raw) return;
  safe(() => navigate(raw));
});

// Página de inicio y pantalla ampliada
byId('home-button').addEventListener('click', () => safe(async () => {
  const home = view.state?.startUrl || (window.location.origin + '/inicio');
  await navigate(home);
}));

function setFocusMode(enabled) {
  document.body.classList.toggle('focus-mode', enabled);
  const button = byId('expand-button');
  button.setAttribute('aria-pressed', String(enabled));
  button.innerHTML = enabled ? '⤡ <span>Reducir</span>' : '⛶ <span>Ampliar</span>';
  button.title = enabled ? 'Reducir la pantalla del navegador (Esc)' : 'Ampliar la pantalla del navegador';
  button.setAttribute('aria-label', enabled ? 'Reducir la pantalla del navegador' : 'Ampliar la pantalla del navegador');
  if (enabled) focusStage();
}

byId('expand-button').addEventListener('click', () => setFocusMode(!document.body.classList.contains('focus-mode')));
addressInput.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    addressInput.value = view.state?.url || '';
    addressInput.blur();
  }
});

// Atrás / adelante / recargar
for (const [id, kind] of [['back-button', 'back'], ['forward-button', 'forward'], ['reload-button', 'reload']]) {
  byId(id).addEventListener('click', () => safe(async () => {
    if (!view.state?.browserReady) {
      const started = await api('/api/browser/start', {});
      applyBrowserStart(started);
      toast('Navegador abierto. Repite la acción para navegar.', 'info', 3200);
      return;
    }
    await api('/api/browser/command', { kind });
    if (kind === 'reload') toast('Página recargada.', 'success', 1800);
  }));
}

// Pestañas
byId('new-tab').addEventListener('click', () => safe(async () => {
  const result = await tabOperation({ op: 'new' });
  applyTabs(result);
}));

// Control manual / agente
controlButton.addEventListener('click', () => safe(toggleControl));

// Banner de traspaso manual
byId('handoff-take').addEventListener('click', () => safe(async () => {
  if (view.state?.mode !== 'manual') {
    await toggleControl();
  } else {
    focusStage();
    toast('Ya tienes el control manual.', 'info', 2400);
  }
}));
byId('handoff-dismiss').addEventListener('click', () => {
  const agentMessages = (view.state?.messages || []).filter(message => message.role === 'agent');
  const last = agentMessages[agentMessages.length - 1];
  if (last) view.handoffDismissed = last.id;
  renderHandoff(view.state);
});
byId('handoff-cancel').addEventListener('click', () => safe(async () => {
  const id = view.state?.activeTaskId;
  if (!id) return;
  await api('/api/tasks/cancel', { id });
  const agentMessages = (view.state?.messages || []).filter(message => message.role === 'agent');
  const last = agentMessages[agentMessages.length - 1];
  if (last) view.handoffDismissed = last.id;
  renderHandoff(view.state);
  toast('Tarea cancelada. El agente queda libre para una nueva orden.', 'info', 3600);
}));
byId('cancel-all').addEventListener('click', () => safe(async () => {
  const result = await api('/api/tasks/cancel-all', {});
  toast(result.cancelled ? 'Se cancelaron ' + result.cancelled + ' tareas pendientes.' : 'No había tareas pendientes.', 'info', 3600);
}));

// Abrir navegador
byId('open-browser').addEventListener('click', () => safe(async () => {
  const result = await api('/api/browser/start', {});
  applyBrowserStart(result);
  toast('Navegador abierto. La pantalla en vivo aparecerá en un momento.', 'success', 3600);
  focusStage();
}));

// Un toque ejecuta un clic; un gesto desplaza sin activar el control debajo.
let touch = null;
stage.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'touch' || !event.isPrimary || !canUseKeyboard()) return;
  const point = stagePoint(event);
  if (!point) return;
  touch = { id: event.pointerId, point, x: event.clientX, y: event.clientY };
  stage.setPointerCapture(event.pointerId);
});
stage.addEventListener('pointerup', event => {
  if (touch?.id !== event.pointerId) return;
  const start = touch;
  touch = null;
  if (!canUseKeyboard()) return;
  const dx = start.x - event.clientX;
  const dy = start.y - event.clientY;
  safe(async () => {
    if (Math.hypot(dx, dy) < 8) {
      await api('/api/browser/command', { kind: 'click', ...start.point });
    } else {
      await api('/api/browser/command', { kind: 'move', ...start.point });
      if (canUseKeyboard()) await api('/api/browser/command', {
        kind: 'scroll', deltaX: Math.round(dx * 2), deltaY: Math.round(dy * 2)
      });
    }
  });
});
stage.addEventListener('pointercancel', () => { touch = null; });
byId('rail-chat').addEventListener('click', () => setMobileView('chat'));
byId('mobile-keyboard').addEventListener('submit', event => {
  event.preventDefault();
  const input = byId('mobile-keyboard-input');
  if (!canUseKeyboard() || !input.value) return;
  const text = input.value;
  safe(async () => {
    await api('/api/browser/command', { kind: 'type', text });
    if (input.value === text) input.value = '';
    input.blur();
  });
});

// Interacción sobre la pantalla (solo modo manual)
// Se usan eventos de puntero con mouse down/up para permitir clics, arrastrar y seleccionar texto.
stage.addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch') return;
  if (!canUseKeyboard()) {
    toast('Pulsa «Tomar control» para hacer clic o escribir dentro de la página.', 'info', 4600);
    return;
  }
  const point = stagePoint(event);
  if (!point) return;
  event.preventDefault();
  try { stage.focus({ preventScroll: true }); } catch { stage.focus(); }
  placeCursor(event.clientX, event.clientY);
  clickRipple(event.clientX, event.clientY);
  const button = event.button === 2 ? 'right' : event.button === 1 ? 'middle' : 'left';
  view.pointerDown = { x: point.x, y: point.y, button };
  safe(() => api('/api/browser/command', { kind: 'down', x: point.x, y: point.y, button }));
});

stage.addEventListener('pointermove', event => {
  if (event.pointerType === 'touch' || !canUseKeyboard()) return;
  const point = stagePoint(event);
  if (!point) {
    hideCursor();
    return;
  }
  placeCursor(event.clientX, event.clientY);
  sendMouseMove(point);
});

stage.addEventListener('pointerenter', event => {
  if (canUseKeyboard() && stagePoint(event)) placeCursor(event.clientX, event.clientY);
});

stage.addEventListener('pointerleave', () => {
  if (!view.pointerDown) hideCursor();
});

window.addEventListener('pointerup', event => {
  if (!view.pointerDown) return;
  const down = view.pointerDown;
  view.pointerDown = null;
  if (!canUseKeyboard()) return;
  const point = stagePoint(event) || { x: down.x, y: down.y };
  const button = event.button === 2 ? 'right' : event.button === 1 ? 'middle' : 'left';
  safe(() => api('/api/browser/command', { kind: 'up', x: point.x, y: point.y, button }));
});

window.addEventListener('pointercancel', () => {
  if (!view.pointerDown) return;
  const down = view.pointerDown;
  view.pointerDown = null;
  if (canUseKeyboard()) safe(() => api('/api/browser/command', { kind: 'up', x: down.x, y: down.y, button: down.button }));
});

stage.addEventListener('contextmenu', event => {
  if (canUseKeyboard()) event.preventDefault();
});

stage.addEventListener('keydown', event => {
  if (!canUseKeyboard()) return;
  if (event.metaKey) return;
  if (event.key === 'F5') {
    event.preventDefault();
    event.stopPropagation();
    flushTyping();
    safe(() => api('/api/browser/command', { kind: 'reload' }));
    return;
  }
  if (event.ctrlKey || event.altKey || (event.shiftKey && event.key.length > 1)) {
    event.preventDefault();
    event.stopPropagation();
    const parts = [];
    if (event.ctrlKey) parts.push('Control');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    parts.push(normalizeKey(event.key));
    sendKey(parts.join('+'));
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.key.length === 1) queueTyping(event.key);
  else sendKey(normalizeKey(event.key));
});

stage.addEventListener('paste', event => {
  if (!canUseKeyboard()) return;
  const text = event.clipboardData?.getData('text');
  if (!text) return;
  event.preventDefault();
  flushTyping();
  safe(() => api('/api/browser/command', { kind: 'type', text }));
});

stage.addEventListener('wheel', event => {
  if (!canUseKeyboard()) return;
  event.preventDefault();
  if (Date.now() - view.lastWheel < 45) return;
  view.lastWheel = Date.now();
  safe(() => api('/api/browser/command', {
    kind: 'scroll',
    deltaX: event.deltaX,
    deltaY: event.deltaY
  }));
}, { passive: false });

// Herramientas manuales
byId('paste-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = byId('paste-text');
  const text = input.value;
  if (!text) return;
  safe(async () => {
    await api('/api/browser/command', { kind: 'type', text });
    input.value = '';
    focusStage();
  });
});

byId('file-input').addEventListener('change', event => {
  const file = event.target.files?.[0];
  if (!file) return;
  safe(async () => {
    const response = await fetch('/api/browser/upload', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name)
      },
      body: file
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || 'No se pudo subir el archivo.');
      error.status = response.status;
      throw error;
    }
    toast('Archivo seleccionado en el formulario: ' + result.name, 'success', 3600);
    event.target.value = '';
  });
});

// Tareas desde el chat
byId('chat-form').addEventListener('submit', event => {
  event.preventDefault();
  let text = chatInput.value.trim();
  if (!text) {
    chatInput.focus();
    return;
  }
  const secret = findSecretToken(text);
  if (secret) {
    const proceed = window.confirm('⚠️ Tu mensaje parece incluir una contraseña o clave.\n\nPor seguridad NO la enviaré al modelo ni la guardaré. Se enviará oculta y deberás escribirla manualmente en el navegador con «Tomar control».\n\n¿Continuar?');
    if (!proceed) {
      chatInput.focus();
      return;
    }
    text = text.split(secret).join('[CONTRASEÑA OCULTA]');
    chatInput.value = text;
  }
  const hostedChat = Boolean(view.state?.hostedReadOnly && !view.state?.configured);
  if (!view.state?.configured && !hostedChat) {
    openSettings(true);
    toast('Solo falta tu clave API: pégala en Ajustes y pulsa «Guardar y probar conexión». La navegación y la demo ya funcionan sin clave.', 'info', 6500);
    return;
  }
  const send = byId('chat-form').querySelector('button[type=submit]');
  if (send.disabled) return;
  send.disabled = true;
  safe(async () => {
    try {
      await createTask({ text, assistant: !hostedChat, hostedChat }, 'Mensaje enviado.');
      if (chatInput.value.trim() === text) chatInput.value = '';
      if (compactLayout.matches) chatInput.blur();
    } catch (error) {
      if (!hostedChat) maybeOpenSettings(error);
      throw error;
    } finally {
      send.disabled = false;
    }
  });
});
byId('chat-configure').addEventListener('click', () => openSettings(true));
chatInput.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    byId('chat-form').requestSubmit();
  }
});

// Pruebas rápidas
byId('real-test-button').addEventListener('click', () => safe(async () => {
  const host = view.state?.allowedWebHosts?.[0];
  await navigate(host ? 'https://' + host + '/' : 'https://example.com');
  if (compactLayout.matches) setMobileView('browser');
  toast('Navegación real abierta.', 'success', 3600);
}));

byId('demo-button').addEventListener('click', () => safe(async () => {
  try {
    await createTask({
      text: 'Completa el formulario demo y verifica que la solicitud se guardó.',
      demo: true
    }, 'Tarea de formulario demo en cola.');
  } catch (error) {
    throw error;
  }
}));

byId('demo-ai-button').addEventListener('click', () => safe(async () => {
  if (!view.state?.configured) {
    openSettings(true);
    toast('Solo falta tu clave API: pégala en Ajustes y el asistente podrá conversar y navegar.', 'info', 5200);
    return;
  }
  try {
    await createTask({
      text: 'Abre example.com y dime el título y el texto principal',
      assistant: true
    }, 'Tarea enviada al asistente.');
  } catch (error) {
    maybeOpenSettings(error);
    throw error;
  }
}));

// Configuración
for (const id of ['settings-button', 'rail-settings', 'chat-settings']) {
  byId(id).addEventListener('click', () => openSettings(true));
}
byId('settings-close').addEventListener('click', () => openSettings(false));
settingsModal.addEventListener('click', event => {
  if (event.target === settingsModal) openSettings(false);
});
for (const id of ['api-key', 'base-url', 'model-input']) {
  byId(id).addEventListener('input', () => { view.settingsDirty = true; });
}
byId('llm-provider').addEventListener('change', () => {
  const id = byId('llm-provider').value;
  const profile = view.state?.provider?.profiles?.[id] || llmPresets[id];
  byId('base-url').value = profile?.baseUrl || '';
  byId('model-input').value = profile?.model || '';
  byId('api-key').value = '';
  byId('api-key-label').textContent = id === 'ollama' ? 'Clave API (no necesaria para Ollama)' : 'Clave API de ' + byId('llm-provider').selectedOptions[0].textContent;
  settingsStatus.textContent = profile?.configured ? 'Clave guardada para este proveedor.' : 'Pega la clave de este proveedor y guarda la conexión.';
  view.settingsDirty = true;
});
byId('headless-input').addEventListener('change', () => { view.settingsDirty = true; });
byId('allow-passwords-input').addEventListener('change', () => { view.settingsDirty = true; });

byId('settings-form').addEventListener('submit', event => {
  event.preventDefault();
  safe(async () => {    const payload = { llmProvider: byId('llm-provider').value, headless: byId('headless-input').checked, allowPasswords: byId('allow-passwords-input').checked };
    const key = byId('api-key').value.trim();
    if (key) payload.llmApiKey = key;
    const baseUrl = byId('base-url').value.trim();
    if (baseUrl) payload.llmBaseUrl = baseUrl;
    const model = byId('model-input').value.trim();
    if (model) payload.llmModel = model;

    verifyResult.hidden = true;
    verifyResult.className = 'verify-result';
    verifyResult.textContent = '';
    const saveButton = byId('save-key');
    saveButton.disabled = true;
    saveButton.textContent = 'Guardando…';
    try {
      const result = await api('/api/settings', payload);
      byId('api-key').value = '';
      view.settingsDirty = false;
      if (view.state) {
        view.state.configured = Boolean(result.configured);
        if (typeof result.headless === 'boolean') view.state.headless = result.headless;
        if (typeof result.allowPasswords === 'boolean') view.state.allowPasswords = result.allowPasswords;
        view.state.provider = {
          ...(view.state.provider || {}),
          name: result.name || view.state.provider?.name,
          id: result.id || view.state.provider?.id,
          model: result.model || view.state.provider?.model,
          baseUrl: result.baseUrl || view.state.provider?.baseUrl,
          profiles: result.profiles || view.state.provider?.profiles
        };
      }
      restartNote.hidden = !result.restartRequired;
      syncSettings();
      render();
      if (!result.configured) {
        verifyResult.hidden = false;
        verifyResult.classList.add('error');
        verifyResult.textContent = 'Pega tu clave API para activar el agente.';
        return;
      }
      saveButton.textContent = 'Probando conexión…';
      try {
        const check = await api('/api/settings/verify', {});
        verifyResult.hidden = false;
        verifyResult.classList.remove('error');
        verifyResult.textContent = 'Conexión verificada · ' + (check.model || result.model || 'modelo') + ' · ' + check.latencyMs + ' ms. El agente ya está listo.';
        toast('IA lista y verificada. Ya puedes pedirle tareas al agente.', 'success', 4800);
        setTimeout(() => {
          openSettings(false);
          chatInput.focus();
        }, 1100);
      } catch (error) {
        verifyResult.hidden = false;
        verifyResult.classList.add('error');
        verifyResult.textContent = error.message + ' La clave quedó guardada; corrige y vuelve a probar.';
        toast(error.message, 'error', 6500);
      }
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = 'Guardar y probar conexión';
    }
  });
});

byId('clear-key').addEventListener('click', () => safe(async () => {  const result = await api('/api/settings', { clearKey: true });
  byId('api-key').value = '';
  view.settingsDirty = false;
  verifyResult.hidden = true;
  verifyResult.className = 'verify-result';
  if (view.state) view.state.configured = Boolean(result.configured);
  syncSettings();
  render();
  toast('Clave quitada del servidor.', 'success', 3200);
}));

byId('clear-history').addEventListener('click', () => safe(async () => {
  const confirmed = window.confirm('¿Borrar todo el historial de chat y tareas? Esta acción no se puede deshacer.');
  if (!confirmed) return;
  await api('/api/history/clear', {});
  openSettings(false);
  toast('Historial de chat y tareas borrado.', 'success', 3200);
}));

byId('copy-token').addEventListener('click', () => safe(async () => {  const token = view.state?.apiToken || tokenInput.value;
  if (!token) throw new Error('El servidor aún no expone un token API.');
  try {
    await navigator.clipboard.writeText(token);
  } catch {
    tokenInput.focus();
    tokenInput.select();
    const copied = document.execCommand('copy');
    if (!copied) throw new Error('No se pudo copiar el token al portapapeles.');
  }
  toast('Token copiado al portapapeles.', 'success', 3000);
}));

byId('rotate-token').addEventListener('click', () => safe(async () => {
  const result = await api('/api/settings/rotate-token', {});
  if (view.state) view.state.apiToken = result.apiToken;
  tokenInput.value = result.apiToken || '';
  toast('Token rotado. El anterior ya no es válido.', 'success', 4200);
}));

// Login
byId('login-form').addEventListener('submit', event => {
  event.preventDefault();
  const password = byId('login-password').value;
  if (!password) return;
  safe(async () => {
    loginError.hidden = true;
    try {
      await api('/api/login', { password });
    } catch (error) {
      if (error.status === 401 || error.status === 429) {
        loginError.textContent = error.message || 'Contraseña incorrecta.';
        loginError.hidden = false;
        byId('login-password').select();
        return;
      }
      throw error;
    }
    byId('login-password').value = '';
    hideLogin();
    await connect();
    toast('Sesión iniciada.', 'success', 3000);
  });
});

// Navegación del rail
const railTargets = {
  'rail-browser': 'browser-card',
  'rail-steps': 'steps-card',
  'rail-activity': 'activity-card'
};
for (const [buttonId, targetId] of Object.entries(railTargets)) {
  byId(buttonId).addEventListener('click', () => {
    for (const button of document.querySelectorAll('.rail-button')) {
      button.classList.toggle('active', button.id === buttonId);
    }
    byId(targetId).scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (buttonId === 'rail-browser') focusStage();
  });
}

// Teclado global: Escape cierra ajustes, sale de pantalla ampliada y atrapa el foco en modales
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.body.classList.contains('focus-mode')) {
    setFocusMode(false);
    return;
  }
  if (event.key === 'Escape' && !settingsModal.hidden) {
    openSettings(false);
    return;
  }
  for (const modal of [settingsModal, loginModal]) {
    if (!modal.hidden) trapFocus(event, modal);
  }
});

// Reconexión por red/visibilidad
window.addEventListener('online', () => connect());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !view.connected) connect();
});

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

setConnected(false);
connect();

