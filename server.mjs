import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig, ensureApiToken, rotateApiToken, providerInfo, VERSION } from './config.mjs';
import { PROVIDERS, providerId } from './providers.mjs';
import { BrowserController, BrowserError, normalizeUrl } from './browser.mjs';
import { createLLM, LLMError } from './llm.mjs';
import { BrowserAgent, AgentError } from './agent.mjs';
import { Assistant, buildConversation, summarizePage } from './assistant.mjs';
import { compactMemory, memoryForPrompt, looksLikeFollowUp, resumePausedTask, recoverMemoryFromTasks } from './memory.mjs';
import { normalizeAction, ActionError } from './actions.mjs';
import { demoFields, demoValues, demoControls, demoEvidence, validatePlan } from './planner-lab.mjs';

const config = loadConfig();
ensureApiToken(config);
const sessionToken = crypto.randomBytes(32).toString('hex');
// Una sola cuenta por instancia. No se confía en cabeceras de IP enviadas por el cliente.
const LOGIN_MAX_FAILURES = 6;
const LOGIN_WINDOW_MS = 30_000;
let loginFailures = 0;
let loginWindowEndsAt = 0;

const publicDir = config.publicDir;
const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));

// ---------------------------------------------------------------- estado

function loadStoredState() {
  try {
    const raw = JSON.parse(fs.readFileSync(config.stateFile, 'utf8'));
    const tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
    return {
      messages: Array.isArray(raw.messages) ? raw.messages.slice(-80) : [],
      tasks: tasks.map(task => task.status === 'running' ? { ...task, status: 'interrupted' } : task).slice(-30),
      memory: raw.memory && typeof raw.memory === 'object'
        ? { ...raw.memory, status: tasks.some(task => task.id === raw.memory.taskId && task.status === 'running') ? 'interrupted' : raw.memory.status }
        : null
    };
  } catch {
    return { messages: [], tasks: [], memory: null };
  }
}

const stored = loadStoredState();
const state = {
  mode: 'agent',
  messages: stored.messages,
  tasks: stored.tasks,
  memory: stored.memory || recoverMemoryFromTasks(stored.tasks),
  steps: [],
  activeTaskId: null
};

let browserReady = false;
let frame = null;
const clients = new Map();
let activeTask = null;
let activeAbort = null;
let activeBrowserInput = null;
let workerBusy = false;
let persistTimer = null;
let persistChain = Promise.resolve();
let emitScheduled = false;
let closed = false;

const llm = createLLM({
  apiKey: config.llm.apiKey,
  baseUrl: config.llm.baseUrl,
  model: config.llm.model
});

const browser = new BrowserController({
  config,
  onChange: () => { browserReady = Boolean(browser.ready); changed(); }
});

const control = {
  getMode: () => state.mode,
  setMode(mode) {
    if (!['agent', 'manual'].includes(mode)) throw new Error('Modo inválido.');
    if (state.mode === mode) return;
    state.mode = mode;
    changed();
  },
  async waitForAgent(signal) {
    const started = Date.now();
    while (state.mode === 'manual') {
      if (signal?.aborted) throw new AgentError('Tarea cancelada.', 'cancelled');
      if (Date.now() - started > config.limits.manualWaitMs) {
        throw new AgentError('La tarea quedó pausada esperando control manual demasiado tiempo. Puedes cancelarla o volver a pedirla.', 'manual_timeout');
      }
      await sleep(180);
    }
    if (signal?.aborted) throw new AgentError('Tarea cancelada.', 'cancelled');
  }
};

// ---------------------------------------------------------------- eventos / persistencia

function sendEvent(response, name, value) {
  response.write('event: ' + name + '\ndata: ' + JSON.stringify(value) + '\n\n');
}

function emit(name, value) {
  for (const client of clients.keys()) {
    try {
      sendEvent(client, name, value);
    } catch {
      clients.delete(client);
    }
  }
}

function broadcastState() {
  for (const [client, includeToken] of clients) {
    try {
      sendEvent(client, 'state', publicState({ includeToken }));
    } catch {
      clients.delete(client);
    }
  }
}

function changed() {
  if (emitScheduled || closed) return;
  emitScheduled = true;
  setImmediate(() => {
    emitScheduled = false;
    broadcastState();
  });
  persistSoon();
}

function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const payload = JSON.stringify({ messages: state.messages.slice(-80), tasks: state.tasks.slice(-30), memory: state.memory }, null, 2);
    persistChain = persistChain.then(async () => {
      await fs.promises.mkdir(config.dataDir, { recursive: true });
      await fs.promises.writeFile(config.stateFile + '.tmp', payload);
      await fs.promises.rename(config.stateFile + '.tmp', config.stateFile);
    }).catch(error => console.error('No se pudo guardar el estado:', error.message));
  }, 150);
}

function publicTask(task) {
  if (!task) return null;
  const copy = { ...task };
  delete copy.cancelled;
  return copy;
}

function publicState({ includeToken = false } = {}) {
  const info = browser.state;
  return {
    version: VERSION,
    mode: state.mode,
    browserReady: info.ready,
    url: info.url,
    title: info.title,
    tabs: info.tabs,
    configured: Boolean(llm.configured),
    provider: providerInfo(config),
    headless: config.chrome.headless,
    persistKey: Boolean(config.persistLlmKey),
    allowPasswords: Boolean(config.allowPasswords),
    realBrowsing: config.allowExternal,
    hostedDemo: config.hostedDemo,
    hostedReadOnly: config.hostedReadOnly,
    allowedWebHosts: config.hostedReadOnly ? [...config.allowedHosts] : [],
    startUrl: config.startUrl,
    ...(includeToken && !config.hostedDemo && !config.hostedReadOnly ? { apiToken: config.apiToken } : {}),
    activeTaskId: state.activeTaskId,
    memory: state.memory ? { objective: state.memory.objective, url: state.memory.url, status: state.memory.status, updatedAt: state.memory.updatedAt } : null,
    limits: {
      maxSteps: config.limits.maxSteps,
      actionTimeout: config.limits.actionTimeout,
      navTimeout: config.limits.navTimeout,
      manualWaitMs: config.limits.manualWaitMs
    },
    downloads: browser.downloads.slice(-10),
    messages: state.messages.slice(-80),
    tasks: state.tasks.slice(-30).map(publicTask),
    steps: state.steps.slice(-60)
  };
}

function message(role, text, actor = '', kind = 'info') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const entry = { id: crypto.randomUUID(), role, actor, text: clean.slice(0, 1500), kind, time: Date.now() };
  state.messages.push(entry);
  state.messages = state.messages.slice(-80);
  emit('message', entry);
  changed();
  return entry;
}

function addStep(input) {
  const entry = {
    id: crypto.randomUUID(),
    taskId: state.activeTaskId,
    seq: state.steps.length + 1,
    actor: String(input.actor || 'Sistema'),
    action: String(input.action || '').slice(0, 120),
    summary: String(input.summary || '').slice(0, 600),
    status: ['ok', 'error', 'info'].includes(input.status) ? input.status : 'info',
    time: Date.now()
  };
  state.steps.push(entry);
  state.steps = state.steps.slice(-300);
  if (activeTask) {
    activeTask.steps = (activeTask.steps || 0) + 1;
    emitTask(activeTask);
  }
  emit('step', entry);
  changed();
  return entry;
}

