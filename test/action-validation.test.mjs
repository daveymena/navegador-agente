// Pruebas unitarias de actions.mjs (normalización/validación) y política de URLs de browser.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {
  ACTION_TYPES,
  ActionError,
  normalizeAction,
  validateAction,
  describeAction,
  assertAllowedUrl
} from '../actions.mjs';
import { BrowserError, normalizeUrl } from '../browser.mjs';
import { loadConfig } from '../config.mjs';

const tempData = () => path.join(tmpdir(), 'navegador-actions-test-' + process.pid);

function config(extra = {}) {
  return loadConfig({ DATA_DIR: tempData(), PORT: '3999', ...extra });
}

test('actions: ACTION_TYPES contiene todos los tipos del contrato y está congelado', () => {
  assert(Array.isArray(ACTION_TYPES));
  assert(Object.isFrozen(ACTION_TYPES));
  for (const type of [
    'goto', 'navigate', 'click', 'dblclick', 'fill', 'type', 'select', 'check', 'uncheck',
    'press', 'hover', 'scroll', 'wait', 'back', 'forward', 'reload', 'tab', 'upload', 'extract'
  ]) {
    assert.ok(ACTION_TYPES.includes(type), 'falta el tipo ' + type);
  }
});

test('actions: normaliza las acciones válidas del contrato', () => {
  assert.deepEqual(normalizeAction({ type: 'goto', url: 'https://example.com' }), { type: 'goto', url: 'https://example.com' });
  assert.deepEqual(normalizeAction({ action: 'navigate', url: 'http://127.0.0.1:9/a' }), { type: 'navigate', url: 'http://127.0.0.1:9/a' });
  assert.deepEqual(normalizeAction({ type: 'click', ref: 'e12' }), { type: 'click', ref: 'e12' });
  assert.deepEqual(normalizeAction({ type: 'click', selector: '#enviar' }), { type: 'click', selector: '#enviar' });
  assert.deepEqual(normalizeAction({ type: 'click', text: 'Aceptar' }), { type: 'click', text: 'Aceptar' });
  assert.deepEqual(normalizeAction({ type: 'dblclick', ref: 'f3e2' }), { type: 'dblclick', ref: 'f3e2' });
  assert.deepEqual(normalizeAction({ type: 'hover', text: 'Menú' }), { type: 'hover', text: 'Menú' });
  assert.deepEqual(
    normalizeAction({ type: 'fill', ref: 'e3', value: 'texto', submit: true }),
    { type: 'fill', ref: 'e3', value: 'texto', submit: true }
  );
  assert.deepEqual(normalizeAction({ type: 'type', ref: 'e3', value: 'hola', delay: 30 }), { type: 'type', ref: 'e3', value: 'hola', delay: 30 });
  assert.deepEqual(normalizeAction({ type: 'select', ref: 'e5', value: 'premium' }), { type: 'select', ref: 'e5', value: 'premium' });
  assert.deepEqual(normalizeAction({ type: 'select', ref: 'e5', label: 'Premium' }), { type: 'select', ref: 'e5', label: 'Premium' });
  assert.deepEqual(normalizeAction({ type: 'select', ref: 'e5', index: '2' }), { type: 'select', ref: 'e5', index: 2 });
  assert.deepEqual(normalizeAction({ type: 'check', ref: 'e7' }), { type: 'check', ref: 'e7' });
  assert.deepEqual(normalizeAction({ type: 'uncheck', ref: 'e7' }), { type: 'uncheck', ref: 'e7' });
  assert.deepEqual(normalizeAction({ type: 'press', key: 'Enter', ref: 'e3' }), { type: 'press', key: 'Enter', ref: 'e3' });
  assert.deepEqual(normalizeAction({ type: 'scroll', deltaY: '500' }), { type: 'scroll', deltaY: 500 });
  assert.deepEqual(normalizeAction({ type: 'scroll', ref: 'e9' }), { type: 'scroll', ref: 'e9' });
  assert.deepEqual(normalizeAction({ type: 'scroll', to: 'bottom' }), { type: 'scroll', to: 'bottom' });
  assert.deepEqual(normalizeAction({ type: 'wait', ms: '1000' }), { type: 'wait', ms: 1000 });
  assert.deepEqual(normalizeAction({ type: 'wait', selector: '#resultado', state: 'visible' }), { type: 'wait', selector: '#resultado', state: 'visible' });
  assert.deepEqual(normalizeAction({ type: 'back' }), { type: 'back' });
  assert.deepEqual(normalizeAction({ type: 'forward' }), { type: 'forward' });
  assert.deepEqual(normalizeAction({ type: 'reload' }), { type: 'reload' });
  assert.deepEqual(normalizeAction({ type: 'tab', op: 'new', url: 'https://example.com' }), { type: 'tab', op: 'new', url: 'https://example.com' });
  assert.deepEqual(normalizeAction({ type: 'tab', op: 'switch', id: 'tab-2' }), { type: 'tab', op: 'switch', id: 'tab-2' });
  assert.deepEqual(normalizeAction({ type: 'tab', op: 'close', id: 'tab-2' }), { type: 'tab', op: 'close', id: 'tab-2' });
  assert.deepEqual(normalizeAction({ type: 'upload', ref: 'e8', name: 'archivo.pdf' }), { type: 'upload', ref: 'e8', name: 'archivo.pdf' });
  assert.deepEqual(normalizeAction({ type: 'extract', what: 'links', selector: 'body', limit: '100' }), { type: 'extract', what: 'links', selector: 'body', limit: 100 });
});

