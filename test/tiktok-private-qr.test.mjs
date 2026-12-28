import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {crearMonitorTikTokQrPrivado,resolverMonitorTikTokQrPrivado} from '../tiktok-private-qr.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH,skip=!executablePath;
test('scope and configured owner, disabled and wrong tenant never open',async()=>{
 let n=0;const monitor={execute:async()=>{n++;return{status:200}}};const deps={verify:(_,scope)=>{assert.equal(scope,'tiktok-qr-privado');return{sub:1,command:{accion:'abrir'}}},tenantId:2,enabled:true,monitor};
 assert.equal((await resolverMonitorTikTokQrPrivado({},deps)).status,401);assert.equal((await resolverMonitorTikTokQrPrivado({}, {...deps,tenantId:1,enabled:false})).status,401);assert.equal(n,0);assert.equal((await resolverMonitorTikTokQrPrivado({}, {...deps,tenantId:1})).status,200);assert.equal(n,1);
});
const listen=async fn=>{const server=createServer(fn);await new Promise(r=>server.listen(0,'127.0.0.1',r));return{server,origin:'http://127.0.0.1:'+server.address().port}};
async function harness(run,{variant='qr',ttl=20000}={}){
 const external=await listen((_,r)=>{r.end('<p>fixture unrelated origin</p>')});let outside=0;
 const fixture=await listen((req,res)=>{
  const {pathname}=new URL(req.url,'http://localhost');
  res.setHeader('content-type','text/html');
  if(pathname==='/active')return res.end('<input id="draft" value="keep">');
  if(pathname==='/login/tiktok'){const b='<button id="qr" onclick="location.href=\'/login/tiktok/qrcode\'">Use QR code</button><button id="google">Continue with Google</button>';return res.end(variant==='late_choice'?'<main id="late"></main><script>setTimeout(()=>document.querySelector("#late").innerHTML='+JSON.stringify(b)+',1500)</script>':b);}
  if(pathname==='/login/tiktok/qrcode'){
   const code='<canvas id="synthetic" width="210" height="210" style="width:210px;height:210px"></canvas>'+(variant==='blank'?'':'<script>for(const c of document.querySelectorAll("canvas")){const x=c.getContext("2d");for(let i=0;i<21;i++)for(let j=0;j<21;j++){x.fillStyle=(i+j)%2?"#111":"#fff";x.fillRect(i*10,j*10,10,10);}}</script>');
   return res.end('<main style="text-align:center"><h1>Log in with QR code</h1>'+ (variant==='expired'?'<p>QR code expired</p>'+code:variant==='ambiguous'?code+code:variant==='form'?'<input type="email" value="">'+code:variant==='loading'?'':code)+'</main>'+(variant==='popup'?'<script>window.open('+JSON.stringify(external.origin+'/fake-popup')+')</script>':''));
  }
  res.end('<p>fixture</p>');
 });
 const engine=await chromium.launch({executablePath,args:['--no-sandbox']});
 try{
  const context=await engine.newContext({viewport:{width:800,height:600}});
  await context.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===fixture.origin)return r.continue();if(u.origin===external.origin)outside++;return r.abort();});
  const active=await context.newPage();await active.goto(fixture.origin+'/active');
  const browser={ready:true,context,page:active,activeId:'tab-1',pending:0,marketplaceLocationOpening:false,metaAiOpening:false,config:{allowExternal:true},pageIds:new Map([[active,'tab-1']]),tabList:()=>[active]};
  context.on('page',p=>{if(!browser.metaAiOpening){browser.page=p;browser.activeId='unexpected';browser.pageIds.set(p,'unexpected');}});
  let locked=false;const m=crearMonitorTikTokQrPrivado({browser,occupied:()=>locked,lock:()=>{assert(!locked);locked=true;},unlock:()=>{locked=false;},fixtureOrigin:fixture.origin,ttl});
  await run({m,browser,active,context,outside:()=>outside,locked:()=>locked});
 }finally{await engine.close();for(const x of [fixture,external]){x.server.closeAllConnections();await new Promise(r=>x.server.close(r));}}
}
test('QR-only background route cannot type or navigate; no global target, restore original',{skip,timeout:25000},()=>harness(async ({m,browser,active,context,locked})=>{
 const opened=await m.execute({accion:'abrir'});assert.equal(opened.status,200,JSON.stringify(opened.body));assert.equal(opened.body.estado,'qr_visible');assert(opened.body.imagen&&opened.body.ancho>=120);assert(!('url'in opened.body));assert(!('title'in opened.body));assert(locked());const id=opened.body.tabId;
 assert.equal(browser.page,active);assert.equal(browser.pageIds.size,1);assert.equal(await active.locator('#draft').inputValue(),'keep');
 assert.equal((await m.execute({accion:'entrada',tabId:id,tipo:'texto',texto:'ficticio'})).status,400);
 assert.equal((await m.execute({accion:'estado',tabId:'tiktok-qr-00000000-0000-0000-0000-000000000000'})).status,409);
 assert.equal((await m.execute({accion:'abrir'})).status,409);
 assert.equal((await m.execute({accion:'cerrar',tabId:id})).status,200);
 assert(!locked()&&!m.activo()&&!browser.metaAiOpening);assert.deepEqual(context.pages(),[active]);
}));
for(const variant of ['form','ambiguous','loading','blank'])test('no image on '+variant,{skip,timeout:20000},()=>harness(async ({m})=>{
 const r=await m.execute({accion:'abrir'});assert.equal(r.status,200);assert.notEqual(r.body.estado,'qr_visible');assert(!r.body.imagen);assert.equal((await m.execute({accion:'cerrar',tabId:r.body.tabId})).status,200);
},{variant}));
test('unexpected cross-origin popup never registered or sent, remains private and closes on TTL',{skip,timeout:20000},()=>harness(async ({m,browser,active,context,outside,locked})=>{
 const r=await m.execute({accion:'abrir'});assert.equal(r.status,200);await new Promise(r=>setTimeout(r,300));assert.equal(outside(),0);assert.equal(browser.page,active);assert.equal(browser.pageIds.size,1);
 await new Promise(r=>setTimeout(r,2600));assert(!m.activo()&&!locked());assert.deepEqual(context.pages(),[active]);
},{variant:'popup',ttl:2200}));

