// Pruebas E2E del navegador real (Chrome vía Playwright) y de /api/v1/browser/*.
// Usa el sitio local test/fixtures/site.mjs y un servidor con DATA_DIR temporal.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  startSite,
  formConfirmation,
  FORM_DEFAULTS,
  DYNAMIC_RESULT,
  POPUP_TEXT,
  DOWNLOAD_CONTENT,
  IFRAME_RESULT,
  DIALOG_MESSAGE,
  DIALOG_ACCEPTED
} from './fixtures/site.mjs';
import { startApp, httpJson, launchChrome, waitFor, API_TOKEN } from './helpers.mjs';

let app;
let site;
let chrome;
const token = API_TOKEN;

before(async () => {
  site = await startSite();
  app = await startApp({ label: 'e2e-browser' });
});

after(async () => {
  await chrome?.close().catch(() => {});
  await app?.stop();
  await site?.close();
});

async function api(path, { method = 'GET', body, timeoutMs = 120000 } = {}) {
  const response = await httpJson(app.baseUrl + path, { method, token, body, timeoutMs });
  assert.equal(response.status, 200, method + ' ' + path + ' devolvió ' + response.status + ': ' + response.text.slice(0, 400));
  return response.json;
}

async function runAction(action, { observe = false, timeoutMs = 120000 } = {}) {
  const body = { action, observe };
  const response = await httpJson(app.baseUrl + '/api/v1/browser/actions', { method: 'POST', token, body, timeoutMs });
  assert.equal(response.status, 200, 'la acción ' + JSON.stringify(action) + ' devolvió ' +
    response.status + ': ' + response.text.slice(0, 400));
  assert.equal(response.json.ok, true);
  return response.json;
}

async function observe({ maxElements, maxText } = {}) {
  const body = {};
  if (maxElements !== undefined) body.maxElements = maxElements;
  if (maxText !== undefined) body.maxText = maxText;
  return (await api('/api/v1/browser/observe', { method: 'POST', body })).observation;
}

async function waitObservation(predicate, { timeoutMs = 20000, message = 'observación' } = {}) {
  return waitFor(async () => {
    const observation = await observe();
    return predicate(observation) ? observation : null;
  }, { timeoutMs, intervalMs: 250, message });
}

function elementByName(observation, text) {
  const needle = text.toLowerCase();
  return (observation.elements || []).find(element => String(element.name || '').toLowerCase().includes(needle));
}

async function state() {
  return api('/api/v1/state');
}

test('UI: carga, SSE en vivo, frames visibles, barra de dirección y control sin errores de consola', { timeout: 120000 }, async () => {
  const consoleErrors = [];
  chrome = await launchChrome();
  const page = await chrome.newPage({ viewport: { width: 1440, height: 950 } });
  page.on('pageerror', error => consoleErrors.push('pageerror: ' + error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/favicon/i.test(text)) return;
    consoleErrors.push('console: ' + text);
  });
  try {
    const response = await page.goto(app.baseUrl + '/', { waitUntil: 'domcontentloaded' });
    assert.equal(response.status(), 200);
    assert.match(await page.title(), /Navegador Agente/);
    // SSE conectado y estado real pintado por la UI.
    await page.locator('#connection-label').waitFor({ state: 'visible', timeout: 20000 });
    await waitFor(async () => (await page.locator('#connection-label').innerText()).trim() === 'En vivo', {
      timeoutMs: 20000, message: 'SSE "En vivo" en la UI'
    });
    await page.locator('#version-pill').waitFor({ state: 'visible' });
    assert.match(await page.locator('#version-pill').innerText(), /1\.0\.0/);
    assert.match(await page.locator('#real-badge').innerText(), /NAVEGADOR REAL/i);

    // Arranca Chrome desde el servidor y comprueba que llegan frames JPEG a la UI.
    const started = await httpJson(app.baseUrl + '/api/browser/start', { method: 'POST', body: {} });
    assert.equal(started.status, 200, started.text);
    await page.waitForFunction(() => {
      const image = document.querySelector('#browser-frame');
      return Boolean(image && image.src && image.src.startsWith('data:image/') && image.src.length > 5000);
    }, undefined, { timeout: 30000 });
    await page.locator('#browser-frame').waitFor({ state: 'visible' });
    const stateAfterStart = await state();
    assert.equal(stateAfterStart.browserReady, true);
    assert.ok(Array.isArray(stateAfterStart.tabs) && stateAfterStart.tabs.length >= 1);

    // Barra de dirección funcional (navega en modo agente).
    await page.locator('#address').fill(site.url + '/form');
    await page.locator('#address').press('Enter');
    await waitFor(async () => (await state()).url === site.url + '/form', {
      timeoutMs: 30000, message: 'que la barra de dirección navegue al formulario'
    });

    // Traspaso manual y vuelta al agente desde la UI.
    await page.locator('#control-button').click();
    await waitFor(async () => (await state()).mode === 'manual', { timeoutMs: 20000, message: 'modo manual' });
    await waitFor(async () => /MANUAL/i.test(await page.locator('#mode-pill').innerText()), {
      timeoutMs: 5000, message: 'que la UI pinte MODO MANUAL'
    });
    await page.locator('#control-button').click();
    await waitFor(async () => (await state()).mode === 'agent', { timeoutMs: 20000, message: 'vuelta al modo agente' });
    await waitFor(async () => /AGENTE/i.test(await page.locator('#mode-pill').innerText()), {
      timeoutMs: 5000, message: 'que la UI pinte MODO AGENTE'
    });

    // La UI refleja el estado sin errores de consola.
    const finalState = await state();
    assert.equal(finalState.mode, 'agent');
    assert.equal(finalState.realBrowsing, true);
    assert.ok(Array.isArray(finalState.steps));
    assert.ok(Array.isArray(finalState.messages));
    assert.ok(Array.isArray(finalState.tasks));
    assert.deepEqual(consoleErrors, []);
  } finally {
    await page.close();
  }
});

