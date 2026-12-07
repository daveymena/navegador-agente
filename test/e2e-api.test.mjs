// Pruebas E2E de la API v1, autenticación, tareas con LLM falso, cancelación y handoff manual.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startSite, formConfirmation, FORM_DEFAULTS, DIALOG_MESSAGE } from './fixtures/site.mjs';
import { startFakeLLM } from './fixtures/fake-llm.mjs';
import { startApp, httpJson, openSse, waitFor, API_TOKEN } from './helpers.mjs';
import { demoEvidence } from '../planner-lab.mjs';

let app;
let site;
let fake;
let agentFlavor = 'form';
let manualRequested = false;

before(async () => {
  site = await startSite();
  fake = await startFakeLLM({ handler: agentHandler });
  app = await startApp({
    label: 'e2e-api',
    env: {
      LLM_API_KEY: 'fake-key',
      LLM_BASE_URL: fake.url + '/v1',
      LLM_MODEL: 'fake-model'
    }
  });
});

after(async () => {
  await app?.stop();
  await fake?.close();
  await site?.close();
});

// ---------------------------------------------------------------- LLM falso con reglas

function parseFormattedObservation(text) {
  const source = String(text || '');
  const url = (source.match(/^URL: (.*)$/m) || [])[1] || '';
  const title = (source.match(/^TÍTULO: (.*)$/m) || [])[1] || '';
  const textStart = source.indexOf('TEXTO VISIBLE:');
  const elementsStart = source.indexOf('ELEMENTOS INTERACTIVOS');
  const visible = textStart >= 0 && elementsStart > textStart
    ? source.slice(textStart + 'TEXTO VISIBLE:'.length, elementsStart).trim()
    : '';
  const elements = [];
  if (elementsStart >= 0) {
    for (const line of source.slice(elementsStart).split('\n')) {
      const match = line.match(/^\[((?:f\d+)?e\d+)\] (\S+) «([^»]*)»(.*)$/);
      if (!match) continue;
      const rest = match[4];
      elements.push({
        ref: match[1],
        role: match[2],
        name: match[3],
        value: (rest.match(/valor=«([^»]*)»/) || [])[1] || '',
        checked: rest.includes('(marcado)'),
        disabled: rest.includes('(deshabilitado)')
      });
    }
  }
  return { url, title, text: visible, elements };
}

function findElement(observation, fragment) {
  const needle = fragment.toLowerCase();
  return observation.elements.find(element => element.name.toLowerCase().includes(needle));
}

function confirmationLine(text) {
  return String(text || '').split('\n').map(line => line.trim()).find(line => line.startsWith('Registro guardado')) || '';
}

