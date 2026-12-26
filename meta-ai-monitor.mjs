import {randomUUID} from 'node:crypto';
import {metaAiUrl} from './meta-ai-tab.mjs';
const bad=(status,error)=>({status,body:{ok:false,error}});
const good=(body)=>({status:200,body:{ok:true,...body}});
const HOME='https://www.meta.ai/';
const TTL=180000;

/** One ephemeral, owner-scoped, background-only monitor. No generic navigation, cookies or saved frames. */
export function crearMonitorMetaAi({browser,occupied,lock,unlock,ttl=TTL}){
 let session=null, opening=false;
 const current=()=>!!session||opening;
 const still=(s)=>session===s&&browser.context===s.context&&browser.activeId===s.activeId&&browser.page===s.active&&!s.active.isClosed()&&!s.page?.isClosed()&&browser.pending===0;
 async function close(s){
  if(session!==s)return;
  clearTimeout(s.timer);
  // Never close or activate the Facebook page or unrelated targets.
  for(const p of s.popups)if(!p.isClosed())await p.close().catch(()=>{});
  if(s.targetId&&s.cdp)await s.cdp.send('Target.closeTarget',{targetId:s.targetId}).catch(()=>{});
  if(s.page&&!s.page.isClosed())await s.page.close().catch(()=>{});
  if(s.guard)await s.context.unroute('**/*',s.guard).catch(()=>{});
  if(s.cdp)await s.cdp.detach().catch(()=>{});
  if(s.page&&!s.page.isClosed()) { s.timer=setTimeout(()=>void close(s),5000);s.timer.unref?.();return; }
  browser.metaAiOpening=false; session=null; opening=false;unlock();
 }
 async function acceso(page){
  try{
   if(!metaAiUrl(page.url()))return 'no_confirmado';
   const u=new URL(page.url());
   if(/^\/(?:login|auth|oauth|signin|account)(?:\/|$)/i.test(u.pathname))return 'requiere_login';
   const hasLogin=await page.evaluate(()=>[...document.querySelectorAll('input[type=password],input[type=email]')].some(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden';}));
   if(hasLogin)return 'requiere_login';
   return 'pagina_visible';
  }catch{return 'no_confirmado';}
 }
 async function frame(s){
   if(!still(s))return bad(409,'La pestaña aislada perdió identidad.');
   if(s.loginBlocked)return good({tabId:s.id,estado:'requiere_login',expiraEn:s.expires});
   const estado=await acceso(s.page);
   if(estado!=='pagina_visible')return good({tabId:s.id,estado,expiraEn:s.expires});
   const url=s.page.url(),size=s.page.viewportSize()||await s.page.evaluate(()=>({width:innerWidth,height:innerHeight}));
   if(!size||!size.width||!size.height||size.width>2560||size.height>1600)return bad(502,'No se confirmó la resolución de Meta AI.');
   const bytes=await s.page.screenshot({type:'jpeg',quality:65,timeout:4000});
   if(!still(s)||s.page.url()!==url||await acceso(s.page)!=='pagina_visible'||bytes.length>2*1024*1024)return good({tabId:s.id,estado:'no_confirmado',expiraEn:s.expires});
   s.frame={url,width:size.width,height:size.height,rev:randomUUID()};
   return good({tabId:s.id,estado,imagen:bytes.toString('base64'),ancho:size.width,alto:size.height,revision:s.frame.rev,expiraEn:s.expires});
 }
 async function open(){
  if(current()||occupied()||!browser.ready||!browser.context||!browser.page||browser.pending>0||browser.marketplaceLocationOpening||browser.metaAiOpening||!browser.config.allowExternal||browser.tabList().length>=20)return bad(409,'El navegador está ocupado o no tiene contexto listo; no moví ninguna ficha.');
  opening=true;lock();browser.metaAiOpening=true;
  const s={id:'meta-'+randomUUID(),context:browser.context,active:browser.page,activeId:browser.activeId,popups:new Set(),expires:Date.now()+ttl,busy:true};session=s;
  try{
   s.cdp=await s.context.newCDPSession(s.active);
   const {targetInfo}=await s.cdp.send('Target.getTargetInfo');if(!still(s))throw Error('context');
   const prev=new Set(s.context.pages()); const t=await s.cdp.send('Target.createTarget',{url:'about:blank',background:true,...(targetInfo?.browserContextId?{browserContextId:targetInfo.browserContextId}:{})});s.targetId=t.targetId;
   const until=Date.now()+2000;
   do{for(const p of s.context.pages()){if(prev.has(p)||p.isClosed())continue;const cs=await s.context.newCDPSession(p);try{const info=await cs.send('Target.getTargetInfo');if(info?.targetInfo?.targetId===s.targetId){s.page=p;break;}}finally{await cs.detach().catch(()=>{});}}if(!s.page)await new Promise(r=>setTimeout(r,50));}while(!s.page&&Date.now()<until&&still(s));
   if(!s.page||!still(s)||browser.pageIds.has(s.page))throw Error('identity');
   s.page.on('popup',p=>{s.popups.add(p);void p.close().catch(()=>{});});
   // Intercept popup first requests too; leave already-open unrelated pages alone.
   s.guard=r=>{const q=r.request();if(q.isNavigationRequest()){let p;try{p=q.frame().page();}catch{}if(!prev.has(p)&&p!==s.page)return r.abort();}return r.fallback();};
   await s.context.route('**/*',s.guard);
   // Only top-level Meta AI navigation. No arbitrary external page, no login automation.
   await s.page.route('**/*',r=>{const q=r.request();if(q.isNavigationRequest()&&!metaAiUrl(q.url())){if(/https:\/\/(?:www\.|m\.)?facebook\.com\/(?:login|dialog\/oauth|checkpoint)/i.test(q.url()))s.loginBlocked=true;return r.abort();}return r.fallback();});
   await s.page.goto(HOME,{waitUntil:'domcontentloaded',timeout:7000});
   if(!still(s))throw Error('identity');
   const r=await frame(s);if(r.status!==200){await close(s);return r;}
   s.timer=setTimeout(()=>{s.expired=true;if(!s.busy)void close(s);},Math.max(1,s.expires-Date.now()));s.timer.unref?.();
   return r;
  }catch{const login=s.loginBlocked;await close(s);return login?good({estado:'requiere_login',cerrado:true}):bad(502,'No se confirmó la apertura aislada. No se movió Facebook.');}
  finally{opening=false;s.busy=false;if(s.expired&&session===s)void close(s);}
 }
 function commandValid(cmd){
  if(!cmd||typeof cmd!=='object'||Array.isArray(cmd))return false;
  if(cmd.accion==='abrir')return Object.keys(cmd).length===1;
  if(typeof cmd.tabId!=='string'||!/^meta-[a-f0-9-]{36}$/.test(cmd.tabId))return false;
  if(['estado','cerrar'].includes(cmd.accion))return Object.keys(cmd).length===2;
  if(cmd.accion!=='entrada'||typeof cmd.revision!=='string'||!/^[-a-f0-9]{36}$/.test(cmd.revision))return false;
  if(cmd.tipo==='click'||cmd.tipo==='scroll')return Object.keys(cmd).length===(cmd.tipo==='click'?6:7)&&[cmd.x,cmd.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1)&&(cmd.tipo!=='scroll'||Number.isFinite(cmd.delta)&&Math.abs(cmd.delta)<=1200);
  if(cmd.tipo==='texto')return Object.keys(cmd).length===5&&typeof cmd.texto==='string'&&cmd.texto.length<=2000&&cmd.texto.length>0;
  if(cmd.tipo==='tecla')return Object.keys(cmd).length===5&&['Enter','Backspace','Tab','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(cmd.tecla);
  return false;
 }
 async function execute(cmd){
  if(!commandValid(cmd))return bad(400,'Control de Meta AI no permitido.');
  if(cmd.accion==='abrir')return open();
  const s=session;if(!s||s.id!==cmd.tabId||s.expired)return bad(409,'El monitor expiró o no coincide.');
  if(s.busy)return bad(409,'Espera el paso del monitor.');
  s.busy=true;
  try{
   if(cmd.accion==='cerrar'){await close(s);return session===s?bad(502,'No confirmé el cierre; el bloqueo continúa.'):good({cerrado:true});}
   if(!still(s)){await close(s);return bad(409,'Cambió el contexto; se cerró el monitor.');}
   if(cmd.accion==='estado')return await frame(s);
   if(!s.frame||cmd.revision!==s.frame.rev||s.page.url()!==s.frame.url||await acceso(s.page)!=='pagina_visible')return bad(409,'La imagen cambió; revisa antes de interactuar.');
   const p=s.page,f=s.frame;s.frame=null;
   if(cmd.tipo==='click')await p.mouse.click(cmd.x*(f.width-1),cmd.y*(f.height-1));
   if(cmd.tipo==='scroll'){await p.mouse.move(cmd.x*(f.width-1),cmd.y*(f.height-1));await p.mouse.wheel(0,cmd.delta);}
   if(cmd.tipo==='texto')await p.keyboard.insertText(cmd.texto);
   if(cmd.tipo==='tecla')await p.keyboard.press(cmd.tecla);
   return await frame(s);
  }catch{return bad(502,'No se confirmó la acción. No se reintentó.');}
  finally{s.busy=false;if(s.expired&&session===s)void close(s);}
 }
 return {activo:current,execute};
}
export async function resolverMonitorMetaAi(input,deps){
 const g=deps.verify(input?.ticket,'meta-ai-monitor');
 if(!g||!Number.isSafeInteger(deps.tenantId)||deps.tenantId<1||g.sub!==deps.tenantId||!deps.enabled)return bad(401,'Monitor no autorizado.');
 return deps.monitor.execute(g.command);
}
