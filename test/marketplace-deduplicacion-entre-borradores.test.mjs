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
const photos = [1, 2].map(n => ({ name: 'foto-' + n + '.jpg', mimeType: 'image/jpeg', buffer: jpg, hash: String(n).repeat(64) }));
const memLedger = () => ({ d: {}, get(k) { return this.d[k] || null; }, set(k, v) { this.d[k] = v; } });

async function setup(mode, d=draft, files=photos, owner=22) {
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(page1(mode)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/marketplace/create/item';
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(4000);
  await page.goto(url);
  const accepts = u => u.startsWith(url) || /\/marketplace\//.test(u);
  const prep = await prepareMarketplaceDraft(page, d, files, { accepts: u => u.split('?')[0] === url, owner });
  assert.equal(prep.ready, true, JSON.stringify(prep));
  return { server, browser, page, accepts, close: async () => { await browser.close(); server.close(); } };
}
const exp = (extra = {}) => ({ productId: 429, title: draft.title, price: draft.price, city: 'Cali', aprobacion: 'turno-abc123', ...extra });
const clicks = page => page.evaluate(() => ({ sig: window.sigClicks, pub: window.pubClicks })).catch(() => null);
const skip = !process.env.PLAYWRIGHT_EXECUTABLE_PATH;


const date = "2026-12-19T12:00:00.000Z";
async function run(ledger, turno, { owner=22, d = draft, files = photos, mode='ok', now=()=>date, omitPhoto=false } = {}) {
 const t = await setup(mode,d,files,owner);
 try {
  if (omitPhoto) await t.page.evaluate(()=>{document.querySelector("#s1 img").remove();document.querySelector("#cnt").textContent="Se han adjuntado 1 foto";});
  const read=await inspectMarketplaceDraft(t.page,d,2,{accepts:t.accepts,owner,conservarFotosAbiertas:true});
  assert.equal(read.state,'ready');
  const r=await publishMarketplaceDraft(t.page,exp({productId:d.productId,title:d.title,price:d.price,aprobacion:turno,continuidad:read.continuidad}),{accepts:t.accepts,ledger,owner,fixtureOrigin:new URL(t.page.url()).origin,waitMs:2600,now});
  return {r, clicks: await clicks(t.page)};
 } finally {await t.close();}
}
const ok=({r,clicks})=>{assert.equal(r.published,true,JSON.stringify(r));assert.deepEqual(clicks,{sig:1,pub:1});};
const avoid=({r,clicks})=>{assert.equal(r.published,false);assert.equal(r.step,'duplicado_reciente',JSON.stringify(r));assert.deepEqual(clicks,{sig:0,pub:0});};
test('dos aprobaciones, producto, ciudad, fotos y negocio idénticos: el segundo borrador no pulsa ningún botón',{skip},async()=>{
 const ledger=memLedger();
 ok(await run(ledger,'borrador-a'));
 const blocked=await run(ledger,'borrador-b');avoid(blocked);assert.match(blocked.r.reason,/123456/);
 assert.equal(Object.keys(ledger.d).filter(k=>k.startsWith('ficha:')).length,1);
});
test('aislamiento: mismo título y precio no bloquean otro producto, otro negocio ni fotos diferentes',{skip},async()=>{
 const ledger=memLedger();
 ok(await run(ledger,'borrador-a'));
 ok(await run(ledger,'borrador-b',{d:{...draft,productId:430}}));
 ok(await run(ledger,'borrador-c',{owner:23}));
 ok(await run(ledger,'borrador-d',{files:[{...photos[0],hash:"3".repeat(64)},photos[1]]}));
});
test('un intento sin resultado visible también se frena en otra aprobación',{skip},async()=>{
 const ledger=memLedger();
 const ambiguous=await run(ledger,'borrador-a',{mode:'silent'});
 assert.equal(ambiguous.r.estado,'incierto');assert.deepEqual(ambiguous.clicks,{sig:1,pub:1});
 const blocked=await run(ledger,'borrador-b');avoid(blocked);assert.match(blocked.r.reason,/confirmación fiable/);
});
test('ventana limitada; no se inventa identidad de una foto retirada',{skip},async()=>{
 const ledger=memLedger();
 ok(await run(ledger,'borrador-a'));
 ok(await run(ledger,'borrador-b',{omitPhoto:true}));
 ok(await run(ledger,'borrador-c',{now:()=>"2026-12-23T12:00:00.000Z"}));
});
