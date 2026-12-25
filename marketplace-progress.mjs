// Capturas efímeras y de solo lectura, ligadas a una ficha nueva y aislada.
// Nunca usa browser.screenshot/captureFrame, que muestran la pestaña global.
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
   const m={identity:{...identity},owner,page,tabId,accepts,activo:true,frame:null,invalidado:false,timer:null,capturando:false,etapa:null,capturar:null,generacion:0};
   m.perder=()=>{m.invalidado=true;m.frame=null;detener(m);};
   m.navegacion=frame=>{if(!frame||!page.mainFrame||frame===page.mainFrame())m.perder();else m.frame=null;};
   page.on('framenavigated',m.navegacion);page.on('close',m.perder);actual=m;return m;
  },
  retomar(identity,owner,page,tabId,accepts){
   // El segundo tramo (publicar) solo retoma lo registrado en la preparación
   // aislada, jamás crea una identidad nueva a partir de una pestaña existente.
   if(!actual||actual.invalidado||!igual(identity,actual.identity)||actual.owner!==owner||actual.page!==page||actual.tabId!==tabId)return null;
   actual.activo=true;actual.frame=null;actual.accepts=accepts;return actual;
  },
  cerrar(m){if(m&&actual===m){detener(m);m.generacion++;m.activo=false;m.frame=null;m.etapa=null;m.capturar=null;}},
  async captura(m,browser,state,etapa,capturar){
   if(!m||!ETAPAS_MONITOR.has(etapa)||!vigente(m,browser,state,m.accepts))return;
   m.etapa=etapa;m.capturar=capturar;
   const tomar=async()=>{
    if(m.capturando||!m.capturar||!m.etapa||!vigente(m,browser,state,m.accepts))return;
    m.capturando=true;
    const actualEtapa=m.etapa,url=m.page.url(),generacion=m.generacion;let cambiado=false;
    const invalidar=()=>{cambiado=true};
    m.page.on('framenavigated',invalidar);m.page.on('close',invalidar);
    try{
     let timer;
     const bytes=await Promise.race([Promise.resolve().then(m.capturar),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1900)})]).finally(()=>clearTimeout(timer));
     if(!bytes||!Buffer.isBuffer(bytes)||bytes.length<4||bytes.length>240000||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||cambiado||m.page.url()!==url||!vigente(m,browser,state,m.accepts)||!m.capturar||m.generacion!==generacion){if(m.generacion===generacion)m.frame=null;return;}
     // Captura del compositor real; la etapa puede avanzar mientras se dibuja.
     m.frame={etapa:actualEtapa,fecha:Date.now(),jpeg:bytes.toString('base64')};
    }catch{m.frame=null;}
    finally{m.capturando=false;m.page.off('framenavigated',invalidar);m.page.off('close',invalidar);}
   };
   if(!m.timer){m.timer=setInterval(()=>void tomar(),900);m.timer.unref?.();}
   await tomar();
  },
  invalidar(m){if(m&&actual===m){detener(m);m.generacion++;m.frame=null;m.etapa=null;m.capturar=null;}},
  perder(){actual?.perder();},
  comprobar(browser,state){if(actual&&(state.mode!=='agent'||state.activeTaskId||browser.page!==actual.page||browser.activeId!==actual.tabId||actual.page.isClosed()||!actual.accepts(actual.page.url())))actual.perder();},
  leer(identity,owner,browser,state,ocupado){
   const m=actual;
   if(m?.activo&&(state.mode!=='agent'||state.activeTaskId||browser.page!==m.page||browser.activeId!==m.tabId||m.page.isClosed()||!m.accepts(m.page.url())))m.perder();
   if(!ocupado||!m||m.owner!==owner||!igual(identity,m.identity)||!vigente(m,browser,state,m.accepts)||!m.frame||Date.now()-m.frame.fecha>6500)return null;
   return {...m.frame,intentoId:m.identity.intentoId,productoId:m.identity.productoId,jobId:m.identity.jobId};
  },
 };
}
