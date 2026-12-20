const assert=require("node:assert/strict"); const {test}=require("node:test");
process.env.VENTASPRO_PANEL_TENANT_ID="4";process.env.VENTASPRO_NATIVE_PANEL="1";
const fail=(res,code,error)=>({code,error});const json=(_res,code,body)=>({code,body});
const isMarketplaceForm=url=>url.includes("/marketplace/create/");
async function harness({command,mode="manual",sub=4,busy=false,tabs}={}){
const t=tabs||[{id:"tab-1",url:"https://www.facebook.com/marketplace/create/item?secret=p",title:"privado",active:true}];
const calls=[];const state={mode,activeTaskId:busy?"running":null};let ventasActionRunning=false;
const browser={tabList:()=>t,get activeId(){return t.find(x=>x.active).id},get state(){return {url:t.find(x=>x.active).url,title:t.find(x=>x.active).title}},screenshot:async()=>Buffer.from("jpeg"),act:async via=>{calls.push(via);for(const x of t)x.active=false;if(via.op==="new")t.push({id:"tab-2",url:via.url,active:true});else t.find(x=>x.id===via.id).active=true},humanCommand:async v=>calls.push(v)};
const startBrowser=async()=>{};const detectarSesiones=async()=>({facebook:"sesion_detectada"});const worker=()=>{};const syncBrowserState=()=>{};
const verificarVentas=()=>({sub,command});const readBody=async()=>({ticket:"fake"});
const req={headers:{}};const res={};const pathname="/api/ventaspro/native-panel";
const {readFileSync}=require("node:fs"); const source=readFileSync(new URL("../server.mjs",`file://${__filename}`),"utf8"); const names=source.slice(source.indexOf("function nombrePestana"),source.indexOf("const config = loadConfig()"));
const route=source.slice(source.indexOf("  if (pathname === '/api/ventaspro/native-panel'"),source.indexOf("  if (pathname === '/api/ventaspro/marketplace-draft-state'"));
const resultado=await eval("(async()=>{"+names+route+"})()");return {resultado,t,calls};
}
test("instagram preserves the existing marketplace tab; switch back without navigation",async()=>{
const x=await harness({command:{accion:"entrada",tipo:"abrir_instagram",tabId:"tab-1"}});
assert.equal(x.resultado.code,200);assert.equal(x.t[0].url,"https://www.facebook.com/marketplace/create/item?secret=p");assert.deepEqual(x.calls,[{type:"tab",op:"new",url:"https://www.instagram.com/"}]);
const y=await harness({command:{accion:"entrada",tipo:"cambiar_tab",texto:"tab-1",tabId:"tab-2"},tabs:x.t});
assert.equal(y.resultado.code,200);assert.equal(y.t[0].active,true);
const z=await harness({command:{accion:"entrada",tipo:"abrir_instagram",tabId:"tab-1"},tabs:y.t});
assert.equal(z.t.length,2);assert.deepEqual(z.calls,[{type:"tab",op:"switch",id:"tab-2"}]);
});
test("does not touch tabs if busy, not manual, stale, or wrong tenant",async()=>{
for(const [flags,code] of [[{busy:true},409],[{mode:"agent"},409],[{sub:9},401],[{command:{accion:"entrada",tipo:"click",tabId:"tab-99"}},409]]){
const x=await harness({command:{accion:"entrada",tipo:"abrir_instagram",tabId:"tab-1"},...flags});assert.equal(x.resultado.code,code);assert.equal(x.calls.length,0);}
});
test("state omits tab URLs, queries and titles",async()=>{
const x=await harness({command:{accion:"estado"}});assert.deepEqual(x.resultado.body.tabs,[{id:"tab-1",sitio:"Marketplace",active:true}]);assert.equal(x.resultado.body.url,"https://www.facebook.com/marketplace/create/item");
});