import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {BrowserController} from '../browser.mjs';
import {sseChunk,writeSseChunk,SSE_BUFFER_MAX} from '../monitor-sse.mjs';

const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
const turn=()=>new Promise(r=>setImmediate(r));
class CDP extends EventEmitter {
  constructor({startGate,rejectStart=false}={}){super();this.startGate=startGate;this.rejectStart=rejectStart;this.stop=0;this.detachCount=0;this.started=0;this.acks=0}
  async send(command) {
    if(command==='Page.startScreencast'){this.started++;if(this.startGate)await this.startGate.promise;if(this.rejectStart)throw Error('fallo CDP')}
    if(command==='Page.stopScreencast')this.stop++;
    if(command==='Page.screencastFrameAck')this.acks++;
    return {};
  }
  async detach(){this.detachCount++}
}
function setup(factory=(page)=>new CDP()) {
  const log=[];let context;
  const makePage=(url)=>({isClosed:()=>false,url:()=>url,context:()=>context});
  const a=makePage('https://fixture.test/a'),b=makePage('https://fixture.test/b');
  context={newCDPSession:async page=>{const c=await factory(page);log.push({page,c});return c}};
  const browser=new BrowserController({config:{limits:{captureQuality:70}}});
  browser.context=context;browser.pageIds.set(a,'tab-1');browser.pageIds.set(b,'tab-2');browser.activeId='tab-1';
  const frames=[];browser.streamHandler=data=>frames.push(data);
  return {browser,log,frames,a,b,context};
}

test('al cambiar pestaña mientras CDP abre, la sesión anterior se libera y la nueva es la única activa', async()=>{
  const startGate=deferred();let n=0;
  const f=setup(()=>new CDP({startGate:++n===1?startGate:null}));
  const first=f.browser.restartStreaming();
  await turn();assert.equal(f.log.length,1);assert.equal(f.log[0].page,f.a);assert.equal(f.log[0].c.started,1);
  f.browser.activeId='tab-2';const second=f.browser.restartStreaming();
  f.log[0].c.emit('Page.screencastFrame',{data:'viejo',sessionId:1});
  assert.deepEqual(f.frames,[]);
  startGate.resolve();
  assert.equal(await first,false);assert.equal(await second,true);
  assert.equal(f.log.length,2);assert.equal(f.log[0].c.detachCount,1);assert.equal(f.log[0].c.stop,1);
  assert.equal(f.browser.streamPage,f.b);
  f.log[1].c.emit('Page.screencastFrame',{data:'actual',sessionId:2});
  assert.deepEqual(f.frames,['actual']);
  assert.equal(f.log[0].c.acks,1);
  await f.browser.stopStreaming();
  assert.equal(f.log[1].c.detachCount,1);assert.equal(f.log[1].c.stop,1);
  assert.equal(f.browser.streamClient,null);assert.equal(f.browser.streaming,false);
  assert.equal(f.browser.pageIds.size,2); // no se cierran pestañas ni sesión
});
test('stop durante apertura: la sesión tardía se detiene y no queda captura después',async()=>{
  const startGate=deferred();
  const f=setup(()=>new CDP({startGate}));
  const opening=f.browser.restartStreaming();await turn();
  const closing=f.browser.stopStreaming();startGate.resolve();
  assert.equal(await opening,false);await closing;
  assert.equal(f.log.length,1);assert.equal(f.log[0].c.detachCount,1);assert.equal(f.browser.streamClient,null);assert.equal(f.browser.streamHandler,null);
});
test('si Chromium rechaza Page.startScreencast también detach',async()=>{
  const f=setup(()=>new CDP({rejectStart:true}));
  assert.equal(await f.browser.restartStreaming(),false);
  assert.equal(f.log[0].c.detachCount,1);assert.equal(f.log[0].c.stop,1);
  assert.equal(f.browser.streaming,false);assert.equal(f.browser.streamPage,null);
});
test('cambios rápidos no acumulan sesiones de captura',async()=>{
  const f=setup();const work=[];
  for(let i=0;i<100;i++){f.browser.activeId=i%2===0?'tab-1':'tab-2';work.push(f.browser.restartStreaming());}
  await Promise.all(work);
  assert.equal(f.log.length,1);assert.equal(f.browser.streamPage,f.b);
  assert.equal(f.browser.streaming,true);
  await f.browser.stopStreaming();assert.equal(f.log[0].c.detachCount,1);
});
test('captura simultánea del mismo tab comparte CDP; cerrar tab libera sus refs y su sesión únicamente',async()=>{
  const f=setup();
  const [a1,a2,b1]=await Promise.all([f.browser.cdpSession(f.a),f.browser.cdpSession(f.a),f.browser.cdpSession(f.b)]);
  assert.equal(a1,a2);assert.notEqual(a1,b1);assert.equal(f.log.length,2);
  f.browser.refFrames.set('a',{page:()=>f.a});f.browser.refFrames.set('b',{page:()=>f.b});
  f.browser.unregisterPage(f.b);await turn();
  assert.equal(f.browser.refFrames.has('b'),false);assert.equal(f.browser.refFrames.has('a'),true);
  assert.equal(b1.detachCount,1);assert.equal(a1.detachCount,0);assert.equal(f.browser.activeId,'tab-1');
});
test('crear CDP de captura falla y puede reintentar, sin cache envenenada',async()=>{
  let attempts=0;const f=setup(()=>{if(++attempts===1)throw Error('falló');return new CDP()});
  const a=f.browser.cdpSession(f.a),b=f.browser.cdpSession(f.a);
  await Promise.all([assert.rejects(a),assert.rejects(b)]);
  assert.equal(attempts,1);assert.ok(await f.browser.cdpSession(f.a));assert.equal(attempts,2);
});

