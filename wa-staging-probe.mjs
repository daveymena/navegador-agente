import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid staging port');
const base = `http://127.0.0.1:${port}`;
const testSecret = !process.env.ATLAS_WA_MONITOR_SECRET ? randomBytes(32).toString('hex') : '';
const env = testSecret ? { ...process.env, ATLAS_WA_MONITOR_SECRET: testSecret, ATLAS_WA_MONITOR_LOCAL_TEST: '1' } : process.env;
const app = spawn(process.execPath, ['server.mjs'], { stdio: 'inherit', env });
for (const signal of ['SIGTERM','SIGINT']) process.on(signal, () => app.kill(signal));
app.on('exit', code => process.exit(code ?? 0));

async function api(path, options) {
  const r = await fetch(base + path, { signal: AbortSignal.timeout(35000), ...options });
  if (!r.ok) throw Error(path + ' HTTP ' + r.status);
  return r;
}
async function checkQr() {
  const { apiToken, url } = await (await api('/api/state')).json();
  if (new URL(url).origin !== 'https://web.whatsapp.com' || !apiToken) return false;
  const png = await (await api('/api/v1/browser/screenshot?format=png', {
    headers: { authorization: 'Bearer ' + apiToken },
  })).arrayBuffer();
  const directory = await mkdtemp(join(tmpdir(), 'wa-qr-'));
  const file = join(directory, 'capture.png');
  try {
    await writeFile(file, Buffer.from(png), { mode: 0o600, flag: 'wx' });
    // Captured output is never printed, stored, or returned. Status alone reports detection.
    const result = spawnSync('zbarimg', ['--quiet', '--nodbus', '-Sdisable', '-Sqrcode.enable', file], {
      stdio: 'ignore', timeout: 5000,
    });
    if (result.status !== 0 && result.status !== 4) throw Error('QR reader unavailable');
    return result.status === 0;
  } finally {
    await unlink(file).catch(() => {});
    await rmdir(directory).catch(() => {});
  }
}
async function verifyPrivateRoute() {
  if (!testSecret) return;
  const url = 'http://127.0.0.1:3001/pairing-status';
  const unauthorized = await fetch(url, { signal: AbortSignal.timeout(4500) });
  if (unauthorized.status !== 404) throw Error('private monitor did not reject anonymous access');
  const auth = await fetch(url, { headers: { authorization: 'Bearer ' + testSecret }, signal: AbortSignal.timeout(6500) });
  const state = await auth.json();
  if (!auth.ok || state.state !== 'qr' || !/^iVBORw0KGgo/.test(state.image || '')) {
    console.log('[WA_MONITOR] QR_FRAME_NOT_READY');
    return;
  }
  console.log('[WA_MONITOR] PRIVATE_QR_FRAME_OK');
}
async function verify() {
  for (let attempt=0;;attempt++) {
    try { await api('/healthz'); break; }
    catch (e) { if (attempt === 40) throw e; await delay(1000); }
  }
  await api('/api/browser/navigate', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://web.whatsapp.com/' }),
  });
  let sawPairing = false;
  for(let attempt=0; attempt<20; attempt++) {
    const { observation } = await (await api('/api/browser/observe')).json();
    const state = JSON.stringify(observation ?? {});
    const pairing = /scan.{0,60}QR|escane.{0,60}QR|log in with phone number|link with phone number|vincula.{0,40}número de teléfono/i.test(state);
    const unsupported = /works with Google Chrome|download Google Chrome|descargar Google Chrome/i.test(state);
    sawPairing ||= pairing;
    if (pairing && await checkQr()) {
      console.log('[WA_PROBE] QR_VISIBLE (captura verificada; codigo no registrado)');
      await verifyPrivateRoute();
      return;
    }
    if (unsupported) {
      console.log('[WA_PROBE] BROWSER_NOTICE');
      return;
    }
    await delay(1800);
  }
  console.log('[WA_PROBE] ' + (sawPairing ? 'PAIRING_SCREEN_NO_QR' : 'INDETERMINATE'));
}
verify().catch(error => console.log('[WA_PROBE] CHECK_FAILED ' + error.message));