function emitTask(task) {
  emit('task', publicTask(task));
}

// ---------------------------------------------------------------- cola de tareas

function cancelTask(task) {
  if (!task || !['queued', 'running', 'interrupted'].includes(task.status)) return false;
  task.cancelled = true;
  if (task.status === 'queued') task.status = 'cancelled';
  if (task === activeTask) {
    try { activeAbort?.abort(); } catch {}
  }
  emitTask(task);
  changed();
  return true;
}

async function worker() {
  if (workerBusy || closed) return;
  workerBusy = true;
  try {
    while (true) {
      const task = state.tasks.find(item => item.status === 'queued');
      if (!task) break;
      if (task.cancelled) { task.status = 'cancelled'; emitTask(task); continue; }
      activeTask = task;
      state.activeTaskId = task.id;
      activeAbort = new AbortController();
      task.status = 'running';
      task.startedAt = Date.now();
      task.finishedAt = null;
      task.error = null;
      task.result = null;
      task.steps = 0;
      emitTask(task);
      changed();
      if (!task.assistant && !task.hostedChat) message('Sistema', 'Tarea iniciada: ' + task.text, 'Sistema', 'task');
      try {
        if (task.hostedChat) await runHostedChatTask(task, activeAbort.signal);
        else if (task.assistant) await runAssistantTask(task, activeAbort.signal);
        else if (task.demo) await runDemoTask(task, activeAbort.signal);
        else await runAgentTask(task, activeAbort.signal);
        if (task.cancelled) throw new AgentError('Tarea cancelada.', 'cancelled');
        task.status = 'done';
        if (!task.assistant && !task.hostedChat) message('Sistema', 'Tarea completada.', 'Sistema', 'done');
      } catch (error) {
        if (task.cancelled || error.code === 'cancelled' || activeAbort.signal.aborted) {
          task.status = 'cancelled';
          message('Sistema', 'Tarea cancelada.', 'Sistema', 'cancelled');
        } else {
          task.status = 'failed';
          task.error = String(error.message || error).slice(0, 800);
          message('Sistema', 'No pude completar la tarea: ' + task.error, 'Sistema', 'error');
          addStep({ actor: 'Sistema', action: 'error', summary: task.error, status: 'error' });
        }
      } finally {
        task.finishedAt = Date.now();
        if (task.status === 'running') task.status = task.cancelled ? 'cancelled' : 'failed';
        activeTask = null;
        activeAbort = null;
        activeBrowserInput = null;
        state.activeTaskId = null;
        if (state.memory?.taskId === task.id) state.memory.status = task.status;
        if (state.mode === 'manual') {
          state.mode = 'agent';
          message('Sistema', 'Tarea terminada. El control vuelve al agente.', 'Sistema', 'info');
        }
        emitTask(task);
        changed();
        persistSoon();
      }
    }
  } finally {
    workerBusy = false;
    if (state.tasks.some(item => item.status === 'queued') && !closed) queueMicrotask(worker);
  }
}

function enqueueTask({ text, startUrl = null, demo = false, useAI = false, maxSteps = null, assistant = false, hostedChat = false }) {
  const clean = String(text || '').trim().slice(0, 2000);
  if (!clean) throw Object.assign(new Error('Escribe una tarea.'), { status: 400 });
  if (hostedChat) {
    if (!config.hostedReadOnly || demo || useAI || assistant || startUrl) throw Object.assign(new Error('Este modo de chat no está disponible.'), { status: 400 });
    if (state.mode === 'manual') throw Object.assign(new Error('Devuelve el control al agente antes de enviar una tarea.'), { status: 409 });
    const existing = state.tasks.find(task => task.hostedChat && !task.cancelled && task.text === clean && ['queued', 'running'].includes(task.status));
    if (existing) return existing;
    if (state.tasks.filter(task => task.status === 'queued').length >= 10) throw Object.assign(new Error('Hay demasiadas tareas en cola. Espera un momento.'), { status: 409 });
  }
  if (config.hostedDemo && (!demo || useAI || assistant)) throw Object.assign(new Error('Esta instancia solo ejecuta la demo del formulario sin IA.'), { status: 403 });
  if (assistant && activeTask && state.mode === 'manual' && !activeTask.cancelled && activeBrowserInput) {
    state.memory = resumePausedTask(activeTask, activeBrowserInput, clean, state.memory);
    message('user', clean, 'Usuario', 'user');
    message('Sistema', 'Instrucción añadida a la tarea activa. Continúo desde el formulario actual.', 'Sistema', 'resume');
    control.setMode('agent');
    emitTask(activeTask);
    changed();
    return activeTask;
  }
  if (activeTask && state.mode === 'manual' && !activeTask.cancelled) {
    const paused = activeTask;
    cancelTask(paused);
    message('Sistema', 'La tarea anterior estaba pausada esperando control manual; la cancelé para atender tu nuevo mensaje. Pulsa «Devolver al agente» si quieres reanudar una tarea pausada en el futuro.', 'Sistema', 'info');
  }
  if (assistant && activeTask && state.mode === 'agent' && activeBrowserInput && !activeTask.cancelled && looksLikeFollowUp(clean)) {
    cancelTask(activeTask);
    message('Sistema', 'Detuve la acción en curso para incorporar tu corrección. Retomaré desde el último paso guardado.', 'Sistema', 'resume');
  }
  if (demo && useAI && !llm.configured) throw Object.assign(new Error('Configura una clave de API para usar el planificador con IA.'), { status: 400 });
  if (!hostedChat && (!demo || assistant) && !llm.configured) throw Object.assign(new Error('Solo falta la clave API: pégala en Ajustes. La demo local funciona sin clave.'), { status: 400 });
  if (!demo && !assistant && !config.allowExternal) throw Object.assign(new Error('Esta instalación ejecuta solo la demo aislada.'), { status: 400 });
  if (startUrl) normalizeUrl(startUrl, config);
  const requestedSteps = Number(maxSteps);
  const task = {
    id: crypto.randomUUID(),
    text: clean,
    startUrl: startUrl || null,
    demo: Boolean(demo),
    assistant: Boolean(assistant),
    hostedChat: Boolean(hostedChat),
    engine: hostedChat ? 'hosted-chat' : assistant ? 'assistant' : demo ? (useAI ? 'llm' : 'rules') : 'agent',
    maxSteps: Number.isFinite(requestedSteps) && requestedSteps > 0 ? Math.max(1, Math.min(300, requestedSteps)) : null,
    status: 'queued',
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    steps: 0,
    result: null,
    error: null
  };
  state.tasks.push(task);
  state.tasks = state.tasks.slice(-30);
  message('user', clean, 'Usuario', 'user');
  emitTask(task);
  changed();
  persistSoon();
  queueMicrotask(worker);
  return task;
}

async function waitForTask(task, timeoutMs = 600000) {
  const started = Date.now();
  while (['queued', 'running'].includes(task.status)) {
    if (Date.now() - started > timeoutMs) {
      throw Object.assign(new Error('La tarea superó el tiempo de espera de ' + Math.round(timeoutMs / 1000) + 's; sigue en ejecución.'), { status: 504, taskId: task.id });
    }
    await sleep(250);
  }
  return task;
}

// ---------------------------------------------------------------- tarea de agente

