import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {iniciarRastreoAdjuntos} from '../marketplace-image-response-proof.mjs';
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
   if(tipo==="recorte")assert.equal(prep.evidenciaRespuesta,"dom_proporcion_fuente");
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


test('Intento 25: decoración neutral no cambia el IMG remoto semántico ni respuesta completa',{timeout:60000},async()=>{
 const browser=await launch();
 try{
  const page=await browser.newPage();const consultas=await ruta(page);await page.setContent(fixture());
  // Esquinas redondeadas, wrapper recortado, posicionamiento responsive y
  // pseudo transparente de borde; no otro contenido encima de los píxeles.
  await page.addStyleTag({content:'#gallery{margin-bottom:4px}.row{overflow:hidden;border-radius:9px;transform:translate(1px,1px)} .row:before{content:"";position:absolute;inset:0;border:1px solid transparent;pointer-events:none}.tile{border-radius:9px;clip-path:inset(0 round 9px)}'});
  const prep=await prepareMarketplaceDraft(page,draft,files,params);

  assert.equal(prep.ready,true,JSON.stringify(prep));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  await page.locator('#gallery img').first().evaluate(e=>e.replaceWith(e.cloneNode(true)));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  assert.equal(consultas(),4);
  assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close()}
});

const negativos=[
 ['oculto_total','.row:first-child{opacity:0}', 'dom_oculto'],
 ['atenuado','.row:first-child{opacity:.1}',null],
 ['enmascarado','.row:first-child{mask-image:linear-gradient(transparent, transparent)}','dom_oculto'],
 ['recorte_css_grande','.row:first-child .tile{clip-path:inset(20% 0 0 0)}','dom_recorte_css'],
 ['superposicion_css','.row:first-child:before{content:"";position:absolute;inset:0;background:red;z-index:3;pointer-events:none}','dom_pseudo_superpuesto'],
 ['control_oculto','.row:first-child .remove{pointer-events:none}','dom_control_oculto'],
 ['rotacion','.row:first-child{transform:rotate(5deg)}','dom_transformacion'],
 ['superposicion_imagen_sin_eventos','', 'dom_superpuesto_pintura'],
];
for(const [caso,css,razon] of negativos)test("Prueba remota integral: "+caso+" no confunde estilo con identidad",{timeout:60000},async()=>{
 const browser=await launch(),logs=[],warn=console.warn;
 try{
  const page=await browser.newPage();const consultas=await ruta(page);
  await page.setContent(fixture());
  if(css)await page.addStyleTag({content:css});
  if(caso==='superposicion_imagen_sin_eventos'){
    // Canvas opaco alojado fuera de fila: no confundirlo con otra foto
    // adjunta; pointer-events:none no debe engañar al hit-test.
    await page.evaluate(()=>{const cv=document.createElement('canvas');cv.width=cv.height=84;Object.assign(cv.style,{position:'absolute',left:'0px',top:'0px',width:'84px',height:'84px',zIndex:'9999',pointerEvents:'none'});cv.getContext('2d').fillRect(0,0,84,84);const obs=new MutationObserver(()=>{const img=document.querySelector('#gallery img');if(!img)return;const r=img.getBoundingClientRect();cv.style.left=(r.left+scrollX)+'px';cv.style.top=(r.top+scrollY)+'px';document.body.append(cv);obs.disconnect()});obs.observe(document.querySelector('#gallery'),{childList:true});});
  }
  console.warn=(...v)=>logs.push(v.join(' '));
  const prep=await prepareMarketplaceDraft(page,draft,files,params);
  assert.equal(prep.ready,caso!=='oculto_total',JSON.stringify(prep));
  if(caso==='oculto_total')assert.equal(prep.evidenciaRespuesta,razon,JSON.stringify(prep));
  else assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  assert.deepEqual(await obs(page),[1,0,0]);
  assert.equal(consultas(),4);
  if(caso==='oculto_total')assert.ok(logs.some(x=>x.includes("evidencia_respuesta="+razon)));
  assert.equal(logs.some(x=>/https?:|base64|cdn|qa-[0-3]\.png|No datos|qa texto que nunca debe registrarse/i.test(x)),false);
 }finally{console.warn=warn;await browser.close()}
});

