import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

test('persiste control manual confirmado incluso tras SIGKILL y vuelve a agente solo por orden firmada', { timeout: 60000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(),'qa-panel-v2-'));
  const server = createServer(); server.listen(0,'127.0.0.1'); await once(server,'listening');
  const port=server.address().port; await new Promise(r=>server.close(r));
  const secret = randomBytes(32).toString('hex');
  let proc, logs='';
  const stop = async (signal='SIGTERM') => {
    if(!proc || proc.exitCode!==null || proc.signalCode!==null) return;
    const waiting=once(proc,'exit'); proc.kill(signal); await waiting;
  };
  const url='http://127.0.0.1:'+port;
  const start = async () => {
    proc=spawn(process.execPath,['server.mjs'],{
      cwd:join(dirname(fileURLToPath(import.meta.url)), '..'),env:{
        PATH:process.env.PATH, HOME:profile,
        HOST:'127.0.0.1', PORT:String(port), DATA_DIR:profile,
        APP_PASSWORD:randomBytes(32).toString('hex'),PUBLIC_ACCESS:'0',
        ALLOW_EXTERNAL_BROWSING:'0',ALLOW_PRIVATE_NETWORK:'0',
        VENTASPRO_EMBED:'1',VENTASPRO_NATIVE_PANEL:'1',VENTASPRO_PANEL_TENANT_ID:'1',
        VENTASPRO_BRIDGE_SECRET:secret,PERSIST_LLM_KEY:'0',
        AUTO_START_BROWSER:'0',HEADLESS:'1',
        PLAYWRIGHT_EXECUTABLE_PATH:process.env.QA_CHROMIUM,
      },stdio:['ignore','pipe','pipe']});
    for(const stream of [proc.stdout,proc.stderr])stream.on('data',b=>logs+=b.toString());
    for(let i=0;i<100;i++){
      if(proc.exitCode!==null)throw Error(logs);
      try{if((await fetch(url+'/healthz')).status===200)return;}catch{}
      await new Promise(r=>setTimeout(r,100));
    }
    throw Error('No inició navegador: '+logs);
  };
  const ticket=(command,sub=1)=>{
    const body=Buffer.from(JSON.stringify({aud:'navegador-ventaspro',scope:'native-panel',sub,exp:Date.now()+10000,nonce:randomBytes(16).toString('hex'),command})).toString('base64url');
    return body+'.'+createHmac('sha256',Buffer.from(secret,'hex')).update(body).digest('hex');
  };
  const command=async (cmd,sub=1)=>{
    const r=await fetch(url+'/api/ventaspro/native-panel',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ticket:ticket(cmd,sub)})});
    return {status:r.status,data:await r.json()};
  };
  try{
    await start();
    assert.equal((await command({accion:'modo',modo:'manual'},2)).status,401);
    assert.deepEqual((await command({accion:'modo',modo:'manual'})).data.control,{modo:'manual',ocupado:false});
    await stop('SIGKILL'); await start();
    const result=await command({accion:'estado'});assert.equal(result.status,200);
    assert.equal(result.data.control.modo,'manual','no debe devolver el control al agente al reiniciar');
    assert.equal(Buffer.from(result.data.imagen,'base64').subarray(0,3).toString('hex'),'ffd8ff');
    assert.equal((await command({accion:'entrada',tipo:'scroll',deltaY:120})).status,200);
    assert.deepEqual((await command({accion:'modo',modo:'atlas'})).data.control,{modo:'atlas',ocupado:false});
    await stop(); await start();
    assert.equal((await command({accion:'estado'})).data.control.modo,'atlas');
    console.log('Navegador Chromium reabierto con control persistente; sin publicaciones.');
  }finally{ await stop(); await rm(profile,{recursive:true,force:true}); }
});