async function runAgentTask(task, signal) {
  const agent = new BrowserAgent({
    browser,
    llm,
    config,
    signal,
    control,
    onMessage: item => message('agent', item.text, item.actor || 'Navegador', item.kind || 'info'),
    onStep: entry => addStep(entry),
    onCheckpoint: checkpoint => {
      state.memory = compactMemory({ taskId: task.id, objective: task.text, browserTask: activeBrowserInput?.text || task.text, checkpoint, status: checkpoint.status });
      changed();
    }
  });
  activeBrowserInput = { text: task.text, startUrl: task.startUrl, maxSteps: task.maxSteps || config.limits.maxSteps };
  const result = await agent.run(activeBrowserInput);
  task.result = { success: true, summary: result.summary, evidence: result.evidence || '' };
  message('Sistema', 'Resultado: ' + result.summary + (result.evidence ? ' · Evidencia: ' + result.evidence : ''), 'Sistema', 'done');
  emitTask(task);
}

// ---------------------------------------------------------------- tarea del asistente (charla + acción)

async function runAssistantTask(task, signal) {
  const assistant = new Assistant({ llm, signal });
  let page = null;
  try {
    if (browser.ready) page = summarizePage(await browser.observe({ maxText: 1500, maxElements: 30 }));
  } catch {}
  const history = buildConversation(state.messages, { excludeText: task.text });
  addStep({ actor: 'Asistente', action: 'pensar', summary: 'Analizando el mensaje y decidiendo si responde o navega' });
  const decision = await assistant.decide({
    text: task.text,
    history,
    page,
    memory: memoryForPrompt(state.memory),
    datetime: new Date().toLocaleString('es-CO', { dateStyle: 'full', timeStyle: 'short' })
  });
  task.mode = decision.action;
  emitTask(task);

  if (decision.action === 'reply' || decision.action === 'clarify') {
    message('agent', decision.message, 'Asistente', decision.action === 'clarify' ? 'question' : 'chat');
    addStep({ actor: 'Asistente', action: decision.action, summary: decision.message.slice(0, 400), status: 'ok' });
    task.result = { success: true, summary: decision.message, evidence: '' };
    emitTask(task);
    return;
  }

  message('agent', decision.ack || 'Entendido, lo hago en el navegador.', 'Asistente', 'chat');
  const previousMemory = state.memory;
  const continuing = previousMemory && (decision.continue === true || (decision.continue !== false && looksLikeFollowUp(task.text)));
  const continuation = continuing ? previousMemory : null;
  task.browserTask = decision.task;
  if (continuation) task.continuedFrom = continuation.taskId;
  state.memory = compactMemory({ taskId: task.id, objective: task.text, browserTask: decision.task, checkpoint: continuation || {}, status: 'running' });
  changed();
  const browserAgent = new BrowserAgent({
    browser,
    llm,
    config,
    signal,
    control,
    onMessage: item => message('agent', item.text, item.actor || 'Navegador', item.kind || 'info'),
    onStep: entry => addStep(entry),
    onCheckpoint: checkpoint => {
      state.memory = compactMemory({ taskId: task.id, objective: continuation?.objective || task.text, browserTask: activeBrowserInput?.text || decision.task, checkpoint, status: checkpoint.status });
      changed();
    }
  });
  let result;
  try {
    activeBrowserInput = { text: decision.task, continuation, maxSteps: task.maxSteps || Math.max(config.limits.maxSteps, 90) };
    result = await browserAgent.run(activeBrowserInput);
  } catch (error) {
    message('agent', 'No pude completar la acción: ' + (error.message || 'error desconocido'), 'Asistente', 'error');
    throw error;
  }
  let finalPage = null;
  try {
    finalPage = summarizePage(await browser.observe({ maxText: 1500, maxElements: 30 }));
  } catch {}
  let finalMessage = result.summary;
  try {
    const composed = await assistant.compose({ request: task.text, task: decision.task, result, page: finalPage });
    if (composed) finalMessage = composed;
  } catch {}
  message('agent', finalMessage, 'Asistente', 'done');
  task.result = { success: true, summary: finalMessage, evidence: result.evidence || '' };
  emitTask(task);
}

// ---------------------------------------------------------------- tarea demo local

async function withDemoPage(fn, signal) {
  while (true) {
    if (signal.aborted) throw new AgentError('Tarea cancelada.', 'cancelled');
    if (state.mode === 'manual') {
      await sleep(180);
      continue;
    }
    return browser.run(fn);
  }
}

async function runDemoTask(task, signal) {
  const engine = task.engine === 'llm' ? 'llm' : 'rules';
  message('agent', 'Abriré el formulario, completaré la solicitud de prueba y comprobaré el resultado.', 'Coordinador');
  await browser.navigate(config.demo.url, { search: false });
  addStep({ actor: 'Navegador', action: 'goto', summary: 'Abrir el formulario de demostración' });
  const page = browser.page;
  if (!page) throw new AgentError('El navegador no está disponible.', 'no_browser');
  const grounded = () => {
    if (!browser.ready || browser.page !== page || page.isClosed() || page.url() !== config.demo.url) {
      throw new AgentError('La página cambió durante la tarea. No continué el formulario.', 'page_changed');
    }
  };
  const controlField = field => page.getByLabel(demoControls[field], { exact: true });
  const verifyFields = async () => {
    grounded();
    for (const field of demoFields) {
      if (await controlField(field).inputValue({ timeout: 3500 }) !== demoValues[field]) return false;
    }
    return true;
  };

  let order = [...demoFields];
  if (engine === 'llm') {
    const available = await withDemoPage(async () => {
      grounded();
      const fields = [];
      for (const field of demoFields) {
        const controlLocator = controlField(field);
        if (await controlLocator.count() === 1 && await controlLocator.isEditable()) fields.push(field);
      }
      if (fields.length !== demoFields.length) throw new AgentError('No están disponibles todos los campos esperados.', 'demo_fields');
      return fields;
    }, signal);
    const response = await llm.complete({
      system: 'Ordena campos de un formulario ficticio. Devuelve SOLO JSON {"order":["campo", ...]}. Incluye cada campo exactamente una vez; no incluyas acciones, selectores ni URLs.',
      user: JSON.stringify({ campos: available, proposito: 'llenar un formulario de demostración' }),
      json: true,
      signal,
      maxTokens: 300
    });
    order = validatePlan(response.data);
    message('agent', 'La IA propuso el orden de los campos. El navegador comprobará los controles antes de actuar.', 'Navegador');
  } else {
    message('agent', 'Formulario abierto. Lo completaré con las reglas de la demo.', 'Navegador');
  }
  addStep({ actor: 'Navegador', action: 'plan', summary: 'Orden de campos: ' + order.join(', ') });

  const result = page.getByRole('status').filter({ hasText: 'Solicitud guardada' });
  let evidence = '';
  for (const field of order) {
    await withDemoPage(async () => {
      grounded();
      if (await result.isVisible()) return;
      const controlLocator = controlField(field);
      if (await controlLocator.count() !== 1 || !await controlLocator.isVisible() || !await controlLocator.isEditable()) {
        throw new AgentError('El campo «' + demoControls[field] + '» no está disponible.', 'demo_field');
      }
      if (field === 'service') await controlLocator.selectOption({ label: demoValues[field] }, { timeout: 3500 });
      else await controlLocator.fill(demoValues[field], { timeout: 3500 });
      if (await controlLocator.inputValue({ timeout: 3500 }) !== demoValues[field]) {
        throw new AgentError('La página no confirmó «' + demoControls[field] + '».', 'demo_verify');
      }
    }, signal);
    addStep({ actor: 'Navegador', action: 'fill', summary: 'Rellenó «' + demoControls[field] + '»', status: 'ok' });
  }

  await withDemoPage(async () => {
    grounded();
    if (!await result.isVisible()) {
      if (!await verifyFields()) throw new AgentError('El formulario cambió. No pulsé Guardar.', 'demo_changed');
      const submit = page.getByRole('button', { name: 'Guardar solicitud', exact: true });
      if (await submit.count() !== 1 || !await submit.isEnabled()) throw new AgentError('Guardar no está disponible.', 'demo_submit');
      await submit.click({ timeout: 3500 });
    }
    await result.waitFor({ state: 'visible', timeout: 3500 });
    evidence = (await result.innerText()).trim();
    if (evidence !== demoEvidence || !await verifyFields()) {
      throw new AgentError('La página no confirmó la solicitud esperada. No repetí Guardar.', 'demo_verify');
    }
  }, signal);
  addStep({ actor: 'Navegador', action: 'click', summary: 'Pulsó «Guardar solicitud»', status: 'ok' });
  message('agent', 'Verificado en la página: ' + evidence, 'Verificador', 'done');
  addStep({ actor: 'Verificador', action: 'verify', summary: evidence, status: 'ok' });
  task.result = { success: true, summary: 'Formulario de demostración completado.', evidence };
  emitTask(task);
}

