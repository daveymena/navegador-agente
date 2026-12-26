import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {prepareMarketplaceDraft,inspectMarketplaceDraft,publishMarketplaceDraft} from '../marketplace-draft.mjs';
const draft={productId:422,title:'Gimnasio Piano para Bebes 6951',price:80000,description:'Ficha reproducida, no real.',category:['Bebés y niños'],condition:'Nuevo',photosSource:'a'.repeat(64)};
const owner=25,accepts=u=>u==='about:blank';
const params={owner,accepts};
const pngs={"red":"iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAlklEQVRoge2SwQkAMBCD3H9pO0QfchBwACNBOA25gRtAXtFdiLuQG7gB5BXdhbgLuYEbQF7RXYi7kBu4AeQV3YW4C7mBG0Be0V2Iu5AbuAHkFd2FuAu5gRtAXtFdiLuQG7gB5BXdhbgLuYEbQF7RXYi7kBu4AeQV3YW4C7mBG0Be0V2Iu5AbuAHkFd2FuAu5gRtAXvGHB6nc8OJ57m0sAAAAAElFTkSuQmCC","green":"iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAlklEQVRoge2SwQkAMBCDHN3RO0QfchBwACMBuQ25gRtAXtFdiLuQG7gB5BXdhbgLuYEbQF7RXYi7kBu4AeQV3YW4C7mBG0Be0V2Iu5AbuAHkFd2FuAu5gRtAXtFdiLuQG7gB5BXdhbgLuYEbQF7RXYi7kBu4AeQV3YW4C7mBG0Be0V2Iu5AbuAHkFd2FuAu5gRtAXvGDB3/lAHm3EUhOAAAAAElFTkSuQmCC","blue":"iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAlklEQVRoge2SwQkAMBCD3H9pu0M/chBwACMBPA65gRtAXtFdiLuQG7gB5BXdhbgLuYEbQF7RXYi7kBu4AeQV3YW4C7mBG0Be0V2Iu5AbuAHkFd2FuAu5gRtAXtFdiLuQG7gB5BXdhbgLuYEbQF7RXYi7kBu4AeQV3YW4C7mBG0Be0V2Iu5AbuAHkFd2FuAu5gRtAXvGfB8f88OLUsm3FAAAAAElFTkSuQmCC"};
const file=c=>({name:"foto-"+c+".png",mimeType:"image/png",buffer:Buffer.from(pngs[c],"base64"),hash:c});
const imgSrc=c=>"data:image/png;base64,"+pngs[c];
const html=(remove=true)=>`<!doctype html><meta charset=utf-8><body>
 <section id=photos><div id=count>Fotos · 0/10</div><button type=button id=add onclick=f.click()>Añadir fotos</button>
 <input id=f type=file multiple hidden><div id=gallery></div></section>
 <label>Ubicación<input value=Cali></label><label>Título<input id=t></label><label>Precio<input id=p></label>
 <label>Categoría<select id=c><option>Selecciona la categoría</option><option>Bebés y niños</option><option>Varios</option></select></label>
 <label>Estado<select id=e><option>Selecciona el estado</option><option>Nuevo</option><option>Usado</option></select></label>
 <label>Descripción<textarea id=d></textarea></label>
 <aside><h2>Vista previa</h2><p>Publicado hace unos segundos en Cali</p><div id=preview></div><div id=sidebar></div></aside>
 <button id=next onclick="window.siguientes++">Siguiente</button><button id=publish onclick="window.publicaciones++">Publicar</button>
 <script>window.cargas=0;window.siguientes=0;window.publicaciones=0;
 f.onchange=ev=>{window.cargas++;document.getElementById('count').textContent='Fotos · '+ev.target.files.length+'/10';
 for(const foto of ev.target.files){
 const row=document.createElement('div'),img=new Image(64,64);img.src=URL.createObjectURL(foto);row.append(img);
 if(${remove}) {const btn=document.createElement('button');btn.setAttribute('aria-label','Quitar foto');btn.type='button';row.append(btn);}
 gallery.append(row);
 // A preview of the very same upload is valid; don't use it as the
 // identity of a photo inside the form's own attachment controls.
 const copy=new Image(64,64);copy.src=img.src;preview.append(copy);
 }}</script></body>`;