test('Intento 26: IMG pointer-events none, wrapper exacto y recorte cover visual vigente',{timeout:60000},async()=>{
 const browser=await launch();
 try{
  const page=await browser.newPage();const consultas=await ruta(page);
  await page.setContent(fixture());await page.addStyleTag({content:'#gallery{margin-bottom:4px}.row{overflow:hidden;border-radius:9px}.tile{pointer-events:none;object-fit:cover;clip-path:inset(0 round 9px)}'});
  const capturar=page.screenshot.bind(page);let capturas=0;page.screenshot=opts=>{capturas++;return capturar(opts)};
  const prep=await prepareMarketplaceDraft(page,draft,files,params);
  assert.equal(prep.ready,true,JSON.stringify(prep));assert.equal(capturas,0);
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');assert.equal(capturas,0);
  const ledger={get:()=>null,set:()=>{throw Error('QA no publica')}};
  assert.equal((await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-wrapper-26'},{...params,ledger})).step,'registro_no_disponible');
  await page.locator('#gallery').evaluate(e=>e.prepend(e.lastElementChild));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  await page.locator('#gallery').evaluate(e=>e.append(e.firstElementChild));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  await page.locator('#gallery img').first().evaluate(e=>e.replaceWith(e.cloneNode(true)));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  assert.equal(consultas(),4,'verificador de wrapper y captura no solicita otra imagen');
  assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close()}
});

for(const caso of ['captura_otra','captura_error','ancestro_externo','hermano','overlay_sin_eventos','otra_imagen','crop_servidor','oculto'])test('Intento 26: verifica cuerpo, no aspecto: '+caso,{timeout:60000},async()=>{
 const browser=await launch();
 const logs=[],warn=console.warn;
 try{
  const page=await browser.newPage();
  const consultas=await ruta(page,(n,b)=>caso==='crop_servidor'&&n===0?cuadrada:b);
  await page.setContent(fixture());
  await page.addStyleTag({content:'.tile{pointer-events:none;object-fit:cover}'+(caso==='ancestro_externo'?'#gallery,.row{pointer-events:none}.remove{pointer-events:auto}':caso==='oculto'?'.row:first-child{opacity:0}':caso==='hermano'||caso==='overlay_sin_eventos'?'.ajeno{position:absolute;inset:25%;z-index:5;background:red}'+(caso==='overlay_sin_eventos'?'.ajeno{pointer-events:none}':''):'' )});
  if(caso==='hermano'||caso==='overlay_sin_eventos')await page.evaluate(()=>{const o=new MutationObserver(()=>{const row=document.querySelector('#gallery .row');if(!row)return;const div=document.createElement('div');div.className='ajeno';row.append(div);o.disconnect()});o.observe(document.querySelector('#gallery'),{childList:true});});
  if(caso==='otra_imagen')await page.evaluate(src=>{const o=new MutationObserver(()=>{const el=document.querySelector('#gallery .tile');if(!el)return;const r=el.getBoundingClientRect(),img=new Image(56,56);img.src=src;Object.assign(img.style,{position:'absolute',left:(r.x+scrollX+10)+'px',top:(r.y+scrollY+10)+'px',zIndex:'9999',pointerEvents:'none'});document.body.append(img);o.disconnect()});o.observe(document.querySelector('#gallery'),{childList:true});},'data:image/png;base64,'+pngs[1]);
  if(caso==='captura_otra'||caso==='captura_error'){
    const falso=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=84;c.getContext('2d').fillRect(0,0,84,84);return c.toDataURL('image/png').split(',')[1]});
    page.screenshot=()=>caso==='captura_otra'?Promise.resolve(Buffer.from(falso,'base64')):Promise.reject(Error('no capturar URL sensible'));
  }
  console.warn=(...v)=>logs.push(v.join(' '));
  const prep=await prepareMarketplaceDraft(page,draft,files,params);
  const bloquear=['crop_servidor','oculto'].includes(caso);
  assert.equal(prep.ready,!bloquear,JSON.stringify(prep));
  const motivo=caso==='crop_servidor'?'dom_proporcion_fuente':'dom_oculto';
  if(bloquear)assert.equal(prep.evidenciaRespuesta,motivo,JSON.stringify(prep));
  else assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  assert.deepEqual(await obs(page),[1,0,0]);assert.equal(consultas(),4);
  if(bloquear)assert.ok(logs.some(x=>x.includes('evidencia_respuesta='+motivo)));assert.equal(logs.some(x=>/https?:|base64|cdn|URL sensible|qa-[0-3]\.png/i.test(x)),false);
 }finally{console.warn=warn;await browser.close()}
});