test('acciones v1: goto, observe, click por texto y ref, fill, select, check, press, scroll, back, wait, extract', { timeout: 180000 }, async () => {
  // goto con observación incluida
  let result = await runAction({ type: 'goto', url: site.url + '/' }, { observe: true });
  assert.equal(result.action.type, 'goto');
  assert.ok(result.observation, 'observe:true debe devolver observation');
  assert.equal(result.observation.url, site.url + '/');
  assert.match(result.observation.text, /Inicio del sitio de pruebas/);
  assert.ok(result.observation.elements.length > 0, 'la observación debe incluir elementos');
  assert.ok(result.observation.elements.every(element => /^(?:f\d+)?e\d+$/.test(element.ref)));
  assert.equal(typeof result.observation.readyState, 'string');
  assert.ok(result.observation.viewport.width > 0);

  // click por texto
  result = await runAction({ type: 'click', text: 'Formulario de registro' }, { observe: true });
  assert.match(result.observation.url, /\/form$/);
  assert.match(result.observation.text, /Formulario de registro/);

  // click por selector
  result = await runAction({ type: 'click', selector: 'a[href="/"]' }, { observe: true });
  assert.equal(result.observation.url, site.url + '/');

  // click por ref (y goto de nuevo al formulario)
  await runAction({ type: 'goto', url: site.url + '/form' });
  let observation = await observe();
  const linkHome = elementByName(observation, 'Inicio');
  assert.ok(linkHome?.ref, 'debe existir el enlace Inicio con ref');
  result = await runAction({ type: 'click', ref: linkHome.ref }, { observe: true });
  assert.equal(result.observation.url, site.url + '/');

  // Rellenar el formulario por refs: fill, select, check, press y submit.
  await runAction({ type: 'goto', url: site.url + '/form' });
  observation = await observe();
  const nameInput = elementByName(observation, 'Nombre');
  const emailInput = elementByName(observation, 'Email');
  const serviceSelect = elementByName(observation, 'Servicio');
  const termsCheckbox = elementByName(observation, 'Acepto los términos');
  const notesTextarea = elementByName(observation, 'Notas');
  for (const [label, element] of [['Nombre', nameInput], ['Email', emailInput], ['Servicio', serviceSelect],
    ['Acepto los términos', termsCheckbox], ['Notas', notesTextarea]]) {
    assert.ok(element?.ref, 'falta el elemento «' + label + '» en la observación');
    assert.equal(element.frame, 'f0');
  }
  await runAction({ type: 'fill', ref: nameInput.ref, value: FORM_DEFAULTS.name });
  await runAction({ type: 'fill', ref: emailInput.ref, value: FORM_DEFAULTS.email });
  // press con ref (Tab) no debe romper el formulario.
  await runAction({ type: 'press', key: 'Tab', ref: emailInput.ref });
  await runAction({ type: 'select', ref: serviceSelect.ref, label: 'Premium' });
  await runAction({ type: 'check', ref: termsCheckbox.ref });
  await runAction({ type: 'fill', ref: notesTextarea.ref, value: FORM_DEFAULTS.notes });

  observation = await observe();
  assert.equal(elementByName(observation, 'Nombre').value, FORM_DEFAULTS.name);
  assert.equal(elementByName(observation, 'Email').value, FORM_DEFAULTS.email);
  assert.equal(elementByName(observation, 'Servicio').value, 'premium');
  assert.equal(elementByName(observation, 'Acepto los términos').checked, true);
  assert.equal(elementByName(observation, 'Notas').value, FORM_DEFAULTS.notes);
  const submitButton = elementByName(observation, 'Enviar registro');
  assert.ok(submitButton?.ref);
  result = await runAction({ type: 'click', ref: submitButton.ref }, { observe: true });
  const confirmation = formConfirmation();
  assert.ok(result.observation.text.includes(confirmation),
    'falta la confirmación exacta tras el envío: ' + confirmation);
  assert.match(result.observation.text, /Registro guardado para Cliente de prueba\./);

  // Dblclick sobre un enlace del inicio no navega si el texto está presente (acción admitida).
  await runAction({ type: 'goto', url: site.url + '/' });
  result = await runAction({ type: 'dblclick', text: 'Contenido dinámico' });
  assert.equal(result.result.ok, true);

  // wait: por selector (contenido dinámico tras 400ms) y por ms medido.
  await runAction({ type: 'goto', url: site.url + '/dynamic' });
  result = await runAction({ type: 'wait', selector: '#resultado', state: 'visible' }, { observe: true });
  assert.ok(result.observation.text.includes(DYNAMIC_RESULT), 'el resultado dinámico debe ser visible');
  const started = Date.now();
  await runAction({ type: 'wait', ms: 250 });
  assert.ok(Date.now() - started >= 200, 'wait ms debe esperar al menos el tiempo indicado');

  // scroll por delta, por destino y hasta un ref.
  await runAction({ type: 'scroll', deltaY: 300 });
  await runAction({ type: 'scroll', to: 'bottom' });
  observation = await observe();
  const homeLink = elementByName(observation, 'Inicio');
  assert.ok(homeLink?.ref);
  await runAction({ type: 'scroll', ref: homeLink.ref });

  // extract text/html/links (desde el inicio, que tiene enlaces de navegación).
  await runAction({ type: 'goto', url: site.url + '/' });
  result = await runAction({ type: 'extract', what: 'text', selector: 'body', limit: 500 });
  assert.equal(result.result.extract.what, 'text');
  assert.ok(String(result.result.extract.value).length > 0);
  result = await runAction({ type: 'extract', what: 'links', limit: 10 });
  assert.equal(result.result.extract.what, 'links');
  assert.ok(Array.isArray(result.result.extract.value) && result.result.extract.value.length >= 1);
  assert.ok(result.result.extract.value.some(link => /Formulario/.test(link.text)));

  // back y forward reales con historial.
  await runAction({ type: 'goto', url: site.url + '/' });
  await runAction({ type: 'goto', url: site.url + '/form' });
  result = await runAction({ type: 'back' }, { observe: true });
  assert.equal(result.observation.url, site.url + '/');
  result = await runAction({ type: 'forward' }, { observe: true });
  assert.match(result.observation.url, /\/form$/);

  // reload.
  result = await runAction({ type: 'reload' }, { observe: true });
  assert.match(result.observation.url, /\/form$/);
});

