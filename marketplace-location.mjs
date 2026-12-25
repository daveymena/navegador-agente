/** Lee únicamente filtros visibles de Marketplace en la pestaña activa; nunca inicia ni navega. */
export function esVistaFiltrosMarketplace(value) {
 try {
  const u=new URL(value);
  if(!['https://www.facebook.com','https://facebook.com','https://m.facebook.com'].includes(u.origin)||u.username||u.password)return false;
  // No usar ficha de un vendedor, publicación, perfil, borrador ni detalle de artículo.
  return /^\/marketplace(?:\/(?:\d+|search|category(?:\/[a-z0-9-]+)?))?\/?$/i.test(u.pathname);
 }catch{return false;}
}
export function extraerUbicacionControl(labels) {
 const ciudades=new Set();
 for(const {label,contexto,visible,role} of Array.isArray(labels)?labels:[]){
  if(visible!==true||!['button','combobox'].includes(role)||typeof label!=='string'||label.length>150||typeof contexto!=='string')continue;
  if(/\b(?:anuncio|listing|publicado|listed|perfil|profile|seller|vendedor)\b/i.test(label))continue;
  const t=label.trim().replace(/\s+/g,' ');
  const explicito=/^(?:(?:cambiar|editar|change|edit)\s+)?(?:ubicaci[oó]n|location)\s*[:·-]\s*([^·•]+?)(?:\s*[·•]\s*(?:(?:en un radio de|within a radius of|in a radius of|within)\s+)?\d{1,4}\s*(?:km|mi))?$/i.exec(t);
  const radio=/^([\p{L}\p{M}][\p{L}\p{M}\s.,'-]{1,100})\s*[·•]\s*(?:(?:en un radio de|within a radius of|in a radius of|within)\s+)?\d{1,4}\s*(?:km|mi)$/iu.exec(t);
  // Radio sin etiqueta explícita solo cuando su contenedor inmediato es el filtro.
  if(!/\b(?:filtros|filters|ubicaci[oó]n|location)\b/i.test(contexto))continue;
  const ciudad=(explicito?.[1]||radio?.[1]||'').trim();
  if(ciudad&&/^[\p{L}\p{M}][\p{L}\p{M}\s.,'-]{1,100}$/u.test(ciudad))ciudades.add(ciudad);
 }
 return ciudades.size===1?[...ciudades][0]:null;
}
/** Ejecutado dentro de la página; no cambia DOM, no instala refs ni hace clic. */
export function controlesUbicacionVisibles() {
 if(document.readyState==='loading'||document.visibilityState!=='visible')return [];
 const visible=(e)=>{
  const r=e.getBoundingClientRect();
  if(!(r.width>0&&r.height>0&&r.top<innerHeight&&r.bottom>0&&r.left<innerWidth&&r.right>0))return false;
  for(let p=e;p;p=p.parentElement){const style=getComputedStyle(p);if(p.matches('[aria-hidden="true"],[hidden],[inert]')||style.display==='none'||style.visibility!=='visible'||Number(style.opacity)===0)return false;}
  return true;
 };
 // Un diálogo abierto puede corresponder a una ficha o un cambio de cuenta.
 // No se lee un filtro detrás de él, aunque sus nodos sigan en el DOM.
 if([...document.querySelectorAll('[aria-modal="true"],[role="dialog"],dialog[open]')].some(visible))return [];
 const encima=(el)=>{
  const r=el.getBoundingClientRect();
  const x=Math.max(0,Math.min(innerWidth-1,(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2));
  const y=Math.max(0,Math.min(innerHeight-1,(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2));
  const top=document.elementFromPoint(x,y);
  return !!top&&(top===el||el.contains(top));
 };
 const exacto=/^(?:filtros|filters|ubicaci[oó]n|location)$/i;
 const out=[];
 for(const el of document.querySelectorAll('button,[role="button"],[role="combobox"]')){
  if(!visible(el)||!encima(el))continue;
  const role=el.getAttribute('role')||'button';
  if(!['button','combobox'].includes(role))continue;
  const href=el.tagName==='A'?el.getAttribute('href'):'';
  if(href&&/\/marketplace\/(?:item|profile|you|create)/i.test(href))continue;
  const labels=[el.getAttribute('aria-label')||'',el.innerText||''].map(x=>x.trim()).filter(x=>x.length>0&&x.length<=150);
  if(!labels.some(x=>/(ubicaci[oó]n|location|[·•]\s*(?:(?:en un radio de|within a radius of|in a radius of|within)\s+)?\d{1,4}\s*(?:km|mi))/i.test(x)))continue;
  let contexto='';
  // No usar el texto de una zona grande por el mero hecho de contener "Filtros".
  // Solo una etiqueta de región exacta y corta, o un encabezado inmediato exacto
  // sin otras líneas de contenido/otra ubicación alrededor del control.
  for(let p=el.parentElement,i=0;p&&i<3&&p!==document.body;i++,p=p.parentElement){
   const t=(p.innerText||'').trim();
   if(t.length>180)break;
   const aria=(p.getAttribute('aria-label')||'').trim();
   const lines=t.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
   const cleanLines=lines.filter(x=>!labels.includes(x));
   const sinRuido=lines.length<=4&&cleanLines.every(x=>exacto.test(x));
   if(visible(p)&&sinRuido&&(exacto.test(aria)||cleanLines.some(x=>exacto.test(x)))){contexto=exacto.test(aria)?aria:cleanLines.find(x=>exacto.test(x));break;}
  }
  if(!contexto)continue;
  for(const label of labels)out.push({label,contexto,role,visible:true});
 }
 return out.slice(0,40);
}
export async function leerUbicacionMarketplaceSinArrancar(browser,{timeoutMs=1500}={}) {
 if(!browser?.ready||browser.pending>0)return null;
 const page=browser.page;
 if(!page||page.isClosed()||typeof page.on!=='function'||typeof page.off!=='function')return null;
 const url=page.url();
 if(!esVistaFiltrosMarketplace(url))return null;
 let cambio=false,timer;const invalidar=()=>{cambio=true};
 page.on('framenavigated',invalidar);page.on('close',invalidar);
 try{
  // Si Chromium no responde, liberar el lock sin intentar recuperación ni navegar.
  const datos=await Promise.race([page.evaluate(controlesUbicacionVisibles),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),timeoutMs)})]);
  if(!datos)return null;
  if(cambio||!browser.ready||browser.page!==page||page.isClosed()||page.url()!==url||browser.pending>0)return null;
  return extraerUbicacionControl(datos);
 }catch{return null;}
 finally{clearTimeout(timer);page.off('framenavigated',invalidar);page.off('close',invalidar);}
}

/** Handler compartido con la ruta HTTP real. Las dependencias de estado y lock
 * son del mismo servicio; no acepta ninguna acción aportada por el cliente. */
export async function resolverConsultaUbicacionMarketplace(input,{verificarVentas,tenantId,browser,estado,estaOcupado,bloquear,desbloquear}){
 const grant=verificarVentas(input?.ticket,'marketplace-location');
 if(!grant||grant.command!==undefined||!Number.isSafeInteger(tenantId)||tenantId<1||grant.sub!==tenantId)
   return {status:401,body:{ok:false,error:'Monitor no autorizado.'}};
 if(estaOcupado()||estado.mode!=='agent'||estado.activeTaskId||!browser.ready||browser.pending>0)
   return {status:409,body:{ok:false,estado:'no_verificada'}};
 bloquear();
 try{
  const ubicacion=await leerUbicacionMarketplaceSinArrancar(browser);
  if(!ubicacion||estado.mode!=='agent'||estado.activeTaskId)return {status:200,body:{ok:false,estado:'no_verificada'}};
  return {status:200,body:{ok:true,estado:'observada',tenantId,fuente:'filtro_marketplace_visible',ubicacion}};
 }finally{desbloquear();}
}
