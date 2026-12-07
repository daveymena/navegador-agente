import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../config.mjs';
import { startApp } from './helpers.mjs';

const env = { PUBLIC_ACCESS: '0', ALLOW_PRIVATE_NETWORK: '0', APP_PASSWORD: 'ClaveFicticia123' };
test('no se puede incrustar el navegador con permisos locales', () => {
  assert.throws(() => loadConfig({ VENTASPRO_EMBED: '1' }), /requiere contraseña/);
});

for (const enabled of [false, true]) {
  test('controles de incrustación y sesión, habilitado=' + enabled, async () => {
    const app = await startApp({ env: { ...env, VENTASPRO_EMBED: enabled ? '1' : '0' } });
    try {
      const page = await fetch(app.baseUrl);
      assert.equal(page.headers.get('content-security-policy'), enabled
        ? 'frame-ancestors https://ventasproia.com https://www.ventasproia.com'
        : "frame-ancestors 'none'");
      assert.equal((await fetch(app.baseUrl + '/api/state')).status, 401);
      const login = origin => fetch(app.baseUrl + '/api/login', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', 'x-forwarded-proto': 'https' },
        body: JSON.stringify({ password: env.APP_PASSWORD }),
      });
      assert.equal((await login('https://ventasproia.com')).status, 403);
      assert.equal((await login('null')).status, 403);
      const allowed = await login(app.baseUrl.replace('http:', 'https:'));
      assert.equal(allowed.status, 200);
      const cookie = allowed.headers.get('set-cookie');
      assert.match(cookie, /HttpOnly; SameSite=Strict; Path=\/; Secure/);
      assert.equal((await fetch(app.baseUrl + '/api/state', { headers: { cookie: cookie.split(';')[0] } })).status, 200);
    } finally { await app.stop(); }
  });
}
