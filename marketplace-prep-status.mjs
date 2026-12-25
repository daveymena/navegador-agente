import {identidadMonitorValida,ETAPAS_MONITOR} from './marketplace-progress.mjs';
// Volátil y de vida limitada: nunca es un recibo de publicación. Tras reinicio
// o vencimiento el estado es desconocido y la aplicación no repite el POST.
export function crearRegistroPreparacion({now=Date.now,ttl=30*60_000,max=128}={}){
 const registros=new Map();
 const key=(owner,identity)=>owner+':'+identity.jobId;
 const valido=(owner,identity,digest)=>Number.isSafeInteger(owner)&&owner>0&&identidadMonitorValida(identity)&&/^[a-f0-9]{64}$/.test(digest||'');
 const misma=(r,identity,digest)=>r.digest===digest&&['jobId','leaseOwner','intentoId','productoId'].every(k=>r.identity[k]===identity[k]);
 const limpiar=()=>{for(const [k,r] of registros)if(r.expires<=now())registros.delete(k);};
 return {
  iniciar(owner,identity,digest,draft,count){
   limpiar();if(!valido(owner,identity,digest)||registros.has(key(owner,identity))||registros.size>=max)return null;
   const r={owner,identity:{...identity},digest,draft,count,estado:'en_curso',etapa:'inicio',desde:now(),expires:now()+ttl,tabId:null,page:null};
   registros.set(key(owner,identity),r);return r;
  },
  etapa(r,etapa){if(r?.estado==='en_curso'&&['inicio','navegador','pestana','abrir_formulario',...ETAPAS_MONITOR].includes(etapa))r.etapa=etapa;},
  vincular(r,page,tabId){if(r?.estado==='en_curso'&&/^tab-[1-9][0-9]*$/.test(tabId)){r.page=page;r.tabId=tabId;}},
  terminar(r,estado){if(r?.estado==='en_curso'){r.estado=estado==='preparada'&&r.tabId&&r.page?'preparada':'detenida';r.expires=now()+ttl;}},
  leer(owner,identity,digest){limpiar();if(!valido(owner,identity,digest))return null;const r=registros.get(key(owner,identity));return r&&misma(r,identity,digest)?r:null;},
 };
}