test('delayed QR choice: same request chooses once, does not open another tab',{skip,timeout:25000},()=>harness(async ({m,context})=>{const r=await m.execute({accion:'abrir'});assert.equal(r.body.estado,'sin_qr');await new Promise(r=>setTimeout(r,1800));const id=r.body.tabId;const s=await m.execute({accion:'estado',tabId:id});assert.equal(s.body.estado,'qr_visible');assert.equal(s.body.tabId,id);assert.equal(context.pages().length,2);assert.equal((await m.execute({accion:'estado',tabId:id})).body.tabId,id);assert.equal((await m.execute({accion:'cerrar',tabId:id})).status,200);},{variant:'late_choice'}));
test('expired provider QR hides image, refuses overlapping retry, only explicit close permits another',{skip,timeout:25000},()=>harness(async ({m,context})=>{const r=await m.execute({accion:'abrir'});assert.equal(r.body.estado,'qr_vencido');assert(!r.body.imagen);const id=r.body.tabId;assert.equal((await m.execute({accion:'estado',tabId:id})).body.estado,'qr_vencido');assert.equal((await m.execute({accion:'abrir'})).status,409);assert.equal(context.pages().length,2);assert.equal((await m.execute({accion:'cerrar',tabId:id})).status,200);const next=await m.execute({accion:'abrir'});assert.notEqual(next.body.tabId,id);assert.equal((await m.execute({accion:'cerrar',tabId:next.body.tabId})).status,200);},{variant:'expired'}));
