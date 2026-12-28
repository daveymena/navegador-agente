import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {once} from 'node:events';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(check,ms=8000){
  const deadline=Date.now()+ms;
  while(Date.now()<deadline){if(await check())return;await sleep(30);}
  throw Error('Timed out waiting: '+check.toString());
}
const executable=process.env.NAV_TEST_CHROME || process.env.PLAYWRIGHT_EXECUTABLE_PATH;
test('API real aislada: monitor SSE, cambio de tab, desconexión y nueva conexión sin perder perfil', {skip:!executable}, async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'nav-monitor-regression-'));
  const reservation=http.createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');
  const port=reservation.address().port;await new Promise(r=>reservation.close(r));
  const token='local-fixture-monitor-durability';
  Object.assign(process.env,{
    HOST:'127.0.0.1',PORT:String(port),DATA_DIR:data,AUTO_START_BROWSER:'0',HEADLESS:'1',
    ALLOW_EXTERNAL_BROWSING:'0',ALLOW_PRIVATE_NETWORK:'0',PUBLIC_ACCESS:'0',VENTASPRO_EMBED:'0',
    APP_PASSWORD:'local-test-only',AGENT_API_TOKEN:token,PLAYWRIGHT_EXECUTABLE_PATH:executable,
    PERSIST_LLM_KEY:'0',LLM_API_KEY:'',DEEPSEEK_API_KEY:''
  });
  const {server,browser}=await import('../server.mjs');
  const root='http://127.0.0.1:'+port;
  if(!server.listening)await once(server,'listening');
  const streams=[];
  async function api(url,payload) {
    const r=await fetch(root+url,{method:payload?'POST':'GET',headers:{Authorization:'Bearer '+token, ...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})});
    assert.equal(r.status,200,await r.clone().text().catch(()=>'<binary>'));
    return r.json();
  }
  function monitor() {
    const result={frames:0,states:[],close:()=>{}};
    const req=http.get(root+'/api/v1/events',{headers:{Authorization:'Bearer '+token}},res=>{
      assert.equal(res.statusCode,200);
      res.setEncoding('utf8');let body='';
      res.on('data',chunk=>{
        body+=chunk;
        let i;while((i=body.indexOf('\n\n'))>=0){
          const entry=body.slice(0,i);body=body.slice(i+2);
          if(entry.startsWith('event: frame\n'))result.frames++;
          else if(entry.startsWith('event: state\n'))result.states.push(JSON.parse(entry.split('\ndata: ')[1]));
        }
      });
      res.on('error',()=>{});
    });
    req.on('error',()=>{});result.close=()=>req.destroy();
    streams.push(result);return result;
  }
  try{
    const initial=await api('/api/v1/browser/tabs');
    const a=initial.tabs[0].id;const context=browser.context;
    assert.equal(initial.tabs.length,1);
    assert.equal(browser.page.url(),root+'/demo');
    await browser.page.evaluate(()=>localStorage.setItem('isolatedFixture','retained'));
    const first=monitor();
    await until(()=>first.frames>0&&first.states.length>0);
    assert.equal(first.states[0].apiToken,undefined);
    await until(()=>browser.streaming);
    const b=(await api('/api/v1/browser/tabs',{op:'new',url:root+'/demo'})).tabs.find(t=>t.id!==a).id;
    await until(()=>browser.activeId===b&&browser.streaming&&browser.streamPage===browser.page);
    const prior=first.frames;
    await api('/api/v1/browser/tabs',{op:'switch',id:a});
    await until(()=>browser.activeId===a&&browser.streaming&&browser.streamPage===browser.page&&first.frames>prior);
    const second=monitor();await until(()=>second.frames>0);
    first.close();await sleep(150);assert.equal(browser.streaming,true);
    second.close();
    await until(()=>!browser.streaming&&!browser.streamClient&&!browser.streamHandler);
    assert.equal(browser.context,context);assert.equal(browser.tabList().length,2);
    assert.equal(await browser.page.evaluate(()=>localStorage.getItem('isolatedFixture')),'retained');
    const fresh=monitor();await until(()=>fresh.frames>0&&browser.streaming);
    assert.equal(browser.context,context);assert.equal(browser.tabList().length,2);
    fresh.close();await until(()=>!browser.streaming&&!browser.streamClient);
  }finally{
    for(const stream of streams)stream.close();
    await browser.stop();
    await new Promise(r=>server.close(r));
    await sleep(250);fs.rmSync(data,{recursive:true,force:true});
  }
});
