/** Fixed URL; no user-provided navigation, no input, no login, no generation. */
const META='https://www.meta.ai/';
export function metaAiUrl(url){try {const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['www.meta.ai','meta.ai'].includes(u.hostname); }catch{return false;}}
/** Returns only coarse state and the bounds of an empty composer, no DOM text. */
export async function clasificarMetaAi(page){
 const url=new URL(page.url());
 if(!metaAiUrl(page.url()))return {estado:['www.facebook.com','facebook.com','m.facebook.com'].includes(url.hostname)&&/^(?:\/login(?:\.php)?|\/checkpoint|\/dialog\/oauth)(?:\/|$)/i.test(url.pathname)?'requiere_login':'no_confirmado'};
 if(/^(?:\/login|\/auth|\/oauth|\/signin|\/account)(?:\/|$)/i.test(url.pathname))return {estado:'requiere_login'};
 if(url.pathname!=='/'||url.search||url.hash)return {estado:'no_confirmado'};
 return page.evaluate(()=>{
  const visible=e=>{const r=e.getBoundingClientRect(),style=getComputedStyle(e);return r.width>0&&r.height>0&&style.visibility!=='hidden'&&style.display!=='none';};
  const signin=/^(?:log in|login|sign in|sign up|inicia(?:r)? sesi[oó]n|registrarse|continuar con facebook|continue with facebook|continue with instagram|continuar con instagram|acceder)$/i;
  const formAccess=[...document.querySelectorAll('input[type=password],input[type=email]')].some(visible);
  const accessButton=[...document.querySelectorAll('a,button,[role=button]')].filter(visible).some(e=>signin.test((e.getAttribute('aria-label')||e.textContent||'').trim()));
  const controls=[...document.querySelectorAll('textarea,[contenteditable=true][role=textbox],input[role=textbox]')].filter(visible).filter(e=>/(?:ask(?: meta ai)?|pregunta|mensaje|message|chat|prompt|what can i help)/i.test([e.getAttribute('aria-label'),e.getAttribute('placeholder'),e.getAttribute('data-placeholder')].filter(Boolean).join(' ')));
  if(formAccess)return {estado:'requiere_login'};
  if(accessButton)return {estado:controls.length?'no_confirmado':'requiere_login'};
  if(controls.length!==1)return {estado:'no_confirmado'};
  const e=controls[0],empty=('value'in e?String(e.value||'').trim()==='':String(e.textContent||'').trim()==='');
  const r=e.getBoundingClientRect();
  if(!empty||scrollX!==0||scrollY!==0||r.x<0||r.y<0||r.right>innerWidth||r.bottom>innerHeight||r.width<40||r.height<16)return {estado:'chat_visible'};
  return {estado:'chat_visible',clip:{x:r.x,y:r.y,width:r.width,height:r.height}};
 });
}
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
  const estado=await clasificarMetaAi(page);
  if(!alive())return {status:409,body:{error:'El contexto cambió durante la clasificación.'}};
  if(estado.estado!=='chat_visible'||!estado.clip)return {status:200,body:{ok:true,tabId,estado:estado.estado}};
  // Crop only the verified empty composer. Never capture login, sidebar, or chat history.
  const bytes=await page.screenshot({type:'jpeg',quality:65,timeout:4000,clip:estado.clip});
  const confirmado=await clasificarMetaAi(page);
  if(!alive()||confirmado.estado!=='chat_visible'||JSON.stringify(confirmado.clip)!==JSON.stringify(estado.clip)||bytes.length>2*1024*1024)return {status:200,body:{ok:true,tabId,estado:'no_confirmado'}};
  return {status:200,body:{ok:true,tabId,estado:'chat_visible',imagen:bytes.toString('base64')}};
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
