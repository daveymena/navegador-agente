import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { BrowserController } from '../browser.mjs';
import { loadConfig } from '../config.mjs';
test('Chromium rechaza el certificado TLS no confiable en un servidor local', {timeout:30000}, async()=>{
 const dir=await mkdtemp(join(tmpdir(),'atlas-cert-'));let https,browser;
 try {
  const key=join(dir,'key.pem'),cert=join(dir,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});
  let requests=0;
  https=createServer({key:await readFile(key),cert:await readFile(cert)},(_req,res)=>{requests++;res.end('no confiable')});
  https.listen(0,'127.0.0.1');await once(https,'listening');
  const url='https://127.0.0.1:'+https.address().port+'/demo';
  const cfg=loadConfig({DATA_DIR:dir,HOST:'127.0.0.1',ALLOW_EXTERNAL_BROWSING:'0',ALLOW_PRIVATE_NETWORK:'0',PERSIST_LLM_KEY:'0',HEADLESS:'1',PLAYWRIGHT_EXECUTABLE_PATH:process.env.QA_CHROMIUM});
  cfg.demo.url=url;cfg.startUrl=url;
  browser=new BrowserController({config:cfg});
  await browser.start();
  await assert.rejects(browser.navigate(url,{search:false}),/ERR_CERT_AUTHORITY_INVALID|ERR_CERT/);
  assert.equal(requests,0,'No debe cargar contenido con certificado inválido');
 }finally{await browser?.stop();if(https)await new Promise(r=>https.close(r));await rm(dir,{recursive:true,force:true});}
});
