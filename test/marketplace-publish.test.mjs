import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { prepareMarketplaceDraft, publishMarketplaceDraft, consultarReciboMarketplace, baselineReciboPropio, nuevoReciboPropio, instantaneaRecibosPropios } from '../marketplace-draft.mjs';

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
  '<script>window.sigClicks=0;window.pubClicks=0;document.getElementById("f").addEventListener("change",e=>{document.getElementById("cnt").textContent="Se han adjuntado "+e.target.files.length+" fotos"});' +
  'function publicar(){const mode=' + JSON.stringify(mode) + ';setTimeout(()=>{' +
  ' if(mode==="ok"){history.pushState({},"","/marketplace/item/123456");document.body.innerHTML="<main><h1>Peluche de prueba</h1><p>Tu anuncio se publicó en Marketplace.</p></main>";}' +
  ' else if(mode==="seller"){history.pushState({},"","/marketplace/you/selling");document.getElementById("res").innerHTML="<h2>Peluche de prueba</h2><p>Publicación publicada</p><article>Otro anuncio: pendiente de revisión.</article>";}' +
  ' else if(mode==="linked-new-review"){history.pushState({},"","/marketplace/you/selling");document.body.innerHTML="<main><h1>Tus anuncios</h1><article><p>Esta publicación se está revisando</p><h2>Peluche de prueba</h2><p>$ 89 000</p><p>Disponible · Publicado hoy</p><a href=/marketplace/item/222>Ver anuncio</a><button>Marcar como agotado</button><button>Promocionar publicación</button></article><article><h2>Peluche de prueba</h2><p>$ 89 000</p><p>Disponible · Publicado hoy</p><a href=/marketplace/item/111>Ver anuncio</a><button>Marcar como agotado</button><button>Promocionar publicación</button></article></main>";}' +
  ' else if(mode==="seller-review"){history.pushState({},"","/marketplace/you/selling");document.getElementById("res").innerHTML="<article><h2>Peluche de prueba</h2><p>Publicación publicada</p><p>Esta publicación se está revisando.</p><a href=/marketplace/item/123456>Ver anuncio</a></article>";}' +
  ' else if(mode.startsWith("generic")){history.pushState({},"","/marketplace/you/selling");const title=mode==="generic-wrong-title"?"Otro título":"Peluche de prueba";const price=mode==="generic-wrong-price"?"$ 90 000":"$ 89 000";const date=mode==="generic-old"?"Publicado el 01/01":mode==="generic-utc"?"Publicado el 25/12":"Publicado hoy";const badge=mode==="generic-wrong-badge"?"Borrador":"Esta publicación se está revisando.";const card="<div class=fb-card><div>"+badge+"</div><div><span>"+title+"</span></div><div>"+price+"</div><div>Disponible · "+date+"</div><div>Publicado en Marketplace · 0 clics en la publicación</div><div><button>Marcar como agotado</button><button>Promocionar publicación</button><button>Compartir</button></div></div>";document.body.innerHTML="<div id=seller>"+card+(mode==="generic-duplicate"?card:"")+"</div>";if(mode!=="generic-no-toast"){const toast=document.createElement("div");toast.id="toast";toast.innerText="Anuncio publicado";document.body.append(toast);setTimeout(()=>toast.remove(),90);}}' +
  ' else if(mode==="review"){history.pushState({},"","/marketplace/item/123456");document.body.innerHTML="<main><h1>Peluche de prueba</h1><p>Tu publicación está en revisión.</p></main>";}' +
  ' else if(mode==="error"){document.getElementById("res").textContent="Algo salió mal. No se pudo publicar tu anuncio.";}' +
  ' },400);}' +
  '<\/script>';