// Chat acotado del servicio de lectura cuando no hay proveedor configurado.
function cleanChatText(text) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/^[¿¡\s]+|[?!.\s]+$/g, '').replace(/\s+/g, ' ');
}

async function runHostedChatTask(task, signal) {
  const text = cleanChatText(task.text);
  const say = (summary, evidence = '', kind = 'chat') => {
    if (signal.aborted) throw new AgentError('Tarea cancelada.', 'cancelled');
    task.result = { success: true, summary, evidence };
    message('agent', summary, 'Asistente', kind);
  };
  if (/^(?:(?:abre|abrir|muestra|muestrame|entra (?:a|en)|vamos a (?:entrar a|abrir)|ir a) )?(?:el panel de )?(?:meta(?: ads)?|el administrador de anuncios|anuncios de facebook)$/.test(text)) {
    return say('Toca «Meta Ads en VentasPro» debajo del chat. Abre en otra pestaña tu panel conectado; no crea ni publica anuncios.');
  }
  if (/^(?:(?:abre|abrir|entra (?:a|en)|vamos a entrar a|ir a) )?(?:facebook|marketplace)(?: (?:para|e) .{1,70})?$/.test(text)) {
    return say('Para anuncios, toca «Meta Ads en VentasPro» debajo del chat. Para iniciar sesión personal o preparar una ficha de Marketplace, usa el Navegador Agente de tu PC. Esta versión alojada no traslada tu sesión.');
  }
  const info = browser.state;
  if (/^(que (pagina|sitio) (esta abiert[oa]|abriste|ves)|dime (el )?titulo( de la pagina( actual)?)?|cual es (el titulo|la pagina actual))$/.test(text)) {
    if (!info.ready || !info.title || !info.url) return say('Todavía no hay una página abierta. Prueba «Abre ParqueoPro».');
    return say('Ahora está abierta «' + info.title + '».', info.url);
  }
  const capitalized = task.text.replace(/^[¿¡\s]+|[?!.\s]+$/g, '').trim();
  const command = /^(?:(?:por favor,? )?abre|abrir|entra (?:en|a)|ir a|mu[eé]strame|muestra|visita)\s+/i;
  const open = command.exec(capitalized);
  if (!open) return say('En esta instalación puedo abrir sitios autorizados o decirte qué página está abierta. No puedo publicar ni modificar sitios.');
  const target = capitalized.slice(open[0].length).trim().replace(/,?\s+por favor$/i, '');
  const keyword = cleanChatText(target);
  const host = [...config.allowedHosts].find(value => {
    const label = value.split('.')[0];
    return [value,label,label.replace(/pro$/,''),...(label === 'rapicreditos' ? ['kredit','rapicredito'] : [])].includes(keyword);
  });
  const requested = /^(inicio|(?:la )?pagina de inicio|el inicio)$/.test(keyword) ? config.startUrl
    : host ? 'https://' + host + '/' : /^(?:https:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s]*)?$/i.test(target) ? target : '';
  if (!requested) return say('No reconocí un sitio autorizado. Escribe «Abre ParqueoPro» o una dirección permitida.');
  let url;
  try { url = normalizeUrl(requested, config, { search: false }); }
  catch (error) { throw new AgentError(error.message, 'blocked_url'); }
  if (signal.aborted) throw new AgentError('Tarea cancelada.', 'cancelled');
  if (state.mode === 'manual') throw new AgentError('Devuelve el control antes de abrir otra página.', 'manual_control');
  const label = new URL(url).host;
  addStep({ actor:'Navegador', action:'abrir', summary:'Abriendo ' + label, status:'info' });
  message('agent', 'Estoy abriendo ' + label + '. Puedes ver el monitor sin perder este chat.', 'Asistente', 'progress');
  await startBrowser();
  if (signal.aborted) throw new AgentError('Tarea cancelada.', 'cancelled');
  if (state.mode === 'manual') throw new AgentError('Devuelve el control antes de abrir otra página.', 'manual_control');
  const result = await browser.navigate(url, { search:false });
  if (!(result.status >= 200 && result.status < 400) || !result.title) throw new AgentError('La página no confirmó una carga válida.', 'not_verified');
  syncBrowserState();
  void captureFrame();
  addStep({ actor:'Verificador', action:'confirmar', summary:result.title, status:'ok' });
  say('Abrí «' + result.title + '». Está en el monitor.', result.url, 'done');
}

// ---------------------------------------------------------------- navegación / control

function syncBrowserState() {
  browserReady = Boolean(browser.ready);
  changed();
}

function networkNavigationFailure(error) {
  return /ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ERR_CONNECTION_REFUSED|ERR_ADDRESS_UNREACHABLE|ERR_INTERNET_DISCONNECTED|ERR_TUNNEL_CONNECTION_FAILED|ERR_DNS/i
    .test(String(error?.message || ''));
}

async function startBrowser() {
  const wasReady = browser.ready;
  await browser.start();
  syncBrowserState();
  if (clients.size) {
    await ensureStreaming().catch(() => {});
    await primeFrame();
  }
  if (!wasReady && browser.ready) console.log('Chrome listo: ' + browser.state.url);
  return browser.state;
}

let warmupTimer = null;
function scheduleBrowserWarmup() {
  if (!config.autoStartBrowser || browser.ready || warmupTimer) return;
  warmupTimer = setTimeout(() => {
    warmupTimer = null;
    if (browser.ready || closed) return;
    startBrowser().catch(error => console.error('No se pudo iniciar Chrome al abrir la interfaz:', error.message));
  }, 120);
  warmupTimer.unref?.();
}

// ---------------------------------------------------------------- utilidades HTTP

function json(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(payload);
}

function fail(res, status, message) {
  return json(res, status, { error: String(message || 'Error.') });
}

function secureCookie(req) {
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
}

