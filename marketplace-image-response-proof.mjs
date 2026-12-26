import {createHash} from 'node:crypto';

/** Sólo referencias a las solicitudes de imágenes realmente observadas por
 * el documento principal DESPUÉS de iniciar la preparación. No lee cuerpos
 * ajenos ni ejecuta solicitudes. Duplicidad, navegación o TTL invalidan. */
export function iniciarRastreoAdjuntos(page) {
  const main=page.mainFrame(), entradas=new Map();
  let activo=true,timer,contador=0;
  const cerrar=()=>{if(!activo)return;activo=false;clearTimeout(timer);page.off('request',alSolicitar);page.off('response',alResponder);page.off('requestfailed',alFallar);page.off('framenavigated',alNavegar);page.off('close',cerrar);for(const e of entradas.values())void e.elemento?.dispose().catch(()=>{});entradas.clear();};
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
  return {cerrar,obtener:src=>{const e=activo?entradas.get(src):null;return e&&!e.ambigua&&e.response?e:null;},diagnostico:src=>{if(!activo)return 'rastreo_cerrado';const e=entradas.get(src);return !e||!e.response&&!e.ambigua?'sin_respuesta_observada':e.ambigua?'solicitudes_ambiguas':e.diagnostico||'respuesta_observada';}};
}
async function conLimite(promise,ms=2000) {
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('respuesta_no_disponible')),ms);})]);}
  finally{clearTimeout(timer);}
}

/** Lee exclusivamente el cuerpo HTTPS que la misma página YA recibió para
 * el IMG de un adjunto semántico exacto. No fetch, cookies ni CORS bypass.
 * La imagen se decodifica completa; un crop de servidor o respuesta
 * ambigua no certifica los píxeles que la miniatura no muestra. */