const draft = { productId: 429, title: 'Peluche de prueba', price: 89000, category: ['Juguetes y juegos'], condition: 'Nuevo', description: 'Ficha ficticia. No publicar.' };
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
  const prep = await prepareMarketplaceDraft(page, draft, photos, { accepts: u => u.split('?')[0] === url });
  assert.equal(prep.ready, true, JSON.stringify(prep));
  return { server, browser, page, accepts, close: async () => { await browser.close(); server.close(); } };
}
const exp = (extra = {}) => ({ productId: 429, title: draft.title, price: draft.price, city: 'Cali', aprobacion: 'turno-abc123', ...extra });
const clicks = page => page.evaluate(() => ({ sig: window.sigClicks, pub: window.pubClicks })).catch(() => null);
const skip = !process.env.PLAYWRIGHT_EXECUTABLE_PATH;

test('éxito: Siguiente -> Publicar, detecta la confirmación de Facebook y no repite con la misma aprobación', { skip }, async () => {
  const t = await setup('ok'); const ledger = memLedger();
  try {
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, waitMs: 6000 });
    assert.equal(r.published, true, JSON.stringify(r));
    assert.equal(r.estado, 'publicada');
    assert.match(r.url, /\/marketplace\/item\/123456\/$/);
    assert.equal(ledger.get('turno-abc123:429').estado, 'publicada');
    // Reintento con la misma aprobación: no vuelve a pulsar nada.
    const again = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, waitMs: 2000 });
    assert.equal(again.repetido, true);
    assert.equal(again.published, true);
  } finally { await t.close(); }
});

test('error de Facebook: lo informa tal cual y no reintenta', { skip }, async () => {
  const t = await setup('error'); const ledger = memLedger();
  try {
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, waitMs: 3000 });
    assert.equal(r.published, false);
    assert.equal(r.estado, 'error');
    assert.match(r.reason, /Facebook mostró un error/);
    assert.deepEqual(await clicks(t.page), { sig: 1, pub: 1 });
    const again = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, waitMs: 1000 });
    assert.equal(again.repetido, true);
    assert.deepEqual(await clicks(t.page), { sig: 1, pub: 1 });
  } finally { await t.close(); }
});

test('sin confirmación visible: queda como incierto, una sola pulsación', { skip }, async () => {
  const t = await setup('silent'); const ledger = memLedger();
  try {
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, waitMs: 2500 });
    assert.equal(r.published, false);
    assert.equal(r.estado, 'incierto');
    assert.deepEqual(await clicks(t.page), { sig: 1, pub: 1 });
  } finally { await t.close(); }
});

test('en revisión cuenta como publicada pendiente', { skip }, async () => {
  const t = await setup('review'); const ledger = memLedger();
  try {
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, waitMs: 4000 });
    assert.equal(r.published, true);
    assert.equal(r.estado, 'en_revision');
  } finally { await t.close(); }
});

test('rechaza sin aprobación, con ficha distinta o sin ficha preparada: no pulsa nada', { skip }, async () => {
  const t = await setup('ok'); const ledger = memLedger();
  try {
    assert.equal((await publishMarketplaceDraft(t.page, exp({ aprobacion: '' }), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger })).step, 'aprobacion');
    assert.equal((await publishMarketplaceDraft(t.page, exp({ title: 'Otro título' }), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger })).step, 'ficha');
    assert.equal((await publishMarketplaceDraft(t.page, exp({ productId: 430 }), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger })).step, 'ficha');
    assert.equal((await publishMarketplaceDraft(t.page, exp({ price: 1 }), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger })).step, 'ficha');
    assert.equal((await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger: null })).step, 'aprobacion');
    assert.equal((await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, alive: () => false })).step, 'formulario');
    assert.deepEqual(await clicks(t.page), { sig: 0, pub: 0 });
    // Otra pestaña sin ficha preparada.
    const other = await t.page.context().newPage();
    await other.goto(t.page.url());
    assert.equal((await publishMarketplaceDraft(other, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger })).step, 'ficha');
  } finally { await t.close(); }
});

test('si no puede reservar el intento, no pulsa Publicar', { skip }, async () => {
  const t = await setup('ok');
  try {
    const ledger = { get: () => null, set() { throw new Error('Almacenamiento no disponible'); } };
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, waitMs: 3000 });
    assert.equal(r.step, 'registro_no_disponible');
    assert.equal(r.published, false);
    assert.equal((await clicks(t.page)).pub, 0);
  } finally { await t.close(); }
});