test('Intento 26: tracker retiene como máximo ocho cuerpos y los limpia al cerrar',()=>{
 const page=new EventEmitter(),main={};page.mainFrame=()=>main;
 const rastreo=iniciarRastreoAdjuntos(page),registros=[];
 try{
  for(let i=0;i<9;i++){
   const url='https://cdn.qa.test/'+i+'.png',request={url:()=>url,resourceType:()=> 'image',frame:()=>main,redirectedFrom:()=>null};
   page.emit('request',request);page.emit('response',{url:()=>url,request:()=>request});
   const e=rastreo.obtener(url);registros.push(e);
   assert.equal(rastreo.guardarCuerpo(e,Buffer.from([1,2,3]),'image/png'),i<8);
  }
  assert.equal(registros.filter(e=>e.cuerpoCrop).length,8);
 }finally{rastreo.cerrar()}
 assert.equal(registros.filter(e=>e.cuerpoCrop).length,0);
 });

test('Intento 26: el clic sintético terminal libera el rastreo aunque la SPA no navegue',{timeout:60000},async()=>{
 const browser=await launch();
 try{
  const page=await browser.newPage();await ruta(page);await page.setContent(fixture());
  await page.addStyleTag({content:'.tile{pointer-events:none;object-fit:cover}'});
  assert.equal((await prepareMarketplaceDraft(page,draft,files,params)).ready,true);
  const ledger=new Map(),expected={...draft,city:'Cali',aprobacion:'qa-wrapper-terminal'};
  const result=await publishMarketplaceDraft(page,expected,{...params,ledger,waitMs:500});
  assert.equal(result.step,'incierto',JSON.stringify(result));
  assert.deepEqual(await obs(page),[1,0,1]);
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  assert.equal((await publishMarketplaceDraft(page,expected,{...params,ledger,waitMs:500})).step,'ya_intentado');
  assert.deepEqual(await obs(page),[1,0,1]);
 }finally{await browser.close()}
});

// Reproduce la arquitectura de interacción, no afirma el DOM exacto de
// Facebook. El intento #27 real dio dom_hit_hermano y las cuatro imágenes
// resultaron correctas visualmente al publicarlas manualmente.
const ponerCapasHermanas=async(page,clase='capa-neutra')=>{
 await page.evaluate(clase=>{const obs=new MutationObserver(()=>{for(const row of document.querySelectorAll('#gallery .row'))if(!row.querySelector('.capa-neutra,.capa-pintada,.capa-media,.capa-ambigua')){
   let el=clase==='capa-media'?document.createElement('canvas'):clase==='capa-ambigua'?new Image():document.createElement('div');
   el.className=clase;el.setAttribute('role',clase==='capa-ambigua'?'img':'button');el.setAttribute('aria-label','Ver foto');
   if(clase==='capa-media'){el.width=el.height=84;el.getContext('2d').fillRect(0,0,84,84);}
   if(clase==='capa-ambigua')el.src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nm/8AAAAASUVORK5CYII=';
   row.append(el);
 } });obs.observe(document.querySelector('#gallery'),{childList:true});},clase);
 const css='.capa-neutra,.capa-pintada,.capa-media,.capa-ambigua{position:absolute;inset:0;z-index:1;pointer-events:auto;background:transparent;border:0;outline:0}.capa-pintada{background:rgba(255,0,0,.9)}.capa-media,.capa-ambigua{width:100%;height:100%}';
 await page.addStyleTag({content:css});
};