test('formulario real: completado y verificado por observación con confirmación exacta', { timeout: 120000 }, async () => {
  await runAction({ type: 'goto', url: site.url + '/form' });
  let observation = await observe();
  for (const [label, value] of [['Nombre', FORM_DEFAULTS.name], ['Email', FORM_DEFAULTS.email], ['Notas', FORM_DEFAULTS.notes]]) {
    const element = elementByName(observation, label);
    assert.ok(element?.ref, 'falta ' + label);
    await runAction({ type: 'fill', ref: element.ref, value });
    observation = await observe();
  }
  const service = elementByName(observation, 'Servicio');
  await runAction({ type: 'select', ref: service.ref, value: 'premium' });
  observation = await observe();
  assert.equal(elementByName(observation, 'Servicio').value, 'premium');

  const terms = elementByName(observation, 'Acepto los términos');
  await runAction({ type: 'check', ref: terms.ref });
  observation = await observe();
  assert.equal(elementByName(observation, 'Acepto los términos').checked, true);

  const submit = elementByName(observation, 'Enviar registro');
  await runAction({ type: 'click', ref: submit.ref });
  observation = await waitObservation(o => o.text.includes(formConfirmation()), { message: 'confirmación del formulario' });
  assert.ok(observation.text.includes(formConfirmation()));
  const confirmationLine = observation.text.split('\n').map(line => line.trim()).find(line => line.startsWith('Registro guardado'));
  assert.equal(confirmationLine, formConfirmation());
});

