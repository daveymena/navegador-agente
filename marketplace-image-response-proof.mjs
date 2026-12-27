import {createHash} from 'node:crypto';

/** Sólo referencias a las solicitudes de imágenes realmente observadas por
 * el documento principal DESPUÉS de iniciar la preparación. No lee cuerpos
 * ajenos ni ejecuta solicitudes. Duplicidad, navegación o TTL invalidan. */
export function iniciarRastreoAdjuntos(page) {
  const main=page.mainFrame(), entradas=new Map();
  let activo=true,timer,contador=0,cuerpos=0,bytes=0;
  const cerrar=()=>{if(!activo)return;activo=false;clearTimeout(timer);page.off('request',alSolicitar);page.off('response',alResponder);page.off('requestfailed',alFallar);page.off('framenavigated',alNavegar);page.off('close',cerrar);for(const e of entradas.values()){void e.elemento?.dispose().catch(()=>{});delete e.cuerpoCrop;}entradas.clear();cuerpos=bytes=0;};
  const alSolicitar=r=>{
    try{
      if(!activo||r.resourceType()!=='image'||r.frame()!==main||!/^https:\/\//i.test(r.url()))return;
      if(++contador>150){cerrar();return;}
      const u=r.url(),prev=entradas.get(u);
      if(prev){prev.ambigua=true;return;}
      entradas.set(u,{request:r,response:null,ambigua:!!r.redirectedFrom()});
    }catch{/* Solicitud sin frame verificable: no es evidencia. */}
  };
  const alResponder=r=>{try{const e=entradas.get(r.url());if(e&&e.request===r.request()&&!e.ambigua){if(e.response)e.ambigua=true;else e.response=r;}}catch{}};
  const alFallar=r=>{try{const e=entradas.get(r.url());if(e?.request===r)e.ambigua=true;}catch{}};
  const alNavegar=f=>{if(f===main)cerrar();};
  page.on('request',alSolicitar);page.on('response',alResponder);page.on('requestfailed',alFallar);page.on('framenavigated',alNavegar);page.on('close',cerrar);
  timer=setTimeout(cerrar,300_000); timer.unref?.();
  const guardarCuerpo=(e,body,mime)=>{
    if(!activo||e.ambigua||!e.response||![...entradas.values()].includes(e)||e.cuerpoCrop||
       !Buffer.isBuffer(body)||body.length<1||body.length>12*1024*1024||
       cuerpos>=8||bytes+body.length>96*1024*1024)return false;
    e.cuerpoCrop={body,mime};cuerpos++;bytes+=body.length;return true;
  };
  return {cerrar,guardarCuerpo,requiereCrop:src=>activo&&entradas.get(src)?.requiereCrop===true,obtener:src=>{const e=activo?entradas.get(src):null;return e&&!e.ambigua&&e.response?e:null;},diagnostico:src=>{if(!activo)return 'rastreo_cerrado';const e=entradas.get(src);return !e||!e.response&&!e.ambigua?'sin_respuesta_observada':e.ambigua?'solicitudes_ambiguas':e.diagnostico||'respuesta_observada';}};
}
async function conLimite(promise,ms=2000) {
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('respuesta_no_disponible')),ms);})]);}
  finally{clearTimeout(timer);}
}

/** Segunda prueba independiente: la miniatura visible debe coincidir con
 * el render del cuerpo íntegro ya observado cuando el hit de puntero es
 * delegado a un wrapper o capa hermana estrictamente neutra. No modifica el DOM ni solicita imágenes. */
