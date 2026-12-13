import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { accionDesdeComando, motivoDeRiesgo } from '../atlas-control.mjs';
import { startApp } from './helpers.mjs';

test('clasifica acciones públicas o irreversibles', () => {
  const obs = { elements: [{ ref: 'e1', name: 'Publicar' }, { ref: 'e2', name: 'Ver más' }, { ref: 'e3', name: 'Buscar en Facebook' }, { ref: 'e4', name: 'Me gusta' }] };
  assert.match(motivoDeRiesgo({ type: 'click', ref: 'e1' }, obs), /Publicar/);
  assert.match(motivoDeRiesgo({ type: 'click', ref: 'e4' }, obs), /Me gusta/);
  assert.equal(motivoDeRiesgo({ type: 'click', ref: 'e2' }, obs), null);
  assert.match(motivoDeRiesgo({ type: 'click', text: 'Enviar mensaje' }), /Enviar/);
  assert.match(motivoDeRiesgo({ type: 'press', key: 'Enter', ref: 'e2' }, obs), /Enter/);
  assert.equal(motivoDeRiesgo({ type: 'press', key: 'Enter', ref: 'e3' }, obs), null);
  assert.match(motivoDeRiesgo({ type: 'fill', ref: 'e2', value: 'x', submit: true }, obs), /formulario/);
  assert.equal(motivoDeRiesgo({ type: 'fill', ref: 'e2', value: 'Publicar' }, obs), null);
  assert.equal(motivoDeRiesgo({ type: 'scroll', deltaY: 300 }), null);
});

test('traduce solo comandos admitidos', () => {
  assert.equal(accionDesdeComando({ accion: 'publicar_marketplace' }).status, 403);
  assert.deepEqual(accionDesdeComando({ accion: 'click', ref: 'e5' }).action, { type: 'click', ref: 'e5' });
  assert.deepEqual(accionDesdeComando({ accion: 'escribir', campo: 'Título', valor: 'Hola' }).action, { type: 'fill', text: 'Título', value: 'Hola', submit: false });
  assert.equal(accionDesdeComando({ accion: 'tecla', tecla: 'F12' }).status, 400);
  assert.equal(accionDesdeComando({ accion: 'click' }).status, 400);
});

const secret = 'b2'.repeat(32);
function sign(scope, command, sub = 7) {
  const body = Buffer.from(JSON.stringify({ aud: 'navegador-ventaspro', scope, sub, exp: Date.now() + 25_000,
    nonce: randomBytes(16).toString('hex'), command })).toString('base64url');
  return body + '.' + createHmac('sha256', Buffer.from(secret, 'hex')).update(body).digest('hex');
}

test('el control de Atlas exige firma del negocio y confirmación para clics finales', async () => {
  const app = await startApp({ env: { APP_PASSWORD: 'ClaveFicticia123', PUBLIC_ACCESS: '0', ALLOW_PRIVATE_NETWORK: '0',
    VENTASPRO_EMBED: '1', VENTASPRO_BRIDGE_SECRET: secret, VENTASPRO_PANEL_TENANT_ID: '7' } });
  try {
    const control = ticket => fetch(app.baseUrl + '/api/ventaspro/control', { method: 'POST', body: JSON.stringify({ ticket }) });
    assert.equal((await control(sign('control', { accion: 'ver' }, 8))).status, 401, 'otro negocio');
    assert.equal((await control(sign('control', { accion: 'publicar_marketplace' }))).status, 403);
    const sinConfirmar = await control(sign('control', { accion: 'click', texto: 'Publicar' }));
    assert.equal(sinConfirmar.status, 403);
    assert.equal((await sinConfirmar.json()).codigo, 'requiere_confirmacion');
    assert.equal((await control(sign('control', { accion: 'estado_tarea', tareaId: '00000000-0000-0000-0000-000000000000' }))).status, 404);
  } finally { await app.stop(); }
});

test('los botones finales de redes exigen confirmación; Siguiente solo la exige en Marketplace o en el login', async () => {
  const { motivoDeRiesgo } = await import('../atlas-control.mjs');
  for (const [texto, url] of [['Compartir', 'https://www.instagram.com/'], ['Share', 'https://www.instagram.com/'], ['Post', 'https://www.tiktok.com/tiktokstudio/upload'], ['Publicar', 'https://www.tiktok.com/tiktokstudio/upload'], ['Enviar', 'https://web.telegram.org/a/'], ['Send', 'https://web.telegram.org/k/']]) {
    assert.match(motivoDeRiesgo({ type: 'click', text: texto }, { url }), new RegExp(texto, 'i'));
  }
  assert.equal(motivoDeRiesgo({ type: 'click', text: 'Siguiente' }, { url: 'https://www.instagram.com/' }), null);
  assert.match(motivoDeRiesgo({ type: 'click', text: 'Entrar' }, { url: 'https://www.instagram.com/accounts/login/' }), /sesión/);
  assert.match(motivoDeRiesgo({ type: 'click', text: 'Log in' }, { url: 'https://www.tiktok.com/login' }), /sesión/);
  assert.equal(motivoDeRiesgo({ type: 'click', text: 'Entrar' }, { url: 'https://www.instagram.com/' }), null);
  assert.match(motivoDeRiesgo({ type: 'press', key: 'Enter' }, { url: 'https://web.telegram.org/a/' }), /Enter/);
});

test('en el formulario de Marketplace, Siguiente/Guardar borrador exigen confirmación; fuera de él, Siguiente no', async () => {
  const { motivoDeRiesgo } = await import('../atlas-control.mjs');
  const mp = { url: 'https://www.facebook.com/marketplace/create/item', elements: [] };
  assert.ok(motivoDeRiesgo({ type: 'click', text: 'Siguiente' }, mp));
  assert.ok(motivoDeRiesgo({ type: 'click', text: 'Next' }, mp));
  assert.ok(motivoDeRiesgo({ type: 'click', text: 'Guardar borrador' }, { url: 'https://example.com/' }));
  assert.equal(motivoDeRiesgo({ type: 'click', text: 'Siguiente' }, { url: 'https://www.facebook.com/marketplace/' }), null);
  assert.equal(motivoDeRiesgo({ type: 'click', text: 'Título' }, mp), null);
});