function sessionAuthorized(req) {
  if (!config.password) return true;
  const cookies = String(req.headers.cookie || '');
  return cookies.split(';').some(part => part.trim() === 'navigator_session=' + sessionToken);
}

function apiTokenFrom(req, url) {
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) return match[1].trim();
  return String(url.searchParams.get('token') || '').trim();
}

function apiAuthorized(req, url) {
  const supplied = apiTokenFrom(req, url);
  if (!supplied) return false;
  const a = crypto.createHash('sha256').update(supplied).digest();
  const b = crypto.createHash('sha256').update(config.apiToken).digest();
  return crypto.timingSafeEqual(a, b);
}

function corsHeaders() {
  if (!config.corsOrigin) return {};
  return {
    'Access-Control-Allow-Origin': config.corsOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600'
  };
}

async function readBody(req, maxBytes = 262144) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error('La solicitud es demasiado grande.'), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('El cuerpo debe ser JSON válido.'), { status: 400 });
  }
}

async function readBinary(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error('El archivo supera el límite de ' + Math.round(maxBytes / 1024 / 1024) + ' MB.'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readUploadedFile(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) throw Object.assign(new Error('El archivo supera el límite de 20 MB.'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// ---------------------------------------------------------------- ajustes

function applySettings(input = {}) {
  let restartRequired = false;
  const targetId = input.llmProvider === undefined ? config.llm.id : String(input.llmProvider);
  if (!PROVIDERS[targetId]) throw Object.assign(new Error('Proveedor de IA no reconocido.'), { status: 400 });
  config.llmProfiles[config.llm.id] = {
    apiKey: config.llm.apiKey, baseUrl: config.llm.baseUrl, model: config.llm.model
  };
  const selected = config.llmProfiles[targetId] || PROVIDERS[targetId];
  if (targetId === 'custom' && !selected.baseUrl && !input.llmBaseUrl) {
    throw Object.assign(new Error('Indica la URL del proveedor personalizado.'), { status: 400 });
  }
  const patch = {
    apiKey: selected.apiKey || (targetId === 'ollama' ? 'ollama' : ''),
    baseUrl: selected.baseUrl || PROVIDERS.deepseek.baseUrl,
    model: selected.model || PROVIDERS.deepseek.model
  };
  if (typeof input.llmApiKey === 'string' && input.llmApiKey.trim()) patch.apiKey = input.llmApiKey.trim();
  if (typeof input.apiKey === 'string' && input.apiKey.trim()) patch.apiKey = input.apiKey.trim();
  if (input.clearKey === true) patch.apiKey = '';
  if (typeof input.llmBaseUrl === 'string' && input.llmBaseUrl.trim()) {
    let value;
    try {
      value = new URL(input.llmBaseUrl.trim());
    } catch {
      throw Object.assign(new Error('La URL del proveedor no es válida.'), { status: 400 });
    }
    if (value.protocol !== 'https:' && !(value.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(value.hostname))) {
      throw Object.assign(new Error('La URL del proveedor debe usar HTTPS, salvo Ollama local.'), { status: 400 });
    }
    if (targetId !== 'custom' && input.llmBaseUrl.trim().replace(/\/+$/, '') !== PROVIDERS[targetId].baseUrl) {
      throw Object.assign(new Error('Selecciona «Otro compatible con OpenAI» para usar una dirección distinta.'), { status: 400 });
    }
    patch.baseUrl = input.llmBaseUrl.trim();
  }
  if (typeof input.llmModel === 'string' && input.llmModel.trim()) patch.model = input.llmModel.trim().slice(0, 120);
  llm.setConfig(patch);
  config.llm.apiKey = patch.apiKey;
  config.llm.baseUrl = patch.baseUrl;
  config.llm.model = patch.model;
  config.llm.id = targetId === 'custom' ? 'custom' : providerId(patch.baseUrl);
  config.llm.provider = PROVIDERS[config.llm.id].name;
  config.llmProfiles[config.llm.id] = { apiKey: patch.apiKey, baseUrl: patch.baseUrl, model: patch.model };
  if (config.persistLlmKey) {
    try {
      fs.writeFileSync(config.llmProfilesFile, JSON.stringify({
        active: config.llm.id, providers: config.llmProfiles
      }, null, 2), { mode: 0o600 });
      if (config.llm.apiKey) {
        fs.writeFileSync(config.llmConfigFile, JSON.stringify({
          apiKey: config.llm.apiKey,
          baseUrl: config.llm.baseUrl,
          model: config.llm.model
        }, null, 2), { mode: 0o600 });
      } else {
        fs.rmSync(config.llmConfigFile, { force: true });
      }
    } catch (error) {
      console.error('No se pudo guardar la configuración de IA en disco:', error.message);
    }
  }
  if (typeof input.headless === 'boolean' && input.headless !== config.chrome.headless) {
    restartRequired = true;
    config.chrome.headless = input.headless;
  }
  if (typeof input.allowPasswords === 'boolean') config.allowPasswords = input.allowPasswords;
  changed();
  return { ...providerInfo(config), headless: config.chrome.headless, allowPasswords: config.allowPasswords, restartRequired };
}

// ---------------------------------------------------------------- OpenAPI

function openapiDocument() {
  const bearer = [{ bearerAuth: [] }];
  const ok = { description: 'Operación correcta' };
  const err = { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
  return {
    openapi: '3.1.0',
    info: {
      title: 'Navegador Agente API',
      version: VERSION,
      description: 'Control programático total de un navegador Chrome real: tareas de agente, acciones, observación, capturas y pestañas. Autenticación Bearer con AGENT_API_TOKEN.'
    },
    servers: [{ url: 'http://' + config.host + ':' + config.port }],
    security: bearer,
    paths: {
      '/api/v1/health': { get: { summary: 'Salud del servicio', responses: { 200: ok, 401: err } } },
      '/api/v1/state': { get: { summary: 'Estado completo (sin token)', responses: { 200: ok, 401: err } } },
      '/api/v1/events': {
        get: {
          summary: 'Eventos SSE (state, frame, step, message, task)',
          parameters: [{ name: 'token', in: 'query', required: false, schema: { type: 'string' } }],
          responses: { 200: { description: 'text/event-stream' }, 401: err }
        }
      },
      '/api/v1/tasks': {
        post: {
          summary: 'Crear tarea de agente',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/TaskInput' } } } },
          responses: { 200: ok, 202: ok, 400: err, 401: err }
        },
        get: { summary: 'Listar tareas', parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } }], responses: { 200: ok, 401: err } }
      },
      '/api/v1/tasks/{id}': {
        get: { summary: 'Consultar tarea', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok, 401: err, 404: err } }
      },
      '/api/v1/tasks/{id}/cancel': {
        post: { summary: 'Cancelar tarea', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok, 401: err, 404: err } }
      },
      '/api/v1/browser/actions': {
        post: {
          summary: 'Ejecutar una acción del navegador',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { action: { type: 'object' }, observe: { type: 'boolean' } } } } } },
          responses: { 200: ok, 400: err, 401: err }
        }
      },
      '/api/v1/browser/observe': {
        post: {
          summary: 'Observar el DOM actual',
          requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { maxElements: { type: 'integer' }, maxText: { type: 'integer' } } } } } },
          responses: { 200: ok, 401: err }
        }
      },
      '/api/v1/browser/screenshot': {
        get: {
          summary: 'Captura de pantalla (imagen)',
          parameters: [
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['jpeg', 'png'], default: 'jpeg' } },
            { name: 'quality', in: 'query', schema: { type: 'integer', default: 70 } },
            { name: 'token', in: 'query', schema: { type: 'string' } }
          ],
          responses: { 200: { description: 'Imagen' }, 401: err, 503: err }
        }
      },
      '/api/v1/browser/tabs': {
        get: { summary: 'Listar pestañas', responses: { 200: ok, 401: err } },
        post: {
          summary: 'Crear, cambiar o cerrar pestaña',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { op: { type: 'string', enum: ['new', 'switch', 'close', 'list'] }, id: { type: 'string' }, url: { type: 'string' } }, required: ['op'] } } } },
          responses: { 200: ok, 400: err, 401: err }
        }
      },
      '/api/v1/control': {
        post: {
          summary: 'Cambiar entre control del agente y manual',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { mode: { type: 'string', enum: ['agent', 'manual'] } }, required: ['mode'] } } } },
          responses: { 200: ok, 400: err, 401: err }
        }
      },
      '/api/v1/settings': {
        post: {
          summary: 'Configurar proveedor de IA',
          requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { llmApiKey: { type: 'string' }, llmBaseUrl: { type: 'string' }, llmModel: { type: 'string' }, headless: { type: 'boolean' } } } } } },
          responses: { 200: ok, 400: err, 401: err }
        }
      },
      '/api/v1/openapi.json': { get: { summary: 'Este documento', responses: { 200: ok } } }
    },
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
      schemas: {
        Error: { type: 'object', properties: { error: { type: 'string' } }, required: ['error'] },
        TaskInput: {
          type: 'object',
          properties: {
            task: { type: 'string' }, text: { type: 'string' }, startUrl: { type: 'string' },
            wait: { type: 'boolean' }, timeoutMs: { type: 'integer' }, maxSteps: { type: 'integer' }
          }
        }
      }
    }
  };
}

