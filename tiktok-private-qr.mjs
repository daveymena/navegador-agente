import {randomUUID} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {urlDeAcceso} from './social-publish.mjs';
const bad=(status,error)=>({status,body:{ok:false,error}});
const good=body=>({status:200,body:{ok:true,...body}});
const TTL=180000;
const qrChoice=/^(?:use qr code|usar (?:el )?c[oó]digo qr|utilizar (?:el )?c[oó]digo qr)$/i;
const qrExpired=/^(?:qr code (?:has )?expired|the qr code has expired|(?:el )?c[oó]digo qr (?:ha )?(?:caducado|vencido|expirado))\.?$/i;
const qrHeading=/^(?:log in with qr code|scan (?:the )?qr code(?: with your tiktok app)?|iniciar sesi[oó]n con (?:el )?c[oó]digo qr|escanea(?:r)? (?:el )?c[oó]digo qr(?: con (?:tu )?app de tiktok)?)$/i;
const allowedOrigins=fixtureOrigin=>new Set(fixtureOrigin?[fixtureOrigin]:['https://www.tiktok.com','https://tiktok.com']);
function pageAllowed(url,origins){try{const u=new URL(url);return !u.username&&!u.password&&origins.has(u.origin);}catch{return false;}}
const isLogin=raw=>{try{return /^(?:\/login(?:\/|$)|\/login\/tiktok$)/.test(new URL(raw).pathname);}catch{return false;}};
// Reject a blank/loading square using only aggregate contrast statistics of a bounded PNG
// screenshot. No QR pattern recognition, data decoding, extraction, persistence or logging.
function contrasteVisible(buf){
 try{
  if(buf.length<64||buf.length>1024*1024||!buf.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return false;
  const w=buf.readUInt32BE(16),h=buf.readUInt32BE(20),depth=buf[24],type=buf[25],channels=type===2?3:type===6?4:0;
  if(!channels||depth!==8||buf[28]!==0||w<120||h<120||w>422||h>422)return false;
  const data=[];for(let i=8;i+12<=buf.length;){const n=buf.readUInt32BE(i),kind=buf.toString('ascii',i+4,i+8);if(n>buf.length-i-12)return false;if(kind==='IDAT')data.push(buf.subarray(i+8,i+8+n));i+=n+12;}
  const stride=w*channels,raw=inflateSync(Buffer.concat(data),{maxOutputLength:(stride+1)*h});if(raw.length!==(stride+1)*h)return false;
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  let prev=Buffer.alloc(stride),dark=0,light=0,rows=0;
  for(let y=0;y<h;y++){
   const filter=raw[y*(stride+1)],row=Buffer.from(raw.subarray(y*(stride+1)+1,(y+1)*(stride+1)));if(filter>4)return false;
   for(let i=0;i<stride;i++){const a=i>=channels?row[i-channels]:0,b=prev[i],c=i>=channels?prev[i-channels]:0;row[i]=(row[i]+(filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):filter===4?paeth(a,b,c):0))&255;}
   let last=-1,changes=0;
   for(let i=0;i<stride;i+=channels){
    const value=(row[i]+row[i+1]+row[i+2])/3,level=value<75?0:value>180?1:-1;
    if(level===0)dark++;else if(level===1)light++;
    if(level>=0){if(last>=0&&last!==level)changes++;last=level;}
   }
   if(changes>=5)rows++;
   prev=row;
  }
  return dark>=w*h*.12&&light>=w*h*.12&&rows>=h*.2;
 }catch{return false;}
}

/** No keyboard, password, provider popup or arbitrary click, only one explicitly requested
 * TikTok QR. The QR data is never read from DOM/network or decoded. The private, ephemeral
 * owner-facing response contains ONLY a confirmed visible QR-shaped region. */