async function comprobarRecorteVisible(page,cuerpo,mime,dom,metricas=false){
  if(!cuerpo||!mime||!dom.captura)return 'dom_crop_cuerpo';
  let png;
  try{png=await page.screenshot({type:'png',clip:dom.captura,scale:'css',timeout:2000});}
  catch{return 'dom_crop_captura';}
  try{
    return await conLimite(page.evaluate(async ({captura,fuente,mime,dom,metricas})=>{
      const decodificar=(data,type)=>createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type}));
      const real=await decodificar(captura,'image/png'),original=await decodificar(fuente,mime);
      try{
        const w=real.width,h=real.height;
        if(w<32||h<32||Math.abs(w-dom.captura.width)>2||Math.abs(h-dom.captura.height)>2)return 'dom_crop_geometria';
        const render=document.createElement('canvas');render.width=w;render.height=h;
        const r=render.getContext('2d');if(!r)return 'dom_crop_captura';
        r.fillStyle='#fff';r.fillRect(0,0,w,h);
        if(dom.fit==='fill')r.drawImage(original,0,0,w,h);
        else {
          const zoom=dom.fit==='cover'?Math.max(w/original.width,h/original.height):Math.min(w/original.width,h/original.height);
          const ww=original.width*zoom,hh=original.height*zoom;
          r.drawImage(original,(w-ww)/2,(h-hh)/2,ww,hh);
        }
        const lado=48,canvas=document.createElement('canvas');canvas.width=canvas.height=lado;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)return 'dom_crop_captura';
        const take=img=>{ctx.fillStyle='#fff';ctx.fillRect(0,0,lado,lado);ctx.drawImage(img,0,0,lado,lado);return ctx.getImageData(0,0,lado,lado).data;};
        const a=take(real),b=take(render),control=dom.controlRelativo;
        let puntos=0,suma=0,malos=0;
        const bloques=Array.from({length:36},()=>[0,0]);
        for(let y=0;y<lado;y++)for(let x=0;x<lado;x++){
          const fx=(x+.5)/lado,fy=(y+.5)/lado;
          // Sólo el botón X y esquinas cuyo adorno se comprobó en el DOM.
          if(control&&fx>=control.left-2/w&&fx<=control.right+2/w&&fy>=control.top-2/h&&fy<=control.bottom+2/h)continue;
          if(dom.redondeado&&(fx<.18||fx>.82)&&(fy<.18||fy>.82))continue;
          const i=(y*lado+x)*4,d=(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]))/3;
          const bloque=bloques[Math.floor(y/8)*6+Math.floor(x/8)];
          puntos++;suma+=d;if(d>24)malos++;bloque[0]++;bloque[1]+=d;
        }
        // A diferencia de una coincidencia promedio, un bloque local
        // discrepante o una fracción de píxeles falsa impiden la prueba.
        const maxBloque=Math.max(0,...bloques.filter(([n])=>n>=8).map(([n,d])=>d/n));
        const codigo=puntos<lado*lado*.75?'dom_crop_insuficiente':suma/puntos>9||malos/puntos>.08||maxBloque>20?'dom_crop_diferente':'dom_crop_verificado';
        return metricas?{codigo,coberturaPct:Math.round(10000*puntos/(lado*lado))/100,mae:Math.round(100*suma/Math.max(1,puntos))/100,malosPct:Math.round(10000*malos/Math.max(1,puntos))/100,maxBloque:Math.round(100*maxBloque)/100}:codigo;
      }finally{real.close();original.close();}
    },{captura:png.toString('base64'),fuente:cuerpo.toString('base64'),mime,dom,metricas}));
  }catch{return 'dom_crop_captura';}
}

/** Lee exclusivamente el cuerpo HTTPS que la misma página YA recibió para
 * el IMG de un adjunto semántico exacto. No fetch, cookies ni CORS bypass.
 * La imagen se decodifica completa; un crop de servidor o respuesta
 * ambigua no certifica los píxeles que la miniatura no muestra. */
