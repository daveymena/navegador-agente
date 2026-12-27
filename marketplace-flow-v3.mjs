import {createHash} from 'node:crypto';

// El motor decide siempre desde una evidencia vinculada al adjunto real.
// La foto del catálogo y la miniatura son objetos distintos: Facebook puede
// recomprimir el archivo entero conservando la resolución y el contenido.
const hash=b=>createHash('sha256').update(b).digest('hex');
const esSha=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const dim=(v)=>Number.isSafeInteger(v?.w)&&Number.isSafeInteger(v?.h)&&v.w>0&&v.h>0&&v.w*v.h<=25_000_000;
const mismasDim=(a,b)=>dim(a)&&dim(b)&&a.w===b.w&&a.h===b.h;
export async function identificarAdjuntoV3({referencias,indice,muestra,remoto,comparar,identidadLocal}){
  const ref=referencias[indice];
  if(!ref||!muestra)return {ok:false,reason:'sin_evidencia'};
  const visual=!!comparar(ref,muestra);
  const otras=referencias.flatMap((v,j)=>j!==indice&&(comparar(v,muestra)||comparar(v,ref))?[j]:[]);
  const motivo=visual?'sin_evidencia':otras.length?'galeria_cambio':'galeria';
  // No cambiamos la prueba ya válida de una fila visual inequívoca.
  if(visual&&!otras.length)return {ok:true,metodo:'visual_unico'};
  const original=ref.archivo?.buffer;
  if(!Buffer.isBuffer(original)||original.length<1||original.length>12*1024*1024)return {ok:false,reason:motivo};
  const sha=hash(original);
  if(referencias.some((v,j)=>j!==indice&&(!Buffer.isBuffer(v.archivo?.buffer)||hash(v.archivo.buffer)===sha)))return {ok:false,reason:motivo};
  if(!remoto){
    return await identidadLocal(original)?{ok:true,metodo:'archivo_exacto',sha}:{ok:false,reason:motivo};
  }
  // Cuerpo HTTPS íntegro, observado después de la carga, ya validado por el
  // rastreador y ligado al IMG y a su control de eliminar. Nunca un contador,
  // captura o URL sin cuerpo. La prueba densa viene del decodificador real.
  if(muestra.shaOriginal!==sha||!esSha(muestra.pruebaRespuesta)||muestra.coincide!==true)return {ok:false,reason:motivo};
  if(muestra.pruebaRespuesta===sha)return {ok:true,metodo:'archivo_exacto',sha};
  if(!visual||!mismasDim(muestra,ref)||!otras.length)return {ok:false,reason:motivo};
  // Diferenciar variantes del MISMO diseño con resolución distinta. Si hay
  // otra referencia con las mismas dimensiones, o cambios que exceden el
  // margen de recompresión observado en el cuerpo completo, no adivinar.
  if(otras.some(j=>!dim(referencias[j])||mismasDim(referencias[j],ref)))return {ok:false,reason:'sin_evidencia'};
  const m=muestra.metricasDensas;
  if(!m||!Number.isFinite(m.mae)||!Number.isFinite(m.maxBloque)||m.mae>3||m.maxBloque>6||m.mae<0||m.maxBloque<0)return {ok:false,reason:'sin_evidencia'};
  return {ok:true,metodo:'cuerpo_recomprimido_resolucion_unica',sha,w:ref.w,h:ref.h};
}

// Ejecutor lineal de la nueva automatización. Las operaciones son los
// adaptadores del formulario real; el motor nunca salta pasos ni reintenta
// una escritura fallida. La excepción se adjudica a la etapa exacta.
export async function ejecutarEtapasMarketplace({etapas,alive,monitor,onStage=()=>{}}){
  const recorridas=[];
  for(const [fase,accion] of etapas){
    onStage(fase);
    if(!alive())return {ok:false,fase,motivo:'control',recorridas};
    try {await monitor?.(fase)}catch{}
    if(!alive())return {ok:false,fase,motivo:'control',recorridas};
    try {
      if(!await accion())return {ok:false,fase,motivo:'verificacion',recorridas};
    }catch{return {ok:false,fase,motivo:'operacion',recorridas}}
    if(!alive())return {ok:false,fase,motivo:'control',recorridas};
    recorridas.push(fase);
  }
  return {ok:true,recorridas};
}

// Segunda parte del motor: el formulario ya debe estar firmado. Elegir la
// transición por el botón inequívoco observado, no por coordenadas; nunca
// reintentar publicar y nunca confundir Siguiente con confirmación final.
export async function ejecutarTransicionMarketplace({alive,observarPublicar,observarSiguiente,verificarCiudad,alSiguiente,alPublicar,fallo,maxPasos=4}){
  for(let paso=0;paso<maxPasos;paso++){
    if(!alive())return {ok:false,resultado:fallo('siguiente','Se pausó el control antes de publicar. No pulsé Publicar.')};
    const pub=await observarPublicar();
    if(pub.count>1)return {ok:false,resultado:fallo('publicar','Hay más de un botón Publicar visible. No pulsé ninguno.')};
    if(pub.count===1){
      if(!pub.enabled)return {ok:false,resultado:fallo('publicar_desactivado','El botón Publicar está deshabilitado: Facebook pide completar algo. No lo pulsé.')};
      if(!await verificarCiudad(paso)||!alive())return {ok:false,resultado:fallo('ubicacion')};
      // El adaptador reserva su aprobación de forma duradera ANTES del clic.
      // Sea cual sea su respuesta (incluso un error), no se vuelve a llamar.
      return await alPublicar(pub,paso);
    }
    const next=await observarSiguiente();
    if(next.count!==1)return {ok:false,resultado:fallo('siguiente_botones','No encontré un único botón Siguiente ni Publicar. No pulsé nada más.')};
    if(!next.enabled)return {ok:false,resultado:fallo('siguiente_botones','Siguiente está deshabilitado: falta completar algo en la ficha. No lo pulsé.')};
    if(!await verificarCiudad(paso)||!alive())return {ok:false,resultado:fallo('ubicacion')};
    await alSiguiente(next,paso);
  }
  return {ok:false,resultado:fallo('publicar_botones','Después de Siguiente no apareció el botón Publicar. No publiqué.')};
}
