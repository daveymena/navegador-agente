import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { openMarketplaceForm, prepareMarketplaceDraft } from '../marketplace-draft.mjs';

const form = '<!doctype html><title>Marketplace simulado</title><form>' +
  '<label>Título<input></label><label>Precio<input type=number></label>' +
  '<label>Categoría<select><option>Selecciona la categoría</option><option>Juguetes y entretenimiento</option></select></label>' +
  '<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>' +
  '<label>Descripción<textarea></textarea></label><label>Fotos<input type=file multiple></label><div id=cnt>Fotos · 0/10</div>' +
  '<button type=button id=sig onclick="window.clics++">Siguiente</button><button>Publicar</button></form>' +
  '<script>document.querySelector("input[type=file]").addEventListener("change",e=>{document.getElementById("cnt").textContent="Fotos · "+e.target.files.length+"/10"});window.clics=0;window.sends=0;document.querySelector("form").addEventListener("submit",e=>{e.preventDefault();window.sends++;});<\/script>';
const draft = { productId: 429, title: 'Peluche de prueba (no publicar)', price: 89000, category: ['Juguetes y entretenimiento'], condition: 'Nuevo', description: 'Ficha ficticia de prueba. No publicar.' };
const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const photos = [1,2,3,4].map(n => ({ name: 'foto-' + n + '.jpg', mimeType: 'image/jpeg', buffer: jpg, hash: 'h' + n }));

test('Atlas abre el formulario él mismo, lo llena con 4 fotos y se detiene antes de Siguiente/Publicar', { skip: !process.env.PLAYWRIGHT_EXECUTABLE_PATH }, async () => {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/marketplace/create/item')) { res.setHeader('content-type','text/html; charset=utf-8'); return res.end(form); }
    if (req.url.startsWith('/sin-sesion')) { res.writeHead(302, { location: '/login/?next=x' }); return res.end(); }
    res.setHeader('content-type','text/html'); res.end('<title>Inicio</title><p>inicio</p>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  try {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(4000);
    await page.goto(base + '/');
    const target = base + '/marketplace/create/item';
    const accepts = u => u.split('?')[0] === target;
    const opened = await openMarketplaceForm(page, { target, accepts, timeout: 8000 });
    assert.deepEqual(opened, { ok: true, navigated: true });
    const result = await prepareMarketplaceDraft(page, draft, photos, { accepts });
    assert.equal(result.ready, true);
    assert.equal(result.published, false);
    assert.equal(result.files, 4);
    assert.equal(await page.getByLabel('Título').inputValue(), draft.title);
    assert.equal(await page.getByLabel('Precio').inputValue(), '89000');
    assert.equal(await page.locator('input[type=file]').evaluate(e => e.files.length), 4);
    assert.deepEqual(await page.evaluate(() => ({ clics: window.clics, sends: window.sends })), { clics: 0, sends: 0 });
    // Si ya está en el formulario, no vuelve a navegar ni borra lo hecho.
    assert.deepEqual(await openMarketplaceForm(page, { target, accepts }), { ok: true, navigated: false });
    assert.equal(await page.getByLabel('Título').inputValue(), draft.title);
    // Sin sesión: se detiene con el paso "sesion" y no escribe nada.
    const page2 = await page.context().newPage();
    const blocked = await openMarketplaceForm(page2, { target: base + '/sin-sesion', accepts, timeout: 3000 });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.published, false);
    assert.ok(['sesion', 'formulario'].includes(blocked.step));
    // Pausa (Tomar control): no navega.
    const page3 = await page.context().newPage();
    const paused = await openMarketplaceForm(page3, { target, accepts, alive: () => false });
    assert.equal(paused.ok, false);
    assert.equal(page3.url(), 'about:blank');
  } finally { await browser.close(); server.close(); }
});