export async function muestraAdjuntoRemotoCompleto(page,adjunto,esperada,rastreo,leerGaleria) {
  if(!rastreo||!/^https:\/\//i.test(adjunto.src)||!Number.isSafeInteger(adjunto.control)||!Buffer.isBuffer(esperada?.archivo?.buffer))return null;
  const registro=rastreo.obtener(adjunto.src);if(!registro)return null;
  const selector='img[src],img[srcset],[style*="background"],[role="img"]';
  const vinculo=async()=>{
    const g=await leerGaleria(page),a=g.adjuntos?.filter(x=>x?.src===adjunto.src);
    if(!g.rows||a?.length!==1||a[0].index!==adjunto.index||a[0].control!==adjunto.control||rastreo.obtener(adjunto.src)!==registro)return false;
    return !registro.elemento||await registro.elemento.evaluate((el,{selector,adjunto})=>el.isConnected&&document.querySelectorAll(selector)[adjunto.index]===el&&el.currentSrc===adjunto.src,{selector,adjunto});
  };
  // El adjunto debe existir inequívocamente, cargado y visible en la fila
  // semántica. Su opacidad parcial, el recorte CSS, capas decorativas y una
  // captura no demuestran identidad del archivo; no son requisitos de envío.
  // No se admite una imagen totalmente oculta, ausente o de otra fuente.
  const inspeccionar=()=>page.evaluate(({adjunto,selector,ratio})=>{
    const fallo=reason=>({reason});
    const el=document.querySelectorAll(selector)[adjunto.index];
    if(!(el instanceof HTMLImageElement)||!el.complete||!el.naturalWidth||!el.naturalHeight||el.currentSrc!==adjunto.src)return fallo('dom_fuente');
    const r=el.getBoundingClientRect();
    if(r.width<24||r.height<24||r.width>1024||r.height>1024)return fallo('dom_geometria');
    for(let a=el;a;a=a.parentElement){const c=getComputedStyle(a);if(c.visibility!=='visible'||c.display==='none'||c.contentVisibility==='hidden'||Number(c.opacity)===0)return fallo('dom_oculto');}
    if(typeof el.checkVisibility==='function'&&!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true}))return fallo('dom_oculto');
    if(Math.abs(Math.log((el.naturalWidth/el.naturalHeight)/ratio))>.015||el.naturalWidth*el.naturalHeight>25_000_000)return fallo('dom_proporcion_fuente');
    const labels=[...document.querySelectorAll('button,[role="button"]')].filter(e=>!!e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&getComputedStyle(e).display!=='none');
    const control=labels[adjunto.control];if(!control)return fallo('dom_control');
    const nombre=(control.getAttribute('aria-label')||String(control.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.innerText||'').join(' ').trim()||control.getAttribute('title')||control.innerText||'').trim();
    if(!/^(?:eliminar|quitar|borrar|suprimir) (?:la |esta )?(?:foto|imagen|fotografía)(?:\s+\d+(?:\s+de\s+\d+)?)?$|^(?:remove|delete) (?:photo|image)(?:\s+\d+)?$/i.test(nombre))return fallo('dom_control');
    let fila=el.parentElement,prof=0;while(fila&&!fila.contains(control)&&prof++<5)fila=fila.parentElement;
    if(!fila||fila===document.body||fila===document.documentElement||!fila.contains(control)||prof>=5)return fallo('dom_control');
    // Otro IMG/media dentro del adjunto sería ambiguo, aun con la URL original.
    if([...fila.querySelectorAll('img[src],img[srcset],canvas,video,iframe,object,embed')].some(a=>a!==el&&a.getClientRects().length&&getComputedStyle(a).visibility==='visible'&&getComputedStyle(a).display!=='none'))return fallo('adjunto_ambiguo');
    return {w:el.naturalWidth,h:el.naturalHeight};
  },{adjunto,selector,ratio:esperada.ratio});
  try{
    registro.diagnostico='vinculo_no_verificado';
    if(!await vinculo())return null;
    if(!registro.elemento)registro.elemento=await page.locator(selector).nth(adjunto.index).elementHandle({timeout:1000});
    if(!registro.elemento||!await vinculo())return null;
    registro.diagnostico='dom_no_verificado';
    const antes=await inspeccionar();if(!antes||antes.reason){registro.diagnostico=antes?.reason||'dom_no_verificado';return null;}
    const original=esperada.archivo;
    const shaOriginal=createHash('sha256').update(original.buffer).digest('hex');
    // Nunca reutilizar una prueba de un archivo esperado distinto.
    if(registro.muestra&&registro.muestra.shaOriginal!==shaOriginal){registro.diagnostico='cuerpo_identidad_distinta';return null;}
    if(!registro.muestra){
      registro.diagnostico='cabeceras_no_verificables';
      const response=registro.response,headers=response.headers(),mime=String(headers['content-type']||'').split(';')[0].toLowerCase();
      if(response.status()!==200||response.fromServiceWorker()||!/^image\/(?:jpeg|png|webp|avif)$/.test(mime)||
         (headers['content-encoding']&&headers['content-encoding']!=='identity'))return null;
      registro.diagnostico='tamano_no_verificable';
      let longitud=Number(headers['content-length']);
      if(headers['content-length']===undefined)longitud=(await conLimite(registro.request.sizes())).responseBodySize;
      if(!Number.isSafeInteger(longitud)||longitud<1||longitud>12*1024*1024||original.buffer.length<1||original.buffer.length>12*1024*1024)return null;
      registro.diagnostico='cuerpo_no_disponible';
      const body=await conLimite(response.body());
      if(body.length!==longitud||!await vinculo())return null;
      registro.diagnostico='decodificacion_no_verificada';
      // Ambas imágenes se decodifican completas, no la miniatura CSS. SHA
      // exacta o comparación densa por bloques ante recompresión del servidor.
      const shaBody=createHash('sha256').update(body).digest('hex');
      const muestra=await conLimite(page.evaluate(async({base64,mime,original,tipo,shaIgual})=>{
        const dec=(v,t)=>createImageBitmap(new Blob([Uint8Array.from(atob(v),c=>c.charCodeAt(0))],{type:t}));
        const a=await dec(base64,mime),b=await dec(original,tipo);
        try{
          if(!a.width||!a.height||!b.width||!b.height||a.width*a.height>25_000_000||b.width*b.height>25_000_000)return null;
          const pixels=(img,lado)=>{const c=document.createElement('canvas');c.width=c.height=lado;const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)return null;ctx.fillStyle='#fff';ctx.fillRect(0,0,lado,lado);ctx.drawImage(img,0,0,lado,lado);return ctx.getImageData(0,0,lado,lado).data;};
          let coincide=shaIgual,metricasDensas=null;
          if(!coincide&&Math.abs(Math.log(a.width/a.height/(b.width/b.height)))<=.015){
            const aa=pixels(a,96),bb=pixels(b,96);if(!aa||!bb)return null;
            let sum=0;const bloques=new Array(64).fill(0);
            for(let i=0;i<aa.length;i+=4){const j=i/4,x=j%96,y=Math.floor(j/96);const delta=(Math.abs(aa[i]-bb[i])+Math.abs(aa[i+1]-bb[i+1])+Math.abs(aa[i+2]-bb[i+2]))/3;sum+=delta;bloques[Math.floor(y/12)*8+Math.floor(x/12)]+=delta;}
            metricasDensas={mae:sum/9216,maxBloque:Math.max(...bloques)/144};
            coincide=metricasDensas.mae<=7&&metricasDensas.maxBloque<=18;
          }
          const m=pixels(a,32);if(!m)return null;const rgb=[];for(let i=0;i<m.length;i+=4)rgb.push(m[i],m[i+1],m[i+2]);
          return {w:a.width,h:a.height,ratio:a.width/a.height,rgb,coincide,metricasDensas};
        }finally{a.close();b.close();}
      },{base64:body.toString('base64'),mime,original:original.buffer.toString('base64'),tipo:original.mimeType,shaIgual:shaBody===shaOriginal}));
      if(!muestra||muestra.w!==antes.w||muestra.h!==antes.h||!await vinculo())return null;
      if(!muestra.coincide){registro.diagnostico='cuerpo_identidad_distinta';return null;}
      registro.muestra={...muestra,shaOriginal,pruebaRespuesta:shaBody};
    }
    registro.diagnostico='vinculo_no_verificado';
    const despues=await inspeccionar(),m=registro.muestra;
    if(despues?.reason){registro.diagnostico=despues.reason;return null;}
    if(!despues||m.w!==despues.w||m.h!==despues.h||!await vinculo())return null;
    registro.diagnostico='respuesta_verificada';
    return {...m,src:adjunto.src};
  }catch{return null;}
}