export function crearMonitorTikTokQrPrivado({browser,occupied,lock,unlock,fixtureOrigin=null,ttl=TTL}){
 let s=null,opening=false;
 const origins=allowedOrigins(fixtureOrigin);
 const activo=()=>!!s||opening;
 const still=x=>x===s&&browser.context===x.context&&browser.page===x.active&&browser.activeId===x.activeId&&!x.active.isClosed()&&!!x.page&&!x.page.isClosed()&&browser.pending===0&&!browser.pageIds.has(x.page);
 async function close(x){
  if(s!==x)return;
  clearTimeout(x.timer);
  // Close only the target we created and popups explicitly proven by its popup event.
  for(const p of x.popups)if(!p.isClosed())await p.close().catch(()=>{});
  if(x.targetId&&x.cdp)await x.cdp.send('Target.closeTarget',{targetId:x.targetId}).catch(()=>{});
  if(x.page&&!x.page.isClosed())await x.page.close().catch(()=>{});
  let targetGone=!x.targetId||browser.context!==x.context||!!x.page&&x.page.isClosed();
  if(!targetGone&&x.cdp)try{const {targetInfos}=await x.cdp.send('Target.getTargets');targetGone=!targetInfos.some(t=>t.targetId===x.targetId);}catch{}
  if(!targetGone||(x.page&&!x.page.isClosed())||[...x.popups].some(p=>!p.isClosed())){x.timer=setTimeout(()=>void close(x),5000);x.timer.unref?.();return;}
  if(x.guard)await x.context.unroute('**/*',x.guard).catch(()=>{});
  if(x.cdp)await x.cdp.detach().catch(()=>{});
  browser.metaAiOpening=false;s=null;opening=false;unlock();
 }
 async function classify(x){
  if(!still(x))return {estado:'no_confirmado'};
  const u=x.page.url();
  if(!pageAllowed(u,origins))return {estado:'no_confirmado'};
  // A successful scan may redirect. This does not prove a connected account.
  if(!isLogin(u))return {estado:'salio_login'};
  try{
   const result=await x.page.evaluate(({heading,expired})=>{
    const re=new RegExp(heading,'i'),exp=new RegExp(expired,'i');
    const visible=e=>{const r=e.getBoundingClientRect(),css=getComputedStyle(e);return r.width>0&&r.height>0&&css.visibility!=='hidden'&&css.display!=='none';};
    if([...document.querySelectorAll('input:not([type=hidden]),textarea,[contenteditable=true],[role=textbox],iframe')].some(visible))return {estado:'no_confirmado'};
    const headNodes=document.querySelectorAll('h1,h2,h3,[role=heading],p,span,div');if(headNodes.length>6000)return {estado:'no_confirmado'};
    if([...headNodes].some(e=>visible(e)&&e.children.length===0&&exp.test((e.textContent||'').trim())))return {estado:'qr_vencido'};
    const heads=[...headNodes].filter(e=>visible(e)&&e.children.length===0&&re.test((e.textContent||'').trim()));
    if(heads.length!==1)return {estado:'sin_qr'};
    // Only a square, visible image/canvas/SVG within the login viewport.
    const squares=[...document.querySelectorAll('img,canvas,svg')].map(e=>({e,r:e.getBoundingClientRect()})).filter(({e,r})=>visible(e)&&r.width>=120&&r.width<=420&&r.height>=120&&r.height<=420&&Math.abs(r.width-r.height)<=5&&r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight);
    if(squares.length!==1)return {estado:squares.length?'no_confirmado':'qr_cargando'};
    const {r}=squares[0];
    const h=heads[0].getBoundingClientRect();
    if(Math.abs((h.x+h.width/2)-(r.x+r.width/2))>260||Math.abs((h.y+h.height/2)-(r.y+r.height/2))>480)return {estado:'no_confirmado'};
    return {estado:'qr_visible',clip:{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.right)-Math.floor(r.x),height:Math.ceil(r.bottom)-Math.floor(r.y)}};
   },{heading:qrHeading.source,expired:qrExpired.source});
   return result;
  }catch{return{estado:'no_confirmado'};}
 }
 async function frame(x){
  if(!still(x))return bad(409,'La pestaña privada perdió identidad.');
  let c=await classify(x);
  // El botón QR oficial puede aparecer después del DOM inicial. Durante esta
  // misma solicitud solo se elige una vez y nunca se genera otro QR por sondeo.
  if(c.estado==='sin_qr'&&!x.qrSolicitado&&!x.expired&&Date.now()<x.expires&&still(x)){
   let targets=x.page.getByRole('button',{name:qrChoice}).filter({visible:true});
   let count=await targets.count();
   if(count===0){targets=x.page.getByText(qrChoice,{exact:true}).filter({visible:true});count=await targets.count();}
   if(count===1&&still(x)&&Date.now()<x.expires){x.qrSolicitado=true;try{await targets.first().click({timeout:3000});}catch{return good({tabId:x.id,estado:'no_confirmado',expiraEn:x.expires});}c=await classify(x);}
  }
  if(c.estado!=='qr_visible')return good({tabId:x.id,estado:c.estado,expiraEn:x.expires});
  const before=x.page.url();
  const bytes=await x.page.screenshot({type:'png',clip:c.clip,scale:'css',timeout:3500});
  const after=await classify(x);
  if(!still(x)||before!==x.page.url()||after.estado!=='qr_visible'||JSON.stringify(after.clip)!==JSON.stringify(c.clip)||bytes.length>1024*1024)return good({tabId:x.id,estado:'no_confirmado',expiraEn:x.expires});
  if(!contrasteVisible(bytes))return good({tabId:x.id,estado:'qr_cargando',expiraEn:x.expires});
  return good({tabId:x.id,estado:'qr_visible',imagen:bytes.toString('base64'),ancho:c.clip.width,alto:c.clip.height,expiraEn:x.expires});
 }
 async function open(){
  if(activo()||occupied()||!browser.ready||!browser.context||!browser.page||browser.pending>0||browser.marketplaceLocationOpening||browser.metaAiOpening||!browser.config.allowExternal||browser.tabList().length>=20)return bad(409,'El navegador está ocupado; no moví otra pestaña.');
  opening=true;lock();browser.metaAiOpening=true;
  const x={id:'tiktok-qr-'+randomUUID(),context:browser.context,active:browser.page,activeId:browser.activeId,popups:new Set(),expires:Date.now()+ttl,busy:true};s=x;
  try{
   x.cdp=await x.context.newCDPSession(x.active);
   const {targetInfo}=await x.cdp.send('Target.getTargetInfo');
   const prev=new Set(x.context.pages());const t=await x.cdp.send('Target.createTarget',{url:'about:blank',background:true,...(targetInfo?.browserContextId?{browserContextId:targetInfo.browserContextId}:{})});x.targetId=t.targetId;
   const until=Date.now()+2000;
   do{for(const p of x.context.pages()){if(prev.has(p)||p.isClosed())continue;const cs=await x.context.newCDPSession(p);try{const info=await cs.send('Target.getTargetInfo');if(info?.targetInfo?.targetId===x.targetId){x.page=p;break;}}finally{await cs.detach().catch(()=>{});}}if(!x.page)await new Promise(r=>setTimeout(r,50));}while(!x.page&&Date.now()<until&&browser.context===x.context);
   if(!still(x))throw Error('identity');
   x.page.on('popup',p=>{x.popups.add(p);void p.close().catch(()=>{});});
   x.guard=r=>{const q=r.request();if(q.isNavigationRequest()){let p;try{p=q.frame().page();}catch{}if(!prev.has(p)&&p!==x.page)return r.abort();}return r.fallback();};
   await x.context.route('**/*',x.guard);
   await x.page.route('**/*',r=>{const q=r.request();if(q.isNavigationRequest()&&!pageAllowed(q.url(),origins))return r.abort();return r.fallback();});
   await x.page.goto(urlDeAcceso('tiktok',fixtureOrigin),{waitUntil:'domcontentloaded',timeout:7000});
   if(!still(x)||!pageAllowed(x.page.url(),origins))throw Error('identity');
   // frame() may choose the specific official QR button once, including delayed loading.
   const r=await frame(x);
   if(r.status!==200){await close(x);return r;}
   x.timer=setTimeout(()=>{x.expired=true;if(!x.busy)void close(x);},Math.max(1,x.expires-Date.now()));x.timer.unref?.();
   return r;
  }catch{await close(x);return bad(502,'No confirmé el QR privado. No se inició sesión ni se movió otra pestaña.');}
  finally{opening=false;x.busy=false;if(x.expired&&s===x)void close(x);}
 }
 async function execute(cmd){
  if(!cmd||typeof cmd!=='object'||Array.isArray(cmd)||!['abrir','estado','cerrar'].includes(cmd.accion))return bad(400,'Control QR no permitido.');
  if(cmd.accion==='abrir'){if(Object.keys(cmd).length!==1)return bad(400,'Control QR no permitido.');return open();}
  if(Object.keys(cmd).length!==2||typeof cmd.tabId!=='string'||!/^tiktok-qr-[0-9a-f-]{36}$/.test(cmd.tabId))return bad(400,'Control QR no permitido.');
  const x=s;if(!x||cmd.tabId!==x.id||x.expired)return bad(409,'La vista privada expiró o no coincide.');
  if(x.busy)return bad(409,'Espera la vista privada.');
  x.busy=true;
  try{
   if(cmd.accion==='cerrar'){await close(x);return s===x?bad(502,'No confirmé el cierre; el bloqueo continúa.'):good({cerrado:true});}
   if(!still(x)){await close(x);return bad(409,'Cambió el contexto; se cerró la vista privada.');}
   return await frame(x);
  }catch{return bad(502,'No se confirmó la vista privada.');}
  finally{x.busy=false;if(x.expired&&s===x)void close(x);}
 }
 return {activo,execute};
}
export async function resolverMonitorTikTokQrPrivado(input,deps){
 const g=deps.verify(input?.ticket,'tiktok-qr-privado');
 if(!g||!Number.isSafeInteger(deps.tenantId)||deps.tenantId<1||g.sub!==deps.tenantId||!deps.enabled)return bad(401,'Vista privada no autorizada.');
 return deps.monitor.execute(g.command);
}
