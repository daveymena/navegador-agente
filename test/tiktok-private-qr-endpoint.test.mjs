import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {startApp,API_TOKEN} from './helpers.mjs';
const secret='d4'.repeat(32);
const sign=(command,sub=1,scope='tiktok-qr-privado')=>{const b=Buffer.from(JSON.stringify({aud:'navegador-ventaspro',scope,sub,exp:Date.now()+25000,nonce:randomBytes(16).toString('hex'),command})).toString('base64url');return b+'.'+createHmac('sha256',Buffer.from(secret,'hex')).update(b).digest('hex')};
const exe=process.env.PLAYWRIGHT_EXECUTABLE_PATH;
test('HTTP real signed QR owner, no public tabs/state/capture/operations during lease and no changes after close',{skip:!exe,timeout:90000},async()=>{
 const mock=createServer((req,res)=>{
  res.setHeader('content-type','text/html');
  const p=new URL(req.url,'http://localhost').pathname;
  if(p==='/login/tiktok')return res.end('<button onclick="location.href=\'/login/tiktok/qrcode\'">Use QR code</button>');
  if(p==='/login/tiktok/qrcode')return res.end('<main style="text-align:center"><h1>Log in with QR code</h1><canvas id="fixture" width="210" height="210"></canvas><script>const x=document.getElementById("fixture").getContext("2d");for(let i=0;i<21;i++)for(let j=0;j<21;j++){x.fillStyle=(i+j)%2?"#111":"#fff";x.fillRect(i*10,j*10,10,10);}</script></main>');
  res.end('<p>Fixture preceding page</p>');
 });
 await new Promise(r=>mock.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+mock.address().port;
 const env={APP_PASSWORD:'Ficticia123',PUBLIC_ACCESS:'0',ALLOW_PRIVATE_NETWORK:'0',VENTASPRO_EMBED:'1',VENTASPRO_BRIDGE_SECRET:secret,VENTASPRO_NATIVE_PANEL:'1',VENTASPRO_PANEL_TENANT_ID:'1',VENTASPRO_PRIVATE_TIKTOK_QR:'1',VENTASPRO_SOCIAL_TEST_URL:origin,NODE_ENV:'test',START_URL:origin+'/before'};
 let app;try{app=await startApp({env});
 const post=(path,body)=>fetch(app.baseUrl+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const qr=(cmd,sub=1,scope='tiktok-qr-privado')=>post('/api/ventaspro/tiktok-qr-privado',{ticket:sign(cmd,sub,scope)});
 const native=cmd=>post('/api/ventaspro/native-panel',{ticket:sign(cmd,1,'native-panel')});
 const api=(path,body)=>fetch(app.baseUrl+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+API_TOKEN,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal((await qr({accion:'abrir'},2)).status,401);
  assert.equal((await qr({accion:'abrir'},1,'native-panel')).status,401);
  const start=await post('/api/ventaspro/open-login',{ticket:sign({network:'facebook'},1,'open-login')});assert.equal(start.status,200); // Only initialize synthetic browser.
  const before=await (await api('/api/v1/browser/tabs')).json();
  assert(before.tabs?.length>0);
  const rr=await qr({accion:'abrir'});assert.equal(rr.status,200);assert.match(rr.headers.get('cache-control'),/no-store/);
  const opened=await rr.json();assert.equal(opened.estado,'qr_visible',JSON.stringify({...opened,imagen:!!opened.imagen}));assert(opened.imagen&&!opened.url&&!opened.title);
  const id=opened.tabId;
  assert.equal((await api('/api/v1/browser/tabs')).status,409);
  assert.equal((await api('/api/v1/browser/observe')).status,409);
  assert.equal((await api('/api/v1/browser/tabs',{op:'new',url:origin})).status,409);
  assert.equal((await native({accion:'estado'})).status,409);
  assert.equal((await native({accion:'sesiones'})).status,409);
  assert.equal((await qr({accion:'entrada',tabId:id,texto:'ficticio'})).status,400);
  const health=await (await fetch(app.baseUrl+'/healthz')).json();assert.equal(health.busy,true);
  const status=await qr({accion:'estado',tabId:id});assert.equal(status.status,200);
  assert.equal((await qr({accion:'cerrar',tabId:id})).status,200);
  const after=await (await api('/api/v1/browser/tabs')).json();assert.deepEqual(after.tabs,before.tabs);
  assert.equal((await(await fetch(app.baseUrl+'/healthz')).json()).busy,false);
  assert(!app.log().includes(opened.imagen));
 }finally{if(app)await app.stop();mock.closeAllConnections();await new Promise(r=>mock.close(r));}
});
