import test from "node:test";
import assert from "node:assert/strict";
import {crearFuentePantallaPanel} from "../panel-frame.mjs";
const jpeg=Buffer.from([255,216,255,224,255,217]);
test("lector native y lector modal comparten singleflight; una navegación no devuelve frame previo",async()=>{
 let capturas=0,safe=true,url="form",resolver;
 const eventos=new Map();
 const page={url:()=>url,isClosed:()=>false,on:(e,f)=>{eventos.set(e,f)},off:(e,f)=>{if(eventos.get(e)===f)eventos.delete(e)},evaluate:async()=>safe};
 const b={page,activeId:"tab-1",ready:true,screenshot:async()=>{capturas++;return new Promise(r=>resolver=r)}};
 const fuente=crearFuentePantallaPanel(b);
 const a=fuente.leer(),c=fuente.leer();await new Promise(r=>setTimeout(r,0));assert.equal(capturas,1);
 resolver(jpeg);const [aa,cc]=await Promise.all([a,c]);assert.strictEqual(aa,cc);assert.equal(aa.segura,true);
 assert.strictEqual(await fuente.leer(),aa);assert.equal(capturas,1);
 url="otra";eventos.get("framenavigated")?.();assert.equal(fuente.coincide(aa),false);
 const d=fuente.leer();await new Promise(r=>setTimeout(r,0));b.activeId="tab-2";resolver(jpeg);assert.equal(await d,null);
 b.activeId="tab-1";safe=false;
 const e=fuente.leer();await new Promise(r=>setTimeout(r,0));resolver(jpeg);assert.equal((await e).segura,false);
});
