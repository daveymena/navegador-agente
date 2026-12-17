import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid staging port');
const base = `http://127.0.0.1:${port}`;
const app = spawn(process.execPath, ['server.mjs'], { stdio: 'inherit' });
for (const signal of ['SIGTERM','SIGINT']) process.on(signal, () => app.kill(signal));
app.on('exit', code => process.exit(code ?? 0));

async function api(path, options) {
  const r = await fetch(base + path, { signal: AbortSignal.timeout(35000), ...options });
  if (!r.ok) throw Error(path + ' HTTP ' + r.status);
  return r;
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
  for(let attempt=0; attempt<14; attempt++) {
    const { observation } = await (await api('/api/browser/observe')).json();
    const state = JSON.stringify(observation ?? {});
    const pairing = /scan.{0,60}QR|escane.{0,60}QR|log in with phone number|link with phone number|vincula.{0,40}número de teléfono/i.test(state);
    const unsupported = /works with Google Chrome|download Google Chrome|descargar Google Chrome/i.test(state);
    if (pairing || unsupported) {
      console.log('[WA_PROBE] ' + (pairing ? 'PAIRING_SCREEN' : 'BROWSER_NOTICE'));
      return;
    }
    await delay(1800);
  }
  console.log('[WA_PROBE] INDETERMINATE');
}
verify().catch(error => console.log('[WA_PROBE] CHECK_FAILED ' + error.message));