const obs=page=>page.evaluate(()=>[window.cargas,window.siguientes,window.publicaciones]);
async function setup(browser,remove=true,photos=[file('red')]){
 const page=await browser.newPage();await page.setContent(html(remove));
 const prep=await prepareMarketplaceDraft(page,draft,photos,params);assert.equal(prep.ready,true,JSON.stringify(prep));
 assert.equal((await inspectMarketplaceDraft(page,draft,photos.length,params)).state,'ready');
 return page;
}
for(const remove of [true,false]) test('identidad de adjuntos '+(remove?'por botón quitar':'por sección contador+carga')+': avatares tardíos y preview no alteran la ficha, foto sustituida bloquea',async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try {
 const page=await setup(browser,remove);
 // reproduce unrelated late-loaded images and DOM order changes seen on a
 // real social page, while the approved gallery stays byte-for-byte intact.
 await page.evaluate(src=>{const img=new Image(64,64);img.src=src;document.querySelector('#sidebar').append(img);document.querySelector('aside').prepend(document.querySelector('#preview'));},imgSrc('blue'));
 await page.locator('#sidebar img').evaluate(el=>el.decode());
 assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,'ready');
 // Verify through the publication entry point without any click: ledger
 // refuses reservation before transition. This is a synthetic document.
 const ledger={get:()=>null,set:()=>{throw Error('QA no publica')}};
 const result=await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-proof-001'}, {...params,ledger});
 assert.equal(result.step,'registro_no_disponible',JSON.stringify(result));
 assert.deepEqual(await obs(page),[1,0,0]);
 // Preview still shows the original; replacing the actual attachment must
 // fail even if count is the same and old original is on the page.
 await page.locator('#gallery img').evaluate((el,src)=>{el.src=src;},imgSrc('green'));
 await page.locator('#gallery img').evaluate(el=>el.decode());
 assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,'blocked');
 const tekrar=await prepareMarketplaceDraft(page,draft,[file('red')],params);
 assert.equal(tekrar.ready,false);assert.equal(tekrar.step,'reanudar_formulario');
 // Preparing again must not bless another image for the same files.
 assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,'blocked');
 const blocked=await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-proof-002'}, {...params,ledger});
 assert.equal(blocked.step,'ficha');assert.match(blocked.diagnosticoFicha,/galeria/);
 assert.deepEqual(await obs(page),[1,0,0]);
 } finally{await browser.close();}
});
test('cambio de título, precio, categoría, estado, descripción, contador y orden de fotos no se repara ni se publica',async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
 const page=await setup(browser,true,[file('red'),file('green')]);
 const ledger={get:()=>null,set:()=>assert.fail('no se llega a reserva')};
 const cases=[
 ['titulo',()=>page.locator('#t').fill('Otro titulo'),()=>page.locator('#t').fill(draft.title)],
 ['precio',()=>page.locator('#p').fill('90000'),()=>page.locator('#p').fill('80000')],
 ['categoria',()=>page.locator('#c').selectOption('Varios'),()=>page.locator('#c').selectOption('Bebés y niños')],
 ['estado',()=>page.locator('#e').selectOption('Usado'),()=>page.locator('#e').selectOption('Nuevo')],
 ['descripcion',()=>page.locator('#d').fill('Otro copy'),()=>page.locator('#d').fill(draft.description)],
 ['contador_fotos',()=>page.locator('#count').evaluate(el=>el.textContent='Fotos · 1/10'),()=>page.locator('#count').evaluate(el=>el.textContent='Fotos · 2/10')],
 ['galeria_cambio',()=>page.locator('#gallery').evaluate(el=>el.prepend(el.lastElementChild)),()=>page.locator('#gallery').evaluate(el=>el.prepend(el.lastElementChild))]
 ];
 for(const [motivo,modify,restore] of cases){
 await modify();
 assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');
 const result=await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-proof-003'}, {...params,ledger});
 assert.equal(result.step,'ficha');
 // El guard de precio/título propio puede bloquear antes del diagnóstico.
 if(motivo!=='titulo')assert.equal(result.diagnosticoFicha,motivo);
 assert.deepEqual(await obs(page),[1,0,0]);await restore();
 }
 assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
 }finally{await browser.close();}
});