function slowSocket() {
  return { destroyed:false,writableEnded:false,writableNeedDrain:false,writableLength:0,writes:0,write(chunk){this.writes++;this.writableLength+=Buffer.byteLength(chunk);this.writableNeedDrain=this.writableLength>16*1024;return !this.writableNeedDrain},destroy(){this.destroyed=true} };
}
test('SSE lento: 1000 capturas de 72KB no se acumulan; al drenar acepta un frame fresco',()=>{
  const response=slowSocket(), chunk=sseChunk('frame',{image:'x'.repeat(72*1024)});
  assert.equal(writeSseChunk(response,chunk,{frame:true}),'sent');
  for(let i=0;i<999;i++)assert.equal(writeSseChunk(response,chunk,{frame:true}),'dropped');
  assert.equal(response.writes,1);assert(response.writableLength<80*1024);
  response.writableNeedDrain=false;response.writableLength=0;
  assert.equal(writeSseChunk(response,sseChunk('frame',{image:'nuevo'}),{frame:true}),'sent');
  assert.equal(response.writes,2);
});
test('SSE lento conserva estado y pasos dentro del presupuesto; al excederlo corta solo el lector',()=>{
  const response=slowSocket();response.writableNeedDrain=true;
  const small=sseChunk('state',{mode:'agent',activeTaskId:'qa'});
  assert.equal(writeSseChunk(response,small),'sent');
  response.writableLength=SSE_BUFFER_MAX-2;
  assert.equal(writeSseChunk(response,small),'closed');
  assert.equal(response.destroyed,true);assert.equal(response.writes,1);
  assert.equal(writeSseChunk(response,small),'closed');
});
test('frame excesivo no mata la conexión sana; escrituras fallidas sí liberan lector',()=>{
  const response=slowSocket();
  assert.equal(writeSseChunk(response,'X'.repeat(2048),{frame:true,maxBytes:1024}),'dropped');assert.equal(response.destroyed,false);
  response.write=()=>{throw Error('socket roto')};
  assert.equal(writeSseChunk(response,sseChunk('message',{text:'hola'})),'closed');assert.equal(response.destroyed,true);
});