test('Intento 27: capa hermana de interacción transparente, cuatro cuerpos y crops coinciden',{timeout:60000},async()=>{
 const browser=await launch();
 try{
  const page=await browser.newPage();const consultas=await ruta(page);await page.setContent(fixture());await ponerCapasHermanas(page);
  let capturas=0;const captura=page.screenshot.bind(page);page.screenshot=o=>{capturas++;return captura(o)};
  const prep=await prepareMarketplaceDraft(page,draft,files,params);assert.equal(prep.ready,true,JSON.stringify(prep));assert.equal(capturas,0);
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  assert.equal((await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-hermana-27'},{...params,ledger:{get:()=>null,set:()=>{throw Error('QA no publica')}}})).step,'registro_no_disponible');
  await page.locator('.capa-neutra').first().evaluate(e=>e.style.background='red');
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  await page.locator('.capa-neutra').first().evaluate(e=>e.style.background='transparent');
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  await page.locator('#gallery img').first().evaluate(e=>e.replaceWith(e.cloneNode(true)));
  assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
  assert.equal(consultas(),4);assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close()}
});

for(const caso of ['pintada','media','filtro','borde','sombra','mezcla','mascara','pseudo','texto','profundidad','oculta','ambigua','captura_contradice'])test('Intento 27: distingue cuerpo de capa: '+caso,{timeout:60000},async()=>{
 const browser=await launch(),logs=[],warn=console.warn;
 try{
  const page=await browser.newPage();const consultas=await ruta(page);await page.setContent(fixture());
  await ponerCapasHermanas(page,['pintada','media','ambigua'].includes(caso)?'capa-'+caso:'capa-neutra');
  if(caso==='filtro')await page.addStyleTag({content:'.capa-neutra{backdrop-filter:brightness(0)}'});
  if(caso==='oculta')await page.addStyleTag({content:'.tile{opacity:0}'});
  const estilo={borde:'border:4px solid red',sombra:'box-shadow:0 0 4px red',mezcla:'mix-blend-mode:multiply',mascara:'mask-image:linear-gradient(black,transparent)'}[caso];
  if(estilo)await page.addStyleTag({content:'.capa-neutra{'+estilo+'}'});
  if(caso==='pseudo')await page.addStyleTag({content:'.capa-neutra::before{content:"No datos";position:absolute;inset:0;background:red}'});
  if(caso==='texto'||caso==='profundidad')await page.evaluate(caso=>{const observer=new MutationObserver(()=>{for(const capa of document.querySelectorAll('.capa-neutra'))if(!capa.dataset.fixture){capa.dataset.fixture='1';if(caso==='texto')capa.append(document.createTextNode('qa texto que nunca debe registrarse'));else {let a=capa;for(let i=0;i<7;i++){const div=document.createElement('div');Object.assign(div.style,{position:'absolute',inset:'0',pointerEvents:'auto'});a.append(div);a=div}}}});observer.observe(document.querySelector('#gallery'),{childList:true,subtree:true});},caso);

  if(caso==='captura_contradice'){
    const falso=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=84;c.getContext('2d').fillRect(0,0,84,84);return c.toDataURL('image/png').split(',')[1]});
    page.screenshot=()=>Promise.resolve(Buffer.from(falso,'base64'));
  }
  console.warn=(...v)=>logs.push(v.join(' '));
  const prep=await prepareMarketplaceDraft(page,draft,files,params);
  const bloquear=['media','oculta','ambigua'].includes(caso);
  assert.equal(prep.ready,!bloquear,JSON.stringify(prep));
  if(!bloquear)assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
  else assert.match(prep.diagnosticoFicha,/galeria|adjunto|pixeles/);
  assert.deepEqual(await obs(page),[1,0,0]);assert.equal(consultas(),4);
  assert.equal(logs.some(x=>/https?:|base64|cdn|qa-[0-3]\.png|No datos|qa texto que nunca debe registrarse/i.test(x)),false);
 }finally{console.warn=warn;await browser.close()}
});

