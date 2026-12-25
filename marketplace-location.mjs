/** Lee filtros visibles de la sesión Marketplace; si faltan, usa solo un target temporal de fondo autorizado. Nunca inicia Chrome ni altera otra pestaña. */
export function esVistaFiltrosMarketplace(value) {
 try {
  const u=new URL(value);
  if(!['https://www.facebook.com','https://facebook.com','https://m.facebook.com'].includes(u.origin)||u.username||u.password)return false;
  // No usar ficha de un vendedor, publicación, perfil, borrador ni detalle de artículo.
  return /^\/marketplace(?:\/(?:\d+|search|category(?:\/[a-z0-9-]+)?))?\/?$/i.test(u.pathname);
 }catch{return false;}
}
function clasificarUbicacionControl(labels) {
 const ciudades=new Set();
 for(const {label,contexto,visible,role} of Array.isArray(labels)?labels:[]){
  if(visible!==true||!['button','combobox','link'].includes(role)||typeof label!=='string'||label.length>150||typeof contexto!=='string')continue;
  if(/\b(?:anuncio|listing|publicado|listed|perfil|profile|seller|vendedor)\b/i.test(label))continue;
  const t=label.trim().replace(/\s+/g,' ');
  const explicito=/^(?:(?:cambiar|editar|change|edit)\s+)?(?:ubicaci[oó]n|location)\s*[:·-]\s*([^·•]+?)(?:\s*[·•]\s*(?:(?:en un radio de|within a radius of|in a radius of|within)\s+)?\d{1,4}\s*(?:km|mi))?$/i.exec(t);
  const radio=/^([\p{L}\p{M}][\p{L}\p{M}\s.,'-]{1,100})\s*[·•]\s*(?:(?:en un radio de|within a radius of|in a radius of|within)\s+)?\d{1,4}\s*(?:km|mi)$/iu.exec(t);
  // Radio sin etiqueta explícita solo cuando su contenedor inmediato es el filtro.
  if(!/\b(?:filtros|filters|ubicaci[oó]n|location)\b/i.test(contexto))continue;
  const ciudad=(explicito?.[1]||radio?.[1]||'').trim();
  if(ciudad&&/^[\p{L}\p{M}][\p{L}\p{M}\s.,'-]{1,100}$/u.test(ciudad))ciudades.add(ciudad);
 }
 return {ubicacion:ciudades.size===1?[...ciudades][0]:null,razon:ciudades.size>1?'ambiguo':ciudades.size===1?'observada':'sin_ciudad'};
}
export function extraerUbicacionControl(labels) { return clasificarUbicacionControl(labels).ubicacion; }
/** Ejecutado dentro de la página; no cambia DOM, no instala refs ni hace clic. */
export function controlesUbicacionVisibles(conDiagnostico=false) {
 const out=[];
 const counts={candidatos:0,visibles:0,contextualizados:0,enlacesExcluidos:0};
 const resultado=(razon)=>conDiagnostico?{controles:out,razon,counts}:out;
 if(document.readyState==='loading'||(document.visibilityState!=='visible'&&conDiagnostico?.pestanaFondo!==true))return resultado('documento_no_visible');
 const visible=(e)=>{
  const r=e.getBoundingClientRect();
  if(!(r.width>0&&r.height>0&&r.top<innerHeight&&r.bottom>0&&r.left<innerWidth&&r.right>0))return false;
  for(let p=e;p;p=p.parentElement){const style=getComputedStyle(p);if(p.matches('[aria-hidden="true"],[hidden],[inert]')||style.display==='none'||style.visibility!=='visible'||Number(style.opacity)===0)return false;}
  return true;
 };
 if([...document.querySelectorAll('[aria-modal="true"],[role="dialog"],dialog[open]')].some(visible))return resultado('modal_visible');
 const encima=(el)=>{
  const r=el.getBoundingClientRect();
  const x=Math.max(0,Math.min(innerWidth-1,(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2));
  const y=Math.max(0,Math.min(innerHeight-1,(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2));
  const top=document.elementFromPoint(x,y);
  return !!top&&(top===el||el.contains(top));
 };
 const exacto=/^(?:filtros|filters|ubicaci[oó]n|location)$/i;
 const exactoUbicacion=/^(?:ubicaci[oó]n|location)$/i;
 const controlSelector='button,[role="button"],[role="combobox"],a[href],[role="link"]';
 const articuloSelector='article,[role="article"],[role="feed"]';
 const compactar=(x)=>x.trim().replace(/\s+/g,' ');
 // Un enlace puede actuar como control del filtro. Solo se admite un destino
 // vacío, fragmento o ruta explícita de filtro/ubicación del propio Marketplace.
 // Nunca se sigue la URL. No exportar href, títulos de anuncios ni DOM.
 const enlaceSeguro=(node)=>{
  const href=node.getAttribute('href');
  if(!href||href==='#'||/^#[a-z0-9_-]+$/i.test(href))return true;
  try {
   const url=new URL(href,'https://www.facebook.com/marketplace/');
   return ['https://www.facebook.com','https://facebook.com','https://m.facebook.com'].includes(url.origin)&&!url.username&&!url.password&&
    /^\/marketplace(?:\/location)?\/?$/i.test(url.pathname)&&!url.search;
  }catch{return false;}
 };
 const exactVisibleHeading=(node)=>{
  if(!node||!visible(node)||node.matches(controlSelector)||node.querySelector(controlSelector))return false;
  // Leer solo el candidato inmediato, nunca el sidebar entero ni textos de anuncios.
  if((node.textContent||'').length>70)return false;
  return exactoUbicacion.test(compactar(node.innerText||''));
 };
 const contextualizar=(el,labels,ownLines)=>{
  let hijo=el;
  for(let p=el.parentElement,i=0;p&&i<6&&p!==document.body;i++,hijo=p,p=p.parentElement){
   if(!visible(p)||p.matches(articuloSelector))break;
   const aria=compactar(p.getAttribute('aria-label')||'');
   // Caso anterior: región pequeña y etiqueta/encabezado exacto.
   if((p.textContent||'').length<=240){
    const lines=(p.innerText||'').split(/\r?\n/).map(compactar).filter(Boolean);
    const cleanLines=lines.filter(x=>!labels.includes(x)&&!ownLines.includes(x));
    const sinRuido=lines.length<=5&&cleanLines.every(x=>exacto.test(x));
    // Los encabezados de un filtro no pueden estar ocultos o ser texto de un control.
    const heading=[...p.children].some(n=>n!==hijo&&visible(n)&&exacto.test(compactar(n.innerText||''))&&!n.matches(controlSelector)&&!n.querySelector(controlSelector));
    if(sinRuido&&(exacto.test(aria)||heading))return exacto.test(aria)?aria:'Ubicación';
   }
   // Facebook puede poner el título de Ubicación en un hermano y el control en
   // varios wrappers dentro de un sidebar largo. Solo aceptar el hermano
   // visible ANTERIOR inmediato, exacto y sin controles; no escanear otros
   // encabezados del sidebar. Wrappers intermedios deben contener únicamente
   // nuestra rama de control (sin texto ajeno ni otros controles visibles).
   if(exactVisibleHeading(hijo.previousElementSibling)){
    const next=hijo.nextElementSibling;
    // Dos controles de radio bajo un único encabezado son ambiguos; no elegir
    // el primero por orden DOM. El extractor no necesita leer su texto entero.
    const otroControl=next&&visible(next)&&[...(next.matches(controlSelector)?[next]:[]),...next.querySelectorAll(controlSelector)].some(n=>visible(n)&&((n.textContent||'').length<=240)&&/[·•]\s*(?:en un radio de\s+|within(?: a radius of)?\s+|in a radius of\s+)?\d{1,4}\s*(?:km|mi)/i.test(compactar(n.innerText||'')));
    if(!otroControl)return 'Ubicación';
    return '';
   }
   const otros=[...p.children].filter(n=>n!==hijo&&visible(n));
   if(otros.some(n=>(n.textContent||'').trim()||n.matches(controlSelector)||n.querySelector(controlSelector)))break;
   if([...p.childNodes].some(n=>n.nodeType===Node.TEXT_NODE&&compactar(n.textContent||'')))break;
  }
  return '';
 };
 for(const el of document.querySelectorAll(controlSelector)){
  if(el.closest(articuloSelector))continue;
  const role=el.getAttribute('role')||(el.tagName==='A'?'link':'button');
  if(!['button','combobox','link'].includes(role))continue;
  const visibleText=(el.textContent||'').length<=240?el.innerText||'':'';
  const ownLines=visibleText.split(/\r?\n/).map(compactar).filter(Boolean);
  const labels=[el.getAttribute('aria-label')||'',visibleText].map(compactar).filter(x=>x.length>0&&x.length<=150);
  if(!labels.some(x=>/(ubicaci[oó]n|location|[·•]\s*(?:(?:en un radio de|within a radius of|in a radius of|within)\s+)?\d{1,4}\s*(?:km|mi))/i.test(x)))continue;
  counts.candidatos++;
  if(!visible(el)||!encima(el))continue;
  counts.visibles++;
  const link=el.closest('a[href],[role="link"]');
  if(link&&!enlaceSeguro(link)){counts.enlacesExcluidos++;continue;}
  const contexto=contextualizar(el,labels,ownLines);
  if(!contexto)continue;
  counts.contextualizados++;
  for(const label of labels)out.push({label,contexto,role,visible:true});
 }
 // No truncar una ambigüedad potencial: demasiados candidatos es fallo cerrado.
 if(out.length>40){out.length=0;return resultado('demasiados_controles');}
 return resultado(out.length?'controles':counts.contextualizados?'sin_ciudad':counts.visibles?'sin_contexto':counts.candidatos?'control_no_visible':'sin_control');
}
export async function leerUbicacionMarketplaceSinArrancar(browser,{timeoutMs=1500,conDiagnostico=false,permitirLecturaIndependiente=false,timeoutLecturaIndependienteMs=4000}={}) {
 const salida=(ubicacion,razon,counts)=>conDiagnostico?{ubicacion,diagnostico:{razon,...(counts?{counts}: {})}}:ubicacion;
 if(!browser?.ready||browser.pending>0)return salida(null,'monitor_no_disponible');
 const activa=browser.page;
 // No focus, navigation, start or fallback to another arbitrary social page.
 // An existing, unique Marketplace filter tab is authoritative when another network is active.
 const elegir=()=>{
  if(activa&&!activa.isClosed()&&esVistaFiltrosMarketplace(activa.url()))return activa;
  const candidatas=browser.context?.pages?.().filter(p=>!p.isClosed()&&esVistaFiltrosMarketplace(p.url()))||[];
  return candidatas.length===1?candidatas[0]:null;
 };
 const page=elegir();
 if(!page&&activa&&!activa.isClosed()){
  const candidatas=browser.context?.pages?.().filter(p=>!p.isClosed()&&esVistaFiltrosMarketplace(p.url()))||[];
  if(candidatas.length===0&&permitirLecturaIndependiente&&typeof browser.withMarketplaceLocationPage==='function'){
   const resultado=await browser.withMarketplaceLocationPage(async(p,alive,deadlineAt)=>{
    if(!esVistaFiltrosMarketplace(p.url())||!alive())return salida(null,'ruta_no_apta');
    // Consent firmado para la misma cuenta, no cambia pestaña activa. Espera
    // breve al DOM React, sin clics ni inferencias por URL/perfil/ubicación GPS.
    const fin=Math.min(Date.now()+timeoutLecturaIndependienteMs,deadlineAt??Infinity);
    if(Date.now()>=fin)return salida(null,'timeout');
    const urlInicial=p.url();let cambio=false;
    // La evidencia leída viene del DOM principal; un iframe publicitario
    // o benigno que se carga tarde NO cambia esa página ni su identidad.
    // El main frame y el cierre invalidan SIEMPRE, incluso misma URL.
    const invalidarFrame=frame=>{if(frame===p.mainFrame())cambio=true;};
    const invalidar=()=>{cambio=true;};
    p.on('framenavigated',invalidarFrame);p.on('close',invalidar);
    let datos;try{
    do{
     if(cambio||!alive()||p.isClosed()||p.url()!==urlInicial)return salida(null,'navegacion_o_control_cambio');
     const restante=Math.max(1,fin-Date.now());let reloj;
     try{datos=await Promise.race([p.evaluate(controlesUbicacionVisibles,{pestanaFondo:true}),new Promise(resolve=>{reloj=setTimeout(()=>resolve(null),restante)})]);}finally{clearTimeout(reloj);}
     if(!datos)return salida(null,'timeout');
     const resultado=clasificarUbicacionControl(Array.isArray(datos)?datos:datos.controles);
     if(cambio||!alive()||p.isClosed()||p.url()!==urlInicial)return salida(null,'navegacion_o_control_cambio');
     if(resultado.ubicacion||resultado.razon==='ambiguo')return salida(resultado.ubicacion,resultado.razon);
     if(['modal_visible','demasiados_controles'].includes(datos.razon))return salida(null,datos.razon);
     if(Date.now()<fin)await new Promise(r=>setTimeout(r,Math.min(200,Math.max(0,fin-Date.now()))));
    }while(Date.now()<fin);
    return salida(null,'sin_control');
    }finally{p.off('framenavigated',invalidarFrame);p.off('close',invalidar);}
   },{deadlineAt:Date.now()+6500});
   return resultado??salida(null,'lectura_independiente_no_disponible');
  }
  return salida(null,'ruta_no_apta');
 }
 if(!page||page.isClosed()||typeof page.on!=='function'||typeof page.off!=='function')return salida(null,'pestana_no_disponible');
 const url=page.url();
 if(!esVistaFiltrosMarketplace(url))return salida(null,'ruta_no_apta');
 let cambio=false,timer;const invalidar=()=>{cambio=true};
 page.on('framenavigated',invalidar);page.on('close',invalidar);
 try{
  // Si Chromium no responde, liberar el lock sin intentar recuperación ni navegar.
  const datos=await Promise.race([page.evaluate(controlesUbicacionVisibles,page===activa?true:{pestanaFondo:true}),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),timeoutMs)})]);
  if(!datos)return salida(null,'timeout');
  if(cambio||!browser.ready||browser.page!==activa||elegir()!==page||page.isClosed()||page.url()!==url||browser.pending>0)return salida(null,'navegacion_o_control_cambio');
  const resultado=clasificarUbicacionControl(Array.isArray(datos)?datos:datos.controles);
  const razones=['documento_no_visible','modal_visible','demasiados_controles','sin_ciudad','sin_contexto','control_no_visible','sin_control'];
  const razon=resultado.ubicacion||resultado.razon==='ambiguo'?resultado.razon:razones.includes(datos.razon)?datos.razon:resultado.razon;
  const counts=Object.fromEntries(['candidatos','visibles','contextualizados','enlacesExcluidos'].map(key=>[key,Math.min(10000,Math.max(0,Number.isSafeInteger(datos.counts?.[key])?datos.counts[key]:0))]));
  return salida(resultado.ubicacion,razon,counts);
 }catch{return salida(null,'error_lectura');}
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
  const {ubicacion,diagnostico}=await leerUbicacionMarketplaceSinArrancar(browser,{conDiagnostico:true,permitirLecturaIndependiente:true});
  if(estado.mode!=='agent'||estado.activeTaskId)return {status:200,body:{ok:false,estado:'no_verificada',diagnostico:{razon:'navegacion_o_control_cambio'}}};
  if(!ubicacion)return {status:200,body:{ok:false,estado:'no_verificada',diagnostico}};
  return {status:200,body:{ok:true,estado:'observada',tenantId,fuente:'filtro_marketplace_visible',ubicacion}};
 }finally{desbloquear();}
}
