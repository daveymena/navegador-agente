import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { prepareMarketplaceDraft, publishMarketplaceDraft, inspectMarketplaceDraft } from '../marketplace-draft.mjs';

// Facebook simulado: paso 1 (ficha + Siguiente) -> paso 2 (Publicar) -> éxito / error / sin respuesta.
const page1 = mode => '<!doctype html><meta charset=utf-8><title>Crear publicación</title><body>' +
  '<div id=s1><button type=button id=addp onclick="document.getElementById(\'f\').click()">Añadir fotos o arrastrar y soltar</button><input id=f type=file multiple style="display:none"><div id=cnt>Se han adjuntado 0 fotos</div>' +
  '<label>Ubicación<input id=ciudad value="Cali"></label><div role=listbox id=cityOptions></div>' +
  '<label>Título<input id=t></label><label>Precio<input id=p></label>' +
  '<label>Categoría<select><option>Selecciona la categoría</option><option>Juguetes y juegos</option></select></label>' +
  '<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>' +
  '<label>Descripción<textarea id=d></textarea></label>' +
  '<div role=switch aria-checked=false>Publicar como artículo único</div>' +
  '<button type=button id=sig onclick="window.sigClicks++;document.getElementById(\'s1\').hidden=true;document.getElementById(\'s2\').hidden=false">Siguiente</button></div>' +
  '<div id=s2 hidden><label>Título<input id=t2 value=x></label><p>Opciones de entrega</p>' +
  '<button type=button id=pub onclick="window.pubClicks++;publicar()">Publicar</button></div><h2>Vista previa</h2><p id=ciudadPreview>Publicado hace unos segundos en Cali</p><div id=res></div>' +
  '<script>window.sigClicks=0;window.pubClicks=0;document.getElementById("f").addEventListener("change",e=>{document.getElementById("cnt").textContent="Se han adjuntado "+e.target.files.length+" fotos";for(const file of e.target.files){const img=new Image(64,64);img.src=URL.createObjectURL(new Blob([\'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>\'],{type:"image/svg+xml"}));document.getElementById("cnt").after(img);}});' +
  'function publicar(){const mode=' + JSON.stringify(mode) + ';setTimeout(()=>{' +
  ' if(mode==="ok"){history.pushState({},"","/marketplace/item/123456");document.body.innerHTML="<main><h1>Peluche de prueba</h1><p>Tu anuncio se publicó en Marketplace.</p></main>";}' +
  ' else if(mode==="seller"){history.pushState({},"","/marketplace/you/selling");document.getElementById("res").innerHTML="<h2>Peluche de prueba</h2><p>Publicación publicada</p><article>Otro anuncio: pendiente de revisión.</article>";}' +
  ' else if(mode==="seller-review"){history.pushState({},"","/marketplace/you/selling");document.getElementById("res").innerHTML="<article><h2>Peluche de prueba</h2><p>Publicación publicada</p><p>Esta publicación se está revisando.</p></article>";}' +
  ' else if(mode==="review"){document.body.innerHTML="<p>Tu publicación está en revisión.</p>";}' +
  ' else if(mode==="error"){document.getElementById("res").textContent="Algo salió mal. No se pudo publicar tu anuncio.";}' +
  ' },400);}' +
  '<\/script>';
const draft = { photosSource: "1".repeat(64), productId: 429, title: 'Peluche de prueba', price: 89000, category: ['Juguetes y juegos'], condition: 'Nuevo', description: 'Ficha ficticia. No publicar.' };
const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const photos = [1, 2].map(n => ({ name: 'foto-' + n + '.jpg', mimeType: 'image/jpeg', buffer: jpg, hash: 'h' + n }));
const memLedger = () => ({ d: {}, get(k) { return this.d[k] || null; }, set(k, v) { this.d[k] = v; } });

async function setup(mode) {
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(page1(mode)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/marketplace/create/item';
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(4000);
  await page.goto(url);
  const accepts = u => u.startsWith(url) || /\/marketplace\//.test(u);
  const prep = await prepareMarketplaceDraft(page, draft, photos, { accepts: u => u.split('?')[0] === url, owner: 22 });
  assert.equal(prep.ready, true, JSON.stringify(prep));
  return { server, browser, page, accepts, close: async () => { await browser.close(); server.close(); } };
}
const exp = (extra = {}) => ({ productId: 429, title: draft.title, price: draft.price, city: 'Cali', aprobacion: 'turno-abc123', ...extra });
const clicks = page => page.evaluate(() => ({ sig: window.sigClicks, pub: window.pubClicks })).catch(() => null);
const skip = !process.env.PLAYWRIGHT_EXECUTABLE_PATH;

test('mismo borrador, un solo clic final y no se duplican fotos ni publicación', { skip }, async () => {
  const t = await setup('ok'); const ledger = memLedger(); const owner = 22;
  try {
    await t.page.evaluate(() => {
      document.querySelector("#s1 img").remove();
      document.querySelector("#cnt").textContent = "Se han adjuntado 1 foto";
    });
    const read = await inspectMarketplaceDraft(t.page, draft, 2, { accepts: t.accepts, owner, conservarFotosAbiertas: true });
    assert.equal(read.files, 1, JSON.stringify(read));
    const req = exp({ continuidad: read.continuidad });
    const options = { accepts: t.accepts, ledger, owner, fixtureOrigin: new URL(t.page.url()).origin, waitMs: 6000 };
    const result = await publishMarketplaceDraft(t.page, req, options);
    assert.equal(result.published, true, JSON.stringify(result));
    assert.deepEqual(await clicks(t.page), {sig: 1, pub: 1});
    const again = await publishMarketplaceDraft(t.page, req, options);
    assert.equal(again.repetido, true);
    assert.deepEqual(await clicks(t.page), {sig: 1, pub: 1});
  } finally { await t.close(); }
});