test('pestañas: popup de window.open, listar, cambiar y cerrar', { timeout: 120000 }, async () => {
  await runAction({ type: 'goto', url: site.url + '/popup' });
  let observation = await observe();
  const openButton = elementByName(observation, 'Abrir ventana emergente');
  assert.ok(openButton?.ref);
  const clicked = await runAction({ type: 'click', ref: openButton.ref });
  const tabsAfterClick = await waitFor(async () => {
    const { tabs } = await api('/api/v1/browser/tabs');
    return tabs.length >= 2 ? tabs : null;
  }, { timeoutMs: 20000, message: 'que el popup se registre como pestaña' });
  assert.ok(tabsAfterClick.length >= 2);
  assert.ok(clicked.result.newTab || tabsAfterClick.some(tab => tab.active));

  observation = await waitObservation(o => o.url.includes('/popup-target'), { message: 'pestaña del popup activa' });
  assert.ok(observation.text.includes(POPUP_TEXT));
  const popupTab = tabsAfterClick.find(tab => tab.url.includes('/popup-target'));
  const sourceTab = tabsAfterClick.find(tab => tab.url.includes('/popup') && !tab.url.includes('-target'));
  assert.ok(popupTab?.id, 'debe existir la pestaña del popup');
  assert.ok(sourceTab?.id, 'debe existir la pestaña original');
  assert.equal(popupTab.active, true);

  // switch a la pestaña original.
  const switched = await api('/api/v1/browser/tabs', { method: 'POST', body: { op: 'switch', id: sourceTab.id } });
  assert.ok(switched.url.includes('/popup') && !switched.url.includes('-target'));
  assert.ok(switched.tabs.some(tab => tab.id === sourceTab.id && tab.active));

  // cerrar la pestaña del popup.
  const closed = await api('/api/v1/browser/tabs', { method: 'POST', body: { op: 'close', id: popupTab.id } });
  assert.ok(!closed.tabs.some(tab => tab.id === popupTab.id), 'la pestaña cerrada no debe listarse');

  // abrir una pestaña nueva por API y cerrarla.
  const created = await api('/api/v1/browser/tabs', { method: 'POST', body: { op: 'new', url: site.url + '/form' } });
  assert.match(created.url, /\/form$/);
  const createdTab = created.tabs.find(tab => tab.url.includes('/form'));
  assert.ok(createdTab?.id);
  const closedNew = await api('/api/v1/browser/tabs', { method: 'POST', body: { op: 'close', id: createdTab.id } });
  assert.ok(!closedNew.tabs.some(tab => tab.id === createdTab.id));
});