// ---------------------------------------------------------------- rutas internas

async function internalRoutes(req, res, url) {
  const pathname = url.pathname;
  if (req.method === 'GET' && pathname === '/api/state') return json(res, 200, publicState({ includeToken: true }));
  if (req.method === 'GET' && pathname === '/api/events') return sse(req, res, true);

  if (req.method === 'POST' && pathname === '/api/settings') {
    const input = await readBody(req);
    return json(res, 200, applySettings(input));
  }
  if (req.method === 'POST' && pathname === '/api/settings/verify') {
    if (!llm.configured) return fail(res, 400, 'Pega una clave API y guárdala antes de probar la conexión.');
    const started = Date.now();
    try {
      const response = await llm.complete({
        system: 'Eres un verificador de conexión. Responde SOLO JSON válido: {"ok":true}.',
        user: 'Verificación de conexión. Responde {"ok":true}.',
        json: true,
        maxTokens: 40,
        retries: 0
      });
      return json(res, 200, {
        ok: true,
        model: llm.model,
        baseUrl: llm.baseUrl,
        latencyMs: Date.now() - started,
        answer: response?.data?.ok === true
      });
    } catch (error) {
      const status = Number(error.status) || 0;
      let text = error.message;
      if (status === 401 || status === 403) text = 'El proveedor rechazó la clave API (HTTP ' + status + '). Revisa la clave.';
      else if (error.code === 'network' || error.code === 'cancelled') text = 'No se pudo conectar con el proveedor. Revisa tu conexión o la Base URL.';
      return fail(res, 400, text);
    }
  }
  if (req.method === 'POST' && pathname === '/api/settings/rotate-token') {
    const rotated = rotateApiToken(config);
    changed();
    return json(res, 200, { apiToken: rotated });
  }
  if (req.method === 'POST' && pathname === '/api/history/clear') {
    for (const task of [...state.tasks]) {
      if (['running', 'queued'].includes(task.status)) cancelTask(task);
    }
    state.messages = [];
    state.tasks = [];
    state.memory = null;
    state.steps = [];
    state.activeTaskId = null;
    emit('state', publicState({ includeToken: true }));
    persistSoon();
    return json(res, 200, { ok: true });
  }
  if (req.method === 'POST' && pathname === '/api/browser/start') {
    const info = await startBrowser();
    await captureFrame();
    return json(res, 200, { url: info.url, title: info.title, tabs: info.tabs });
  }
  if (req.method === 'POST' && pathname === '/api/control') {
    const input = await readBody(req);
    if (!['agent', 'manual'].includes(input.mode)) return fail(res, 400, 'Modo inválido.');
    control.setMode(input.mode);
    return json(res, 200, { mode: state.mode });
  }
  if (req.method === 'GET' && pathname === '/api/browser/observe') {
    await startBrowser();
    const observation = await browser.observe();
    return json(res, 200, { observation });
  }
  if (req.method === 'POST' && pathname === '/api/browser/navigate') {
    const input = await readBody(req);
    await startBrowser();
    let result;
    try {
      result = await browser.navigate(input.url, { search: true });
    } catch (error) {
      if (config.hostedReadOnly || !networkNavigationFailure(error)) throw error;
      const query = String(input.url || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '').trim();
      result = await browser.navigate('https://duckduckgo.com/?q=' + encodeURIComponent(query), { search: false });
      result.fallback = true;
      result.message = 'No se pudo abrir «' + query + '»; se buscó en la web.';
    }
    syncBrowserState();
    await captureFrame();
    return json(res, 200, result);
  }
  if (req.method === 'POST' && pathname === '/api/browser/command') {
    if (state.mode !== 'manual') return fail(res, 409, 'Toma el control para interactuar manualmente.');
    const input = await readBody(req);
    const result = await browser.humanCommand(input);
    if (input.kind !== 'move') {
      syncBrowserState();
      void captureFrame();
    }
    return json(res, 200, result);
  }
  if (req.method === 'POST' && pathname === '/api/browser/tab') {
    const input = await readBody(req);
    await startBrowser();
    const result = await browser.act({ type: 'tab', op: String(input.op || 'list'), id: input.id, url: input.url });
    syncBrowserState();
    return json(res, 200, { tabs: browser.tabList(), url: result.url, title: result.title });
  }
  if (req.method === 'POST' && pathname === '/api/browser/upload') {
    if (state.mode !== 'manual') return fail(res, 409, 'Toma el control antes de subir el archivo.');
    const fileName = decodeURIComponent(String(req.headers['x-file-name'] || 'archivo.bin'));
    const mimeType = String(req.headers['content-type'] || 'application/octet-stream');
    const buffer = await readUploadedFile(req);
    if (!buffer.length) return fail(res, 400, 'El archivo está vacío.');
    const result = await browser.humanUpload({ name: fileName, mimeType, buffer });
    return json(res, 200, result);
  }
  if (req.method === 'POST' && pathname === '/api/tasks') {
    const input = await readBody(req);
    const task = enqueueTask({
      text: input.text,
      demo: input.demo === true,
      useAI: input.useAI === true,
      assistant: input.assistant === true,
      hostedChat: input.hostedChat === true,
      startUrl: input.startUrl || null,
      maxSteps: input.maxSteps
    });
    return json(res, 202, { task: publicTask(task) });
  }
  if (req.method === 'POST' && pathname === '/api/tasks/cancel') {
    const input = await readBody(req);
    const task = state.tasks.find(item => item.id === input.id);
    if (!task) return fail(res, 404, 'Tarea no encontrada.');
    if (!cancelTask(task)) return fail(res, 404, 'La tarea ya terminó.');
    return json(res, 200, { ok: true, task: publicTask(task) });
  }
  if (req.method === 'POST' && pathname === '/api/tasks/cancel-all') {
    let cancelled = 0;
    for (const task of state.tasks) {
      if (['running', 'queued'].includes(task.status) && cancelTask(task)) cancelled++;
    }
    if (cancelled) message('Sistema', 'Se cancelaron ' + cancelled + ' tarea(s) pendientes.', 'Sistema', 'info');
    return json(res, 200, { ok: true, cancelled });
  }
  return fail(res, 404, 'Ruta desconocida.');
}

