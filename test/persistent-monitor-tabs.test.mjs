import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BrowserController } from '../browser.mjs';

test('el monitor recupera dos pestañas de trabajo al reiniciar el navegador', { skip: !process.env.PLAYWRIGHT_EXECUTABLE_PATH }, async () => {
  const profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-tab-restart-'));
  const visits = [];
  const server = http.createServer((req, res) => {
    visits.push(req.url);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><title>Ficha de prueba</title><input id="copy"><input type="file" id="foto"><button id="publicar" onclick="fetch(\'/publicar\',{method:\'POST\'})">Publicar</button><script>copy.value=sessionStorage.getItem("draft-copy")||"";copy.addEventListener("input",()=>sessionStorage.setItem("draft-copy",copy.value));</script>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const config = {
    profileDir, allowExternal: true, allowPrivate: true, dialogPolicy: 'dismiss', startUrl: origin + '/inicio',
    chrome: { headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH },
    limits: { navTimeout: 7000 },
  };
  const first = new BrowserController({ config });
  const next = new BrowserController({ config });
  const validarFixture = u => [origin + '/marketplace/primera', origin + '/marketplace/segunda'].includes(u) ? u : null;
  first.destinoRecuperable = validarFixture;
  next.destinoRecuperable = validarFixture;
  try {
    await first.start();
    await first.page.goto(origin + '/marketplace/primera');
    await first.page.locator('#copy').fill('Copy de la primera ficha');
    await first.page.locator('#foto').setInputFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('fake jpg') });
    const second = await first.context.newPage();
    await second.goto(origin + '/marketplace/segunda');
    await second.locator('#copy').fill('Copy diferente de la segunda ficha');
    await first.stop();
    visits.length = 0;
    await next.start();
    const restored = next.context.pages().filter(p => p.url().includes('/marketplace/'));
    assert.deepEqual(restored.map(p => new URL(p.url()).pathname).sort(), ['/marketplace/primera', '/marketplace/segunda']);
    const firstRestored = restored.find(p => p.url().endsWith('primera'));
    const secondRestored = restored.find(p => p.url().endsWith('segunda'));
    assert.ok(['', 'Copy de la primera ficha'].includes(await firstRestored.locator('#copy').inputValue()));
    assert.ok(['', 'Copy diferente de la segunda ficha'].includes(await secondRestored.locator('#copy').inputValue()));
    assert.equal(next.tabList().filter(t => t.url.includes('/marketplace/')).length, 2);
    assert.ok(!visits.includes('/inicio') && !visits.includes('/publicar'));
    // Chrome no restaura la entrada de archivo. No se representa como adjuntada.
    assert.equal(await firstRestored.locator('#foto').evaluate(el => el.files.length), 0);
    await secondRestored.close();
    assert.equal(next.tabList().filter(t => t.url.includes('/marketplace/')).length, 1);
    await next.stop();
    await first.start();
    assert.deepEqual(first.tabList().filter(t => t.url.includes('/marketplace/')).map(t => new URL(t.url).pathname), ['/marketplace/primera']);
  } finally {
    await Promise.allSettled([first.stop(), next.stop()]);
    await new Promise(r => server.close(r));
    await fs.rm(profileDir, { recursive: true, force: true });
  }
});