test('descarga registrada de informe.txt y archivo real en DATA_DIR/downloads', { timeout: 120000 }, async () => {
  await runAction({ type: 'goto', url: site.url + '/download' });
  const observation = await observe();
  const link = elementByName(observation, 'Descargar informe');
  assert.ok(link?.ref);
  await runAction({ type: 'click', ref: link.ref });
  const withDownload = await waitObservation(o => (o.downloads || []).some(item => item.name.includes('informe')),
    { message: 'descarga registrada en la observación' });
  const download = withDownload.downloads.find(item => item.name.includes('informe'));
  assert.ok(download);
  assert.equal(download.name, 'informe.txt');
  assert.ok(download.size > 0);

  const downloaded = await waitFor(async () => {
    try {
      const files = await readdir(app.dataDir + '/downloads');
      return files.find(name => name.includes('informe')) || null;
    } catch {
      return null;
    }
  }, { timeoutMs: 15000, message: 'archivo descargado en disco' });
  assert.equal(await readFile(join(app.dataDir, 'downloads', downloaded), 'utf8'), DOWNLOAD_CONTENT);
});

test('iframe same-origin: botón interno interactuable por ref fNeM', { timeout: 120000 }, async () => {
  await runAction({ type: 'goto', url: site.url + '/iframe' });
  let observation = await observe();
  assert.ok(observation.frames.length >= 2, 'la observación debe listar el iframe');
  assert.ok(observation.frames.some(frame => frame.id !== 'f0' && frame.url.includes('/iframe-inner')));
  const innerButton = (observation.elements || []).find(element =>
    /^f\d+e\d+$/.test(element.ref) && /Botón en iframe/.test(element.name));
  assert.ok(innerButton?.ref, 'debe existir el botón del iframe con ref fNeM');
  await runAction({ type: 'click', ref: innerButton.ref });
  observation = await waitObservation(o => o.text.includes(IFRAME_RESULT), { message: 'resultado del iframe' });
  assert.ok(observation.text.includes(IFRAME_RESULT));
});

test('diálogo confirm: se acepta según DIALOG_POLICY y queda registrado en la observación', { timeout: 120000 }, async () => {
  await runAction({ type: 'goto', url: site.url + '/dialog' });
  let observation = await observe();
  const button = elementByName(observation, 'Mostrar confirmación');
  assert.ok(button?.ref);
  await runAction({ type: 'click', ref: button.ref });
  observation = await waitObservation(o => (o.dialogs || []).length >= 1, { message: 'diálogo registrado' });
  const dialog = observation.dialogs.at(-1);
  assert.equal(dialog.type, 'confirm');
  assert.equal(dialog.message, DIALOG_MESSAGE);
  observation = await waitObservation(o => o.text.includes(DIALOG_ACCEPTED), { message: 'confirmación aceptada visible' });
  assert.ok(observation.text.includes(DIALOG_ACCEPTED));
});

test('screenshot v1 devuelve JPEG y PNG reales', { timeout: 60000 }, async () => {
  for (const [format, signature] of [['jpeg', [0xff, 0xd8]], ['png', [0x89, 0x50, 0x4e, 0x47]]]) {
    const response = await fetch(app.baseUrl + '/api/v1/browser/screenshot?format=' + format + '&quality=70', {
      headers: { authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(30000)
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', new RegExp('image/' + format));
    const buffer = Buffer.from(await response.arrayBuffer());
    assert.ok(buffer.length > 1000, 'la captura debe tener contenido');
    signature.forEach((byte, index) => assert.equal(buffer[index], byte));
  }
});

test('openapi.json v1 describe las rutas públicas', { timeout: 30000 }, async () => {
  const document = await api('/api/v1/openapi.json');
  assert.equal(document.openapi, '3.1.0');
  assert.match(document.info.version, /1\.0\.0/);
  for (const route of ['/api/v1/health', '/api/v1/tasks', '/api/v1/browser/actions', '/api/v1/browser/observe',
    '/api/v1/browser/screenshot', '/api/v1/browser/tabs', '/api/v1/events']) {
    assert.ok(document.paths[route], 'openapi debe incluir ' + route);
  }
});

test('navegación externa real a example.com (título "Example Domain") o skip por red', { timeout: 90000 }, async (t) => {
  let result;
  try {
    result = await runAction({ type: 'goto', url: 'https://example.com' }, { observe: true, timeoutMs: 60000 });
  } catch (error) {
    t.skip('sin red externa: ' + error.message.split('\n')[0].slice(0, 200));
    return;
  }
  assert.match(result.observation.url, /^https:\/\/example\.com\/?$/);
  assert.match(result.observation.title, /Example Domain/);
  assert.ok(result.observation.text.length > 0, 'la página externa debe tener texto visible');
});