test('si desaparecen las fotos tras la preparación no avanza ni publica', { skip }, async () => {
  const t = await setup('ok'); const ledger = memLedger();
  try {
    await t.page.locator('#cnt').evaluate(el => { el.textContent = 'Fotos · 0/10 Puedes añadir un máximo de 10 fotos'; });
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, waitMs: 1000 });
    assert.equal(r.step, 'fotos_no_verificadas');
    assert.deepEqual(await clicks(t.page), { sig: 0, pub: 0 });
    assert.equal(ledger.get('turno-abc123:429'), null);
  } finally { await t.close(); }
});

test('un título en Tus publicaciones nunca se anuncia como activo sin ficha individual', { skip }, async () => {
  const t = await setup('seller'); const ledger = memLedger();
  try {
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger, waitMs: 2000 });
    assert.equal(r.estado, 'incierto');
    assert.equal(r.published, false);
    assert.deepEqual(await clicks(t.page), { sig: 1, pub: 1 });
    assert.equal((await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger })).repetido, true);
    assert.deepEqual(await clicks(t.page), { sig: 1, pub: 1 });
  } finally { await t.close(); }
});

test('una revisión ligada a la ficha tiene prioridad sobre un mensaje provisional de publicación', { skip }, async () => {
  const t = await setup('seller-review');
  try {
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger: memLedger(), waitMs: 2200 });
    assert.equal(r.estado, 'en_revision');
    assert.equal(r.step, 'en_revision');
    assert.match(r.url, /\/marketplace\/item\/123456\/$/);
    assert.equal(r.listingId, '123456');
    assert.deepEqual(await clicks(t.page), { sig: 1, pub: 1 });
  } finally { await t.close(); }
});

test('listado genérico: toast fresco transitorio + tarjeta exacta sin URL admite SOLO en revisión', { skip }, async () => {
 const t=await setup('generic-ok');const ledger=memLedger();
 try {
  const r=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:new URL(t.page.url()).origin,ledger,waitMs:2000});
  assert.equal(r.published,true,JSON.stringify(r));
  assert.equal(r.estado,'en_revision');assert.equal(r.url,undefined);
  assert.equal(ledger.get('turno-abc123:429').toastFresco,true);
  assert.equal((await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:new URL(t.page.url()).origin,ledger})).repetido,true);
  assert.equal((await clicks(t.page)).pub,1);
 }finally{await t.close();}
});
test('toast fresco y tarjeta exacta: Facebook muestra día UTC después de las 19:00 COL, una sola pulsación',{skip},async()=>{
 const t=await setup('generic-utc');const ledger=memLedger();
 try {
  const now=()=> '2026-12-25T04:05:00Z';
  const r=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:new URL(t.page.url()).origin,ledger,now,waitMs:2000});
  assert.equal(r.estado,'en_revision',JSON.stringify(r));assert.equal(r.url,undefined);
  assert.equal(ledger.get('turno-abc123:429').toastFresco,true);assert.equal((await clicks(t.page)).pub,1);
 } finally{await t.close();}
});
for(const mode of ['generic-wrong-title','generic-wrong-price','generic-old','generic-wrong-badge','generic-no-toast','generic-duplicate']) test('listado genérico: mantiene incierta '+mode,{skip},async()=>{
 const t=await setup(mode);const ledger=memLedger();
 try{
  const r=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:new URL(t.page.url()).origin,ledger,waitMs:1200});
  assert.equal(r.estado,'incierto',JSON.stringify(r));assert.equal(r.published,false);
  assert.equal((await clicks(t.page)).pub,1);
 }finally{await t.close();}
});
test('toast previo al clic no prueba confirmación fresca',{skip},async()=>{
 const t=await setup('generic-ok');const ledger=memLedger();
 try{
  await t.page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div>Anuncio publicado</div>'));
  const r=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:new URL(t.page.url()).origin,ledger,waitMs:1200});
  assert.equal(r.estado,'incierto');assert.equal(ledger.get('turno-abc123:429').toastFresco,false);
 }finally{await t.close();}
});
test('Marketplace: no avanza si falta ciudad o si el texto no prueba una selección', { skip }, async () => {
  const t = await setup('ok');
  try {
    assert.equal((await publishMarketplaceDraft(t.page, exp({ city: undefined }), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger: memLedger() })).step, 'ubicacion');
    await t.page.locator('#ciudadPreview').evaluate(el => { el.textContent = 'Publicado hace unos segundos en Mexicali'; });
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger: memLedger(), waitMs: 500 });
    assert.equal(r.step, 'ubicacion');
    assert.deepEqual(await clicks(t.page), { sig: 0, pub: 0 });
  } finally { await t.close(); }
});

