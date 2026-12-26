import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { crearVerificadorVentas, crearVerificadorVentasPorNegocio } from '../ventaspro-bridge.mjs';
import { startApp } from './helpers.mjs';

const secret = 'a1'.repeat(32);
const origin = 'https://ventasproia.com';
function sign(scope, extras = {}) {
  const body = Buffer.from(JSON.stringify({ aud: 'navegador-ventaspro', scope, sub: 1, exp: Date.now() + 25_000,
    nonce: randomBytes(16).toString('hex'), ...extras })).toString('base64url');
  return body + '.' + createHmac('sha256', Buffer.from(secret, 'hex')).update(body).digest('hex');
}

test('la firma vence, no cambia de fin ni se puede repetir', () => {
  const check = crearVerificadorVentas(secret);
  const ticket = sign('session');
  assert.equal(check(ticket, 'control'), null);
  assert.equal(check(ticket.slice(0, -1) + (ticket.endsWith('0') ? '1' : '0'), 'session'), null);
  assert.equal(check(sign('session', { exp: Date.now() - 1000 }), 'session'), null);
  assert.equal(check(ticket, 'session').sub, 1);
  assert.equal(check(ticket, 'session'), null);
});

test('el panel recibe sesión privada sin contraseña ni el token de la API', async () => {
  const app = await startApp({ env: { APP_PASSWORD: 'ClaveFicticia123', PUBLIC_ACCESS: '0',
    ALLOW_PRIVATE_NETWORK: '0', VENTASPRO_EMBED: '1', VENTASPRO_BRIDGE_SECRET: secret, VENTASPRO_PANEL_TENANT_ID: '1' } });
  try {
    const call = (path, options) => fetch(app.baseUrl + path, options);
    const auth = (ticket, caller = origin) => call('/api/ventaspro/session', {
      method: 'POST', headers: { origin: caller, 'x-forwarded-proto': 'https', 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ ticket }),
    });
    const control = ticket => call('/api/ventaspro/control', { method: 'POST', body: JSON.stringify({ ticket }) });
    assert.equal((await call('/api/state')).status, 401);
    assert.equal((await auth(sign('session'), 'https://malicioso.test')).status, 403);
    assert.equal((await auth(sign('control'))).status, 401);
    assert.equal((await control(sign('session'))).status, 401);
    assert.equal((await control(sign('control', { command: { accion: 'publicar_marketplace' } }))).status, 403);
    const ticket = sign('session');
    const response = await auth(ticket);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    const set = response.headers.get('set-cookie');
    assert.match(set, /^__Host-ventas_nav=[a-f0-9]{64}; HttpOnly; Secure; SameSite=Strict; Path=\//);
    const cookie = set.split(';')[0];
    assert.equal((await auth(ticket)).status, 401);
    const state = await call('/api/state', { headers: { cookie } });
    assert.equal(state.status, 200);
    assert.equal(Object.hasOwn(await state.json(), 'apiToken'), false);
    assert.equal((await call('/api/settings', { method: 'POST', headers: { cookie } })).status, 403);
    assert.equal((await call('/api/history/clear', { method: 'POST', headers: { cookie } })).status, 403);
    assert.equal((await call('/api/control', { method: 'POST', headers: { cookie }, body: '{"mode":"manual"}' })).status, 200);
    assert.equal((await control(sign('control', { command: { accion: 'ver' } }))).status, 409);
    const body = JSON.stringify({
      draft: { title: 'Prueba', description: 'Ejemplo', category: ['Belleza'], condition: 'Nuevo', productId: 3, price: 90000 },
      images: [{ name: 'foto-1.png', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKw0AAAAASUVORK5CYII=' }]
    });
    const upload = (ticket, payload) => call('/api/ventaspro/marketplace-draft', {
      method: 'POST', headers: { authorization: 'Bearer ' + ticket, 'Content-Type': 'application/json' }, body: payload,
    });
    const digest = createHash('sha256').update(body).digest('hex');
    assert.equal((await upload(sign('session', { digest }), body)).status, 401);
    assert.equal((await upload(sign('marketplace-draft', { digest }), body.replace('Prueba','Editado'))).status, 400);
    assert.equal((await upload(sign('marketplace-draft', { digest }), body)).status, 409);

  } finally { await app.stop(); }
});

test('Atlas controla la misma pantalla que observa el monitor', { skip: !process.env.PLAYWRIGHT_EXECUTABLE_PATH }, async () => {
  const app = await startApp({ env: { APP_PASSWORD: 'ClaveFicticia123', PUBLIC_ACCESS: '0',
    ALLOW_PRIVATE_NETWORK: '0', VENTASPRO_EMBED: '1', VENTASPRO_BRIDGE_SECRET: secret, VENTASPRO_PANEL_TENANT_ID: '1' } });
  try {
    const control = (accion, extra = {}) => fetch(app.baseUrl + '/api/ventaspro/control', {
      method: 'POST', body: JSON.stringify({ ticket: sign('control', { command: { accion, ...extra } }) })
    });
    const view = await control('ver');
    assert.equal(view.status, 200, app.log());
    const { result } = await view.json();
    assert.equal(typeof result.url, 'string');
    assert.equal(typeof result.title, 'string');
    assert.equal((await control('scroll', { deltaY: 400 })).status, 200);
    assert.equal((await control('ir', { url: 'https://unlisted.test' })).status, 403);
    const auth = await fetch(app.baseUrl + '/api/ventaspro/session', {
      method: 'POST', headers: { origin, 'x-forwarded-proto': 'https', 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ ticket: sign('session') })
    });
    const response = await fetch(app.baseUrl + '/api/events', {
      headers: { cookie: auth.headers.get('set-cookie').split(';')[0] }
    });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    let events = '';
    const timeout = setTimeout(() => reader.cancel(), 8000);
    try {
      while (!events.includes('event: frame')) {
        const { value, done } = await reader.read();
        if (done) break;
        events += Buffer.from(value).toString();
      }
      assert.match(events, /event: state/);
      assert.match(events, /event: frame/);
      assert.ok(events.includes(result.url));
      assert.ok(!events.includes('apiToken'));
    } finally { clearTimeout(timeout); await reader.cancel(); }
  } finally { await app.stop(); }
});

test('owner explícito para todos scopes: ausente o ajeno no autoriza',()=>{
  const scopes=['session','control','native-panel','marketplace-location','marketplace-draft','marketplace-draft-state','marketplace-draft-status','marketplace-publish','marketplace-reconcile','marketplace-progress','social-publish','open-login','meta-ai-preview','meta-ai-monitor'];
  for(const id of [0,NaN,undefined,1.5,-1]) for(const scope of scopes) assert.equal(crearVerificadorVentasPorNegocio(secret,id)(sign(scope),scope),null);
  const check=crearVerificadorVentasPorNegocio(secret,7);
  for(const scope of scopes){assert.equal(check(sign(scope,{sub:1}),scope),null);assert.equal(check(sign(scope,{sub:7}),scope).sub,7);}
});
test('HTTP en instalación sin propietario y propietario ajeno rechaza antes de cualquier operación',async()=>{
 for(const tenant of ['', 'invalid','7']){
  const app=await startApp({env:{APP_PASSWORD:'fixture-test-pass',PUBLIC_ACCESS:'0',ALLOW_PRIVATE_NETWORK:'0',VENTASPRO_EMBED:'1',VENTASPRO_BRIDGE_SECRET:secret,VENTASPRO_NATIVE_PANEL:'1',VENTASPRO_PANEL_TENANT_ID:tenant}});
  try{
   const call=(p,scope,header={})=>fetch(app.baseUrl+p,{method:'POST',headers:{'Content-Type':'application/json',...header},body:JSON.stringify({ticket:sign(scope,{command:{accion:'ver'}})})});
   const auth=await call('/api/ventaspro/session','session',{origin,'x-forwarded-proto':'https','Content-Type':'text/plain;charset=UTF-8'});assert.equal(auth.status,401);
   assert.equal((await call('/api/ventaspro/control','control')).status,401);
   assert.equal((await call('/api/ventaspro/native-panel','native-panel')).status,401);
   assert.equal((await call('/api/ventaspro/social-publish','social-publish')).status,401);
   assert.equal((await call('/api/ventaspro/marketplace-publish','marketplace-publish')).status,401);
  }finally{await app.stop();}
 }
});