export async function muestraAdjuntoRemotoCompleto(page,adjunto,esperada,rastreo,leerGaleria) {
  if(!rastreo||!/^https:\/\//i.test(adjunto.src)||!Number.isSafeInteger(adjunto.control))return null;
  const registro=rastreo.obtener(adjunto.src);if(!registro)return null;
  const selector='img[src],img[srcset],[style*="background"],[role="img"]';
  const vinculo=async()=>{
    const g=await leerGaleria(page),a=g.adjuntos?.filter(x=>x?.src===adjunto.src);
    if(!g.rows||a?.length!==1||a[0].index!==adjunto.index||a[0].control!==adjunto.control||rastreo.obtener(adjunto.src)!==registro)return false;
    // Una sustitución del nodo con la misma URL no reaprovecha una prueba
    // de red vieja/caché. La identidad queda ligada al elemento original.
    return !registro.elemento||await registro.elemento.evaluate((el,{selector,adjunto})=>el.isConnected&&document.querySelectorAll(selector)[adjunto.index]===el&&el.currentSrc===adjunto.src,{selector,adjunto});
  };
  const inspeccionar=()=>page.evaluate(({adjunto,selector,ratio})=>{
    const fallo=reason=>({reason});
    const el=document.querySelectorAll(selector)[adjunto.index];
    if(!(el instanceof HTMLImageElement)||!el.complete||!el.naturalWidth||!el.naturalHeight||el.currentSrc!==adjunto.src)return fallo('dom_fuente');
    const r=el.getBoundingClientRect(),c=getComputedStyle(el);
    if(c.visibility!=='visible'||c.display==='none'||r.width<32||r.height<32||r.width>1024||r.height>1024||
       r.x<0||r.y<0||r.right>innerWidth||r.bottom>innerHeight)return fallo('dom_geometria');
    if(Math.abs(Math.log((el.naturalWidth/el.naturalHeight)/ratio))>.015||el.naturalWidth*el.naturalHeight>25_000_000)return fallo('dom_proporcion_fuente');
    if(!['fill','cover','contain'].includes(c.objectFit)||c.objectPosition!=='50% 50%'||
       (c.objectFit==='fill'&&Math.abs(Math.log((r.width/r.height)/ratio))>.015))return fallo('dom_ajuste');
    const labels=[...document.querySelectorAll('button,[role="button"]')].filter(e=>!!e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&getComputedStyle(e).display!=='none');
    const control=labels[adjunto.control];if(!control)return fallo('dom_control');
    const nombre=(control.getAttribute('aria-label')||String(control.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.innerText||'').join(' ').trim()||control.getAttribute('title')||control.innerText||'').trim();
    if(!/^(?:eliminar|quitar|borrar|suprimir) (?:la |esta )?(?:foto|imagen|fotografía)(?:\s+\d+(?:\s+de\s+\d+)?)?$|^(?:remove|delete) (?:photo|image)(?:\s+\d+)?$/i.test(nombre))return fallo('dom_control');
    const overlap=b=>Math.max(0,Math.min(b.right,r.right)-Math.max(b.left,r.left))*Math.max(0,Math.min(b.bottom,r.bottom)-Math.max(b.top,r.top));
    const b=control.getBoundingClientRect(),area=overlap(b);
    if(area>0&&(area/(r.width*r.height)>.20||b.x<r.x+r.width*.55||b.y>r.y+r.height*.35))return fallo('dom_control_geometria');
    const tocable=(a,x,y)=>a===document.elementFromPoint(x,y)||a.contains(document.elementFromPoint(x,y));
    if(b.width<8||b.height<8||!tocable(control,(b.left+b.right)/2,(b.top+b.bottom)/2))return fallo('dom_control_oculto');
    const transparente=v=>v==='transparent'||v==='rgba(0, 0, 0, 0)'||/^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(v);
    const bordePintado=st=>['Top','Right','Bottom','Left'].some(k=>parseFloat(st['border'+k+'Width'])>0&&!transparente(st['border'+k+'Color'])&&st['border'+k+'Style']!=='none');
    const pseudoPintado=(a,pseudo)=>{
      const ps=getComputedStyle(a,pseudo);
      return ps.content!=='none'&&ps.content!=='normal'&&ps.display!=='none'&&ps.visibility==='visible'&&Number(ps.opacity)>0&&
        (!['""',"''"].includes(ps.content)||ps.backgroundImage!=='none'||!transparente(ps.backgroundColor)||ps.boxShadow!=='none'||(['Top','Right','Bottom','Left'].some(k=>parseFloat(ps['border'+k+'Width'])>3&&!transparente(ps['border'+k+'Color']))));
    };
    let opacidad=1;
    for(let a=el;a;a=a.parentElement){
      const st=getComputedStyle(a);
      opacidad*=Number(st.opacity);
      if(st.visibility!=='visible'||st.display==='none'||opacidad<.9||st.filter!=='none'||st.maskImage!=='none')return fallo('dom_oculto');
      // Restrict explicit clip paths to a zero-inset rounded rectangle;
      // other crop geometries could hide all but selected sample points.
      if(st.clipPath!=='none'&&!/^inset\(0px(?: 0px){0,3}(?: round [\d.% px]+)?\)$/.test(st.clipPath))return fallo('dom_recorte_css');
      if(st.transform!=='none'){
        // Positioning/axis-aligned responsive scaling is ornamental, unlike
        // rotation, perspective, skew or inversion which may hide the photo.
        const m=new DOMMatrixReadOnly(st.transform);
        if(!m.is2D||m.a<=0||m.d<=0||Math.abs(m.b)>1e-6||Math.abs(m.c)>1e-6)return fallo('dom_transformacion');
      }
      if(['::before','::after'].some(x=>pseudoPintado(a,x)))return fallo('dom_pseudo_superpuesto');
    }
    if(el.children.length)return fallo('dom_estructura');

    // Identity comes from the entire observed response, not a screenshot.
    // Geometry only establishes the same attached IMG is substantially
    // visible; benign rounded/clipped corners can be outside its hit area.
    const puntos=[.06,.17,.28,.39,.5,.61,.72,.83,.94];
    let visibles=0,adornos=0;
    for(const fx of puntos)for(const fy of puntos){
      const x=r.left+fx*r.width,y=r.top+fy*r.height,top=document.elementFromPoint(x,y);
      if(top===el){visibles++;continue;}
      if(top&&(top===control||control.contains(top))){adornos++;continue;}
      // Missing hits ONLY at opposite corner quadrants and on an ancestor;
      // an image/foreign overlay or any central/edge-middle hole is a fail.
      const esquina=(fx<.18||fx>.82)&&(fy<.18||fy>.82);
      if(esquina&&top?.contains(el)){adornos++;continue;}
      return fallo('dom_superpuesto_hit');
    }
    if(visibles<65||visibles+adornos!==81)return fallo('dom_visibilidad_insuficiente');

    // Hit testing ignores pointer-events:none. Look for other images and
    // painted siblings over the attachment as well; do not reject neutral
    // transparent positioned wrappers merely because their boxes intersect.
    const todos=document.querySelectorAll('*');if(todos.length>100000)return fallo('dom_limite');
    for(const otro of todos){
      if(otro===el||otro.contains(el)||el.contains(otro)||otro===control||control.contains(otro)||otro.contains(control)&&otro.contains(el))continue;
      if(!overlap(otro.getBoundingClientRect()))continue;
      const st=getComputedStyle(otro);if(st.display==='none'||st.visibility!=='visible'||Number(st.opacity)===0)continue;
      const media=otro.matches('img,svg,canvas,video,iframe,object,embed,[role="img"]');
      const pintado=media||st.backgroundImage!=='none'||!transparente(st.backgroundColor)||st.boxShadow!=='none'||bordePintado(st)||(st.backdropFilter&&st.backdropFilter!=='none')||
        [...otro.childNodes].some(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim())||
        ['::before','::after'].some(x=>pseudoPintado(otro,x));
      if(pintado)return fallo('dom_superpuesto_pintura');
    }
    return {w:el.naturalWidth,h:el.naturalHeight,layout:JSON.stringify([r.width,r.height,c.objectFit,c.objectPosition,c.borderRadius,visibles,adornos])};
  },{adjunto,selector,ratio:esperada.ratio});
  try{
    registro.diagnostico='vinculo_no_verificado';
    if(!await vinculo())return null;
    if(!registro.elemento)registro.elemento=await page.locator(selector).nth(adjunto.index).elementHandle({timeout:1000});
    if(!registro.elemento||!await vinculo())return null;
    registro.diagnostico='dom_no_verificado';
    const antes=await inspeccionar();if(!antes||antes.reason){registro.diagnostico=antes?.reason||'dom_no_verificado';return null;}
    if(!registro.muestra){
      registro.diagnostico='cabeceras_no_verificables';
      const response=registro.response,headers=response.headers(),mime=String(headers['content-type']||'').split(';')[0].toLowerCase();
      if(response.status()!==200||response.fromServiceWorker()||!/^image\/(?:jpeg|png|webp|avif)$/.test(mime)||
         (headers['content-encoding']&&headers['content-encoding']!=='identity'))return null;
      registro.diagnostico='tamano_no_verificable';
      let longitud=Number(headers['content-length']);
      if(headers['content-length']===undefined){
        // Si HTTP/2 no declara tamaño, sólo leer un cuerpo cuyo tamaño ya
        // observado por Playwright esté disponible y dentro del límite.
        longitud=(await conLimite(registro.request.sizes())).responseBodySize;
      }
      if(!Number.isSafeInteger(longitud)||longitud<1||longitud>12*1024*1024)return null;
      registro.diagnostico='cuerpo_no_disponible';
      const body=await conLimite(response.body());
      if(body.length!==longitud||!await vinculo())return null;
      registro.diagnostico='decodificacion_no_verificada';
      const muestra=await conLimite(page.evaluate(async({base64,mime})=>{
        const image=await createImageBitmap(new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],{type:mime}));
        try{
          if(!image.width||!image.height||image.width*image.height>25_000_000)return null;
          const canvas=document.createElement('canvas');canvas.width=canvas.height=32;
          const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)return null;
          ctx.fillStyle='#fff';ctx.fillRect(0,0,32,32);ctx.drawImage(image,0,0,32,32);
          const rgba=ctx.getImageData(0,0,32,32).data,rgb=[];
          for(let i=0;i<rgba.length;i+=4)rgb.push(rgba[i],rgba[i+1],rgba[i+2]);
          return {w:image.width,h:image.height,ratio:image.width/image.height,rgb};
        }finally{image.close();}
      },{base64:body.toString('base64'),mime}));
      if(!muestra||muestra.w!==antes.w||muestra.h!==antes.h||!await vinculo())return null;
      registro.muestra={...muestra,pruebaRespuesta:createHash('sha256').update(body).digest('hex')};
    }
    registro.diagnostico='vinculo_no_verificado';
    const despues=await inspeccionar(),m=registro.muestra;
    if(despues?.reason){registro.diagnostico=despues.reason;return null;}
    if(!despues||JSON.stringify(antes)!==JSON.stringify(despues)||m.w!==despues.w||m.h!==despues.h||!await vinculo())return null;
    registro.diagnostico='respuesta_verificada';return {...m,src:adjunto.src,layout:despues.layout};
  }catch{return null;}
}