test('Marketplace: selecciona la coincidencia exacta ofrecida y la verifica en el paso final', { skip }, async () => {
  const t = await setup('ok');
  try {
    await t.page.evaluate(() => {
      const location = document.querySelector('#ciudad'), options = document.querySelector('#cityOptions');
      const preview = document.querySelector('#ciudadPreview');
      location.value = 'Stellenbosch';
      preview.textContent = 'Publicado hace unos segundos en Stellenbosch';
      location.addEventListener('input', () => { options.innerHTML = '<div role=option>Mexicali</div><div role=option>Cali<br>Ciudad</div>'; });
      options.addEventListener('click', e => {
        if (e.target.innerText.split('\n')[0] !== 'Cali') return;
        preview.textContent = 'Publicado hace unos segundos en Cali';
        options.innerHTML = '';
      });
    });
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger: memLedger(), waitMs: 4500 });
    assert.equal(r.estado, 'publicada', JSON.stringify(r));
  } finally { await t.close(); }
});

test('Marketplace: no publica si Siguiente cambia la ciudad confirmada', { skip }, async () => {
  const t = await setup('ok');
  try {
    await t.page.evaluate(() => {
      document.querySelector('#sig').addEventListener('click', () => {
        document.querySelector('#ciudadPreview').textContent = 'Publicado hace unos segundos en Bogotá';
      });
    });
    const r = await publishMarketplaceDraft(t.page, exp(), { accepts: t.accepts, fixtureOrigin: new URL(t.page.url()).origin, ledger: memLedger(), waitMs: 500 });
    assert.equal(r.step, 'ubicacion');
    assert.deepEqual(await clicks(t.page), { sig: 1, pub: 0 });
  } finally { await t.close(); }
});

test('Cali con departamento verificado en campo y vista previa no reescribe ni elige de nuevo', {skip}, async()=>{
 const t=await setup('ok');const ledger=memLedger();
 try{
  await t.page.locator('#ciudad').evaluate(el=>{el.value='Santiago de Cali, Valle del Cauca';window.cityWrites=0;el.addEventListener('input',()=>window.cityWrites++);});
  await t.page.locator('#ciudadPreview').evaluate(el=>{el.textContent='Publicado hace unos segundos en Cali, Valle del Cauca, Colombia';});
  const r=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:new URL(t.page.url()).origin,ledger,waitMs:6000});
  assert.equal(r.published,true,JSON.stringify(r));
  assert.equal(await t.page.evaluate(()=>window.cityWrites),0);
 }finally{await t.close();}
});

const ownList=(ids,{price="$ 89 000",review=true,link=true,date="Publicado hoy",heading="Tus anuncios"}={}) =>
  '<main><h1>'+heading+'</h1>'+ids.map(id=>'<article>'+(review?'<p>Esta publicación se está revisando</p>':'')+'<h2>Peluche de prueba</h2><p>'+price+'</p><p>Disponible · '+date+'</p>'+(link?'<a href="/marketplace/item/'+id+'">Ver anuncio</a>':'')+'<button>Marcar como agotado</button><button>Promocionar publicación</button></article>').join('')+'</main>';
