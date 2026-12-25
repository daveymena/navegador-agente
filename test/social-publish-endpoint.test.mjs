import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { test } from 'node:test';
import { huellaSocial } from '../social-publish.mjs';
import { paginaInstagram, paginaLogin } from './fixtures/social-pages.mjs';
import { startApp, API_TOKEN } from './helpers.mjs';

const secret = 'c3'.repeat(32);
const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const sign = (scope, extras = {}, sub = 1) => {
  const body = Buffer.from(JSON.stringify({ aud: 'navegador-ventaspro', scope, sub, exp: Date.now() + 25_000, nonce: randomBytes(16).toString('hex'), ...extras })).toString('base64url');
  return body + '.' + createHmac('sha256', Buffer.from(secret, 'hex')).update(body).digest('hex');
};

test('publicar en redes y abrir el login: firma, sesión, un solo clic y sin credenciales', { timeout: 180_000 }, async () => {
  const eventos = { write: 0, submit: 0 };
  const mock = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/evento') { eventos[u.searchParams.get('t')] = (eventos[u.searchParams.get('t')] || 0) + 1; res.end('ok'); return; }
    if (u.pathname === '/media/oso.jpg') { res.setHeader('content-type', 'image/jpeg'); res.end(jpg); return; }
    const paginas = { '/instagram': paginaInstagram('ok'), '/login/instagram': paginaLogin('instagram'), '/login/facebook': paginaLogin('facebook'), '/login/tiktok': paginaLogin('tiktok'), '/login/telegram': paginaLogin('telegram') };
    const html = paginas[u.pathname];
    if (!html) { res.writeHead(404); res.end('no'); return; }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(html);
  });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  const origen = 'http://127.0.0.1:' + mock.address().port;
  const app = await startApp({ env: { APP_PASSWORD: 'ClaveFicticia123', PUBLIC_ACCESS: '0', ALLOW_PRIVATE_NETWORK: '0', VENTASPRO_EMBED: '1',
    VENTASPRO_BRIDGE_SECRET: secret, VENTASPRO_NATIVE_PANEL: '1', VENTASPRO_PANEL_TENANT_ID: '1', VENTASPRO_SOCIAL_TEST_URL: origen, NODE_ENV: 'test' } });
  try {
    const post = (path, body) => fetch(app.baseUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const caption = 'Hola\n\nPrecio: $45.000 COP';
    const command = { productId: 8, network: 'instagram', caption, price: 45000, currency: 'COP', link: 'https://ventasproia.com/p/8',
      media: [{ url: origen + '/media/oso.jpg', kind: 'image' }], privacy: 'public', aprobacion: 'plan-abc123' };
    command.huella = huellaSocial(command);
    const social = (cmd = command, extras = {}) => post('/api/ventaspro/social-publish', { ticket: sign('social-publish', { command: cmd, ...extras }) });
    const abrir = (network, extra = {}) => post('/api/ventaspro/open-login', { ...extra, ticket: sign('open-login', { command: { network } }) });

    assert.equal((await post('/api/ventaspro/social-publish', { ticket: 'x' })).status, 401);
    assert.equal((await post('/api/ventaspro/open-login', { network: 'instagram', ticket: 'x' })).status, 401);
    assert.equal((await post('/api/ventaspro/social-publish', { ticket: sign('control', { command }) })).status, 401);
    assert.equal((await social({ ...command, huella: 'ab'.repeat(32) })).status, 400);
    assert.equal((await abrir('whatsapp')).status, 400);
    assert.equal((await post('/api/ventaspro/open-login', { network: 'tiktok', ticket: sign('open-login', { command: { network: 'instagram' } }) })).status, 400);

    const tabs=async cmd=>{const r=await fetch(app.baseUrl+'/api/v1/browser/tabs',{method:cmd?'POST':'GET',headers:{Authorization:'Bearer '+API_TOKEN,'Content-Type':'application/json'},...(cmd?{body:JSON.stringify(cmd)}:{})});return (await r.json()).tabs};
    const anterior=(await tabs({op:'new',url:app.baseUrl+'/healthz'})).find(t=>t.active);
    const ids=new Map();
    for (const network of ['facebook', 'instagram', 'tiktok', 'telegram']) {
      const r = await (await abrir(network)).json();
      assert.equal(r.ok, true, network + ' ' + JSON.stringify(r));
      assert.equal(r.network, network);
      assert.match(r.tabId,/^tab-[1-9][0-9]*$/);ids.set(network,r.tabId);
      const lista=await tabs();assert.equal(lista.find(t=>t.active).id,r.tabId);assert.equal(lista.find(t=>t.id===anterior.id)?.url,anterior.url);
      assert.equal(r.acceso, 'inicio_requerido');
      assert.match(r.url, new RegExp('/login/' + network));
      assert.doesNotMatch(r.url, /instagram\.com|tiktok\.com|facebook\.com|telegram\.org/);
    }
    assert.equal(new Set(ids.values()).size,4);
    const reabre=await (await abrir('tiktok')).json();assert.equal(reabre.tabId,ids.get('tiktok'));
    const estadoTik=await post('/api/ventaspro/native-panel',{ticket:sign('native-panel',{command:{accion:'estado',tabId:reabre.tabId}})});
    assert.equal(estadoTik.status,200);const t=await estadoTik.json();assert.equal(t.tabId,reabre.tabId);assert.match(t.url,/login\/tiktok$/);
    await abrir('telegram');
    const pestañaPerdida=await post('/api/ventaspro/native-panel',{ticket:sign('native-panel',{command:{accion:'estado',tabId:reabre.tabId}})});assert.equal(pestañaPerdida.status,409);
    const entradaOtra=await post('/api/ventaspro/native-panel',{ticket:sign('native-panel',{command:{accion:'entrada',tipo:'type',texto:'fixture-no-secreto',tabId:reabre.tabId}})});assert.equal(entradaOtra.status,409);
    assert.equal(eventos.write || 0, 0);
    assert.equal(eventos.submit || 0, 0);
    const bloqueado = await post('/api/ventaspro/control', { ticket: sign('control', { command: { accion: 'click', texto: 'Entrar' } }) });
    assert.equal(bloqueado.status, 403);
    assert.equal((await bloqueado.json()).codigo, 'requiere_confirmacion');
    assert.equal(eventos.submit || 0, 0);
    const compartir = await post('/api/ventaspro/control', { ticket: sign('control', { command: { accion: 'click', texto: 'Compartir' } }) });
    assert.equal(compartir.status, 403);

    const panel = await post('/api/ventaspro/native-panel', { ticket: sign('native-panel', { command: { accion: 'estado' } }) });
    const estado = await panel.json();
    assert.equal(panel.status, 200, JSON.stringify(estado));
    assert.equal(estado.accesoTelegram, 'inicio_requerido');
    assert.equal(estado.accesoInstagram, 'sin_confirmar');
    assert.equal(estado.accesoFacebook, 'sin_confirmar');
    assert.equal(estado.accesoTikTok, 'inicio_requerido');assert.equal(estado.cuentaTikTok,null);
    assert.equal(Object.hasOwn(estado, 'apiToken'), false);

    const ok = await (await social()).json();
    assert.equal(ok.result.estado, 'publicado', JSON.stringify(ok));
    assert.equal(ok.result.postId, 'AbC123xyz');
    assert.equal(ok.result.repetido, false);
    const ticketUsado = sign('social-publish', { command });
    assert.equal((await post('/api/ventaspro/social-publish', { ticket: ticketUsado })).status, 200);
    assert.equal((await post('/api/ventaspro/social-publish', { ticket: ticketUsado })).status, 401);
    const otra = await (await social()).json();
    assert.equal(otra.result.repetido, true);
    assert.equal(otra.result.published, true);
    const registro = JSON.parse(fs.readFileSync(app.dataDir + '/social-publicaciones.json', 'utf8'));
    assert.equal(registro[command.huella].estado, 'publicado');
    assert.equal(fs.existsSync(app.dataDir + '/marketplace-publicaciones.json'), false);
    assert.equal(JSON.stringify(registro).includes('sessionid'), false);

    assert.equal((await post('/api/ventaspro/native-panel', { ticket: sign('native-panel', { command: { accion: 'modo', modo: 'manual' } }) })).status, 200);
    const ocupado = await social();
    assert.equal(ocupado.status, 409);
    assert.equal((await ocupado.json()).codigo, 'ocupado');
    const enManual = await (await abrir('instagram')).json();
    assert.equal(enManual.ok, true, JSON.stringify(enManual));
    assert.equal(enManual.acceso, 'inicio_requerido');
    assert.equal(eventos.write || 0, 0);
    assert.equal(eventos.submit || 0, 0);
  } finally { await app.stop?.(); mock.close(); }
});
