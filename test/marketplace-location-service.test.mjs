import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import {startApp} from './helpers.mjs';
test('ruta HTTP real del servicio: consulta no arranca Chrome ni abre fichas', {timeout:60000}, async()=>{
 const secret='d7'.repeat(32),tenantId=17;
 const app=await startApp({label:'location-readonly',env:{APP_PASSWORD:'ClaveQA-no-real',PUBLIC_ACCESS:'0',ALLOW_PRIVATE_NETWORK:'0',VENTASPRO_EMBED:'1',VENTASPRO_BRIDGE_SECRET:secret,VENTASPRO_NATIVE_PANEL:'1',VENTASPRO_PANEL_TENANT_ID:String(tenantId),AUTO_START_BROWSER:'0',NODE_ENV:'test'}});
 const sign=(scope='marketplace-location',sub=tenantId,extra={})=>{
  const b=Buffer.from(JSON.stringify({aud:'navegador-ventaspro',scope,sub,nonce:randomBytes(16).toString('hex'),exp:Date.now()+25000,...extra})).toString('base64url');return b+'.'+createHmac('sha256',Buffer.from(secret,'hex')).update(b).digest('hex');
 };
 try{
  const health=async()=>fetch(app.baseUrl+'/healthz').then(r=>r.json());
  const call=(ticket,origin)=>fetch(app.baseUrl+'/api/ventaspro/marketplace-location',{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify({ticket})});
  assert.equal((await health()).browserReady,false);
  assert.equal((await call(sign('control'))).status,401);
  assert.equal((await call(sign('marketplace-location',99))).status,401);
  assert.equal((await call(sign('marketplace-location',tenantId,{command:{accion:'ir'}}))).status,401);
  assert.equal((await call(sign(),'https://ventasproia.com')).status,404);
  const grant=sign();const first=await call(grant);
  assert.equal(first.status,409);assert.deepEqual(await first.json(),{ok:false,estado:'no_verificada'});
  assert.equal((await call(grant)).status,401);
  assert.equal((await health()).browserReady,false);
 }finally{await app.stop()}
});