test("un clic: nueva identidad exacta frente a lista propia anterior, sin toast", {skip},async()=>{
 const t=await setup("linked-new-review"),ledger=memLedger(),origin=new URL(t.page.url()).origin;
 try{
  const previo=await t.page.context().newPage();
  await previo.goto(origin+"/marketplace/you/selling");await previo.setContent(ownList(["111"],{review:false}));
  const before=await baselineReciboPropio(t.page,exp(),origin);assert.deepEqual(before?.ids,["111"]);
  const r=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:origin,ledger,owner:17,waitMs:3500});
  assert.equal(r.estado,"en_revision",JSON.stringify(r));assert.equal(r.listingId,"222");
  const receipt=ledger.get("turno-abc123:429");assert.equal(receipt.owner,17);assert.deepEqual(receipt.baselinePropio.ids,["111"]);
  assert.equal((await consultarReciboMarketplace(t.page,exp(),{ledger,owner:17,fixtureOrigin:origin})).url,origin+"/marketplace/item/222/");
  const replay=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:origin,ledger,owner:17,waitMs:500});
  assert.equal(replay.repetido,true);assert.equal(replay.listingId,"222");
 }finally{await t.close()}
});
test("reconciliación de solo lectura exige baseline anterior, owner, fecha y único ID nuevo", {skip},async()=>{
 const t=await setup("seller"),ledger=memLedger(),origin=new URL(t.page.url()).origin;
 try{
  await t.page.goto(origin+"/marketplace/you/selling");await t.page.setContent(ownList(["111","222"]));
  const at=new Date(Date.now()-1000).toISOString(),baseAt=new Date(Date.now()-2000).toISOString();
  const bound={estado:"incierto",intentoAt:at,productId:429,title:draft.title,price:draft.price,city:"Cali",owner:17,baselinePropio:{at:baseAt,ids:["111"]}};
  const read=(r,owner=17)=>{ledger.set("turno-abc123:429",r);return consultarReciboMarketplace(t.page,exp(),{ledger,owner,fixtureOrigin:origin})};
  assert.equal((await read(bound)).confirmado,true);
  assert.equal((await read(bound,18)).confirmado,false);
  assert.equal((await read({...bound,baselinePropio:undefined})).confirmado,false);
  assert.equal((await read({...bound,baselinePropio:{at:new Date().toISOString(),ids:["111"]}})).confirmado,false);
  for(const [ids,options] of [[["111","222","333"],{}],[["222"],{}],[["111"],{}],[["111","222"],{price:"$ 90 000"}],[["111","222"],{link:false}],[["111","222"],{review:false}],[["111","222"],{date:"Publicado el 01/01"}],[["111","222"],{heading:"Otro vendedor"}]]){
   await t.page.setContent(ownList(ids,options));assert.equal((await read(bound)).confirmado,false,JSON.stringify({ids,options}));
  }
 }finally{await t.close()}
});