function agentHandler(request) {
  const system = request.system || '';
  const user = request.userJson || {};
  if (/Verificador/i.test(system)) {
    const page = user.pagina || {};
    const combined = [page.text, user.texto_visible].filter(Boolean).join('\n');
    const line = confirmationLine(combined);
    const success = Boolean(line) || combined.includes('Registro guardado para');
    return {
      success,
      evidence: success ? line || 'Registro guardado visible en la página.' : 'No se ve la confirmación del registro.',
      reason: success ? 'La confirmación del registro es visible.' : 'Falta la confirmación visible.'
    };
  }
  if (/Coordinador/i.test(system)) {
    return {
      summary: 'Abrir el formulario de registro, rellenarlo y verificar la confirmación.',
      steps: ['Abrir el formulario', 'Rellenar nombre y email', 'Elegir servicio y aceptar términos', 'Enviar y verificar'],
      success: 'La página muestra la confirmación exacta del registro.',
      startUrl: site.url + '/form'
    };
  }

  // Navegador
  if (agentFlavor === 'never') {
    return { action: 'wait', ms: 400, reason: 'Esperando turno (prueba de cancelación).' };
  }
  if (agentFlavor === 'manual-once' && !manualRequested) {
    manualRequested = true;
    return { action: 'request_manual', reason: 'Necesito que confirmes el paso en la página.' };
  }
  const observation = parseFormattedObservation(user.observacion);
  if (!observation.url.includes('/form')) {
    return { action: 'goto', url: site.url + '/form', reason: 'Abrir el formulario de registro.' };
  }
  const confirmation = confirmationLine(observation.text);
  if (confirmation) {
    return { action: 'finish', summary: 'Formulario de registro completado.', evidence: confirmation };
  }
  const name = findElement(observation, 'Nombre');
  if (name && name.value !== FORM_DEFAULTS.name) {
    return { action: 'fill', ref: name.ref, value: FORM_DEFAULTS.name, reason: 'Rellenar el nombre.' };
  }
  const email = findElement(observation, 'Email');
  if (email && email.value !== FORM_DEFAULTS.email) {
    return { action: 'fill', ref: email.ref, value: FORM_DEFAULTS.email, reason: 'Rellenar el email.' };
  }
  const service = findElement(observation, 'Servicio');
  if (service && service.value !== 'premium') {
    return { action: 'select', ref: service.ref, label: 'Premium', reason: 'Elegir el servicio Premium.' };
  }
  const terms = findElement(observation, 'Acepto los términos');
  if (terms && !terms.checked) {
    return { action: 'check', ref: terms.ref, reason: 'Aceptar los términos.' };
  }
  const notes = findElement(observation, 'Notas');
  if (notes && notes.value !== FORM_DEFAULTS.notes) {
    return { action: 'fill', ref: notes.ref, value: FORM_DEFAULTS.notes, reason: 'Rellenar las notas.' };
  }
  const submit = findElement(observation, 'Enviar registro');
  if (submit) return { action: 'click', ref: submit.ref, reason: 'Enviar el registro.' };
  return { action: 'finish', summary: 'Formulario completado sin botón de envío.', evidence: '' };
}

// ---------------------------------------------------------------- utilidades HTTP

async function api(path, { method = 'GET', body, timeoutMs = 120000 } = {}) {
  const response = await httpJson(app.baseUrl + path, { method, token: API_TOKEN, body, timeoutMs });
  assert.equal(response.status, 200, method + ' ' + path + ' devolvió ' + response.status + ': ' + response.text.slice(0, 400));
  return response.json;
}

async function v1(path, options) {
  return httpJson(app.baseUrl + path, { token: API_TOKEN, ...options });
}

async function waitTask(id, statuses = ['done', 'failed', 'cancelled', 'interrupted'], timeoutMs = 180000) {
  return waitFor(async () => {
    const response = await v1('/api/v1/tasks/' + id);
    assert.equal(response.status, 200, response.text);
    const task = response.json.task;
    return statuses.includes(task.status) ? task : null;
  }, { timeoutMs, intervalMs: 250, message: 'que la tarea ' + id + ' termine (' + statuses.join('/') + ')' });
}

// ---------------------------------------------------------------- pruebas

test('API v1: 401 sin token o con token inválido y 200 con Bearer', { timeout: 60000 }, async () => {
  for (const route of ['/api/v1/health', '/api/v1/state', '/api/v1/openapi.json', '/api/v1/browser/tabs']) {
    const missing = await httpJson(app.baseUrl + route);
    assert.equal(missing.status, 401, route + ' sin token debe ser 401');
    assert.deepEqual(missing.json, { error: 'No autorizado.' });
    const wrong = await httpJson(app.baseUrl + route, {
      headers: { authorization: 'Bearer token-que-no-existe' }
    });
    assert.equal(wrong.status, 401, route + ' con token inválido debe ser 401');
    const ok = await v1(route);
    assert.equal(ok.status, 200, route + ' con Bearer debe ser 200: ' + ok.text.slice(0, 200));
  }
  const health = await api('/api/v1/health');
  assert.equal(health.ok, true);
  assert.equal(health.version, '1.0.0');
  assert.equal(typeof health.browserReady, 'boolean');
  const state = await api('/api/v1/state');
  assert.equal('apiToken' in state, false, '/api/v1/state no debe exponer apiToken');
  assert.equal(state.version, '1.0.0');
  assert.ok(['agent', 'manual'].includes(state.mode));
  for (const field of ['browserReady', 'url', 'title', 'tabs', 'configured', 'provider', 'limits',
    'downloads', 'messages', 'tasks', 'steps']) {
    assert.ok(field in state, 'state debe incluir ' + field);
  }
  assert.equal(state.limits.maxSteps, 60);

  const badLogin = await httpJson(app.baseUrl + '/api/v1/tasks', {
    method: 'POST',
    body: { task: 'sin token' }
  });
  assert.equal(badLogin.status, 401);
});

