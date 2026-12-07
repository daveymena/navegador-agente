import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadConfig} from '../config.mjs';
import {startApp} from './helpers.mjs';

const env = {HOSTED_READ_ONLY:'1',ALLOWED_WEB_HOSTS:'example.com'};
const fixtureKey = 'ZebraFaro482';
test('acepta 12 caracteres sin símbolos; rechaza una longitud menor', () => {
  assert.throws(() => loadConfig({...env, APP_PASSWORD:fixtureKey.slice(1)}), /12 caracteres/);
  assert.equal(loadConfig({...env, APP_PASSWORD:fixtureKey}).password, fixtureKey);
});
test('el inicio de sesión emite cookie y limita intentos fallidos', async () => {
  const app = await startApp({env:{...env, APP_PASSWORD:fixtureKey}});
  try {
    const login = (password, spoofed) => fetch(app.baseUrl+'/api/login', {
      method:'POST', headers:{'content-type':'application/json','x-forwarded-for':spoofed || '192.0.2.200'}, body:JSON.stringify({password})
    });
    const ok = await login(fixtureKey);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('set-cookie'), /HttpOnly/);
    for (let i = 1; i <= 6; i++) assert.equal((await login('clave equivocada','192.0.2.'+i)).status,401);
    const limited = await login(fixtureKey);
    assert.equal(limited.status,429);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.match((await limited.json()).error,/Demasiados intentos/);
    assert.ok(!app.log().includes(fixtureKey));
  } finally { await app.stop(); }
});