const ownSearch=(ids,{city="Cali",link=true,empty="No hay resultados",busy=false}={})=>{
 const data=ids.map(id=>({id,review:id!=="111",date:id==="111"?"Publicado el 01/01":"Publicado hoy"}));
 return '<!doctype html><meta charset=utf-8><main><h1>Tus anuncios</h1><label>Buscar publicaciones<input type=search aria-label="Buscar publicaciones" id=s></label><section id=results></section></main><script>'+
 'const records='+JSON.stringify(data)+';const opts='+JSON.stringify({city,link,empty,busy})+';const root=document.querySelector("#results");const field=document.querySelector("#s");'+
 'function render(){if(field.value!=="Peluche de prueba"){root.innerHTML=Array.from({length:80},()=>"<p>Otro producto</p>").join("");return;}if(opts.busy){root.innerHTML="<p>Cargando</p>";return;}root.innerHTML=records.length?records.map(r=>"<article>"+(r.review?"<p>Esta publicación se está revisando</p>":"")+"<h2 onclick=detail("+r.id+")>Peluche de prueba</h2><p>$ 89 000</p><p>Disponible · "+r.date+"</p><button>Marcar como agotado</button><button>Promocionar publicación</button></article>").join(""):"<p>"+opts.empty+"</p>";}'+
 'function detail(id){const r=records.find(x=>Number(x.id)===id);const el=document.createElement("div");el.setAttribute("role","dialog");el.innerHTML="<h2>Tu publicación</h2><h3>Peluche de prueba</h3><p>$ 89 000 · Disponible · "+opts.city+"</p><p>Publicado en 1 lugar</p>"+(r.review?"<p>Esta publicación se está revisando</p><p>Publicación: hace 1 segundos</p>":"")+(opts.link?"<a href=/marketplace/item/"+id+">Ver publicación</a>":"")+"<button onclick=this.parentElement.remove()>Cerrar</button>";document.body.append(el);}field.addEventListener("input",render);render();</script>';
};
test("búsqueda propia larga, tarjeta sin enlace y detalle con ID antes/después", {skip},async()=>{
 const t=await setup("linked-new-review"),ledger=memLedger(),origin=new URL(t.page.url()).origin;
 try{
  const previo=await t.page.context().newPage();
  let queries=0;
  await previo.route(origin+"/marketplace/you/selling",async route=>{
   queries++;const published=t.page.url().includes("/you/selling");
   return route.fulfill({contentType:"text/html",body:ownSearch(published?["111","222"]:["111"])});
  });
  await previo.goto(origin+"/marketplace/you/selling");
  // No accessible anchors until exact owner detail; initial list is long.
  assert.equal(await previo.locator("a[href]").count(),0);
  const r=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:origin,ledger,owner:17,waitMs:6000});
  assert.equal(r.estado,"en_revision",JSON.stringify(r));assert.equal(r.listingId,"222");
  const stored=ledger.get("turno-abc123:429");assert.deepEqual(stored.baselinePropio.ids,["111"]);assert.equal(stored.baselinePropio.metodo,"busqueda_propietario");assert.equal(queries,2);
 }finally{await t.close()}
});
test("búsqueda ignora detalle sin link o con ciudad ajena y no inventa lista vacía", {skip},async()=>{
 const t=await setup("seller"),origin=new URL(t.page.url()).origin;
 try{
  const previo=await t.page.context().newPage();let fixture="";await previo.route(origin+"/marketplace/you/selling",r=>r.fulfill({contentType:"text/html",body:fixture}));
  for(const [ids,opts] of [[["111"],{link:false}],[["111"],{city:"Bogotá"}],[[],{empty:""}],[["111"],{busy:true}]]){
   fixture=ownSearch(ids,opts);await previo.goto(origin+"/marketplace/you/selling");assert.equal(await baselineReciboPropio(t.page,exp(),origin),null,JSON.stringify({ids,opts}));
  }
  fixture=ownSearch([]);await previo.goto(origin+"/marketplace/you/selling");const base=await baselineReciboPropio(t.page,exp(),origin);assert.deepEqual(base?.ids,[]);assert.equal(base?.metodo,"busqueda_propietario");
 }finally{await t.close()}
});
test("intento firmado sin lista anterior no declara éxito por tarjeta/toast sin ID nuevo",{skip},async()=>{
 const t=await setup("generic-valid"),ledger=memLedger(),origin=new URL(t.page.url()).origin;
 try{
  const r=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:origin,ledger,owner:17,waitMs:1000});
  assert.equal(r.estado,"incierto");const row=ledger.get("turno-abc123:429");assert.equal(row.requiereIdentidadPropia,true);assert.equal(row.baselinePropio,undefined);assert.equal((await consultarReciboMarketplace(t.page,exp(),{ledger,owner:17,fixtureOrigin:origin})).confirmado,false);
 }finally{await t.close();}
});
test("recibo directo firmado con URL y detalle de éxito conserva confirmación aunque no exista lista previa",{skip},async()=>{
 const t=await setup("ok"),ledger=memLedger(),origin=new URL(t.page.url()).origin;
 try{
  const r=await publishMarketplaceDraft(t.page,exp(),{accepts:t.accepts,fixtureOrigin:origin,ledger,owner:17,waitMs:2000});
  assert.equal(r.estado,"publicada",JSON.stringify(r));assert.equal(r.listingId,"123456");
  const row=ledger.get("turno-abc123:429");assert.equal(row.baselinePropio,undefined);assert.equal((await consultarReciboMarketplace(t.page,exp(),{ledger,owner:17,fixtureOrigin:origin})).confirmado,true);
 }finally{await t.close();}
});
