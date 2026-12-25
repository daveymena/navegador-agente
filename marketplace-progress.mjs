// Vinculación efímera del monitor de Atlas con una ficha aislada.
// No captura por su cuenta: el lector solicita la fuente compartida del panel.
export const ETAPAS_MONITOR=new Set(['formulario','titulo','precio','categoria','estado','descripcion','fotos','revision','ubicacion','publicar']);
export function identidadMonitorValida(x) {
 return !!x&&Number.isSafeInteger(x.intentoId)&&x.intentoId>0&&Number.isSafeInteger(x.productoId)&&x.productoId>0&&
 /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x.jobId||'')&&
 /^[\w.:-]{1,150}$/.test(x.leaseOwner||'');
}
const igual=(a,b)=>identidadMonitorValida(a)&&identidadMonitorValida(b)&&['intentoId','productoId','jobId','leaseOwner'].every(k=>a[k]===b[k]);
export function crearMonitorFicha() {
 let actual=null;
 const detener=m=>{if(m?.timer)clearInterval(m.timer);if(m)m.timer=null;};
 const vigente=(m,browser,state,accepts)=>!!m&&actual===m&&!m.invalidado&&m.activo&&state.mode==='agent'&&!state.activeTaskId&&browser.ready&&browser.page===m.page&&browser.activeId===m.tabId&&!m.page.isClosed()&&accepts(m.page.url());
 return {
  iniciar(identity,owner,page,tabId,accepts){
   if(!identidadMonitorValida(identity)||!Number.isSafeInteger(owner)||owner<1||!/^tab-[1-9][0-9]*$/.test(tabId||''))return null;
   if(actual){detener(actual);actual.page.off('framenavigated',actual.navegacion);actual.page.off('close',actual.perder);}
   const m={identity:{...identity},owner,page,tabId,accepts,activo:true,frame:null,invalidado:false,timer:null,capturando:false,etapa:null,capturar:null,generacion:0,desde:Date.now(),motivo:"esperando_etapa"};
   m.perder=()=>{m.invalidado=true;m.frame=null;detener(m);};
   m.navegacion=frame=>{if(!frame||!page.mainFrame||frame===page.mainFrame())m.perder();else {m.generacion++;m.frame=null;}};
   page.on('framenavigated',m.navegacion);page.on('close',m.perder);actual=m;return m;
  },
  retomar(identity,owner,page,tabId,accepts){
   // El segundo tramo (publicar) solo retoma lo registrado en la preparación
   // aislada, jamás crea una identidad nueva a partir de una pestaña existente.
   if(!actual||actual.invalidado||!igual(identity,actual.identity)||actual.owner!==owner||actual.page!==page||actual.tabId!==tabId)return null;
   actual.activo=true;actual.frame=null;actual.accepts=accepts;return actual;
  },
  cerrar(m){if(m&&actual===m){detener(m);m.generacion++;m.activo=false;m.frame=null;m.etapa=null;m.capturar=null;}},
  // Registrar etapa no bloquea el flujo ni inicia un temporizador de capturas.
  captura(m,browser,state,etapa,capturar){
   if(!m||!ETAPAS_MONITOR.has(etapa)||!vigente(m,browser,state,m.accepts))return;
   m.etapa=etapa;m.capturar=capturar;m.motivo="esperando_pantalla";
  },
  invalidar(m){if(m&&actual===m){detener(m);m.generacion++;m.frame=null;m.etapa=null;m.capturar=null;}},
  perder(){actual?.perder();},
  comprobar(browser,state){if(actual&&(state.mode!=='agent'||state.activeTaskId||browser.page!==actual.page||browser.activeId!==actual.tabId||actual.page.isClosed()||!actual.accepts(actual.page.url())))actual.perder();},
  async leer(identity,owner,browser,state,ocupado){
   const m=actual;
   if(!m||m.owner!==owner||!igual(identity,m.identity))return {frame:null,diagnostico:"sin_vinculo"};
   if(m.activo&&(state.mode!=="agent"||state.activeTaskId||browser.page!==m.page||browser.activeId!==m.tabId||m.page.isClosed()||!m.accepts(m.page.url())))m.perder();
   if(!ocupado||!vigente(m,browser,state,m.accepts))return {frame:null,diagnostico:"vinculo_no_activo"};
   if(!m.capturar||!m.etapa)return {frame:null,diagnostico:"esperando_etapa"};
   const etapa=m.etapa,generacion=m.generacion,url=m.page.url();
   try{
     const lectura=await m.capturar(m.desde);
     if(m.generacion!==generacion||!vigente(m,browser,state,m.accepts)||m.page.url()!==url)return {frame:null,diagnostico:"vinculo_cambio"};
     const bytes=lectura?.bytes;
     if(!bytes)return {frame:null,diagnostico:"pantalla_no_disponible"};
     if(lectura.segura!==true)return {frame:null,diagnostico:"pantalla_no_apta"};
     if(!Buffer.isBuffer(bytes)||bytes.length<4||bytes.length>240000||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)return {frame:null,diagnostico:"formato_o_tamano"};
     if(!Number.isSafeInteger(lectura.fecha)||lectura.fecha<m.desde||Date.now()-lectura.fecha>6500)return {frame:null,diagnostico:"pantalla_no_reciente"};
     return {frame:{etapa,fecha:lectura.fecha,jpeg:bytes.toString("base64"),intentoId:m.identity.intentoId,productoId:m.identity.productoId,jobId:m.identity.jobId},diagnostico:"pantalla_vinculada"};
   }catch{return {frame:null,diagnostico:"pantalla_no_disponible"}}
  },
 };
}