// Patrón observado en vivo #391: DIV hermano, sin rol, únicamente vínculo
// al X y seis hits. El fixture no consulta Facebook ni realiza envíos.
const colocarWrapperX=async(page,caso='correcto')=>{
 await page.evaluate(caso=>{const o=new MutationObserver(()=>{for(const row of document.querySelectorAll('#gallery .row'))if(!row.querySelector('.control-wrap')){
   const b=row.querySelector('.remove'),w=document.createElement('div');w.className='control-wrap';row.append(w);w.append(b);
   if(caso==='rol')w.setAttribute('role','button');
   if(caso==='ajeno'){const otra=document.createElement('button');otra.setAttribute('aria-label','Otro');Object.assign(otra.style,{position:'absolute',bottom:'0px',left:'0px',width:'2px',height:'2px',padding:'0px',border:'0px',background:'transparent'});w.append(otra);}
   if(caso==='media'||caso==='media_control'){const canvas=document.createElement('canvas');canvas.width=canvas.height=5;(caso==='media'?w:b).append(canvas);}
   // Calibrar sólo el fixture, antes de la prueba. El número de puntos
   // depende del offset subpíxel del viewport/font del Chromium instalado.
   if(caso==='correcto'){
     const r=row.querySelector('.tile').getBoundingClientRect();let hallado=false;
     for(let right=0;right<=6&&!hallado;right++)for(let top=0;top<=5&&!hallado;top++)for(let size=17;size<=22&&!hallado;size++){
       Object.assign(b.style,{right:right+'px',top:top+'px',width:size+'px',height:size+'px'});let hits=0;
       for(const x of [.06,.17,.28,.39,.5,.61,.72,.83,.94])for(const y of [.06,.17,.28,.39,.5,.61,.72,.83,.94])if(document.elementFromPoint(r.left+r.width*x,r.top+r.height*y)===w)hits++;
       if(hits===6)hallado=true;
     }
   }
 }});o.observe(document.querySelector('#gallery'),{childList:true});},caso);
 await page.addStyleTag({content:'.control-wrap{position:absolute;top:0;right:0;width:31px;height:27px;z-index:3;background:transparent;pointer-events:auto}.control-wrap .remove{right:2px;top:4px;width:18px;height:18px}'+(caso==='pintura'?'.control-wrap{background:red}':caso==='centro'?'.control-wrap{width:56px;height:42px}':caso==='pseudo'?'.control-wrap::after{content:"";position:absolute;inset:0;background:red}':caso==='media'?'.control-wrap canvas{position:absolute;left:0;bottom:0}':'' )});
};

test('Intento 391: wrapper DIV neutro del X, dos fotos completas y crop independiente',{timeout:60000},async()=>{
 const browser=await launch();try{
  const page=await browser.newPage();const consultas=await ruta(page);await page.setContent(fixture());await colocarWrapperX(page);
  let capturas=0;const captura=page.screenshot.bind(page);page.screenshot=o=>{capturas++;return captura(o)};
  const prep=await prepareMarketplaceDraft(page,draft,files.slice(0,2),params);assert.equal(prep.ready,true,JSON.stringify(prep));assert.equal(capturas,0);
  const hits=await page.evaluate(()=>[...document.querySelectorAll('.row')].map(row=>{const e=row.querySelector('img'),w=row.querySelector('.control-wrap'),r=e.getBoundingClientRect();let n=0;for(const x of [.06,.17,.28,.39,.5,.61,.72,.83,.94])for(const y of [.06,.17,.28,.39,.5,.61,.72,.83,.94])if(document.elementFromPoint(r.left+r.width*x,r.top+r.height*y)===w)n++;return n}));
  assert.deepEqual(hits,[6,6]);
  assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  assert.equal((await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-wrapper-x-391'},{...params,ledger:{get:()=>null,set:()=>{throw Error('QA no publica')}}})).step,'registro_no_disponible');
  await page.locator('#gallery').evaluate(e=>e.prepend(e.lastElementChild));assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');
  await page.locator('#gallery').evaluate(e=>e.append(e.firstElementChild));assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  await page.locator('.control-wrap').first().evaluate(e=>e.style.background='red');assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  await page.locator('.control-wrap').first().evaluate(e=>e.style.background='transparent');assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  await page.locator('#gallery img').first().evaluate(e=>e.replaceWith(e.cloneNode(true)));assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');
  assert.deepEqual(await obs(page),[1,0,0]);assert.equal(consultas(),2);
 }finally{await browser.close()}
});
for(const caso of ['pintura','ajeno','media','media_control','pseudo','captura_distinta','cuerpo_distinto'])test('Intento 391: distingue cuerpo de wrapper X: '+caso,{timeout:60000},async()=>{
 const browser=await launch();try{
  const page=await browser.newPage();const consultas=await ruta(page,(n,b)=>caso==='cuerpo_distinto'&&n===0?files[1].buffer:b);await page.setContent(fixture());await colocarWrapperX(page,caso);
  if(caso==='captura_distinta'){const falso=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=84;c.getContext('2d').fillRect(0,0,84,84);return c.toDataURL('image/png').split(',')[1]});page.screenshot=()=>Promise.resolve(Buffer.from(falso,'base64'));}
  const prep=await prepareMarketplaceDraft(page,draft,files.slice(0,2),params);
  const bloquear=['media','media_control','cuerpo_distinto'].includes(caso);
  assert.equal(prep.ready,!bloquear,JSON.stringify(prep));
  if(!bloquear)assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  else assert.match(prep.diagnosticoFicha,/galeria|sin_evidencia|adjunto|pixeles/);
  assert.deepEqual(await obs(page),[1,0,0]);assert.equal(consultas(),2);
 }finally{await browser.close()}
});

