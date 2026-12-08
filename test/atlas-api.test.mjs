import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let child,base,tempDir;
async function freePort(){const s=net.createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const port=s.address().port;await new Promise(r=>s.close(r));return port;}
async function waitReady(){for(let i=0;i<80;i++){if(child.exitCode!==null)throw new Error('Atlas exited early');try{const r=await fetch(base+'/healthz');if(r.ok)return}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Atlas health timeout');}
async function api(route,{cookie,...options}={}){const headers={...(options?.headers||{})};if(cookie)headers.cookie=cookie;const response=await fetch(base+route,{...options,headers});let data={};try{data=await response.json()}catch{}return {response,data};}
async function register(email,name){const {response,data}=await api('/api/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password:'una-clave-segura-123',storeName:name})});assert.equal(response.status,201);return {user:data.user,cookie:response.headers.get('set-cookie').split(';')[0]};}

test('Atlas MVP: cuentas aisladas, ficha pública exclusiva, ubicación dependiente, idempotencia y margen entregado', {timeout:30000}, async t=>{
  tempDir=await fs.mkdtemp(path.join(os.tmpdir(),'atlas-e2e-'));const port=await freePort();base=`http://127.0.0.1:${port}`;
  child=spawn(process.execPath,[path.join(root,'node_modules/tsx/dist/cli.mjs'),path.join(root,'src/atlas-server.ts')],{cwd:root,env:{...process.env,HOST:'127.0.0.1',PORT:String(port),DATA_DIR:tempDir,WHATSAPP_SESSION_KEY:'',NODE_ENV:'test'},stdio:'ignore'});
  t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,1000))]);await fs.rm(tempDir,{recursive:true,force:true});});
  await waitReady();
  const a=await register('a@atlas.test','Tienda A');const b=await register('b@atlas.test','Tienda B');
  assert.equal((await api('/api/products',{cookie:a.cookie})).data.products.length,0,'cuenta nueva sin muestras');
  const capabilities=(await api('/api/capabilities',{cookie:a.cookie})).data.capabilities;assert.deepEqual(capabilities.map(c=>c.id),['dropi','whatsapp','meta-organic','marketplace','meta-ads','atlas-browser','billing']);assert.ok(capabilities.every(c=>c.state==='blocked'),'no afirmar integraciones inexistentes');
  const waStatus=(await api('/api/whatsapp/status',{cookie:a.cookie})).data.status;assert.equal(waStatus.state,'needs_key');assert.equal(waStatus.configured,false);assert.equal(waStatus.qr,null);
  const agentDefault=(await api('/api/whatsapp/sales-agent',{cookie:a.cookie})).data.settings;assert.equal(agentDefault.enabled,false);assert.equal(agentDefault.operatorControl,false);
  const enableAgent=await api('/api/whatsapp/sales-agent',{cookie:a.cookie,method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:true})});assert.equal(enableAgent.response.status,200);assert.equal((await api('/api/whatsapp/sales-agent',{cookie:b.cookie})).data.settings.enabled,false,'agente aislado por comercio');
  const blockedManualSend=await api('/api/whatsapp/messages',{cookie:a.cookie,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jid:'573001234567@s.whatsapp.net',text:'Hola'})});assert.equal(blockedManualSend.response.status,409,'si el agente controla, exige tomar control antes de enviar');
  const takeControl=await api('/api/whatsapp/sales-agent',{cookie:a.cookie,method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({operatorControl:true})});assert.equal(takeControl.response.status,200);
  const noSecret=await api('/api/whatsapp/connect',{cookie:a.cookie,method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(noSecret.response.status,503,'no producir QR falso si falta la clave segura');
  const productRes=await api('/api/products',{cookie:a.cookie,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Lámpara Atlas',description:'Luz de lectura',price:120000,cost:40000,stock:8,variants:['Negro','Blanco']})});
  assert.equal(productRes.response.status,201);const product=productRes.data.product;
  assert.equal((await api('/api/products',{cookie:b.cookie})).data.products.length,0,'segundo comercio no debe ver fichas');
  const demo=await api('/api/demo/import',{cookie:a.cookie,method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(demo.response.status,201);assert.equal(demo.data.product.name,'Combo 5 en 1 + cepillo alisador');assert.equal(demo.data.product.price,130000);assert.equal(demo.data.product.cost,58000);assert.equal(demo.data.product.price-demo.data.product.cost,72000);assert.equal(demo.data.product.demo,true);
  const priceUpdate=await api(`/api/products/${demo.data.product.id}`,{cookie:a.cookie,method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({price:145000,cost:58000,stock:10})});assert.equal(priceUpdate.response.status,200);assert.equal(priceUpdate.data.product.price,145000);
  assert.equal((await api(`/api/products/${demo.data.product.id}`,{cookie:b.cookie})).response.status,404,'no exponer producto entre comercios');
  const createdStore=await api('/api/records',{cookie:a.cookie,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind:'store',data:{title:'Landing de prueba',slug:'landing-prueba-atlas',template:'product',productId:productRes.data.product.id,blocks:[{title:'Beneficio',body:'Texto revisado'}],published:false}})});assert.equal(createdStore.response.status,201);assert.equal((await api('/api/records?kind=store',{cookie:b.cookie})).data.records.length,0);assert.equal((await api('/api/public/stores/landing-prueba-atlas')).response.status,404,'borrador no debe aparecer público');
  const published=await api(`/api/records/${createdStore.data.record.id}`,{cookie:a.cookie,method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({data:{...createdStore.data.record.data,published:true,status:'live'}})});assert.equal(published.response.status,200);const publicStore=await api('/api/public/stores/landing-prueba-atlas');assert.equal(publicStore.response.status,200);assert.equal(publicStore.data.store.product.name,'Lámpara Atlas');
  assert.equal((await api(`/api/public/products/${product.slug}`)).data.product.name,'Lámpara Atlas');
  const loc=(await api('/api/locations')).data.departments.find(x=>x.key==='Antioquia');assert.ok(loc.municipalities.includes('Medellín'));
  const invalid={customer:'Cliente Prueba',phone:'3001234567',department:'Antioquia',municipality:'Bogotá',address:'Calle 10 # 2-30',quantity:2,variant:'Negro',paymentMethod:'contraentrega',confirm:true};
  const invalidReq=await api(`/api/public/orders/${product.slug}`,{method:'POST',headers:{'content-type':'application/json','idempotency-key':'invalid-1'},body:JSON.stringify(invalid)});assert.equal(invalidReq.response.status,400,'municipality must belong to selected department');
  const valid={...invalid,municipality:'Medellín'};const headers={'content-type':'application/json','idempotency-key':'order-once-1'};
  const first=await api(`/api/public/orders/${product.slug}`,{method:'POST',headers,body:JSON.stringify(valid)});const again=await api(`/api/public/orders/${product.slug}`,{method:'POST',headers,body:JSON.stringify(valid)});
  assert.equal(first.response.status,201);assert.equal(again.response.status,200);assert.equal(first.data.id,again.data.id);assert.equal((await api('/api/orders',{cookie:a.cookie})).data.orders.length,1);
  assert.equal((await api('/api/orders',{cookie:b.cookie})).data.orders.length,0);
  const delivered=await api(`/api/orders/${first.data.id}/delivered`,{cookie:a.cookie,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({deliveryReference:'guia-prueba-934'})});assert.equal(delivered.response.status,200);
  const isolated=await api(`/api/orders/${first.data.id}/delivered`,{cookie:b.cookie,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({deliveryReference:'guia-prueba-934'})});assert.equal(isolated.response.status,404);
  const summary=(await api('/api/summary',{cookie:a.cookie})).data;assert.equal(summary.deliveredProfit,160000);assert.equal(summary.deliveredProductCost,80000);assert.equal(summary.costPerDeliveredOrder,80000);assert.equal(summary.deliveredCount,1);
  assert.equal((await api(`/p/${product.slug}`)).response.status,200);assert.match(await (await fetch(base+`/p/${product.slug}`)).text(),/id=\"root\"/,'React debe entregar el contenedor SPA para la ficha pública');
  await api('/api/logout',{cookie:a.cookie,method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal((await api('/api/session',{cookie:a.cookie})).response.status,401);
});
