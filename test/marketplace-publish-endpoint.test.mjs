import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import { startApp } from './helpers.mjs';

const secret = 'b2'.repeat(32);
const jpg = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const sign = (scope, extras = {}) => {
  const body = Buffer.from(JSON.stringify({ aud: 'navegador-ventaspro', scope, sub: 1, exp: Date.now() + 25_000, nonce: randomBytes(16).toString('hex'), ...extras })).toString('base64url');
  return body + '.' + createHmac('sha256', Buffer.from(secret, 'hex')).update(body).digest('hex');
};
const form = '<!doctype html><meta charset=utf-8><title>Crear publicación</title><body><div id=cnt>Fotos · 0/10 Puedes añadir un máximo de 10 fotos</div><div id=s1>' +
  '<button type=button id=addp onclick="document.getElementById(\'f\').click()">Añadir fotos o arrastrar y soltar</button><input id=f type=file multiple style="display:none">' +
  '<label>Ubicación<input id=ciudad value="Cali"></label><div role=listbox id=cityOptions></div>' +
  '<label>Título<input id=t></label><label>Precio<input id=p></label>' +
  '<label>Categoría<select><option>Selecciona la categoría</option><option>Juguetes y juegos</option></select></label>' +
  '<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>' +
  '<label>Descripción<textarea id=d></textarea></label>' +
  '<button type=button id=sig style="position:fixed;left:100px;top:100px;width:120px;height:40px" onclick="document.title=\'SIG\';document.getElementById(\'s1\').hidden=true;document.getElementById(\'s2\').hidden=false">Siguiente</button></div>' +
  '<div id=s2 hidden><button type=button onclick="setTimeout(()=>{history.pushState({},\'\',\'/marketplace/item/777\');document.body.innerHTML=\'<h1>Peluche endpoint</h1><p>Tu anuncio se publicó.</p>\'},300)">Publicar</button></div><h2>Vista previa</h2><p id=ciudadPreview>Publicado hace unos segundos en Cali</p>' +
  '<script>document.getElementById("f").addEventListener("change",e=>{document.getElementById("cnt").textContent="Fotos · "+e.target.files.length+"/10 Puedes añadir un máximo de 10 fotos"})<\/script>';

test('endpoint de publicación: firma obligatoria, control manual del dueño, bloqueo a Atlas y un solo intento por aprobación', async () => {
  const mock = http.createServer((req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(form); });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  const target = 'http://127.0.0.1:' + mock.address().port + '/marketplace/create/item/';
  const app = await startApp({ env: { APP_PASSWORD: 'ClaveFicticia123', PUBLIC_ACCESS: '0', ALLOW_PRIVATE_NETWORK: '0', VENTASPRO_EMBED: '1',
    VENTASPRO_BRIDGE_SECRET: secret, VENTASPRO_NATIVE_PANEL: '1', VENTASPRO_PANEL_TENANT_ID: '1', VENTASPRO_MARKETPLACE_TEST_URL: target, NODE_ENV: 'test' } });
  try {
    const post = (path, body, headers = {}) => fetch(app.baseUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const control = cmd => post('/api/ventaspro/control', { ticket: sign('control', { command: cmd }) });
    const panel = cmd => post('/api/ventaspro/native-panel', { ticket: sign('native-panel', { command: cmd }) });
    const publish = (cmd, ticketExtras = {}) => post('/api/ventaspro/marketplace-publish', { ticket: sign('marketplace-publish', { command: cmd, ...ticketExtras }) });
    const cmd = { productId: 429, title: 'Peluche endpoint', price: 89000, city: 'Cali', aprobacion: 'turno-e2e-001' };

    assert.equal((await post('/api/ventaspro/marketplace-publish', { ticket: 'x' })).status, 401);
    assert.equal((await post('/api/ventaspro/marketplace-publish', { ticket: sign('control', { command: cmd }) })).status, 401); // scope equivocado
    // Sin ficha preparada no pulsa nada.
    const sinFicha = await (await publish(cmd)).json();
    assert.equal(sinFicha.ok, false);

    // Ficha preparada por el endpoint de borrador (abre el formulario simulado, llena, sube fotos).
    const body = { draft: { productId: 429, title: 'Peluche endpoint', price: 89000, category: ['Juguetes y juegos'], condition: 'Nuevo', description: 'Ficha ficticia.' },
      images: [1, 2].map(n => ({ name: 'foto-' + n + '.jpg', mimeType: 'image/jpeg', data: jpg })) };
    const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const prep = await fetch(app.baseUrl + '/api/ventaspro/marketplace-draft', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sign('marketplace-draft', { digest }) }, body: JSON.stringify(body) });
    const prepared = await prep.json();
    assert.equal(prepared.result.ready, true, JSON.stringify(prepared));

    // Atlas NO puede pulsar Siguiente por el control genérico.
    const bloqueado = await control({ accion: 'click', texto: 'Siguiente' });
    assert.equal(bloqueado.status, 403);
    assert.equal((await bloqueado.json()).codigo, 'requiere_confirmacion');
    assert.equal((await (await panel({ accion: 'estado' })).json()).titulo, 'Crear publicación');

    // El dueño toma el control: su clic manual en Siguiente SÍ funciona (el bloqueo es solo para Atlas).
    assert.equal((await panel({ accion: 'modo', modo: 'manual' })).status, 200);
    assert.equal((await publish(cmd)).status, 409); // con control manual Atlas no publica
    assert.equal((await control({ accion: 'ver' })).status, 409);
    const humano = await panel({ accion: 'entrada', tipo: 'click', x: 160 * 1366 / 1280, y: 120 * 900 / 800 });
    assert.equal(humano.status, 200);
    assert.equal((await (await panel({ accion: 'estado' })).json()).titulo, 'SIG');
    assert.equal((await panel({ accion: 'modo', modo: 'atlas' })).status, 200);

    // Con la aprobación firmada, publica (el formulario ya está en el paso 2 por el clic del dueño) y detecta la confirmación.
    const ok = await (await publish(cmd)).json();
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.result.estado, 'publicada');
    // Mismo intento otra vez: no pulsa de nuevo.
    const otra = await (await publish(cmd)).json();
    assert.equal(otra.result.repetido, true);
    // El registro sobrevive al reinicio: queda en el volumen de datos.
  } finally { await app.stop?.(); mock.close(); }
});
