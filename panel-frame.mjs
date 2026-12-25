/** Única fuente de pantalla del panel nativo y del monitor de publicación.
 * Sin datos en disco. La cache/pendiente nunca cruza page, tab ni navegación.
 * Sólo el panel estándar puede mostrar una pantalla no apta para job aislado. */
export function crearFuentePantallaPanel(browser,{ttlMs=650,now=()=>Date.now()}={}){
 let cache=null,pendiente=null,seguido=null,generacion=0;
 function seguir(page){
   if(seguido?.page===page)return;
   if(seguido){seguido.page.off("framenavigated",seguido.invalidar);seguido.page.off("close",seguido.invalidar);}
   generacion++;cache=null;
   if(!page){seguido=null;return;}
   const invalidar=()=>{generacion++;cache=null;};
   page.on("framenavigated",invalidar);page.on("close",invalidar);seguido={page,invalidar};
 }
 const coincide=x=>!!x&&browser.ready&&browser.page===x.page&&browser.activeId===x.tabId&&!x.page.isClosed()&&x.page.url()===x.url&&generacion===x.generacion;
 async function seguridad(page){
   try{return await page.evaluate(()=>{
     const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.left<innerWidth&&r.top<innerHeight&&s.visibility==="visible"&&s.display!=="none"&&Number(s.opacity)>0;};
     if([...document.querySelectorAll('input[type=password],[role=log],[role=feed],iframe,[role=region][aria-label="Chat"],[role=region][aria-label="Chats"],[role=complementary][aria-label="Chats"]')].some(visible))return false;
     const dialogos=[...document.querySelectorAll('[role=dialog],[aria-modal=true],dialog[open]')].filter(visible);
     return dialogos.every(d=>{const id=d.getAttribute("aria-labelledby");const titulo=(d.getAttribute("aria-label")||(id?document.getElementById(id)?.textContent:"")||d.querySelector("[role=heading],h1,h2,h3")?.textContent||"").trim();return /^(?:(?:selecciona|seleccionar|elige|select) (?:una? |la )?)?(categor[ií]a|category|estado|condici[oó]n|condition|ubicaci[oó]n|location)$/i.test(titulo)&&!d.querySelector('input[type=password],[role=log],[role=feed],iframe');});
   });}catch{return false;}
 }
 async function leer(desde=0){
   const page=browser.page;seguir(page);if(!browser.ready||!page||page.isClosed())return null;
   const identidad={page,tabId:browser.activeId,url:page.url(),generacion};
   if(coincide(cache)&&cache.iniciada>=desde&&now()-cache.fecha<ttlMs)return cache;
   if(coincide(pendiente)){const f=await pendiente.promise;return f&&f.iniciada>=desde?f:null;}
   const p={...identidad,iniciada:now(),promise:null};
   p.promise=(async()=>{
     const seguraAntes=await seguridad(page);
     if(!coincide(identidad))return null;
     const bytes=await browser.screenshot({format:"jpeg",quality:50});
     if(!bytes||!coincide(identidad))return null;
     const seguraDespues=await seguridad(page);
     if(!coincide(identidad))return null;
     const f={...identidad,bytes,iniciada:p.iniciada,fecha:now(),segura:seguraAntes&&seguraDespues};
     cache=f;return f;
   })().catch(()=>null).finally(()=>{if(pendiente===p)pendiente=null;});
   pendiente=p;return p.promise;
 }
 return {leer,coincide};
}
