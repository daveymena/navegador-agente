import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createHash} from 'node:crypto';
import {prepareMarketplaceDraft,inspectMarketplaceDraft,publishMarketplaceDraft} from '../marketplace-draft.mjs';

const draft={productId:386,title:'Combo QA 4 accesorios',price:130000,description:'Ficha de regresión local, sin publicación.',category:['Electrónica e informática'],condition:'Nuevo',photosSource:'a'.repeat(64)};
const params={owner:25,accepts:u=>u==='about:blank'};
const pngs=[
'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAsklEQVR4nO3bOw2AQBBAQSAIQAH+daEACSiAFwo+xUy/yeZli2tu3Nd14Nz09QJ/J1AQKAgUBAoCBYHCfHdg2bYn9njN3XefCwoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKIz+zV9zQUGgIFAQKAgUBAoChQNNrgXZ/aC3wgAAAABJRU5ErkJggg==',
'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAsklEQVR4nO3bOw2AQBBAQSBIQAf+daADESiAFwo+xUy/yeZli2tuXLZl4Nz09QJ/J1AQKAgUBAoCBYHCfHdgX/cn9njN3XefCwoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKIz+zV9zQUGgIFAQKAgUBAoChQORUgV1q+2e2QAAAABJRU5ErkJggg==',
'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAs0lEQVR4nO3bsQ2DQBAAQUCUACn91+XUFEEFeEWAIZjJTzqtLvjkx2X7Dpybnl7g7QQKAgWBgkBBoCBQmK8O7J/1jj3+5uq7zwUFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBRG/+Z/c0FBoCBQECgIFAQKAoUDklUFuxgvlawAAAAASUVORK5CYII=',
'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAsUlEQVR4nO3bqw2AQBBAQSCUgKL/2lAUQQXwguAjZvwmm5cVZ27ctmXg3PT1An8nUBAoCBQECgIFgcJ8d2Bd9yf2eM3dd58LCgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAojP7NX3NBQaAgUBAoCBQECgKFA+3GB0FhbkTSAAAAAElFTkSuQmCC'
];
const files=pngs.map((p,i)=>{const b=Buffer.from(p,'base64');return {name:'qa-'+i+'.png',mimeType:'image/png',buffer:b,hash:createHash('sha256').update(b).digest('hex')}});
const fixture=(modo="correcta")=>`<!doctype html><meta charset=utf-8>
<style>#gallery{display:grid;grid-template-columns:repeat(3,84px);gap:6px}.row{position:relative;width:84px;height:84px}.tile{width:84px;height:84px;border-radius:5px;object-fit:cover;object-position:50% 50%;display:block}.remove{position:absolute;top:2px;right:2px;width:20px;height:20px;padding:0;border-radius:100%;z-index:2}</style>
<body>${modo==="cache"?'<img id="cached" hidden src="https://cdn.qa.test/0.png">':""}<section id=photos><h3 id=count>Fotos · 0/10 Puedes añadir un máximo de 10 fotos</h3><div role=status id=ann>Se han adjuntado 0 fotos</div><button type=button onclick=f.click()>Añade una foto</button><input id=f type=file multiple hidden><div id=gallery></div></section><input type=file accept="video/*" hidden>
<label>Ubicación<input value=Cali></label><label>Título<input id=t></label><label>Precio<input id=p></label><label>Categoría<select><option>Selecciona la categoría</option><option>Electrónica e informática</option></select></label><label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label><label>Descripción<textarea></textarea></label>
<aside><h2>Vista previa</h2><p>Publicado hace unos segundos en Cali</p><img id=preview width=96 height=64></aside><button onclick="window.siguientes++">Siguiente</button><button onclick="window.publicaciones++">Publicar</button>
<script>window.cargas=0;window.siguientes=0;window.publicaciones=0;
f.onchange=e=>{window.cargas++;const n=e.target.files.length;count.innerText='Fotos · '+n+'/10 Puedes añadir un máximo de 10 fotos';ann.innerText='Se han adjuntado '+n+' fotos';for(const [i,file] of Array.from(e.target.files).entries()){const row=document.createElement('div');row.className='row';const source=URL.createObjectURL(file);const tile=(${JSON.stringify(modo)}==='cache'&&i===0)?document.querySelector('#cached'):new Image();tile.hidden=false;tile.className='tile';tile.src='https://cdn.qa.test/'+(${JSON.stringify(modo)}==='url_repetida'&&i===1?0:i)+'.png';row.append(tile);if(${JSON.stringify(modo)}==='ambigua'&&i===0){const otra=new Image();otra.crossOrigin='anonymous';otra.src=tile.src;}const b=document.createElement('button');b.type='button';b.className='remove';b.setAttribute('aria-label','Suprimir foto '+(i+1)+' de '+n);b.innerText='×';row.append(b);gallery.append(row);if(!i)preview.src=source;}};
</script></body>`;
const obs=p=>p.evaluate(()=>[window.cargas,window.siguientes,window.publicaciones]);
const launch=()=>chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
const ruta=async(page,modify=(_n,b)=>b)=>{
 let consultas=0;
 await page.route('https://cdn.qa.test/*.png',route=>{
   consultas++;const n=Number(route.request().url().match(/([0-3])\.png$/)[1]);
   const body=modify(n,files[n].buffer);
   return route.fulfill({status:200,contentType:'image/png',headers:{'content-length':String(body.length),'cache-control':'no-store'},body});
 });return ()=>consultas;
};
test('Intento 24: cuatro IMG remotos sin CORS, recorte cuadrado, se comprueba respuesta completa ya cargada', {timeout:60000},async()=>{
 const browser=await launch();
 try{
  const page=await browser.newPage();const consultas=await ruta(page);await page.setContent(fixture());
  const prep=await prepareMarketplaceDraft(page,draft,files,params);
  assert.equal(prep.ready,true,JSON.stringify(prep));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  const ledger={get:()=>null,set:()=>{throw Error('QA no publica')}};
  assert.equal((await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-rem-24-1'},{...params,ledger})).step,'registro_no_disponible');
  assert.deepEqual(await obs(page),[1,0,0]);
  assert.equal(consultas(),4,"el verificador no vuelve a solicitar ninguna imagen");
  await page.locator('#gallery').evaluate(e=>e.prepend(e.lastElementChild));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  await page.locator('#gallery').evaluate(e=>e.append(e.firstElementChild));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  // Reemplazar nodo por otro con misma URL (posible cache) invalida la prueba.
  await page.locator('#gallery img').first().evaluate(e=>e.replaceWith(e.cloneNode(true)));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  assert.deepEqual(await obs(page),[1,0,0]);
  assert.equal((await prepareMarketplaceDraft(page,draft,files,params)).ready,false);
  assert.deepEqual(await obs(page),[1,0,0]);
  await page.goto('about:blank');
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
 }finally{await browser.close()}
});

const cuadrada=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAlklEQVRoge2SwQkAMBCD3H9pO0QfchBwACNBOA25gRtAXtFdiLuQG7gB5BXdhbgLuYEbQF7RXYi7kBu4AeQV3YW4C7mBG0Be0V2Iu5AbuAHkFd2FuAu5gRtAXtFdiLuQG7gB5BXdhbgLuYEbQF7RXYi7kBu4AeQV3YW4C7mBG0Be0V2Iu5AbuAHkFd2FuAu5gRtAXvGHB6nc8OJ57m0sAAAAAElFTkSuQmCC','base64');
for(const tipo of ["sustitucion","recorte","url_repetida","ambigua","cache"])test("IMG remoto no autoriza "+tipo,{timeout:60000},async()=>{
 const browser=await launch();
 try{
   const page=await browser.newPage();const consultas=await ruta(page,(n,b)=>n===0&&tipo==="sustitucion"?files[1].buffer:n===0&&tipo==="recorte"?cuadrada:b);
   await page.setContent(fixture(tipo));
   if(tipo==="cache")await page.locator('#cached').evaluate(e=>e.decode());
   const prep=await prepareMarketplaceDraft(page,draft,files,params);
   assert.equal(prep.ready,false,JSON.stringify(prep));
   if(tipo==="ambigua"){assert.ok(consultas()>4,"el documento pidió dos veces la misma URL");assert.equal(prep.evidenciaRespuesta,"solicitudes_ambiguas");}
   if(tipo==="cache"){assert.equal(consultas(),4,"primera imagen se reutilizó sin solicitud nueva");assert.equal(prep.evidenciaRespuesta,"sin_respuesta_observada");}
   assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close()}
});

for(const caso of ["body","limite"])test("Respuesta remota no verificable: "+caso+"; salida redacted",{timeout:60000},async()=>{
 const browser=await launch();
 const logs=[],warn=console.warn;
 try{
  const page=await browser.newPage();const consultas=await ruta(page);let lecturas=0;
  page.on('response',r=>{
    if(r.url()!=='https://cdn.qa.test/0.png')return;
    if(caso==="limite"){const headers=r.headers.bind(r);r.headers=()=>({...headers(),'content-length':String(12*1024*1024+1)});}
    const original=r.body.bind(r);
    r.body=()=>{lecturas++;return caso==="body"?Promise.reject(new Error("error interno con URL que no debe salir")):original();};
  });
  await page.setContent(fixture());
  console.warn=(...a)=>logs.push(a.join(' '));
  const prep=await prepareMarketplaceDraft(page,draft,files,params);
  assert.equal(prep.ready,false);assert.equal(prep.diagnosticoFicha,"pixeles_no_verificables");
  assert.equal(prep.evidenciaRespuesta,caso==="body"?"cuerpo_no_disponible":"tamano_no_verificable");
  assert.equal(consultas(),4);
  if(caso==="limite")assert.equal(lecturas,0,"no leer un cuerpo fuera de límite");
  else assert.ok(lecturas>0);
  assert.deepEqual(await obs(page),[1,0,0]);
  assert.ok(logs.some(x=>x.includes("origen_adjunto=img_remoto")));
  assert.equal(logs.some(x=>/https?:|base64|cdn|URL que no debe salir|qa-[0-3]\.png/i.test(x)),false);
 }finally{console.warn=warn;await browser.close()}
});
