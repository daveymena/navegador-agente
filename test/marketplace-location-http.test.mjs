import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHmac,randomBytes} from 'node:crypto';
import {crearVerificadorVentas} from '../ventaspro-bridge.mjs';
import {resolverConsultaUbicacionMarketplace} from '../marketplace-location.mjs';

test('HTTP del mismo handler de producción: HMAC scope/sub/replay, disponibilidad y respuesta mínima',async()=>{
 const secret='a'.repeat(64),tenantId=17,now=1_800_000_000_000;
 const verificarVentas=crearVerificadorVentas(secret,()=>now);
 const token=(change={})=>{
  const payload={aud:'navegador-ventaspro',scope:'marketplace-location',sub:tenantId,nonce:randomBytes(16).toString('hex'),exp:now+20_000,...change};
  const body=Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body+'.'+createHmac('sha256',Buffer.from(secret,'hex')).update(body).digest('hex');
 };
 let reads=0,locked=false,lockCount=0,controls=0,starts=0;
 const forbidden=()=>assert.fail('Sin arrancar/navegar/effects');
 const page={on:()=>{},off:()=>{},url:()=>'https://www.facebook.com/marketplace/',isClosed:()=>false,evaluate:async()=>{reads++;return [{label:'Cali · En un radio de 35 km',contexto:'Ubicación',role:'button',visible:true,extra:'no debe salir'}]}};
 const browser={ready:true,pending:0,page,start:forbidden,ensure:forbidden,observe:forbidden,act:forbidden,prepare:forbidden};
 const estado={mode:'agent',activeTaskId:null};
 const deps={verificarVentas,tenantId,browser,estado,estaOcupado:()=>locked,bloquear:()=>{assert.equal(locked,false);locked=true;lockCount++},desbloquear:()=>{locked=false},tomarControl:()=>{assert.equal(locked,true);controls++;estado.mode='agent'},iniciarNavegador:async()=>{assert.equal(locked,true);starts++;browser.ready=true;}};
 const server=createServer(async(req,res)=>{
  let body='';for await(const c of req)body+=c;
  const out=await resolverConsultaUbicacionMarketplace(JSON.parse(body),deps);
  res.writeHead(out.status,{'Content-Type':'application/json'});res.end(JSON.stringify(out.body));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const post=async t=>{const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/ventaspro/marketplace-location',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket:t})});return {status:r.status,body:await r.json()}};
  const good=token();
  assert.deepEqual(await post(good),{status:200,body:{ok:true,estado:'observada',tenantId,fuente:'filtro_marketplace_visible',ubicacion:'Cali'}});
  assert.equal(reads,1);assert.equal(lockCount,1);
  for(const t of [good,token({scope:'control'}),token({sub:99}),token({exp:now-1}),token({command:{accion:'ir'}}),token().replace(/.$/,'x')])assert.equal((await post(t)).status,401);
  assert.equal(reads,1);assert.equal(lockCount,1);
  browser.ready=false;assert.equal((await post(token())).status,409);browser.ready=true;
  browser.pending=1;assert.equal((await post(token())).status,409);browser.pending=0;
  estado.mode='manual';assert.equal((await post(token())).status,409);estado.mode='agent';
  estado.activeTaskId='running';assert.equal((await post(token())).status,409);estado.activeTaskId=null;
  locked=true;assert.equal((await post(token())).status,409);locked=false;
  assert.equal(reads,1);assert.equal(lockCount,1);
  page.url=()=> 'https://www.facebook.com/marketplace/item/123/';
  assert.deepEqual(await post(token()),{status:200,body:{ok:false,estado:'no_verificada',diagnostico:{razon:'ruta_no_apta'}}});assert.equal(reads,1);
  page.url=()=> 'https://www.facebook.com/marketplace/';
  const tiktok={url:()=> 'https://www.tiktok.com/login',isClosed:()=>false};
  browser.page=tiktok;browser.context={pages:()=>[tiktok,page]};
  assert.equal((await post(token())).body.ubicacion,'Cali');assert.equal(browser.page,tiktok);assert.equal(reads,2);
  browser.context={pages:()=>[tiktok,page,{...page}]};
  assert.equal((await post(token())).body.estado,'no_verificada');assert.equal(reads,2);
  browser.page=page;delete browser.context;
  page.evaluate=async()=>{reads++;estado.mode='manual';return [{label:'Cali · 40 km',contexto:'Filtros',role:'button',visible:true}]};
  assert.deepEqual(await post(token()),{status:200,body:{ok:false,estado:'no_verificada',diagnostico:{razon:'control_cambio'}}});
  assert.equal(locked,false);assert.equal(reads,3);
  estado.mode='agent';
  page.evaluate=async()=>({controles:[],razon:'sin_contexto',counts:{candidatos:2,visibles:1,contextualizados:0,enlacesExcluidos:0,privado:'texto sensible'},privado:'NO EXPORTAR'});
  assert.deepEqual(await post(token()),{status:200,body:{ok:false,estado:'no_verificada',diagnostico:{razon:'sin_contexto',counts:{candidatos:2,visibles:1,contextualizados:0,enlacesExcluidos:0}}}});
  assert.equal(locked,false);
  // Dos solicitudes simultáneas con el mismo grant jamás duplican la lectura.
  const shared=token();const before=reads;
  page.evaluate=async()=>{reads++;await new Promise(r=>setTimeout(r,30));return [{label:'Cali · En un radio de 15 km',contexto:'Ubicación',role:'link',visible:true}]};
  const duplicates=await Promise.all([post(shared),post(shared)]);
  assert.deepEqual(duplicates.map(x=>x.status).sort(),[200,401]);
  assert.equal(reads-before,1);assert.equal(locked,false);
  const explicit=()=>token({command:{recuperarControl:true}});
  estado.mode='manual';browser.ready=false;
  assert.equal((await post(token())).status,409);assert.equal(controls,0);assert.equal(starts,0);
  for(const t of [token({sub:99,command:{recuperarControl:true}}),token({command:{recuperarControl:true,extra:true}}),token({command:{recuperarControl:false}})])assert.equal((await post(t)).status,401);
  estado.activeTaskId='publicacion';assert.equal((await post(explicit())).body.diagnostico.razon,'tarea_activa');estado.activeTaskId=null;
  browser.pending=1;assert.equal((await post(explicit())).status,409);browser.pending=0;
  locked=true;assert.equal((await post(explicit())).status,409);locked=false;
  assert.equal(controls,0);assert.equal(starts,0);assert.equal(estado.mode,'manual');
  assert.equal((await post(explicit())).body.ubicacion,'Cali');assert.equal(controls,1);assert.equal(starts,1);assert.equal(estado.mode,'agent');assert.equal(locked,false);
  estado.mode='manual';assert.equal((await post(explicit())).body.ubicacion,'Cali');assert.equal(controls,2);assert.equal(starts,1);
  browser.ready=false;
  deps.iniciarNavegador=async()=>{estado.mode='manual';browser.ready=true;};
  assert.equal((await post(explicit())).body.diagnostico.razon,'control_cambio');assert.equal(estado.mode,'manual');assert.equal(locked,false);
  browser.ready=false;deps.iniciarNavegador=async()=>{throw Error('QA');};
  assert.equal((await post(explicit())).body.diagnostico.razon,'inicio_no_disponible');assert.equal(locked,false);

 }finally{await new Promise(r=>server.close(r));}
});