/** Diagnóstico de una preparación detenida. No devuelve una muestra utilizable
 * para firmar, no guarda bytes/huellas, no modifica tracker ni autoriza envío. */
export async function diagnosticarAdjuntoRemotoDetenido(page,adjunto,indice,visuales,rastreo,leerGaleria){
 const salida={foto:indice+1,dom:'sin_prueba',cuerpo:'sin_prueba',crop:'sin_prueba'};
 const fail=(k,v)=>({...salida,[k]:v});
 if(!adjunto||!rastreo||!/^https:\/\//i.test(adjunto.src)||!Number.isSafeInteger(adjunto.control)||!visuales[indice]?.archivo?.buffer)return salida;
 const origen=rastreo.obtener(adjunto.src);if(!origen)return fail('cuerpo','sin_respuesta_observada');
 const selector='img[src],img[srcset],[style*="background"],[role="img"]';
 let elemento;
 try{
  const inicial=await leerGaleria(page);
  const a=inicial.adjuntos?.[indice];if(!inicial.rows||inicial.rows.length!==visuales.length||a?.src!==adjunto.src||a.index!==adjunto.index||a.control!==adjunto.control)return fail('dom','vinculo_no_verificado');
  elemento=await page.locator(selector).nth(adjunto.index).elementHandle({timeout:1000});if(!elemento)return fail('dom','vinculo_no_verificado');
  const vinculo=async()=>{const g=await leerGaleria(page);if(g.epoch!==inicial.epoch||JSON.stringify(g.rows)!==JSON.stringify(inicial.rows)||g.adjuntos?.[indice]?.index!==adjunto.index||g.adjuntos?.[indice]?.control!==adjunto.control||rastreo.obtener(adjunto.src)!==origen)return false;
    const unido=h=>h.evaluate((e,{selector,adjunto})=>e.isConnected&&document.querySelectorAll(selector)[adjunto.index]===e&&e.currentSrc===adjunto.src,{selector,adjunto});
    return await unido(elemento)&&(!origen.elemento||await unido(origen.elemento));};
  if(!await vinculo())return fail('dom','vinculo_no_verificado');
  const dom=await elemento.evaluate((el,{adjunto,epoch,ratio})=>{
    if(performance.timeOrigin!==epoch||!(el instanceof HTMLImageElement)||el.currentSrc!==adjunto.src||!el.complete||!el.naturalWidth||!el.naturalHeight)return null;
    const c=getComputedStyle(el),r=el.getBoundingClientRect();if(r.width<32||r.height<32||r.width>1024||r.height>1024||r.x<0||r.y<0||r.right>innerWidth||r.bottom>innerHeight||c.visibility!=='visible'||c.display==='none'||!['fill','cover','contain'].includes(c.objectFit)||c.objectPosition!=='50% 50%')return null;
    if(typeof el.checkVisibility==='function'&&!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true}))return null;
    const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&getComputedStyle(e).display!=='none';
    const labels=[...document.querySelectorAll('button,[role="button"]')].filter(visible),control=labels[adjunto.control];if(!control)return null;
    const nombre=(control.getAttribute('aria-label')||String(control.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.innerText||'').join(' ').trim()||control.getAttribute('title')||control.innerText||'').trim();
    if(!/^(?:eliminar|quitar|borrar|suprimir) (?:la |esta )?(?:foto|imagen|fotografía)(?:\s+\d+(?:\s+de\s+\d+)?)?$|^(?:remove|delete) (?:photo|image)(?:\s+\d+)?$/i.test(nombre))return null;
    const b=control.getBoundingClientRect(),overlap=q=>Math.max(0,Math.min(q.right,r.right)-Math.max(q.left,r.left))*Math.max(0,Math.min(q.bottom,r.bottom)-Math.max(q.top,r.top)),area=overlap(b);
    if(b.width<8||b.height<8||!control.contains(document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2))||area>0&&(area/(r.width*r.height)>.20||b.x<r.x+r.width*.55||b.y>r.y+r.height*.35))return null;
    let fila=el.parentElement,nivel=0;while(fila&&!fila.contains(control)&&nivel++<5)fila=fila.parentElement;
    if(!fila||fila===document.body||fila===document.documentElement||!fila.contains(control)||nivel>=5)return null;
    let redondeado=false,opacidad=1;const contradicciones=new Set();
    for(let n=el;n;n=n.parentElement){const st=getComputedStyle(n);opacidad*=Number(st.opacity);if(st.visibility!=='visible'||st.display==='none'||opacidad<.9||st.filter!=='none'||st.maskImage!=='none')contradicciones.add('imagen_oculta');
      if(st.clipPath!=='none'&&!/^inset\(0px(?: 0px){0,3}(?: round [\d.% px]+)?\)$/.test(st.clipPath))contradicciones.add('recorte_css');
      if((n===el||['hidden','clip','auto','scroll'].includes(st.overflowX)||['hidden','clip','auto','scroll'].includes(st.overflowY))&&['borderTopLeftRadius','borderTopRightRadius','borderBottomLeftRadius','borderBottomRightRadius'].some(k=>parseFloat(st[k])>0)||/ round /.test(st.clipPath))redondeado=true;
      if(st.transform!=='none'){const m=new DOMMatrixReadOnly(st.transform);if(!m.is2D||m.a<=0||m.d<=0||Math.abs(m.b)>1e-6||Math.abs(m.c)>1e-6)contradicciones.add('transformacion');}
    }
    const motivos=new Set();let hits=0,fuera=0,ajenos=0,img=0,xhits=0,otros=0;const nodos=new Set();
    for(const x of [.06,.17,.28,.39,.5,.61,.72,.83,.94])for(const y of [.06,.17,.28,.39,.5,.61,.72,.83,.94]){
      const t=document.elementFromPoint(r.left+x*r.width,r.top+y*r.height);if(t===el){img++;continue;}if(t&&(t===control||control.contains(t))){xhits++;continue;}
      if(t&&fila.contains(t)&&t.contains(control)&&!t.contains(el)){hits++;if(x<.55||y>.40)fuera++;let n=t,prof=0;while(n&&!n.contains(el)&&prof++<5){nodos.add(n);n=n.parentElement;}if(prof>=5&&!n?.contains(el))motivos.add('profundidad');continue;}
      if(t&&fila.contains(t))otros++;else ajenos++;
    }
    for(const n of nodos){
      if(!n.matches('div'))motivos.add('tipo');if(n.hasAttribute('role'))motivos.add('rol');if(!n.contains(control))motivos.add('cadena');
      const q=n.getBoundingClientRect(),left=Math.max(q.left,r.left),right=Math.min(q.right,r.right),top=Math.max(q.top,r.top),bottom=Math.min(q.bottom,r.bottom);
      if(right<=left||bottom<=top)motivos.add('caja_vacia');if((right-left)*(bottom-top)>r.width*r.height*.20)motivos.add('caja_area');if(left<r.left+r.width*.55||bottom>r.top+r.height*.40)motivos.add('caja_esquina');
      const hijos=[...n.querySelectorAll('*')];if(hijos.length>64)motivos.add('limite_hijos');
      for(const h of hijos){if(h===control)continue;if(h.contains(control)){if(!h.matches('div:not([role])'))motivos.add('cadena');continue;}
        if(control.contains(h)){if(h.matches('img,canvas,video,iframe,object,embed'))motivos.add('medio_en_control');if(h.matches('button,a,input,select,textarea,[role=button],[role=link]'))motivos.add('control_anidado');continue;}
        motivos.add('hijo_ajeno');if(h.matches('img,canvas,video,iframe,object,embed,svg,[role=img]'))motivos.add('medio_ajeno');if(h.matches('button,a,input,select,textarea,[role=button],[role=link]'))motivos.add('control_ajeno');}
    }
    const captura={x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height};
    const controlRelativo=area?{left:(b.left-r.left)/r.width,right:(b.right-r.left)/r.width,top:(b.top-r.top)/r.height,bottom:(b.bottom-r.top)/r.height}:null;
    return {w:el.naturalWidth,h:el.naturalHeight,fit:c.objectFit,redondeado,captura,controlRelativo,hits,fuera,img,xhits,otros,ajenos,subguardas:[...motivos].sort(),contradicciones:[...contradicciones].sort(),ratioEsperada:Math.abs(Math.log(el.naturalWidth/el.naturalHeight/ratio))<=.015};
  },{adjunto,epoch:inicial.epoch,ratio:visuales[indice].ratio});
  if(!dom||!await vinculo())return fail('dom','vinculo_no_verificado');
  const permitidos=['tipo','rol','cadena','profundidad','caja_vacia','caja_area','caja_esquina','limite_hijos','medio_en_control','control_anidado','hijo_ajeno','medio_ajeno','control_ajeno'];
  const numericos=['hits','fuera','img','xhits','otros','ajenos'];
  if(!Array.isArray(dom.subguardas)||!dom.subguardas.every(v=>permitidos.includes(v))||!numericos.every(k=>Number.isInteger(dom[k])&&dom[k]>=0&&dom[k]<=81)||dom.hits+dom.img+dom.xhits+dom.otros+dom.ajenos!==81)return fail('dom','vinculo_no_verificado');
  Object.assign(salida,{dom:'observado',subguardas:dom.subguardas,contradicciones:dom.contradicciones.filter(x=>['imagen_oculta','recorte_css','transformacion'].includes(x)),ratioEsperada:dom.ratioEsperada===true,...Object.fromEntries(numericos.map(k=>[k,dom[k]]))});
  const response=origen.response,headers=response.headers(),mime=String(headers['content-type']||'').split(';')[0].toLowerCase();
  if(response.status()!==200||response.fromServiceWorker()||!/^image\/(jpeg|png|webp|avif)$/.test(mime)||headers['content-encoding']&&headers['content-encoding']!=='identity')return fail('cuerpo','cabeceras_no_verificables');
  let longitud=Number(headers['content-length']);if(headers['content-length']===undefined)longitud=(await conLimite(origen.request.sizes())).responseBodySize;
  if(!Number.isSafeInteger(longitud)||longitud<1||longitud>12*1024*1024)return fail('cuerpo','tamano_no_verificable');
  salida.cuerpo='cuerpo_no_disponible';
  const body=await conLimite(response.body());if(body.length!==longitud||!await vinculo())return fail('cuerpo','cuerpo_no_disponible');
  const original=visuales[indice].archivo;
  if(!Buffer.isBuffer(original.buffer)||original.buffer.length<1||original.buffer.length>12*1024*1024)return fail('cuerpo','original_no_verificable');
  salida.cuerpo='decodificacion_no_verificada';
  const comparacion=await conLimite(page.evaluate(async({fuente,mime,original,tipo,esperadas})=>{
    const dec=(v,t)=>createImageBitmap(new Blob([Uint8Array.from(atob(v),c=>c.charCodeAt(0))],{type:t}));
    const a=await dec(fuente,mime),b=await dec(original,tipo);
    try{if(!a.width||!a.height||!b.width||!b.height||a.width*a.height>25_000_000||b.width*b.height>25_000_000)return null;
      const obtener=(img,lado)=>{const c=document.createElement('canvas');c.width=c.height=lado;const x=c.getContext('2d',{willReadFrequently:true});x.fillStyle='#fff';x.fillRect(0,0,lado,lado);x.drawImage(img,0,0,lado,lado);return x.getImageData(0,0,lado,lado).data;};
      const aa=obtener(a,96),bb=obtener(b,96),bloques=Array.from({length:64},()=>[0,0]);let suma=0,malos=0;
      for(let i=0;i<aa.length;i+=4){const pos=i/4,x=pos%96,y=Math.floor(pos/96),d=(Math.abs(aa[i]-bb[i])+Math.abs(aa[i+1]-bb[i+1])+Math.abs(aa[i+2]-bb[i+2]))/3;const k=Math.floor(y/12)*8+Math.floor(x/12);bloques[k][0]++;bloques[k][1]+=d;suma+=d;if(d>24)malos++;}
      const m=obtener(a,32),rgb=[];for(let i=0;i<m.length;i+=4)rgb.push(m[i],m[i+1],m[i+2]);const coincidencias=[];
      for(let j=0;j<esperadas.length;j++){const e=esperadas[j];if(Math.abs(Math.log(a.width/a.height/e.ratio))>.03||e.rgb.length!==rgb.length)continue;let total=0,bl=new Array(64).fill(0);for(let i=0;i<rgb.length;i++){const d=Math.abs(rgb[i]-e.rgb[i]),pos=Math.floor(i/3),x=pos%32,y=Math.floor(pos/32);total+=d;bl[Math.floor(y/4)*8+Math.floor(x/4)]+=d;}if(total/3072<=7&&bl.every(d=>d/48<=18))coincidencias.push(j+1);}
      return {dimensionesCoinciden:a.width===b.width&&a.height===b.height,w:a.width,h:a.height,ratioCoincide:Math.abs(Math.log(a.width/a.height/(b.width/b.height)))<=.015,mae:Math.round(100*suma/9216)/100,malosPct:Math.round(10000*malos/9216)/100,maxBloque:Math.round(100*Math.max(...bloques.map(([n,d])=>d/n)))/100,coincidencias};
    }finally{a.close();b.close();}
  },{fuente:body.toString('base64'),mime,original:original.buffer.toString('base64'),tipo:original.mimeType,esperadas:visuales.map(v=>({ratio:v.ratio,rgb:v.rgb}))}));
  if(!comparacion||comparacion.w!==dom.w||comparacion.h!==dom.h||!await vinculo())return fail('cuerpo','decodificacion_no_verificada');
  const metricasValidas=v=>['mae','malosPct','maxBloque'].every(k=>Number.isFinite(v[k])&&v[k]>=0&&v[k]<=(k==='malosPct'?100:255));
  if(!metricasValidas(comparacion)||!Array.isArray(comparacion.coincidencias)||comparacion.coincidencias.some(i=>!Number.isInteger(i)||i<1||i>visuales.length))return fail('cuerpo','decodificacion_no_verificada');
  salida.cuerpo='observado';salida.cuerpoMetricas={shaIgual:createHash('sha256').update(body).digest('hex')===createHash('sha256').update(original.buffer).digest('hex'),dimensionesCoinciden:comparacion.dimensionesCoinciden===true,ratioCoincide:comparacion.ratioCoincide===true,mae:comparacion.mae,malosPct:comparacion.malosPct,maxBloque:comparacion.maxBloque,coincidencias:comparacion.coincidencias};
  const crop=await comprobarRecorteVisible(page,body,mime,dom,true);
  if(!await vinculo())return {foto:indice+1,dom:'vinculo_no_verificado',cuerpo:'sin_prueba',crop:'sin_prueba'};
  const codigo=typeof crop==='string'?crop:crop?.codigo;
  if(!['dom_crop_cuerpo','dom_crop_captura','dom_crop_geometria','dom_crop_insuficiente','dom_crop_diferente','dom_crop_verificado'].includes(codigo))return salida;
  salida.crop=codigo;if(typeof crop==='object'&&metricasValidas(crop)&&Number.isFinite(crop.coberturaPct)&&crop.coberturaPct>=0&&crop.coberturaPct<=100)salida.cropMetricas={coberturaPct:crop.coberturaPct,mae:crop.mae,malosPct:crop.malosPct,maxBloque:crop.maxBloque};
  return salida;
 }catch{return salida;}finally{await elemento?.dispose().catch(()=>{});}
}