test('Marketplace: Añade una foto y selector fuera de la galería; carga tardía de vista previa no altera adjunto',async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
 const page=await browser.newPage();
 // Etiqueta singular observada en la ficha real. El input del selector
 // no es descendiente de la sección, como en una interfaz React con portal.
 await page.setContent(html(false).replace('Añadir fotos','Añade una foto').replace('<input id=f type=file multiple hidden>','').replace('</section>','</section><input id=f type=file multiple>'));
 const r=await prepareMarketplaceDraft(page,draft,[file('red')],params);
 assert.equal(r.ready,true,JSON.stringify(r));
 assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,'ready');
 await page.evaluate(src=>{const img=new Image(64,64);img.src=src;document.querySelector('#sidebar').append(img);},imgSrc('blue'));
 await page.locator('#sidebar img').evaluate(el=>el.decode());
 assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,'ready');
 const etapas=[];
 const antesDeEnviar=await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-singular-001'},
  {...params,ledger:{get:()=>null,set:()=>{throw Error('QA no publica')}},monitor:e=>etapas.push(e)});
 assert.equal(antesDeEnviar.step,'registro_no_disponible',JSON.stringify(antesDeEnviar));
 assert.equal(etapas[0],'revision','El monitor debe mostrar la ficha real mientras se revalida');
 await page.locator('#gallery img').evaluate((el,src)=>{el.src=src;},imgSrc('green'));
 await page.locator('#gallery img').evaluate(el=>el.decode());
 assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,'blocked');
 assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close();}
});



for(const mode of ['css','cors'])test('adjuntos '+mode+' exactos: fallback visible, se bloquea cambio, orden, crop y overlay',{timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
 const page=await browser.newPage();
 await page.route('https://cdn.qa.test/*.png',route=>route.fulfill({status:200,contentType:'image/png',body:file(route.request().url().match(/(red|green|blue)\.png$/)[1]).buffer}));
 const fixture=html(true).replace('row.append(img);',mode==='css'?
  'const tile=document.createElement("div");tile.style.width="64px";tile.style.height="64px";tile.style.backgroundImage="url("+img.src+")";tile.style.backgroundSize="100% 100%";tile.style.backgroundRepeat="no-repeat";tile.className="tile";row.append(tile);':
  'img.src="https://cdn.qa.test/"+foto.name.match(/(red|green|blue)/)[1]+".png";row.append(img);');
 await page.setContent(fixture);
 const r=await prepareMarketplaceDraft(page,draft,[file('red'),file('green')],params);
 assert.equal(r.ready,true,JSON.stringify(r));
 assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
 const ledger={get:()=>null,set:()=>{throw Error('QA no publica')}};
 const ok=await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-fallback-ok'}, {...params,ledger});
 assert.equal(ok.step,'registro_no_disponible',JSON.stringify(ok));assert.deepEqual(await obs(page),[1,0,0]);
 await page.locator('#gallery').evaluate(e=>e.prepend(e.lastElementChild));
 assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');
 await page.locator('#gallery').evaluate(e=>e.prepend(e.lastElementChild));
 assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
 const tile=page.locator(mode==='css'?'#gallery .tile':'#gallery img').first();
 await tile.evaluate(e=>{e.style.width='32px';});
 assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,mode==='cors'?'ready':'blocked');
 await tile.evaluate(e=>{e.style.width='64px';});
 await tile.evaluate(e=>{const box=e.getBoundingClientRect(),cover=document.createElement('div');cover.id='cover';Object.assign(cover.style,{position:'fixed',left:box.x+'px',top:box.y+'px',width:box.width+'px',height:box.height+'px',background:'red',pointerEvents:'none',zIndex:'99999'});document.body.append(cover);});
 assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,mode==='cors'?'ready':'blocked');
 await page.locator('#cover').evaluate(e=>e.remove());
 assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
 await tile.evaluate((e,src)=>{if(e instanceof HTMLImageElement)e.src='https://cdn.qa.test/blue.png';else e.style.backgroundImage='url('+src+')';},imgSrc('blue'));
 if(mode==='cors')await tile.evaluate(e=>e.decode());
 assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');
 const blocked=await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-fallback-no'}, {...params,ledger});
 assert.equal(blocked.step,'ficha');assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close();}
});