for(const variante of ['cuerpo_distinto','captura_distinta','nodo_cambiado'])test('Diagnóstico 391: cuerpo y '+variante+' se verifica según el cuerpo',{timeout:60000},async()=>{
 const browser=await launch();try{
  const page=await browser.newPage();const consultas=await ruta(page,(n,b)=>variante==='cuerpo_distinto'&&n===0?files[1].buffer:b);await page.setContent(fixture());await colocarWrapperX(page,'centro');
  if(variante==='captura_distinta'){const falso=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=84;c.getContext('2d').fillRect(0,0,84,84);return c.toDataURL('image/png').split(',')[1]});page.screenshot=()=>Promise.resolve(Buffer.from(falso,'base64'));}
  if(variante==='nodo_cambiado')page.on('response',r=>{if(r.url()!=='https://cdn.qa.test/0.png')return;const leer=r.body.bind(r);r.body=async()=>{const body=await leer();await page.locator('#gallery img').first().evaluate(e=>e.replaceWith(e.cloneNode(true)));return body;};});
  const prep=await prepareMarketplaceDraft(page,draft,files.slice(0,2),params);
  assert.equal(prep.ready,variante==='captura_distinta',JSON.stringify(prep));
  if(variante==='cuerpo_distinto'){assert.equal(prep.evidenciaRespuesta,'cuerpo_identidad_distinta');assert.deepEqual(prep.diagnosticoCuerpos?.[0]?.cuerpoMetricas?.coincidencias,[2]);}
  if(variante==='captura_distinta')assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  if(variante==='nodo_cambiado')assert.equal(prep.ready,false);
  assert.deepEqual(await obs(page),[1,0,0]);assert.equal(consultas(),2);
 }finally{await browser.close()}
});

