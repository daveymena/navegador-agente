import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BrowserController, releaseStaleProfileLock } from '../browser.mjs';
import { startApp } from './helpers.mjs';

function profile() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nav-profile-'));
}

test('un candado de Chromium huérfano se quita y el perfil de sesión se conserva', () => {
  const dir = profile();
  fs.writeFileSync(path.join(dir, 'Cookies'), 'sesion-facebook');
  fs.writeFileSync(path.join(dir, 'Login Data'), 'no-borrar');
  fs.symlinkSync('host-muerto-2147483646', path.join(dir, 'SingletonLock'));
  fs.writeFileSync(path.join(dir, 'SingletonCookie'), 'x');
  fs.writeFileSync(path.join(dir, 'SingletonSocket'), 'x');
  assert.equal(releaseStaleProfileLock(dir), true);
  assert.equal(fs.existsSync(path.join(dir, 'SingletonLock')), false);
  assert.equal(fs.existsSync(path.join(dir, 'SingletonCookie')), false);
  assert.equal(fs.existsSync(path.join(dir, 'SingletonSocket')), false);
  assert.equal(fs.readFileSync(path.join(dir, 'Cookies'), 'utf8'), 'sesion-facebook');
  assert.equal(fs.readFileSync(path.join(dir, 'Login Data'), 'utf8'), 'no-borrar');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('un candado cuyo proceso sigue vivo no se borra', () => {
  const dir = profile();
  fs.writeFileSync(path.join(dir, 'Cookies'), 'sesion-facebook');
  fs.symlinkSync('host-' + process.pid, path.join(dir, 'SingletonLock'));
  fs.writeFileSync(path.join(dir, 'SingletonCookie'), 'vivo');
  assert.equal(releaseStaleProfileLock(dir), false);
  assert.equal(fs.readlinkSync(path.join(dir, 'SingletonLock')), 'host-' + process.pid);
  assert.equal(fs.readFileSync(path.join(dir, 'SingletonCookie'), 'utf8'), 'vivo');
  assert.equal(fs.readFileSync(path.join(dir, 'Cookies'), 'utf8'), 'sesion-facebook');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('un trabajo que no termina libera la cola y pide reiniciar Chromium', async () => {
  const dir = profile();
  const controller = new BrowserController({ config: { limits: { browserJobMs: 80 }, profileDir: dir, chrome: {} } });
  let restarts = 0;
  controller.restartHungBrowser = () => { restarts += 1; return Promise.resolve(); };
  assert.equal(await controller.run(async () => 'listo'), 'listo');
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(restarts, 0);
  await assert.rejects(() => controller.run(() => new Promise(() => {})), /no respondió a tiempo/);
  assert.equal(restarts, 1);
  assert.equal(controller.healthState().status, 'detenido');
  assert.equal(await controller.run(async () => 'siguiente'), 'siguiente');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('healthz informa el navegador sin arrancarlo', async () => {
  const app = await startApp({ env: { AUTO_START_BROWSER: '0', APP_PASSWORD: '' } });
  try {
    const health = await fetch(app.baseUrl + '/healthz');
    const body = await health.json();
    assert.equal(health.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.browserReady, false);
    assert.equal(body.browser, 'detenido');
    assert.equal(body.busy, false);
    assert.equal(Object.hasOwn(body, 'browserError'), false);
  } finally { await app.stop(); }
});