test('actions: rechaza tipos desconocidos y entradas que no son objeto', () => {
  for (const input of [null, undefined, 'click', 42, [], ['click']]) {
    assert.throws(() => normalizeAction(input), error => error instanceof ActionError && error.code === 'invalid_action', JSON.stringify(input));
  }
  assert.throws(() => normalizeAction({ type: 'publish' }), /no permitida/);
  assert.throws(() => normalizeAction({ type: 'ejecutar' }), error => error.code === 'unknown_action');
  assert.throws(() => normalizeAction({}), /no permitida/);
});

test('actions: exige los campos mínimos por tipo', () => {
  const cases = [
    [{ type: 'goto' }, 'missing_url'],
    [{ type: 'navigate' }, 'missing_url'],
    [{ type: 'click' }, 'missing_target'],
    [{ type: 'dblclick' }, 'missing_target'],
    [{ type: 'hover' }, 'missing_target'],
    [{ type: 'fill', ref: 'e1' }, 'missing_value'],
    [{ type: 'fill', value: 'x' }, 'missing_target'],
    [{ type: 'type', ref: 'e1' }, 'missing_value'],
    [{ type: 'select', ref: 'e1' }, 'missing_value'],
    [{ type: 'check' }, 'missing_target'],
    [{ type: 'uncheck' }, 'missing_target'],
    [{ type: 'press' }, 'missing_key'],
    [{ type: 'tab', op: 'explotar' }, 'invalid_value'],
    [{ type: 'upload', ref: 'e1' }, 'missing_name'],
    [{ type: 'upload', name: 'a.txt' }, 'missing_target'],
    [{ type: 'extract', what: 'cookies' }, 'invalid_value'],
    [{ type: 'scroll', to: 'arriba' }, 'invalid_value'],
    [{ type: 'scroll', deltaY: 'mucho' }, 'invalid_value']
  ];
  for (const [input, code] of cases) {
    assert.throws(() => normalizeAction(input), error => error instanceof ActionError && error.code === code,
      JSON.stringify(input) + ' debería fallar con ' + code);
  }
});

test('actions: valida referencias e impide refs obsoletas frente a la observación', () => {
  assert.throws(() => normalizeAction({ type: 'click', ref: 'e' }), error => error.code === 'invalid_ref');
  assert.throws(() => normalizeAction({ type: 'click', ref: 'x12' }), error => error.code === 'invalid_ref');
  assert.throws(() => normalizeAction({ type: 'click', ref: 'e12 extra' }), error => error.code === 'invalid_ref');

  const observation = { elements: [{ ref: 'e1' }, { ref: 'f2e3' }] };
  assert.deepEqual(validateAction({ type: 'click', ref: 'e1' }, { observation }), { type: 'click', ref: 'e1' });
  assert.deepEqual(validateAction({ type: 'click', ref: 'f2e3' }, { observation }), { type: 'click', ref: 'f2e3' });
  assert.throws(
    () => validateAction({ type: 'click', ref: 'e9' }, { observation }),
    error => error instanceof ActionError && error.code === 'stale_ref'
  );
  // Sin observación no se exige que el ref exista.
  assert.deepEqual(validateAction({ type: 'click', ref: 'e9' }), { type: 'click', ref: 'e9' });
});