for(const caso of ['centro','rol'])test('Estructura final 391: '+caso+' neutral no veta cuerpo íntegro + crop comprobado',{timeout:60000},async()=>{
 const browser=await launch();try{
  const page=await browser.newPage();const consultas=await ruta(page);await page.setContent(fixture());await colocarWrapperX(page,caso);
  const capture=page.screenshot.bind(page);let capturas=0;page.screenshot=o=>{capturas++;return capture(o)};
  const prep=await prepareMarketplaceDraft(page,draft,files.slice(0,2),params);assert.equal(prep.ready,true,JSON.stringify(prep));assert.equal(capturas,0);
  assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');assert.equal(capturas,0);
  const ledger={get:()=>null,set:()=>{throw Error('QA no publica')}};assert.equal((await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-crop-final-'+caso},{...params,ledger})).step,'registro_no_disponible');
  await page.locator('#gallery').evaluate(e=>e.prepend(e.lastElementChild));assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');await page.locator('#gallery').evaluate(e=>e.append(e.firstElementChild));assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  await page.locator('.control-wrap').first().evaluate(e=>e.style.background='red');assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  await page.locator('.control-wrap').first().evaluate(e=>e.style.background='transparent');assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  await page.locator('#gallery img').first().evaluate(e=>e.replaceWith(e.cloneNode(true)));assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');assert.deepEqual(await obs(page),[1,0,0]);assert.equal(consultas(),2);
 }finally{await browser.close()}
});

test('Estructura final 391: ancestro X sin cuerpo observado no degrada a captura',{timeout:60000},async()=>{
 const browser=await launch(),logs=[],warn=console.warn;try{
  const page=await browser.newPage();const consultas=await ruta(page);await page.setContent(fixture());await colocarWrapperX(page,'centro');
  page.on('response',r=>{if(r.url()==='https://cdn.qa.test/0.png')r.body=()=>Promise.reject(Error('qa secreto fuente interna'));});
  console.warn=(...a)=>logs.push(a.join(' '));const prep=await prepareMarketplaceDraft(page,draft,files.slice(0,2),params);
  assert.equal(prep.ready,false,JSON.stringify(prep));assert.equal(prep.evidenciaRespuesta,'cuerpo_no_disponible');
  assert.equal(prep.diagnosticoCuerpos?.[0]?.cuerpo,'cuerpo_no_disponible');assert.equal(prep.diagnosticoCuerpos?.[0]?.crop,'sin_prueba');
  assert.deepEqual(prep.diagnosticoCuerpos?.[1]?.cuerpoMetricas?.coincidencias,[2]);assert.equal(prep.diagnosticoCuerpos?.[1]?.crop,'dom_crop_verificado');
  assert.ok(logs.every(x=>!/https?:|base64|cdn|qa secreto fuente interna/.test(x)));assert.equal(consultas(),2);assert.deepEqual(await obs(page),[1,0,0]);
 }finally{console.warn=warn;await browser.close()}
});

// Regression from real #391: second image body matches exactly while its
// thumbnail is dark. Leave the thumbnail hover or refresh the explicit
// preview selectors without touching upload, X, Siguiente or Publicar.
for(const modo of ['hover','carrusel','normal','oculto_permanente','ambiguo','sustitucion','uno','tres','flechas2','flechas4','flechas_falsa','flechas_fuera','oculto_total'])test('Cuerpo integral presentación '+modo+' sin cambiar galería ni enviar',{timeout:60000},async()=>{
 const browser=await launch();try{
  const page=await browser.newPage();
  const consultas=await ruta(page,(n,b)=>modo==='sustitucion'&&n===1?files[0].buffer:b);
  const count=modo==='uno'?1:modo==='tres'?3:modo==='flechas4'?4:2;
  const content=fixture().replace('<img id=preview width=96 height=64>','<img id=preview width=96 height=64><div id=preview-controls></div>');
  await page.setContent(content);await colocarWrapperX(page);
  await page.evaluate(({modo,count})=>{
    window.vistas=[];window.clicsX=0;window.actual=1;
    const div=document.querySelector('#preview-controls');
    const seleccionar=i=>{window.vistas.push(i);window.qaFirst??=document.querySelector('#preview').src;window.actual=i;
      if(modo!=='flechas_falsa')document.querySelector('#preview').src=i===1?window.qaFirst:document.querySelectorAll('#gallery .tile')[i-1].src;
      if((['carrusel','tres','sustitucion','flechas2','flechas4','flechas_falsa','flechas_fuera'].includes(modo))&&i===count)document.querySelector('#gallery').classList.remove('atenuada');
    };
    if(modo.startsWith('flechas')){
      for(const [nombre,delta] of [['Anterior',-1],['Siguiente',1]]){
        const b=document.createElement('button');b.type='button';b.setAttribute('aria-label',nombre);b.textContent=nombre;
        b.onclick=()=>seleccionar(window.actual+delta);(modo==='flechas_fuera'?document.body:div).append(b);
      }
    }else for(let i=1;i<=count;i++){
      const b=document.createElement('button');b.setAttribute('aria-label','Ver foto '+i+' de '+count);b.textContent='Ver '+i;b.type='button';
      b.onclick=()=>seleccionar(i);div.append(b);
      if(modo==='ambiguo'&&i===2)div.append(b.cloneNode(true));
    }
    document.querySelector('#gallery').addEventListener('click',e=>{if(e.target.closest('.remove'))window.clicsX++});
    if(['carrusel','oculto_permanente','ambiguo','sustitucion','tres','flechas2','flechas4','flechas_falsa','flechas_fuera'].includes(modo))document.querySelector('#gallery').classList.add('atenuada');
  },{modo,count});
  if(modo==='hover')await page.addStyleTag({content:'#gallery .row:nth-child(2):hover .tile{opacity:.24;transition:opacity .15s}'});
  else if(modo==='oculto_total')await page.addStyleTag({content:'#gallery .row:last-child .tile{opacity:0}'});
  else if(!['normal','uno'].includes(modo))await page.addStyleTag({content:'#gallery.atenuada .row:last-child .tile{opacity:.24}'});
  // Force a real initial pointer hover when the actual file chooser resolves.
  if(modo==='hover'){
    const evt=page.waitForEvent.bind(page);page.waitForEvent=async(name,o)=>{
      const fc=await evt(name,o);if(name==='filechooser'){
        const set=fc.setFiles.bind(fc);fc.setFiles=async(...args)=>{await set(...args);
          const r=await page.locator('#gallery .row:nth-child(2) .tile').boundingBox();await page.mouse.move(r.x+r.width/2,r.y+r.height/2);
        };
      }return fc;
    };
  }
  const prep=await prepareMarketplaceDraft(page,draft,files.slice(0,count),params);
  assert.equal(prep.ready,!['sustitucion','oculto_total'].includes(modo),JSON.stringify(prep));
  const state=await page.evaluate(()=>({vistas:window.vistas,x:window.clicsX}));
  assert.deepEqual(state.vistas,[], 'la identidad del archivo no necesita accionar el carrusel');
  assert.equal(state.x,0);assert.deepEqual(await obs(page),[1,0,0]);
  // Preview used the same page-loaded URLs; no verifier refetches bodies.
  assert.ok(consultas()>=count&&consultas()<=count*2+1);
  if(prep.ready){assert.equal((await inspectMarketplaceDraft(page,draft,count,params)).state,'ready');await page.locator('#gallery img').first().evaluate(e=>e.replaceWith(e.cloneNode(true)));assert.equal((await inspectMarketplaceDraft(page,draft,count,params)).state,'blocked');}
 }finally{await browser.close()}
});

test('Cuerpo integral #391: JPEG recompreso, segunda foto atenuada, misma ficha lista en preparación/reuso/publicador, sin captura ni clic',{timeout:60000},async()=>{
 const browser=await launch();try{
  const page=await browser.newPage();await page.setContent(fixture());
  const jpeg=await page.evaluate(async(data)=>{
   return await Promise.all(data.map(async src=>{const bmp=await createImageBitmap(new Blob([Uint8Array.from(atob(src),v=>v.charCodeAt(0))],{type:'image/png'}));
    const c=document.createElement('canvas');c.width=bmp.width;c.height=bmp.height;c.getContext('2d').drawImage(bmp,0,0);bmp.close();return c.toDataURL('image/jpeg',.96).split(',')[1];
   }));
  },pngs.slice(0,2));
  let requests=0,shots=0;
  await page.route('https://cdn.qa.test/*.png',req=>{requests++;const j=Number(req.request().url().match(/([0-1])\.png$/)[1]);const body=Buffer.from(jpeg[j],'base64');return req.fulfill({status:200,contentType:'image/jpeg',headers:{'content-length':String(body.length)},body});});
  await colocarWrapperX(page);
  await page.addStyleTag({content:'.row:nth-child(2) .tile{opacity:.25}.row:nth-child(2) .control-wrap{background:transparent}'});
  page.screenshot=()=>{shots++;throw Error('la prueba remota no depende de screenshot');};
  const prep=await prepareMarketplaceDraft(page,draft,files.slice(0,2),params);assert.equal(prep.ready,true,JSON.stringify(prep));
  assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  await page.locator('.row:nth-child(2) .tile').evaluate(e=>{e.style.opacity='.55';e.style.filter='brightness(.7)';});
  assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  const ledger={get:()=>null,set:()=>{throw Error('QA no publica')}};
  assert.equal((await publishMarketplaceDraft(page,{...draft,city:'Cali',aprobacion:'qa-cuerpo-391'}, {...params,ledger})).step,'registro_no_disponible');
  await page.locator('.row:nth-child(2) .tile').evaluate(e=>{e.style.opacity='0';});
  assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');
  await page.locator('.row:nth-child(2) .tile').evaluate(e=>{e.style.opacity='1';});
  assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'ready');
  await page.locator('.row:nth-child(2) .tile').evaluate(e=>e.replaceWith(e.cloneNode(true)));
  assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');
  assert.equal(shots,0);assert.equal(requests,2);assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close()}
});
test('Cuerpo integral: ficha ajena o recuperada tras perder el tracker no se firma ni recarga',{timeout:60000},async()=>{
 const browser=await launch();try{
  const page=await browser.newPage();await ruta(page);await page.setContent(fixture());
  await page.locator('#t').fill(draft.title);await page.locator('#p').fill(String(draft.price));
  await page.locator('#f').setInputFiles(files.slice(0,2).map(({name,mimeType,buffer})=>({name,mimeType,buffer})));
  assert.equal((await inspectMarketplaceDraft(page,draft,2,params)).state,'blocked');
  const prep=await prepareMarketplaceDraft(page,draft,files.slice(0,2),{...params,resumeOnly:true});
  assert.equal(prep.ready,false);assert.deepEqual(await obs(page),[1,0,0]);
 }finally{await browser.close()}
});
