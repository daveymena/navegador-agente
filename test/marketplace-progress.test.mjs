import test from 'node:test';
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {randomUUID,createHash,createHmac,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import {crearMonitorFicha} from '../marketplace-progress.mjs';
import {capturarCamposMarketplace} from '../marketplace-draft.mjs';
import {startApp} from './helpers.mjs';
const identity={jobId:randomUUID(),leaseOwner:randomUUID(),intentoId:14,productoId:429};
const draft={productId:429,title:'Peluche ficticio QA',price:89000,description:'Solo prueba',category:['Juguetes'],condition:'Nuevo',photosSource:'f'.repeat(64)};
const jpeg=Buffer.from([255,216,255,224,0,1,255,217]);
const html=`<!doctype html><meta charset=utf-8><title>Crear ficha</title>
<style>form{width:320px}label{display:block;margin:10px}input,select,textarea{display:block;width:280px}</style>
<form><label>Título<input></label><label>Precio<input></label><label>Categoría<select><option>Selecciona la categoría</option></select></label><label>Estado<select><option>Nuevo</option></select></label><label>Descripción<textarea></textarea></label>
<div>Se han adjuntado 0 fotos</div><input type=file multiple><button>Publicar</button></form><aside style="position:absolute;left:600px;top:20px">OTRO ANUNCIO Y CHAT PRIVADO FIXTURE</aside>
<script>document.querySelector('form').onsubmit=e=>{e.preventDefault();fetch('/publicar',{method:'POST'})};setTimeout(()=>{const o=document.createElement('option');o.textContent='Juguetes';document.querySelector('select').append(o)},1500)</script>`;
test('lectura usa misma fuente sólo con identidad, pestaña, tenant, modo y URL exactos',async()=>{
 const listeners=new Map();const page={isClosed:()=>false,url:()=> 'form',on:(e,f)=>{if(!listeners.has(e))listeners.set(e,new Set());listeners.get(e).add(f)},off:(e,f)=>listeners.get(e)?.delete(f)};
 const main={};page.mainFrame=()=>main;const browser={ready:true,page,activeId:'tab-1'},state={mode:'agent',activeTaskId:null};
 const m=crearMonitorFicha();let v=m.iniciar(identity,17,page,'tab-1',u=>u==='form'),lecturas=0;
 const captura=async()=>{lecturas++;return {bytes:jpeg,segura:true,fecha:Date.now()};};
 m.captura(v,browser,state,'titulo',captura);
 assert.equal(lecturas,0);
 assert.equal((await m.leer(identity,17,browser,state,true)).frame?.etapa,'titulo');
 assert.equal(lecturas,1);
 for(const x of [{...identity,intentoId:15},{...identity,productoId:430},{...identity,leaseOwner:randomUUID()},{...identity,jobId:randomUUID()}])assert.equal((await m.leer(x,17,browser,state,true)).frame,null);
 assert.equal((await m.leer(identity,18,browser,state,true)).frame,null);
 assert.equal((await m.leer(identity,17,browser,state,false)).frame,null);assert.equal(lecturas,1);
 browser.activeId='tab-2';assert.equal((await m.leer(identity,17,browser,state,true)).frame,null);browser.activeId='tab-1';assert.equal((await m.leer(identity,17,browser,state,true)).frame,null);v=m.iniciar(identity,17,page,'tab-1',u=>u==='form');
 state.mode='manual';assert.equal((await m.leer(identity,17,browser,state,true)).frame,null);state.mode='agent';assert.equal(m.retomar(identity,17,page,'tab-1',()=>true),null);v=m.iniciar(identity,17,page,'tab-1',u=>u==='form');
 m.captura(v,browser,state,'precio',async()=>{for(const f of listeners.get('framenavigated'))f(main);return captura()});
 assert.equal((await m.leer(identity,17,browser,state,true)).frame,null);assert.equal(m.retomar(identity,17,page,'tab-1',()=>true),null);
 v=m.iniciar(identity,17,page,'tab-1',u=>u==='form');
 m.captura(v,browser,state,'precio',async()=>({bytes:jpeg,segura:false,fecha:Date.now()}));
 assert.equal((await m.leer(identity,17,browser,state,true)).diagnostico,"pantalla_no_apta");
 m.captura(v,browser,state,'precio',captura);m.cerrar(v);
 assert.equal((await m.leer(identity,17,browser,state,true)).frame,null);
 assert.equal(m.retomar({...identity,jobId:randomUUID()},17,page,'tab-1',()=>true),null);
 assert.equal(m.retomar(identity,17,page,'tab-1',()=>true),v);assert.equal((await m.leer(identity,17,browser,state,true)).frame,null);
});
test('Chromium: captura recortada de formulario real fixture, nunca pantalla ajena ni modal', {skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH},async()=>{
 const b=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
  const page=await b.newPage({viewport:{width:1024,height:768}});await page.setContent(html);
  const accepts=url=>url==='about:blank';
  const frame=await capturarCamposMarketplace(page,draft,accepts);
  assert(frame&&frame[0]===255&&frame[1]===216);
  // Los campos de identidad siguen en DOM, pero ya no están en el viewport.
  await page.evaluate(()=>{document.querySelector('form').style.height='1300px';document.querySelector('form').insertAdjacentHTML('beforeend','<div style="margin-top:900px">Carga y vista previa de fotos solo de la ficha</div>');window.scrollTo(0,700)});
  assert((await capturarCamposMarketplace(page,draft,accepts))?.[0]===255);
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.evaluate(()=>document.querySelector('form').insertAdjacentHTML('afterbegin','<div role="dialog" aria-label="Categoría">Seleccionar Juguetes</div>'));
  assert((await capturarCamposMarketplace(page,draft,accepts))?.[0]===255);
  await page.evaluate(()=>document.querySelector('[role=dialog]').remove());


  assert.equal(await capturarCamposMarketplace(page,draft,()=>false),null);
  await page.getByLabel('Título').fill('otro producto');
  assert.equal(await capturarCamposMarketplace(page,draft,accepts),null);
  await page.getByLabel('Título').fill(draft.title);
  await page.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<div role="dialog">Modal privado</div>')});
  assert.equal(await capturarCamposMarketplace(page,draft,accepts),null);
 }finally{await b.close()}
});
test('HTTP real + Chromium fixture: lectura firmada durante ficha nueva aislada, sin pulsar Publicar',{timeout:60000,skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH},async()=>{
 let sends=0;const fixture=createServer((req,res)=>{if(req.url==='/publicar')sends++;res.setHeader('Content-Type','text/html');res.end(req.url==='/'?html.replace(/<aside[^>]*>[\s\S]*?<\/aside>/,''):'')});await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 const secret='b5'.repeat(32);let app;
 const sign=(scope,extra={})=>{const body=Buffer.from(JSON.stringify({aud:'navegador-ventaspro',scope,sub:17,nonce:randomBytes(16).toString('hex'),exp:Date.now()+20000,...extra})).toString('base64url');return body+'.'+createHmac('sha256',Buffer.from(secret,'hex')).update(body).digest('hex')};
 try{
  app=await startApp({env:{APP_PASSWORD:'fixture-local',PUBLIC_ACCESS:'0',ALLOW_PRIVATE_NETWORK:'0',VENTASPRO_EMBED:'1',VENTASPRO_BRIDGE_SECRET:secret,VENTASPRO_PANEL_TENANT_ID:'17',VENTASPRO_NATIVE_PANEL:'1',VENTASPRO_MARKETPLACE_TEST_URL:'http://127.0.0.1:'+fixture.address().port+'/',NODE_ENV:'test'}});
  const post=(path,body,headers={})=>fetch(app.baseUrl+'/api/ventaspro/'+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const read=(command=identity,sub=17)=>post('marketplace-progress',{ticket:sign('marketplace-progress',{command,sub})});
  assert.equal((await read(identity,18)).status,401);assert.equal((await (await read()).json()).frame,null);
  assert.equal((await (await fetch(app.baseUrl+'/healthz')).json()).browserReady,false);
  // Use known good fixture PNG from the existing validated preview test.
  const body={draft,images:[{name:'foto-1.png',mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qMkAAAAASUVORK5CYII='}],newPreviewTab:true,monitor:identity};
  const digest=createHash('sha256').update(JSON.stringify(body)).digest('hex');
  let done=false;
  const pending=post('marketplace-draft-new-preview',body,{Authorization:'Bearer '+sign('marketplace-draft',{digest})}).then(r=>r.json()).finally(()=>done=true);
  let observed=null;const compartidas=[];
  for(let i=0;i<180&&!done;i++){
   const [progreso,panel]=await Promise.all([read().then(r=>r.json()),post('native-panel',{ticket:sign('native-panel',{command:{accion:'estado'}})}).then(r=>r.json())]);const f=progreso.frame;
   if(f&&panel?.imagen===f.jpeg&&!compartidas.some(x=>x.jpeg===f.jpeg))compartidas.push(f);
   if(f){observed=f;assert.equal(f.jobId,identity.jobId);assert.equal(f.intentoId,identity.intentoId);assert.match(f.jpeg,/^\/9j\//);assert.equal((await (await read({...identity,leaseOwner:randomUUID()})).json()).frame,null);if(compartidas.length>=2)break;}
   await new Promise(r=>setTimeout(r,30));
  }
  const result=await pending;
  assert(compartidas.length>=2,'El modal y native-panel deben observar bytes idénticos en dos etapas diferentes: '+compartidas.length);if(process.env.QA_MONITOR_FRAMES_OUT)await writeFile(process.env.QA_MONITOR_FRAMES_OUT,JSON.stringify(compartidas));assert(observed,'Debe observarse una captura del formulario durante la preparación: '+JSON.stringify(result));
  assert.equal((await (await read()).json()).frame,null);assert.equal(sends,0);
 }finally{await app?.stop();await new Promise(r=>fixture.close(r))}
});