test('actions: describeAction produce resúmenes legibles en español', () => {
  assert.equal(describeAction({ type: 'click', ref: 'e12' }), 'Clic en [e12]');
  assert.match(describeAction({ type: 'fill', ref: 'e3', value: 'hola' }), /Escribir «hola» en \[e3\]/);
  assert.equal(describeAction({ type: 'goto', url: 'https://example.com' }), 'Abrir https://example.com');
  assert.equal(describeAction({ type: 'press', key: 'Enter' }), 'Pulsar Enter');
  assert.match(describeAction({ type: 'wait', ms: 500 }), /Esperar 500ms/);
  assert.equal(describeAction({ type: 'back' }), 'Volver atrás');
  for (const type of ACTION_TYPES) {
    assert.equal(typeof describeAction({ type }), 'string');
    assert.ok(describeAction({ type }).length > 0);
  }
});

test('urls: normalizeUrl acepta HTTP/HTTPS sin credenciales y añade https', () => {
  const cfg = config();
  assert.equal(normalizeUrl('https://example.com', cfg), 'https://example.com/');
  assert.equal(normalizeUrl('http://127.0.0.1:3200/form', cfg), 'http://127.0.0.1:3200/form');
  assert.equal(normalizeUrl('example.com', cfg), 'https://example.com/');
  assert.equal(normalizeUrl('example.com/ruta?x=1', cfg), 'https://example.com/ruta?x=1');
  assert.equal(
    normalizeUrl('ejemplo de prueba', cfg, { search: true }),
    'https://duckduckgo.com/?q=ejemplo%20de%20prueba'
  );
  assert.equal(assertAllowedUrl('https://example.com', cfg), 'https://example.com/');
});

test('urls: normalizeUrl bloquea esquemas peligrosos, credenciales y basura', () => {
  const cfg = config();
  const blocked = [
    ['javascript:alert(1)', 'blocked_scheme'],
    ['file:///C:/secreto.txt', 'blocked_scheme'],
    ['data:text/html,<h1>x</h1>', 'blocked_scheme'],
    ['chrome://settings', 'blocked_scheme'],
    ['about:blank', 'blocked_scheme'],
    ['view-source:https://example.com', 'blocked_scheme'],
    ['blob:https://example.com/uuid', 'blocked_scheme'],
    ['http://usuario:clave@example.com', 'blocked_credentials'],
    ['', 'invalid_url'],
    ['   ', 'invalid_url'],
    ['ftp://example.com/archivo', 'invalid_url'],
    ['ruta sin dominio', 'invalid_url']
  ];
  for (const [input, code] of blocked) {
    assert.throws(
      () => normalizeUrl(input, cfg, { search: false }),
      error => error instanceof BrowserError && error.code === code,
      input + ' debería fallar con ' + code
    );
  }
  assert.throws(() => normalizeUrl('x'.repeat(3000), cfg), /demasiado larga/);
});

test('urls: la política de red privada respeta allowPrivate', () => {
  const restricted = config({ ALLOW_PRIVATE_NETWORK: '0' });
  assert.equal(restricted.allowPrivate, false);
  for (const host of ['http://127.0.0.1:3000/a', 'http://localhost:3000/a', 'http://192.168.1.10/a',
    'http://10.0.0.5/a', 'http://169.254.1.1/a']) {
    assert.throws(
      () => normalizeUrl(host, restricted),
      error => error instanceof BrowserError && error.code === 'blocked_private',
      host
    );
  }
  assert.equal(normalizeUrl('https://example.com', restricted), 'https://example.com/');

  const open = config(); // host local => allowPrivate true por defecto
  assert.equal(open.allowPrivate, true);
  assert.equal(normalizeUrl('http://192.168.1.10/a', open), 'http://192.168.1.10/a');
});

test('urls: en modo demo aislado solo se permite la URL del formulario demo', () => {
  const cfg = config({ ALLOW_EXTERNAL_BROWSING: '0', PORT: '3999' });
  assert.equal(cfg.allowExternal, false);
  assert.equal(cfg.demo.url, 'http://127.0.0.1:3999/demo');
  assert.equal(normalizeUrl('http://127.0.0.1:3999/demo', cfg), 'http://127.0.0.1:3999/demo');
  assert.throws(
    () => normalizeUrl('https://example.com', cfg),
    error => error instanceof BrowserError && error.code === 'demo_only'
  );
  assert.throws(
    () => normalizeUrl('http://127.0.0.1:3999/otra', cfg),
    error => error instanceof BrowserError && error.code === 'demo_only'
  );
  // La comprobación de red privada va antes que la de demo, así que se permite la URL local demo.
  assert.throws(
    () => assertAllowedUrl('https://example.com', cfg),
    error => error instanceof BrowserError
  );
});