test('API v1 SSE: requiere token, envía state y frame, y los eventos de tarea', { timeout: 90000 }, async () => {
  const unauthorized = await fetch(app.baseUrl + '/api/v1/events', { signal: AbortSignal.timeout(5000) });
  assert.equal(unauthorized.status, 401);

  // Arranca Chrome para que haya frames.
  const started = await httpJson(app.baseUrl + '/api/browser/start', { method: 'POST', body: {} });
  assert.equal(started.status, 200, started.text);
  const stream = await openSse(app.baseUrl + '/api/v1/events?token=' + encodeURIComponent(API_TOKEN));
  try {
    const stateEvent = await stream.waitFor('state', 20000);
    assert.equal(stateEvent.data.version, '1.0.0');
    assert.ok(Array.isArray(stateEvent.data.tabs));
    const frameEvent = await stream.waitFor('frame', 30000);
    assert.match(frameEvent.data.image, /^data:image\/jpeg;base64,/);
    assert.ok(frameEvent.data.image.length > 5000);
    assert.equal(frameEvent.data.width, 1280);
    assert.equal(frameEvent.data.height, 800);
  } finally {
    stream.close();
  }
});

test('demo local sin IA: completa el formulario y devuelve la evidencia exacta', { timeout: 120000 }, async () => {
  const created = await httpJson(app.baseUrl + '/api/v1/tasks', {
    method: 'POST',
    token: API_TOKEN,
    body: { task: 'Probar formulario demo', demo: true, wait: true, timeoutMs: 120000 }
  });
  assert.equal(created.status, 200, created.text);
  const task = created.json.task;
  assert.equal(task.status, 'done', JSON.stringify(task));
  assert.equal(task.result.success, true);
  assert.equal(task.result.evidence, demoEvidence);
  assert.ok(task.steps > 0);
  assert.equal(task.engine, 'rules');
});

test('tarea completa de agente con LLM falso: navega el fixture, rellena y verifica', { timeout: 240000 }, async () => {
  const beforeRequests = fake.requests.length;
  const created = await httpJson(app.baseUrl + '/api/v1/tasks', {
    method: 'POST',
    token: API_TOKEN,
    body: {
      task: 'Abre el formulario de registro del sitio de pruebas, rellénalo con los datos de prueba y comprueba la confirmación.',
      wait: true,
      timeoutMs: 180000
    }
  });
  assert.equal(created.status, 200, created.text);
  const task = created.json.task;
  assert.equal(task.status, 'done', JSON.stringify(task));
  assert.equal(task.result.success, true);
  assert.match(task.result.evidence, /Registro guardado para Cliente de prueba\./);
  assert.match(task.result.evidence, /Servicio: Premium/);
  assert.ok(task.steps >= 5, 'la tarea debe tener varios pasos, tuvo ' + task.steps);

  // El prompt del Navegador incluye la observación con refs reales.
  const navigatorRequests = fake.requests.slice(beforeRequests).filter(request => /Navegador/.test(request.system));
  assert.ok(navigatorRequests.length >= 3, 'debe haber varias llamadas al Navegador');
  assert.ok(navigatorRequests.some(request => /ELEMENTOS INTERACTIVOS/.test(request.user) && /\[e\d+\]/.test(request.user)));
  assert.ok(navigatorRequests.some(request => request.userJson?.tarea));
  // El Verificador recibe la observación actual y propone evidencia.
  const verifierRequests = fake.requests.slice(beforeRequests).filter(request => /Verificador/.test(request.system));
  assert.ok(verifierRequests.length >= 1);
  assert.ok(verifierRequests.some(request => JSON.stringify(request.userJson).includes('Registro guardado')));

  // La tarea se puede consultar y listar.
  const one = await api('/api/v1/tasks/' + task.id);
  assert.equal(one.task.id, task.id);
  const list = await api('/api/v1/tasks?limit=20');
  assert.ok(list.tasks.some(item => item.id === task.id));
  const state = await api('/api/v1/state');
  assert.ok(state.messages.some(item => item.actor === 'Verificador'));
  assert.ok(state.steps.length > 0);
});

