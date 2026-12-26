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
const fixture=(remote=false,tamper=null)=>`<!doctype html><meta charset=utf-8>
<style>#gallery{display:grid;grid-template-columns:repeat(3,84px);gap:6px}.row{position:relative;width:84px;height:84px}.tile{width:84px;height:84px;border-radius:5px;background-size:cover;background-repeat:no-repeat;background-position:50% 50%}.remove{position:absolute;top:2px;right:2px;width:20px;height:20px;padding:0;border-radius:100%;z-index:2}</style>
<body><section id=photos><h3 id=count>Fotos · 0/10 Puedes añadir un máximo de 10 fotos</h3><div role=status id=ann>Se han adjuntado 0 fotos</div><button type=button onclick=f.click()>Añade una foto</button><input id=f type=file multiple hidden><div id=gallery></div></section><input type=file accept="video/*" hidden>
<label>Ubicación<input value=Cali></label><label>Título<input id=t></label><label>Precio<input id=p></label><label>Categoría<select><option>Selecciona la categoría</option><option>Electrónica e informática</option></select></label><label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label><label>Descripción<textarea></textarea></label>
<aside><h2>Vista previa</h2><p>Publicado hace unos segundos en Cali</p><img id=preview width=96 height=64></aside><button onclick="window.siguientes++">Siguiente</button><button onclick="window.publicaciones++">Publicar</button>
<script>window.cargas=0;window.siguientes=0;window.publicaciones=0;
f.onchange=e=>{window.cargas++;const n=e.target.files.length;count.innerText='Fotos · '+n+'/10 Puedes añadir un máximo de 10 fotos';ann.innerText='Se han adjuntado '+n+' fotos';for(const [i,file] of Array.from(e.target.files).entries()){const row=document.createElement('div');row.className='row';const source=URL.createObjectURL(file);const tile=document.createElement('div');tile.className='tile';tile.style.backgroundImage='url('+(${remote}?'https://cdn.qa.test/'+i+'.png':(i===0&&${JSON.stringify(tamper)}?'data:image/png;base64,'+${JSON.stringify(tamper)}:source))+')';row.append(tile);const b=document.createElement('button');b.type='button';b.className='remove';b.setAttribute('aria-label','Suprimir foto '+(i+1)+' de '+n);b.innerText='×';row.append(b);gallery.append(row);if(!i)preview.src=source;}};
</script></body>`;
const obs=p=>p.evaluate(()=>[window.cargas,window.siguientes,window.publicaciones]);
test('Intento 23: cuatro archivos rectangulares, miniaturas cuadradas y X; prueba del adjunto local completo', {timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
  const page=await browser.newPage();await page.setContent(fixture());
  const prep=await prepareMarketplaceDraft(page,draft,files,params);
  assert.equal(prep.ready,true,JSON.stringify(prep));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  const ledger={get:()=>null,set:()=>{throw Error('QA no publica')}};
  assert.equal((await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-rect-23-1'},{...params,ledger})).step,'registro_no_disponible');
  const first=page.locator('#gallery .tile').first();
  // El preview permanece original: sustituir el adjunto no pasa.
  const src=await first.evaluate(e=>e.style.backgroundImage);
  await first.evaluate((e,p)=>e.style.backgroundImage='url(data:image/png;base64,'+p+')',pngs[1]);
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  await first.evaluate((e,s)=>e.style.backgroundImage=s,src);
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  await page.locator('#gallery').evaluate(e=>e.prepend(e.lastElementChild));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  await page.locator('#gallery').evaluate(e=>e.append(e.firstElementChild));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  await first.evaluate(e=>e.style.backgroundPosition='0% 0%');
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  await first.evaluate(e=>e.style.backgroundPosition='50% 50%');
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  await first.evaluate(e=>{const r=e.getBoundingClientRect(),other=document.createElement('div');other.id='otro';Object.assign(other.style,{position:'fixed',left:r.x+'px',top:r.y+'px',width:r.width+'px',height:r.height+'px',background:'red',pointerEvents:'none',zIndex:'999'});document.body.append(other)});
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close()}
});
test('Remote CSS recortado no tiene prueba completa y sigue bloqueado', {timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
  const page=await browser.newPage();
  await page.route('https://cdn.qa.test/*.png',route=>route.fulfill({status:200,contentType:'image/png',body:files[Number(route.request().url().match(/([0-3])\.png$/)[1])].buffer}));
  await page.setContent(fixture(true));
  const prep=await prepareMarketplaceDraft(page,draft,files,params);
  assert.equal(prep.ready,false);assert.equal(prep.diagnosticoFicha,'pixeles_no_verificables');
  assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close()}
});

test('Un recorte visual idéntico no autoriza una sustitución en el borde oculto de la imagen local', {timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
  const page=await browser.newPage();
  // Igual a archivo 0 en el recorte cuadrado central; solo cambian los
  // 16 px izquierdos que CSS cover oculta. El preview usa el original.
  const alterada='iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAvElEQVR4nO3buwkDMRBAQcm4jnP/3V0H5xIeG/hzMBOvQDw2UKK91rUmzuM1mr+7x68v8O8ECgIFgYJAQaAgUNjTd9Ba+yMX+ZbzOEbzNigIFAQKAgWBgkBBoCBQECgIFAQKAgWBgkBBoCBQECgIFAQKAgWBgkBBoCBQECgIFAQKAgWBgkBBoCBQECgIFAQKAgWBgkBBoCBQECgIFAQKAgWBgkBBoPCcHpj+t7o7GxQECgIFgYJAQaAgUHgDdzUGBS3uhYYAAAAASUVORK5CYII=';
  await page.setContent(fixture(false,alterada));
  const prep=await prepareMarketplaceDraft(page,draft,files,params);
  assert.equal(prep.ready,false);assert.equal(prep.diagnosticoFicha,'galeria');
  assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close()}
});
