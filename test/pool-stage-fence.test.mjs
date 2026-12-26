import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import { startApp } from './helpers.mjs';
import {marketplacePoolRef,verifyPoolGrant,makePoolStageFence,poolStageConfig} from '../pool-stage-fence.mjs';

import {jpgs,sign,form} from './pool-stage-fixture.mjs';
const creds=(tenantId)=>({identity:{tenantId,workerId:'slot-'+tenantId,volumeId:'volume-'+tenantId,allocationFence:1},grantKey:randomBytes(32).toString('hex'),authorityKey:randomBytes(32).toString('hex'),bridgeSecret:randomBytes(32).toString('hex')});
function issue(c,action,body,jobId,extras={}){const now=Date.now(),lease={...c.identity,jobId,jobFence:1,kind:action,payloadRef:marketplacePoolRef(action,body),leaseUntil:now+15000,...extras.lease};
 const g={v:1,action,lease,issuedAt:now,expiresAt:now+15000,nonce:randomBytes(16).toString('hex'),...extras.grant},payload=Buffer.from(JSON.stringify(g)).toString('base64url');
 return payload+'.'+createHmac('sha256',Buffer.from(c.grantKey,'hex')).update('vp-pool-worker-v1.'+payload).digest('base64url');
}
test('pool grant binds body, tenant/volume/fence, TTL; stage deny closes lease locally',async()=>{
 const c=creds(1),body={title:'synthetic'},g=issue(c,'prepare',body,'job');
 assert.ok(verifyPoolGrant(c,g,'prepare',body));
 assert.equal(verifyPoolGrant(c,g,'prepare',{title:'other'}),null);
 assert.equal(verifyPoolGrant(c,issue(c,'prepare',body,'job',{lease:{tenantId:2}}),'prepare',body),null);
 assert.equal(verifyPoolGrant(c,issue(c,'prepare',body,'job',{lease:{allocationFence:2}}),'prepare',body),null);
 assert.equal(verifyPoolGrant(c,g,'prepare',body,Date.now()+16000),null);
 let calls=0;
 const f=makePoolStageFence({...c,url:'http://127.0.0.1:15001/internal/browser-pool/stage'},g,'prepare',body,Date.now,async()=>{calls++;return new Response(JSON.stringify({ok:calls===1}),{status:200,headers:{'content-type':'application/json'}});});
 assert.equal(await f.require('start'),true);assert.equal(await f.require('titulo'),false);assert.equal(await f.require('precio'),false);assert.equal(calls,2);
 assert.equal(poolStageConfig({VENTASPRO_POOL_MODE:'staging',NODE_ENV:'production'},{}),null);
});
test('actual browser endpoints: two tenant fixtures, exclusive signed stages, legacy blocked, final marker response lost no click', {timeout:60000,skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH},async()=>{
 const c1=creds(1),c2=creds(2),cs=[c1,c2],grants=new Map(),started=new Set(),final=new Set(),seen=[],stages=[];
 const mock=http.createServer((req,res)=>{
  if(req.url?.startsWith('/publish-click'))seen.push(req.url);
  const html=form.replaceAll('/publish-click','/publish-click/'+(req.url?.endsWith('/2')?'2':'1'));
  res.setHeader('content-type','text/html; charset=utf-8');res.end(html);
 });
 await new Promise(r=>mock.listen(0,'127.0.0.1',r));
 const authority=http.createServer(async(req,res)=>{
  const chunks=[];for await(const b of req)chunks.push(b);
  let input;try{input=JSON.parse(Buffer.concat(chunks));}catch{}
  const entry=grants.get(input?.token),c=cs.find(x=>req.headers.authorization==='Bearer '+x.authorityKey);
  if(!entry||entry.c!==c||!verifyPoolGrant(c,input.token,entry.action,entry.body)){res.writeHead(401,{'content-type':'application/json'});res.end('{"ok":false}');return;}
  const job=entry.job,stage=input.stage;let ok=true;
  if(stage==='start'){ok=!started.has(job);if(ok)started.add(job);}
  else if(!started.has(job))ok=false;
  else if(stage==='publicar'){ok=!final.has(job);if(ok)final.add(job);}
  stages.push({tenant:c.identity.tenantId,job,stage,ok});
  if(ok&&stage==='publicar'&&c.identity.tenantId===2){req.socket.destroy();return;} // marker committed, ACK lost
  res.writeHead(ok?200:409,{'content-type':'application/json'});res.end(JSON.stringify({ok}));
 });
 await new Promise(r=>authority.listen(0,'127.0.0.1',r));
 const apps=[];
 try{
  for(const c of cs){
   const target='http://127.0.0.1:'+mock.address().port+'/marketplace/create/item/'+c.identity.tenantId;
   const app=await startApp({env:{APP_PASSWORD:'fixture-only-password',PUBLIC_ACCESS:'0',ALLOW_PRIVATE_NETWORK:'0',VENTASPRO_EMBED:'1',VENTASPRO_BRIDGE_SECRET:c.bridgeSecret,VENTASPRO_PANEL_TENANT_ID:String(c.identity.tenantId),
    NODE_ENV:'staging',VENTASPRO_POOL_MODE:'staging',VENTASPRO_MARKETPLACE_TEST_URL:target,VENTASPRO_POOL_WORKER_ID:c.identity.workerId,VENTASPRO_POOL_VOLUME_ID:c.identity.volumeId,VENTASPRO_POOL_ALLOCATION_FENCE:'1',VENTASPRO_POOL_GRANT_KEY:c.grantKey,VENTASPRO_POOL_AUTHORITY_KEY:c.authorityKey,VENTASPRO_POOL_AUTHORITY_URL:'http://127.0.0.1:'+authority.address().port+'/internal/browser-pool/stage',CHROME_CHANNEL:''}});
   apps.push(app);
  }
  const body={draft:{productId:429,title:'Peluche endpoint',price:89000,category:['Juguetes y juegos'],categoryFallbacks:[],condition:'Nuevo',description:'Ficha ficticia.',photosSource:'3'.repeat(64)},images:jpgs.map((data,i)=>({name:'foto-'+(i+1)+'.jpg',mimeType:'image/jpeg',data}))};
  const token=(c,action,input,job,extras)=>{const t=issue(c,action,input,job,extras);grants.set(t,{c,action,body:input,job});return t;};
  const post=(app,path,input,headers={})=>fetch(app.baseUrl+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(input)});
  const prep=(i,t,input=body)=>post(apps[i],'/api/ventaspro/marketplace-draft',input,{Authorization:'Bearer '+sign('marketplace-draft',{sub:cs[i].identity.tenantId,digest:createHash('sha256').update(JSON.stringify(input)).digest('hex')},cs[i].bridgeSecret),...(t?{'x-ventaspro-pool-grant':t}:{})});
  assert.equal((await prep(0,null)).status,403);
  assert.equal((await post(apps[0],'/api/ventaspro/control',{ticket:sign('control',{command:{accion:'ver'}},c1.bridgeSecret)})).status,403);
  assert.equal((await post(apps[0],'/api/browser/command',{})).status,403);
  assert.equal((await post(apps[0],'/api/v1/browser/actions',{})).status,403);
  const a=token(c1,'prepare',body,'prepare1'),b=token(c2,'prepare',body,'prepare2');
  assert.equal((await prep(0,b)).status,401);
  assert.equal((await prep(0,a,{...body,draft:{...body.draft,description:'other'}})).status,401);
  assert.equal((await prep(0,token(c1,'prepare',body,'expired',{grant:{expiresAt:Date.now()-1}}))).status,401);
  const rs=await Promise.all([prep(0,a),prep(1,b)]);for(const res of rs){const j=await res.json();assert.equal(j.result?.ready,true,JSON.stringify(j));}
  assert.equal(started.has('prepare1'),true);assert.equal(started.has('prepare2'),true);
  for(const job of ['prepare1','prepare2'])for(const stage of ['start','formulario','titulo','precio','categoria','estado','descripcion','fotos'])assert.ok(stages.some(x=>x.job===job&&x.stage===stage&&x.ok),job+':'+stage);
  const cmd={productId:429,title:'Peluche endpoint',price:89000,city:'Cali',aprobacion:'fixture-turn-001'};
  const pub=(i,t)=>post(apps[i],'/api/ventaspro/marketplace-publish',{ticket:sign('marketplace-publish',{sub:cs[i].identity.tenantId,command:cmd},cs[i].bridgeSecret)},{'x-ventaspro-pool-grant':t});
  const p1=token(c1,'publish',cmd,'publish1'),p2=token(c2,'publish',cmd,'publish2');
  const [x,y]=await Promise.all([pub(0,p1),pub(1,p2)]);
  const good=await x.json(),lost=await y.json();assert.equal(good.result?.estado,'publicada',JSON.stringify(good));
  assert.equal(lost.result?.published,false);assert.equal(lost.result?.step,'fence',JSON.stringify(lost));
  assert.equal(final.has('publish1'),true);assert.equal(final.has('publish2'),true);
  assert.deepEqual(seen,['/publish-click/1']);
  assert.equal((await pub(1,token(c2,'publish',cmd,'publish2'))).status,409);
  assert.deepEqual(seen,['/publish-click/1']);
 }finally{for(const app of apps)await app.stop();mock.closeAllConnections();authority.closeAllConnections();await Promise.all([new Promise(r=>mock.close(r)),new Promise(r=>authority.close(r))]);}
});