test('handoff manual: el agente pide intervención, se pausa y reanuda al devolver el control', { timeout: 180000 }, async () => {
  agentFlavor = 'manual-once';
  manualRequested = false;
  try {
    const created = await httpJson(app.baseUrl + '/api/v1/tasks', {
      method: 'POST',
      token: API_TOKEN,
      body: { task: 'Rellena el formulario de registro del fixture.', wait: false }
    });
    assert.equal(created.status, 202, created.text);
    const id = created.json.task.id;

    // Cuando el agente pide intervención, el servidor pasa a modo manual y espera.
    const manualState = await waitFor(async () => {
      const state = await api('/api/v1/state');
      return state.mode === 'manual' ? state : null;
    }, { timeoutMs: 120000, intervalMs: 200, message: 'que el agente pida control manual' });
    assert.equal(manualState.activeTaskId, id);
    assert.ok(manualState.messages.some(item => /intervenci[oó]n manual|control manual/i.test(item.text)),
      'debe haber un mensaje pidiendo intervención manual');

    // Pausado: no debe terminar mientras el control es manual.
    const pausedSteps = (await api('/api/v1/state')).steps.length;
    await delay(1200);
    const stillPaused = await api('/api/v1/state');
    assert.equal(stillPaused.mode, 'manual');
    assert.equal(stillPaused.steps.length, pausedSteps, 'el agente no debe avanzar en modo manual');

    // Devolver el control reanuda y completa la tarea.
    const resumed = await httpJson(app.baseUrl + '/api/v1/control', {
      method: 'POST',
      token: API_TOKEN,
      body: { mode: 'agent' }
    });
    assert.equal(resumed.status, 200);
    assert.equal(resumed.json.mode, 'agent');
    const finished = await waitTask(id, ['done', 'failed', 'cancelled']);
    assert.equal(finished.status, 'done', JSON.stringify(finished));
    assert.equal(finished.result.success, true);
    assert.match(finished.result.evidence, /Registro guardado para Cliente de prueba\./);
  } finally {
    agentFlavor = 'form';
    manualRequested = false;
  }
});

test('cancelación de tarea en ejecución desde /api/v1/tasks/:id/cancel', { timeout: 120000 }, async () => {
  agentFlavor = 'never';
  try {
    const created = await httpJson(app.baseUrl + '/api/v1/tasks', {
      method: 'POST',
      token: API_TOKEN,
      body: { task: 'Tarea larga que debe cancelarse.', wait: false }
    });
    assert.equal(created.status, 202, created.text);
    const id = created.json.task.id;
    await waitFor(async () => {
      const response = await v1('/api/v1/tasks/' + id);
      return response.json.task.status === 'running';
    }, { timeoutMs: 60000, message: 'que la tarea esté running' });

    const cancelled = await httpJson(app.baseUrl + '/api/v1/tasks/' + id + '/cancel', {
      method: 'POST',
      token: API_TOKEN,
      body: {}
    });
    assert.equal(cancelled.status, 200, cancelled.text);
    assert.equal(cancelled.json.ok, true);
    assert.ok(['running', 'cancelled'].includes(cancelled.json.task.status));

    const finished = await waitTask(id, ['cancelled', 'failed', 'done']);
    assert.equal(finished.status, 'cancelled', JSON.stringify(finished));

    // Cancelar de nuevo ya terminada devuelve 409.
    const again = await httpJson(app.baseUrl + '/api/v1/tasks/' + id + '/cancel', {
      method: 'POST', token: API_TOKEN, body: {}
    });
    assert.equal(again.status, 409);
  } finally {
    agentFlavor = 'form';
  }
});

