/** Fixed URL; no user-provided navigation, no input, no login, no generation. */
const META='https://www.meta.ai/';
export function metaAiUrl(url){try {const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['www.meta.ai','meta.ai'].includes(u.hostname); }catch{return false;}}
export async function leerMetaAiAislada(browser){
 const context=browser.context,active=browser.page,activeId=browser.activeId;
 if(!browser.ready||!context||!active||browser.pending>0||browser.marketplaceLocationOpening||!browser.config.allowExternal||browser.tabList().length>=20)return {status:409,body:{error:'No hay un contexto disponible; no moví la ficha.'}};
 browser.marketplaceLocationOpening=true;
 let cdp,targetId,page;const popups=new Set();
 const alive=()=>browser.context===context&&browser.page===active&&browser.activeId===activeId&&!active.isClosed()&&browser.pending===0;
 try{
  cdp=await context.newCDPSession(active);const {targetInfo}=await cdp.send('Target.getTargetInfo');if(!alive())return {status:409,body:{error:'El contexto cambió.'}};
  const prev=new Set(context.pages()), t=await cdp.send('Target.createTarget',{url:'about:blank',background:true,...(targetInfo?.browserContextId?{browserContextId:targetInfo.browserContextId}:{})});targetId=t.targetId;
  const until=Date.now()+2000;
  do{for(const candidate of context.pages()){if(prev.has(candidate)||candidate.isClosed())continue;const probe=await context.newCDPSession(candidate);try{const info=await probe.send('Target.getTargetInfo');if(info.targetInfo?.targetId===targetId){page=candidate;break;}}finally{await probe.detach().catch(()=>{});}}if(!page)await new Promise(r=>setTimeout(r,50));}while(!page&&alive()&&Date.now()<until);
  if(!page||!alive())return {status:409,body:{error:'No identifiqué una pestaña aislada.'}};
  browser.registerPage(page,{activate:false});const tabId=browser.pageIds.get(page);
  if(!tabId||tabId===activeId||!alive())return {status:409,body:{error:'No confirmé la identidad del target.'}};
  page.on('popup',p=>{popups.add(p);void p.close().catch(()=>{});});
  await page.goto(META,{waitUntil:'domcontentloaded',timeout:7000});
  if(!alive()||page.isClosed())return {status:409,body:{error:'El contexto cambió durante la lectura.'}};
  if(!metaAiUrl(page.url()))return {status:200,body:{ok:true,tabId,requiereAcceso:true,mensaje:'Meta AI cambió de dominio o pidió acceso. No capturé el login ni escribí credenciales.'}};
  const bytes=await page.screenshot({type:'jpeg',quality:65,timeout:4000});
  if(!alive()||!metaAiUrl(page.url())||bytes.length>2*1024*1024)return {status:409,body:{error:'La vista cambió o superó el límite durante la captura.'}};
  // The target ID is a receipt only; it is closed before returning to caller.
  return {status:200,body:{ok:true,tabId,imagen:bytes.toString('base64'),mensaje:'Vista temporal de Meta AI en el mismo contexto. No generé contenido. La sesión de acceso debe verificarse visualmente.'}};
 }catch{return {status:502,body:{error:'No pude comprobar Meta AI. No se repitió la apertura.'}};}
 finally{
  for(const p of popups)if(!p.isClosed())await p.close().catch(()=>{});
  if(targetId&&cdp)await cdp.send('Target.closeTarget',{targetId}).catch(()=>{});
  if(page&&!page.isClosed()){await page.waitForEvent('close',{timeout:500}).catch(()=>{});if(!page.isClosed())await page.close().catch(()=>{});}
  if(cdp)await cdp.detach().catch(()=>{});
  browser.marketplaceLocationOpening=false;
  if((page&&!page.isClosed())||[...popups].some(p=>!p.isClosed())||!alive())return {status:409,body:{error:'No pude confirmar el cierre del target aislado; no repitas.'}};
 }
}
/** Signed server-to-server grant, exact tenant and operation, global publication lock. */
export async function resolverVistaMetaAi(input,deps){
 const grant=deps.verify(input?.ticket,'meta-ai-preview');
 if(!grant||!Number.isSafeInteger(deps.tenantId)||deps.tenantId<1||grant.sub!==deps.tenantId||!deps.enabled)return {status:401,body:{error:'Monitor no autorizado.'}};
 if(grant.command?.accion!=='abrir'||Object.keys(grant.command).length!==1)return {status:400,body:{error:'Solo se admite la vista temporal de Meta AI.'}};
 if(deps.occupied())return {status:409,body:{codigo:'ocupado',error:'El navegador está ocupado. No abrí ni modifiqué pestañas.'}};
 deps.lock();try{return await deps.read();}catch{return {status:502,body:{error:'No se confirmó la pestaña aislada. No repitas sin revisar.'}};}finally{deps.unlock();}
}