// ---------------------------------------------------------------- rutas públicas /api/v1

async function apiRoutes(req, res, url) {
  const pathname = url.pathname;
  if (config.corsOrigin) {
    for (const [key, value] of Object.entries(corsHeaders())) res.setHeader(key, value);
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (!apiAuthorized(req, url)) return json(res, 401, { error: 'No autorizado.' }, corsHeaders());

  if (req.method === 'GET' && pathname === '/api/v1/openapi.json') {
    return json(res, 200, openapiDocument(), corsHeaders());
  }
  if (req.method === 'GET' && pathname === '/api/v1/health') {
    return json(res, 200, { ok: true, version: VERSION, browserReady: Boolean(browser.ready) }, corsHeaders());
  }
  if (req.method === 'GET' && pathname === '/api/v1/state') {
    return json(res, 200, publicState({ includeToken: false }), corsHeaders());
  }
  if (req.method === 'GET' && pathname === '/api/v1/events') return sse(req, res, false);

  if (pathname === '/api/v1/tasks' && req.method === 'POST') {
    const input = await readBody(req);
    const task = enqueueTask({
      text: input.task || input.text,
      startUrl: input.startUrl || null,
      maxSteps: input.maxSteps,
      demo: input.demo === true,
      useAI: input.useAI === true,
      assistant: input.assistant === true
    });
    if (input.wait === true) {
      const finished = await waitForTask(task, Math.min(Number(input.timeoutMs) || 600000, 600000));
      return json(res, 200, { task: publicTask(finished) }, corsHeaders());
    }
    return json(res, 202, { task: publicTask(task) }, corsHeaders());
  }
  if (pathname === '/api/v1/tasks' && req.method === 'GET') {
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 20));
    return json(res, 200, { tasks: state.tasks.slice(-limit).map(publicTask) }, corsHeaders());
  }
  if (pathname === '/api/v1/tasks/cancel-all' && req.method === 'POST') {
    let cancelled = 0;
    for (const task of state.tasks) {
      if (['running', 'queued'].includes(task.status) && cancelTask(task)) cancelled++;
    }
    return json(res, 200, { ok: true, cancelled }, corsHeaders());
  }
  const taskMatch = pathname.match(/^\/api\/v1\/tasks\/([0-9a-f-]{8,})\/cancel$/i);
  if (taskMatch && req.method === 'POST') {
    const task = state.tasks.find(item => item.id === taskMatch[1]);
    if (!task) return json(res, 404, { error: 'Tarea no encontrada.' }, corsHeaders());
    if (!cancelTask(task)) return json(res, 409, { error: 'La tarea ya terminó.' }, corsHeaders());
    return json(res, 200, { ok: true, task: publicTask(task) }, corsHeaders());
  }
  const oneTask = pathname.match(/^\/api\/v1\/tasks\/([0-9a-f-]{8,})$/i);
  if (oneTask && req.method === 'GET') {
    const task = state.tasks.find(item => item.id === oneTask[1]);
    if (!task) return json(res, 404, { error: 'Tarea no encontrada.' }, corsHeaders());
    return json(res, 200, { task: publicTask(task) }, corsHeaders());
  }

  if (pathname === '/api/v1/browser/actions' && req.method === 'POST') {
    const input = await readBody(req);
    const raw = input.action && typeof input.action === 'object' ? input.action : input;
    const action = normalizeAction(raw);
    await startBrowser();
    const result = await browser.act(action);
    syncBrowserState();
    const payload = { ok: true, action, summary: result.summary, result };
    if (input.observe === true) payload.observation = await browser.observe();
    return json(res, 200, payload, corsHeaders());
  }
  if (pathname === '/api/v1/browser/observe' && req.method === 'POST') {
    const input = await readBody(req);
    await startBrowser();
    const observation = await browser.observe({ maxElements: input.maxElements, maxText: input.maxText });
    return json(res, 200, { observation }, corsHeaders());
  }
  if (pathname === '/api/v1/browser/screenshot' && req.method === 'GET') {
    const format = url.searchParams.get('format') === 'png' ? 'png' : 'jpeg';
    const quality = Number(url.searchParams.get('quality')) || 70;
    await startBrowser();
    const buffer = await browser.screenshot({ format, quality });
    if (!buffer) return json(res, 503, { error: 'La captura no está disponible en este momento.' }, corsHeaders());
    res.writeHead(200, {
      'Content-Type': format === 'png' ? 'image/png' : 'image/jpeg',
      'Content-Length': buffer.length,
      'Cache-Control': 'no-store',
      ...corsHeaders()
    });
    return res.end(buffer);
  }
  if (pathname === '/api/v1/browser/tabs' && req.method === 'GET') {
    await startBrowser();
    return json(res, 200, { tabs: browser.tabList() }, corsHeaders());
  }
  if (pathname === '/api/v1/browser/tabs' && req.method === 'POST') {
    const input = await readBody(req);
    const op = String(input.op || 'list');
    if (!['new', 'switch', 'close', 'list'].includes(op)) return json(res, 400, { error: 'Operación de pestaña inválida.' }, corsHeaders());
    await startBrowser();
    const result = await browser.act({ type: 'tab', op, id: input.id, url: input.url });
    syncBrowserState();
    return json(res, 200, { tabs: browser.tabList(), url: result.url, title: result.title }, corsHeaders());
  }
  if (pathname === '/api/v1/control' && req.method === 'POST') {
    const input = await readBody(req);
    if (!['agent', 'manual'].includes(input.mode)) return json(res, 400, { error: 'Modo inválido.' }, corsHeaders());
    control.setMode(input.mode);
    return json(res, 200, { mode: state.mode }, corsHeaders());
  }
  if (pathname === '/api/v1/settings' && req.method === 'POST') {
    const input = await readBody(req);
    return json(res, 200, applySettings(input), corsHeaders());
  }
  return json(res, 404, { error: 'Ruta desconocida.' }, corsHeaders());
}

// ---------------------------------------------------------------- SSE

function sse(req, res, includeToken) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...(includeToken ? {} : corsHeaders())
  });
  clients.set(res, includeToken);
  sendEvent(res, 'state', publicState({ includeToken }));
  if (frame) sendEvent(res, 'frame', frame);
  ensureStreaming().then(() => primeFrame()).catch(() => {});
  req.on('close', () => {
    clients.delete(res);
    if (!clients.size) browser.stopStreaming().catch(() => {});
  });
  req.on('error', () => {
    clients.delete(res);
    if (!clients.size) browser.stopStreaming().catch(() => {});
  });
  return undefined;
}