for(const separador of [': ',' '])test('Gimnasio #422: Fotos'+separador+'1/10, Añade una foto y X de quitar sobre miniatura CSS del adjunto; prueba archivo completo', {timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
 const page=await browser.newPage();
 const fixture=html(true)
  .replace('<div id=count>Fotos · 0/10</div>','<h3 id=count>Fotos'+separador+'0/10</h3>')
  .replace("'Fotos · '+ev.target.files.length+'/10'",JSON.stringify('Fotos'+separador)+"+ev.target.files.length+'/10'")
  .replace('Añadir fotos','Añade una foto')
  .replace('row.append(img);','row.style.cssText="position:relative;width:64px;height:64px";const tile=document.createElement("div");tile.style.width="64px";tile.style.height="64px";tile.style.backgroundImage="url("+img.src+")";tile.style.backgroundSize="cover";tile.style.backgroundRepeat="no-repeat";tile.className="tile";row.append(tile);')
  .replace("btn.setAttribute('aria-label','Quitar foto');","btn.setAttribute('aria-label','Quitar esta foto 1 de 10');btn.textContent='×';btn.style.cssText='position:absolute;right:0;top:0;width:18px;height:18px;padding:0';");
 await page.setContent(fixture);
 const r=await prepareMarketplaceDraft(page,draft,[file('red')],params);
 assert.equal(r.ready,true,JSON.stringify(r));
 assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,'ready');
 const ledger={get:()=>null,set:()=>{throw Error('QA no publica')}};
 const antes=await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-gym-overlay-001'}, {...params,ledger});
 assert.equal(antes.step,'registro_no_disponible',JSON.stringify(antes));
 // Otra superposición no semántica no queda autorizada.
 await page.locator('#gallery .tile').evaluate(e=>{const b=e.getBoundingClientRect(),v=document.createElement('div');v.id='otro';Object.assign(v.style,{position:'fixed',left:b.x+'px',top:b.y+'px',width:b.width+'px',height:b.height+'px',background:'red',pointerEvents:'none'});document.body.append(v);});
 assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,'blocked');
 await page.locator('#otro').evaluate(e=>e.remove());
 // Vista previa conserva rojo, adjunto cambia a verde sin alterar contador.
 await page.locator('#gallery .tile').evaluate((e,src)=>e.style.backgroundImage='url('+src+')',imgSrc('green'));
 assert.equal((await inspectMarketplaceDraft(page,draft,1,params)).state,'blocked');
 assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close();}
});
test('contador confirmado, galería no identificada: diagnostica fase fotos antes del clic', {timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
 const page=await browser.newPage();
 // Se conserva el contador, pero no una región de adjuntos inequívoca.
 await page.setContent(html(false).replace('<section id=photos>','<section id=photos><h2>Vista previa</h2>'));
 const r=await prepareMarketplaceDraft(page,draft,[file('red')],params);
 assert.equal(r.ready,false);assert.equal(r.step,'fotos');
 assert.equal(r.diagnosticoFicha,'galeria_sin_region',JSON.stringify(r));
 assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close();}
});

pngs.cyan='iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAYElEQVR4nO3PQQ0AIBDAMMC/50MEj4ZkVbDtNbN+dnTAqwa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0C2EZAn62Z4t/AAAAAElFTkSuQmCC';