test('control manual desde la API v1 y validación de modo inválido', { timeout: 60000 }, async () => {
  const manual = await httpJson(app.baseUrl + '/api/v1/control', {
    method: 'POST', token: API_TOKEN, body: { mode: 'manual' }
  });
  assert.equal(manual.status, 200);
  assert.equal(manual.json.mode, 'manual');
  const agent = await httpJson(app.baseUrl + '/api/v1/control', {
    method: 'POST', token: API_TOKEN, body: { mode: 'agent' }
  });
  assert.equal(agent.json.mode, 'agent');
  const invalid = await httpJson(app.baseUrl + '/api/v1/control', {
    method: 'POST', token: API_TOKEN, body: { mode: 'root' }
  });
  assert.equal(invalid.status, 400);
  assert.match(invalid.json.error, /Modo inválido/);
});

test('login interno, sesión por cookie y rotación del token API', { timeout: 120000 }, async () => {
  const oldToken = 'agt_old_token_1234567890';
  const protectedApp = await startApp({
    label: 'e2e-auth',
    env: { APP_PASSWORD: 'clave-segura', AGENT_API_TOKEN: oldToken }
  });
  try {
    const anonymous = await httpJson(protectedApp.baseUrl + '/api/state');
    assert.equal(anonymous.status, 401);
    assert.match(anonymous.json.error, /sesión/i);

    const bad = await httpJson(protectedApp.baseUrl + '/api/login', {
      method: 'POST', body: { password: 'incorrecta' }
    });
    assert.equal(bad.status, 401);
    assert.match(bad.json.error, /Contraseña incorrecta/);

    const login = await httpJson(protectedApp.baseUrl + '/api/login', {
      method: 'POST', body: { password: 'clave-segura' }
    });
    assert.equal(login.status, 200);
    assert.deepEqual(login.json, { ok: true });
    const setCookie = login.headers.get('set-cookie') || '';
    assert.match(setCookie, /navigator_session=[0-9a-f]+/);
    const cookie = setCookie.split(';')[0];

    const authorized = await httpJson(protectedApp.baseUrl + '/api/state', { headers: { cookie } });
    assert.equal(authorized.status, 200);
    assert.equal(authorized.json.version, '1.0.0');
    assert.equal(typeof authorized.json.apiToken, 'string');
    assert.ok(authorized.json.apiToken.length > 10);

    const rotated = await httpJson(protectedApp.baseUrl + '/api/settings/rotate-token', {
      method: 'POST', headers: { cookie }, body: {}
    });
    assert.equal(rotated.status, 200);
    const newToken = rotated.json.apiToken;
    assert.match(newToken, /^agt_/);
    assert.notEqual(newToken, oldToken);

    const oldHealth = await httpJson(protectedApp.baseUrl + '/api/v1/health', { token: oldToken });
    assert.equal(oldHealth.status, 401);
    const newHealth = await httpJson(protectedApp.baseUrl + '/api/v1/health', { token: newToken });
    assert.equal(newHealth.status, 200);
    assert.equal(newHealth.json.ok, true);

    // La cookie interna no sirve como token Bearer.
    const cookieAsToken = await httpJson(protectedApp.baseUrl + '/api/v1/health', {
      headers: { authorization: 'Bearer ' + cookie }
    });
    assert.equal(cookieAsToken.status, 401);
  } finally {
    await protectedApp.stop();
  }
});

// Verificación estática adicional del fixture: el diálogo tiene el mensaje esperado.
test('fixture de diálogo expone el mensaje confirm() esperado', () => {
  assert.match(DIALOG_MESSAGE, /Confirmas/);
  assert.equal(formConfirmation(), 'Registro guardado para Cliente de prueba. Servicio: Premium. Correo: ' +
    'cliente@example.com. Términos aceptados: sí. Notas: Solicitud de prueba.');
});
