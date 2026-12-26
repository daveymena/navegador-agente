// Laboratorio únicamente. Nunca habilita un navegador de producción.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(v);
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const pos=v=>Number.isSafeInteger(v)&&v>0;
const allowed=new Set(['/api/ventaspro/marketplace-draft','/api/ventaspro/marketplace-draft-new-preview','/api/ventaspro/marketplace-publish','/api/ventaspro/marketplace-publish-tab']);
export const poolRequested=(env=process.env)=>env.VENTASPRO_POOL_MODE!==undefined&&env.VENTASPRO_POOL_MODE!==''&&env.VENTASPRO_POOL_MODE!=='legacy';
function fixtureUrl(raw,path){
 try{const u=new URL(raw);return u.protocol==='http:'&&u.hostname==='127.0.0.1'&&Number(u.port)>=1024&&Number(u.port)<=65535&&!u.username&&!u.password&&!u.search&&!u.hash&&(!path||u.pathname===path)?u:null;}catch{return null;}
}
export function poolStageConfig(env,config){
 if(!poolRequested(env))return null;
 const tenantId=Number(env.VENTASPRO_PANEL_TENANT_ID),identity={tenantId,workerId:env.VENTASPRO_POOL_WORKER_ID,volumeId:env.VENTASPRO_POOL_VOLUME_ID,allocationFence:Number(env.VENTASPRO_POOL_ALLOCATION_FENCE)};
 const url=fixtureUrl(env.VENTASPRO_POOL_AUTHORITY_URL,'/internal/browser-pool/stage'),fixture=fixtureUrl(env.VENTASPRO_MARKETPLACE_TEST_URL);
 const grantKey=env.VENTASPRO_POOL_GRANT_KEY,authorityKey=env.VENTASPRO_POOL_AUTHORITY_KEY;
 if(env.VENTASPRO_POOL_MODE!=='staging'||env.NODE_ENV!=='staging'||config.host!=='127.0.0.1'||!config.ventasProEmbed||config.publicAccess||!pos(tenantId)||!pos(identity.allocationFence)||!opaque(identity.workerId)||!opaque(identity.volumeId)||!hex(grantKey)||!hex(authorityKey)||grantKey===authorityKey||grantKey===env.VENTASPRO_BRIDGE_SECRET||authorityKey===env.VENTASPRO_BRIDGE_SECRET||!url||!fixture)return null;
 return Object.freeze({identity:Object.freeze(identity),grantKey,authorityKey,url:url.href,fixture:fixture.href});
}
export function poolRouteAllowed(pathname,cfg){return !!cfg&&allowed.has(pathname);}
export function marketplacePoolRef(action,body){return 'mp-'+createHash('sha256').update(action+'\0'+JSON.stringify(body)).digest('hex');}
const signature=(key,payload)=>createHmac('sha256',Buffer.from(key,'hex')).update('vp-pool-worker-v1.'+payload).digest();
const same=(a,b)=>a.tenantId===b.tenantId&&a.workerId===b.workerId&&a.volumeId===b.volumeId&&a.allocationFence===b.allocationFence;
export function verifyPoolGrant(cfg,token,action,body,now=Date.now()){
 if(!cfg||typeof token!=='string'||token.length>4096||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token))return null;
 try{
  const [payload,sig]=token.split('.'),a=Buffer.from(sig,'base64url'),b=signature(cfg.grantKey,payload);
  if(a.length!==b.length||!timingSafeEqual(a,b))return null;
  const g=JSON.parse(Buffer.from(payload,'base64url').toString('utf8')),l=g?.lease;
  if(g?.v!==1||g.action!==action||!['prepare','publish'].includes(action)||!l||l.kind!==action||!same(cfg.identity,l)||!pos(l.jobFence)||!opaque(l.jobId)||!opaque(g.nonce)||l.payloadRef!==marketplacePoolRef(action,body)||!pos(g.expiresAt)||!pos(g.issuedAt)||!pos(l.leaseUntil)||g.issuedAt>now||g.expiresAt<=now||g.expiresAt>g.issuedAt+15000||g.expiresAt>l.leaseUntil)return null;
  return g;
 }catch{return null;}
}
// Actual authority is responsible for durable CAS, not browser memory.
// A denied, timed-out, stale or disconnected check permanently closes this
// request; a new grant cannot replay start/final CAS for the same lease.
export function makePoolStageFence(cfg,token,action,body,now=Date.now,call=fetch){
 const g=verifyPoolGrant(cfg,token,action,body,now());if(!g)return null;
 let alive=true,started=false,final=false;
 const valid=()=>alive&&now()<g.expiresAt&&now()<g.lease.leaseUntil;
 return {alive:valid,async require(stage){
  const okStage=action==='prepare'?['start','tab','formulario','titulo','precio','categoria','estado','descripcion','fotos','revision'].includes(stage)
     :['start','formulario','ubicacion','baseline','siguiente','publicar','recibo'].includes(stage);
  if(!valid()||!okStage||(stage==='start'?started:!started)||(final&&stage!=='recibo')){alive=false;return false;}
  try{
   const r=await call(cfg.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(2000,g.expiresAt-now()))),headers:{'Content-Type':'application/json','Authorization':'Bearer '+cfg.authorityKey},body:JSON.stringify({token,stage})});
   if(!r.ok||r.headers.get('content-type')?.split(';')[0]!=='application/json')throw Error('denied');
   const raw=await r.text();if(raw.length>128)throw Error('invalid');
   const data=JSON.parse(raw);
   if(Object.keys(data).length!==1||data.ok!==true||!valid())throw Error('denied');
   if(stage==='start')started=true;if(stage==='publicar')final=true;
   return true;
  }catch{alive=false;return false;}
 }};
}