setInterval(() => {
  for (const client of clients.keys()) {
    try {
      client.write(': ping\n\n');
    } catch {
      clients.delete(client);
    }
  }
}, 20000).unref();

let capturing = false;
let streamingPromise = null;
async function ensureStreaming() {
  if (!browser.ready || browser.streaming) return Boolean(browser.streaming);
  if (streamingPromise) return streamingPromise;
  streamingPromise = browser.startStreaming((data, metadata) => {
    const width = Number(metadata.deviceWidth) || 1280;
    const height = Number(metadata.deviceHeight) || 800;
    frame = { image: 'data:image/jpeg;base64,' + data, width, height };
    if (clients.size) emit('frame', frame);
  }).catch(error => {
    console.error('No se pudo iniciar el streaming CDP; se usarán capturas periódicas:', error.message);
    return false;
  }).finally(() => { streamingPromise = null; });
  return streamingPromise;
}
async function primeFrame() {
  if (!browser.ready) return;
  try {
    const bytes = await browser.screenshot({ format: 'jpeg', quality: config.limits.captureQuality });
    if (bytes) {
      frame = { image: 'data:image/jpeg;base64,' + bytes.toString('base64'), width: 1280, height: 800 };
      if (clients.size) emit('frame', frame);
    }
  } catch {}
}
async function captureFrame() {
  if (browser.streaming) return;
  if (!clients.size || capturing || !browser.ready) return;
  capturing = true;
  try {
    const bytes = await browser.screenshot({ format: 'jpeg', quality: config.limits.captureQuality });
    if (bytes) {
      frame = { image: 'data:image/jpeg;base64,' + bytes.toString('base64'), width: 1280, height: 800 };
      emit('frame', frame);
    }
  } catch {} finally {
    capturing = false;
  }
}
async function captureTick() {
  try { await captureFrame(); } finally {
    if (!closed) setTimeout(captureTick, config.limits.captureIntervalMs).unref();
  }
}
setTimeout(captureTick, 150).unref();

// ---------------------------------------------------------------- estáticos

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/inicio': ['inicio.html', 'text/html; charset=utf-8'],
  '/demo': ['demo.html', 'text/html; charset=utf-8']
};

function serveStatic(res, pathname) {
  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }
  const entry = STATIC[pathname];
  if (!entry) return false;
  try {
    const data = fs.readFileSync(path.join(publicDir, entry[0]));
    res.writeHead(200, {
      'Content-Type': entry[1],
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(data);
    return true;
  } catch {
    fail(res, 404, 'Archivo no encontrado.');
    return true;
  }
}

// ---------------------------------------------------------------- servidor

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    // No aceptar orígenes arbitrarios. La cookie SameSite=Strict solo se
    // comparte en un contexto same-site: el navegador vive en su subdominio.
    res.setHeader('Content-Security-Policy', config.ventasProEmbed
      ? 'frame-ancestors https://ventasproia.com https://www.ventasproia.com'
      : "frame-ancestors 'none'");

    if (req.method === 'GET' && pathname === '/healthz') {
      return json(res, 200, { ok: true, version: VERSION });
    }
    if ((config.hostedDemo || config.hostedReadOnly) && (pathname.startsWith('/api/v1/') || pathname.startsWith('/api/settings') || pathname === '/api/browser/upload')) {
      return fail(res, 404, 'Ruta no disponible en la demo.');
    }
    if (pathname.startsWith('/api/v1/')) {
      return await apiRoutes(req, res, url);
    }
    if (req.method === 'POST' && req.headers.origin) {
      let originHost = '';
      try { originHost = new URL(req.headers.origin).host; } catch {}
      if (!originHost || originHost !== req.headers.host) return fail(res, 403, 'Origen no permitido.');
    }
    if (req.method === 'POST' && pathname === '/api/login') {
      const input = await readBody(req);
      const now = Date.now();
      if (now >= loginWindowEndsAt) {
        loginFailures = 0;
        loginWindowEndsAt = now + LOGIN_WINDOW_MS;
      }
      if (config.password && loginFailures >= LOGIN_MAX_FAILURES) {
        const seconds = Math.max(1, Math.ceil((loginWindowEndsAt - now) / 1000));
        return json(res, 429, { error: 'Demasiados intentos. Espera ' + seconds + ' segundos y vuelve a intentar.' }, { 'Retry-After': String(seconds) });
      }
      const supplied = crypto.createHash('sha256').update(String(input.password || '')).digest();
      const expected = crypto.createHash('sha256').update(config.password).digest();
      if (!config.password || crypto.timingSafeEqual(supplied, expected)) {
        loginFailures = 0;
        res.setHeader('Set-Cookie', 'navigator_session=' + sessionToken + '; HttpOnly; SameSite=Strict; Path=/' + (secureCookie(req) ? '; Secure' : ''));
        return json(res, 200, { ok: true });
      }
      loginFailures++;
      return fail(res, 401, 'Contraseña incorrecta.');
    }
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      if (serveStatic(res, pathname)) {
        scheduleBrowserWarmup();
        return;
      }
    }
    if (req.method === 'GET' && serveStatic(res, pathname)) return;

    if (!sessionAuthorized(req)) {
      return fail(res, 401, 'Debes iniciar sesión.');
    }
    if (pathname.startsWith('/api/')) {
      if (!['GET', 'POST'].includes(req.method)) return fail(res, 405, 'Método no permitido.');
      return await internalRoutes(req, res, url);
    }
    return fail(res, 404, 'Ruta desconocida.');
  } catch (error) {
    console.error('Solicitud:', error.message);
    if (!res.headersSent) {
      const status = Number.isInteger(error.status) ? error.status : 400;
      json(res, status, { error: String(error.message || 'Error inesperado.') });
    } else {
      res.end();
    }
  }
});

server.on('clientError', (error, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error('El puerto ' + config.port + ' ya está en uso. Cierra la instancia anterior o cambia PORT.');
  } else {
    console.error('Error del servidor:', error.message);
  }
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  const address = 'http://' + (config.host === '0.0.0.0' ? '127.0.0.1' : config.host) + ':' + config.port;
  console.log('');
  console.log('  Navegador Agente v' + VERSION + ' · ' + address);
  console.log('  Modo: ' + (config.allowExternal ? 'navegación real' : 'demo aislado') + ' · Chrome ' + (config.chrome.headless ? 'headless' : 'visible'));
  console.log('  IA: ' + (llm.configured ? providerInfo(config).name + ' · ' + config.llm.model : 'sin clave (demo local disponible)'));
  if (!config.hostedDemo && !config.hostedReadOnly) console.log('  API v1: disponible; consulta el token en Ajustes.');
  console.log('  Token guardado en: ' + config.tokenFile);
  console.log('');
  if (config.autoStartBrowser) {
    setTimeout(() => {
      if (browser.ready || closed) return;
      startBrowser().catch(error => console.error('No se pudo iniciar Chrome al arrancar:', error.message));
    }, 150).unref();
  }
});

async function shutdown(signal) {
  if (closed) return;
  closed = true;
  try { await browser.stop(); } catch {}
  try { server.close(); } catch {}
  persistSoon();
  console.log('\nCerrando (' + signal + ')…');
  setTimeout(() => process.exit(0), 400).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', error => console.error('Promesa rechazada:', error?.message || error));

export { server, browser, config, state };

