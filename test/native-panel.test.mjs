import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { startApp } from './helpers.mjs';
const secret='b9'.repeat(32);
function ticket(command, sub=4, scope='native-panel') {
  const data=Buffer.from(JSON.stringify({aud:'navegador-ventaspro',sub,scope,command,
    nonce:randomBytes(16).toString('hex'),exp:Date.now()+23_000})).toString('base64url');
  return data+'.'+createHmac('sha256',Buffer.from(secret,'hex')).update(data).digest('hex');
}
const env={APP_PASSWORD:'PruebaSinCredencialesReales',PUBLIC_ACCESS:'0',ALLOW_PRIVATE_NETWORK:'0',VENTASPRO_EMBED:'1',
  VENTASPRO_BRIDGE_SECRET:secret,VENTASPRO_PANEL_TENANT_ID:'4'};
function post(app, tok, extra={}) { return fetch(app.baseUrl+'/api/ventaspro/native-panel',{method:'POST',headers:{'Content-Type':'application/json',...extra},body:JSON.stringify({ticket:tok})}); }
test('el monitor nativo está cerrado salvo activación explícita', async() => {
  const app=await startApp({env:{...env,VENTASPRO_NATIVE_PANEL:'0'}});
  try{assert.equal((await post(app,ticket({accion:'estado'}))).status,401);}finally{await app.stop();}
});
test('el panel usa el mismo Chromium y el mismo control, solo para el dueño', {skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH}, async()=>{
  const app=await startApp({env:{...env,VENTASPRO_NATIVE_PANEL:'1'}});
  try{
    assert.equal((await post(app,ticket({accion:'estado'},5))).status,401);
    assert.equal((await post(app,ticket({accion:'estado'},4,'session'))).status,401);
    assert.equal((await post(app,ticket({accion:'estado'}),{Origin:'https://ventasproia.com'})).status,404);
    assert.equal((await post(app,ticket({accion:'entrada',tipo:'click',x:100,y:120}))).status,409);
    let r=await post(app,ticket({accion:'modo',modo:'manual'}));assert.equal(r.status,200);
    r=await post(app,ticket({accion:'estado'}));assert.equal(r.status,200,app.log());
    const frame=await r.json();
    assert.equal(frame.control.modo,'manual');assert.ok(frame.imagen.length>100);
    assert.equal(Object.hasOwn(frame,'apiToken'),false);
    r=await post(app,ticket({accion:'entrada',tipo:'ir',url:'https://unlisted.test'}));assert.equal(r.status,403);
    r=await post(app,ticket({accion:'entrada',tipo:'scroll',deltaY:100}));assert.equal(r.status,200);
  }finally{await app.stop();}
});