pngs.yellow='iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAX0lEQVR4nO3PQQ0AIBDAMMC/50MEj4ZkVbDtmfW1owNeNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaBdYxcCfrypRaAAAAAASUVORK5CYII=';

test('Produccion #22: cinco controles Suprimir foto N de 5, dos contadores y selectores de imagen y video', {timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try {
  const page=await browser.newPage();
  const fixture=html(true)
    .replace('Añadir fotos','Añade una foto')
    .replace('<div id=count>Fotos · 0/10</div>','<h3 id=count>Fotos · 0/10 Puedes añadir un máximo de 10 fotos</h3><div role=status id=ann>Se han adjuntado 0 fotos</div>')
    .replace('</section>','</section><input id=video type=file accept="video/*" hidden>')
    .replace("document.getElementById('count').textContent='Fotos · '+ev.target.files.length+'/10';","document.getElementById('count').textContent='Fotos · '+ev.target.files.length+'/10 Puedes añadir un máximo de 10 fotos';document.getElementById('ann').textContent='Se han adjuntado '+ev.target.files.length+' fotos';")
    .replace("document.createElement('button');btn.setAttribute('aria-label','Quitar foto');","document.createElement('div');btn.setAttribute('role','button');btn.setAttribute('aria-label','Suprimir foto '+(gallery.children.length+1)+' de '+ev.target.files.length);")
    .replace("row.append(img);","row.style.cssText='position:relative;width:64px;height:64px';const tile=document.createElement('div');tile.style.cssText='width:64px;height:64px;background-repeat:no-repeat;background-size:cover';tile.style.backgroundImage='url('+img.src+')';tile.className='tile';row.append(tile);")
    .replace("btn.type='button';row.append(btn);","btn.type='button';btn.textContent='×';btn.style.cssText='position:absolute;right:0;top:0;width:18px;height:18px;padding:0';row.append(btn);");
  await page.setContent(fixture);
  const colors=['red','green','blue','cyan','yellow'];
  const r=await prepareMarketplaceDraft(page,draft,colors.map(file),params);
  assert.equal(r.ready,true,JSON.stringify(r));
  assert.equal((await inspectMarketplaceDraft(page,draft,5,params)).state,'ready');
  const ledger={get:()=>null,set:()=>{throw Error('QA no publica')}};
  const prior=await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-incidente-22-001'}, {...params,ledger});
  assert.equal(prior.step,'registro_no_disponible',JSON.stringify(prior));assert.deepEqual(await obs(page),[1,0,0]);
  await page.locator('#gallery').evaluate(el=>el.prepend(el.lastElementChild));
  assert.equal((await inspectMarketplaceDraft(page,draft,5,params)).state,'blocked');
  await page.locator('#gallery').evaluate(el=>el.append(el.firstElementChild));
  assert.equal((await inspectMarketplaceDraft(page,draft,5,params)).state,'ready');
  await page.locator('#gallery [role=button]').first().evaluate(el=>el.setAttribute('aria-label','Suprimir foto 2 de 5'));
  assert.equal((await inspectMarketplaceDraft(page,draft,5,params)).state,'blocked');
  await page.locator('#gallery [role=button]').first().evaluate(el=>el.setAttribute('aria-label','Suprimir foto 1 de 5'));
  assert.equal((await inspectMarketplaceDraft(page,draft,5,params)).state,'ready');
  await page.locator('#ann').evaluate(el=>el.textContent='Se han adjuntado 4 fotos');
  assert.equal((await inspectMarketplaceDraft(page,draft,5,params)).state,'blocked');
  await page.locator('#ann').evaluate(el=>el.textContent='Se han adjuntado 5 fotos');
  await page.locator('#gallery .tile').first().evaluate((el,src)=>el.style.backgroundImage='url('+src+')',imgSrc('green'));
  assert.equal((await inspectMarketplaceDraft(page,draft,5,params)).state,'blocked');
  assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close();}
});
