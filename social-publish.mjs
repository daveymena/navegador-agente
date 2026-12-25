import { createHash, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// Publicación en Instagram, TikTok y Telegram con la sesión ya abierta, y
// apertura de la pantalla de acceso para que el dueño inicie sesión él mismo.
// El diario (huella) se escribe ANTES del clic final. Nunca se escriben
// contraseñas ni se envía un formulario de login desde aquí.
// Contrato de VentasPro: docs/social-publish-contract.md de ese repo.
// Forma local, incluido open-login: docs/social-publish.md.

export const REDES = ['telegram', 'instagram', 'tiktok'];
export const REDES_ACCESO = ['facebook', 'instagram', 'tiktok', 'telegram'];

export const LOGIN_URL = {
  facebook: 'https://www.facebook.com/login',
  instagram: 'https://www.instagram.com/accounts/login/',
  tiktok: 'https://www.tiktok.com/login',
  telegram: 'https://web.telegram.org/a/',
};
export const HOME_URL = {
  instagram: 'https://www.instagram.com/',
  tiktok: 'https://www.tiktok.com/tiktokstudio/upload',
  telegram: 'https://web.telegram.org/a/',
};

const COOKIES = {
  facebook: ['c_user'],
  instagram: ['sessionid'],
  tiktok: ['sessionid', 'sid_tt'],
  telegram: ['stel_ssid', 'stel_token'],
};
const ORIGENES_COOKIE = {
  facebook: ['https://www.facebook.com'],
  instagram: ['https://www.instagram.com'],
  tiktok: ['https://www.tiktok.com'],
  telegram: ['https://web.telegram.org'],
};
const HOST = {
  facebook: /^(?:www\.|m\.)?facebook\.com$/i,
  instagram: /^(?:www\.|m\.)?instagram\.com$/i,
  tiktok: /^(?:www\.|vm\.)?tiktok\.com$/i,
  telegram: /^(?:web\.telegram\.org|t\.me|telegram\.me)$/i,
};
const RUTA_RETO = {
  facebook: /^\/(?:checkpoint|two_step_verification|confirmemail)(?:[/.]|$)/i,
  instagram: /^\/(?:challenge|accounts\/suspended|accounts\/disabled)(?:[/.]|$)/i,
  tiktok: /^\/login\/(?:verify|checkpoint)|\/captcha/i,
};
const RUTA_LOGIN = {
  facebook: /^\/login(?:[/.]|$)/i,
  instagram: /^\/accounts\/login(?:[/.]|$)/i,
  tiktok: /^\/login(?:[/.]|$)/i,
};

const OK_TEXTO = {
  instagram: /se comparti[oó] tu publicaci[oó]n|tu publicaci[oó]n se (ha )?comparti[oó]|your post has been shared|\bpost shared\b/i,
  tiktok: /se public[oó] tu (video|publicaci[oó]n|foto)|your (video|photo)s? (has been|was) (posted|uploaded)|\bvideo published\b|publicaci[oó]n publicada/i,
  telegram: /mensaje enviado|message sent|se envi[oó] el mensaje/i,
};
const REVISION = /en revisi[oó]n|pendiente de revisi[oó]n|under review|being reviewed|se est[aá] revisando|bandeja del creador/i;
const FALLO = /no se pudo (compartir|publicar|subir|enviar)|no pudimos (compartir|publicar|subir|enviar)|couldn.?t (share|post|upload|send)|could not (share|post|upload)|upload failed|something went wrong|algo sali[oó] mal/i;
const BOTON_FINAL = {
  instagram: /^(compartir|share)$/i,
  tiktok: /^(publicar|post|publish)$/i,
  telegram: /^(enviar|send)$/i,
};
const ELEGIR = {
  instagram: /^(seleccionar del ordenador|seleccionar de la computadora|seleccionar desde el ordenador|select from computer|select from device)$/i,
  tiktokFotos: /^(seleccionar fotos|select photos|upload photos|subir fotos)$/i,
  tiktokVideo: /^(seleccionar video|select video|upload video|subir video)$/i,
  telegram: /^(adjuntar|attach)$/i,
};

const MAX_IMAGEN = 8 * 1024 * 1024;
const MAX_VIDEO = 64 * 1024 * 1024;
const MAX_TOTAL = 80 * 1024 * 1024;
const espera = ms => new Promise(r => setTimeout(r, ms));

export function huellaSocial(c) {
  return createHash('sha256').update(JSON.stringify({
    aprobacion: c.aprobacion,
    caption: c.caption,
    network: c.network,
    productId: c.productId,
  })).digest('hex');
}

export function origenDePruebaSocial(env = process.env) {
  if (env.NODE_ENV === 'production') return null;
  const raw = String(env.VENTASPRO_SOCIAL_TEST_URL || '').replace(/\/$/, '');
  return /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/.test(raw) ? raw : null;
}

export function urlDeAcceso(network, origen = null) {
  if (!REDES_ACCESO.includes(network)) return null;
  return origen ? origen + '/login/' + network : LOGIN_URL[network];
}

function mediaError(message) {
  const error = new Error(message);
  error.code = 'media';
  return error;
}

function ipPrivada(ip) {
  const n = String(ip || '').toLowerCase();
  if (n.includes(':')) return n === '::' || n === '::1' || n.startsWith('fc') || n.startsWith('fd') || n.startsWith('fe80:');
  const p = n.split('.').map(Number);
  if (p.length !== 4 || p.some(x => !Number.isInteger(x) || x < 0 || x > 255)) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function hostProhibido(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  return isIP(h) ? ipPrivada(h) : false;
}

export function urlDeMedioPermitida(raw, { allowHttpOrigin = null } = {}) {
  if (typeof raw !== 'string' || !raw || raw.length > 2000 || /\s/.test(raw)) return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.username || u.password || u.hash) return null;
  if (allowHttpOrigin && u.origin === allowHttpOrigin && u.protocol === 'http:') return u;
  if (u.protocol !== 'https:' || (u.port && u.port !== '443') || hostProhibido(u.hostname)) return null;
  return u;
}

function hexIgual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function interpretarDestino(valor) {
  if (typeof valor !== 'string' || !valor.trim()) return null;
  const t = valor.trim();
  if (/^@?[A-Za-z][A-Za-z0-9_]{3,31}$/.test(t)) return { id: t.replace(/^@/, '') };
  let u;
  try { u = new URL(t); } catch { return null; }
  const host = u.hostname.replace(/^www\./i, '');
  if (host === 't.me' || host === 'telegram.me') {
    const p = u.pathname.split('/').filter(Boolean);
    if (!p.length || ['c', 'share', 'addstickers', 'login', 'joinchat'].includes(p[0])) return null;
    const name = p[0] === 's' ? p[1] : p[0];
    if (name && /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(name)) return { id: name };
    return null;
  }
  if (host === 'web.telegram.org') {
    const m = decodeURIComponent(u.hash).match(/@([A-Za-z][A-Za-z0-9_]{3,31})/);
    if (m) return { id: m[1] };
  }
  return null;
}

export function destinoTelegram(command) {
  for (const campo of [command?.destination, command?.chat]) {
    if (campo == null || campo === '') continue;
    const d = interpretarDestino(campo);
    if (d) return d;
    return { invalido: true };
  }
  return interpretarDestino(command?.link);
}

export function validarPedidoSocial(cmd, { allowHttpOrigin = null } = {}) {
  const mal = (error) => ({ ok: false, error });
  if (!cmd || typeof cmd !== 'object') return mal('Falta el pedido de publicación.');
  if (!REDES.includes(cmd.network)) return mal('La red no es telegram, instagram ni tiktok.');
  if (!Number.isSafeInteger(cmd.productId) || cmd.productId < 1) return mal('El producto no es válido.');
  if (typeof cmd.caption !== 'string' || cmd.caption.length < 1 || cmd.caption.length > 2200) return mal('El texto debe tener entre 1 y 2200 caracteres.');
  if (typeof cmd.price !== 'number' || !Number.isFinite(cmd.price) || cmd.price < 0 || cmd.price > 1e12) return mal('El precio no es válido.');
  if (typeof cmd.currency !== 'string' || !/^[A-Za-z]{3}$/.test(cmd.currency)) return mal('La moneda debe ser tres letras.');
  if (typeof cmd.link !== 'string' || (cmd.link !== '' && !urlDeMedioPermitida(cmd.link))) return mal('El enlace del producto no es un https válido.');
  if (!Array.isArray(cmd.media) || cmd.media.length > 10) return mal('Los archivos deben ser una lista de hasta 10.');
  const media = [];
  for (const item of cmd.media) {
    if (!item || (item.kind !== 'image' && item.kind !== 'video') || !urlDeMedioPermitida(item.url, { allowHttpOrigin })) {
      return mal('Un archivo no es un https de imagen o video.');
    }
    media.push({ url: item.url, kind: item.kind });
  }
  if (cmd.privacy !== 'public' && cmd.privacy !== 'private') return mal('La privacidad debe ser public o private.');
  if (typeof cmd.aprobacion !== 'string' || !/^[A-Za-z0-9_.:-]{6,120}$/.test(cmd.aprobacion)) return mal('La aprobación no es válida.');
  if (typeof cmd.huella !== 'string' || !/^[0-9a-f]{64}$/.test(cmd.huella)) return mal('La huella no es válida.');
  const esperada = huellaSocial({ aprobacion: cmd.aprobacion, caption: cmd.caption, network: cmd.network, productId: cmd.productId });
  if (!hexIgual(esperada, cmd.huella)) return mal('La huella no coincide con el producto, la red y el texto.');
  if(cmd.network==='tiktok'&&cmd.disclosure!=='own_brand')return mal('Falta aprobación explícita de divulgación comercial propia de TikTok.');
  if(cmd.network==='tiktok'&&(!usuarioTikTok(cmd.destination)||cmd.chat))return mal('Confirma la cuenta exacta de TikTok antes de publicar.');
  for (const campo of ['destination', 'chat']) {
    if(cmd.network==='tiktok')continue;
    if (cmd[campo] == null || cmd[campo] === '') continue;
    if (!interpretarDestino(cmd[campo])) return mal('El destino de Telegram no es válido.');
  }
  const command = {
    productId: cmd.productId, network: cmd.network, caption: cmd.caption, price: cmd.price, currency: cmd.currency,
    link: cmd.link, media, privacy: cmd.privacy, aprobacion: cmd.aprobacion, huella: cmd.huella,
  };
  if(cmd.network==='tiktok')command.disclosure=cmd.disclosure;
  if (typeof cmd.destination === 'string' && cmd.destination) command.destination = cmd.destination;
  if (typeof cmd.chat === 'string' && cmd.chat) command.chat = cmd.chat;
  return { ok: true, command };
}

function partir(href) {
  try {
    const u = new URL(href);
    return { host: u.hostname, path: u.pathname };
  } catch { return { host: '', path: '' }; }
}

export function paginaDeRed(network,href,fixtureOrigin=null) {
 try{
  const u=new URL(href);
  if(u.username||u.password)return false;
  if(fixtureOrigin&&u.origin===fixtureOrigin)return true;
  return u.protocol==='https:'&&!u.port&&!!HOST[network]?.test(u.hostname);
 }catch{return false;}
}
export function usuarioTikTok(value) {
 const x=typeof value==='string'?value.trim().replace(/^@/,'').toLowerCase():'';
 return /^[a-z0-9_](?:[a-z0-9_.]{0,22}[a-z0-9_])?$/.test(x)?x:null;
}
/** Solo el enlace visible de perfil PROPIO de la navegación de TikTok.
 * Nunca nombres de recomendaciones, perfiles de terceros, texto global ni cookies. */
export async function cuentaTikTokDePagina(page,{fixtureOrigin=null}={}) {
 const vacio={acceso:'sin_confirmar',username:null,fotos:false};
 if(!page||!paginaDeRed('tiktok',page.url(),fixtureOrigin))return vacio;
 const href=page.url(),fixture=fixtureOrigin&&new URL(href).origin===fixtureOrigin;
 const marca=fixture?await leerMarca(page):null;
 const cookieNames=await nombresDeCookie(page.context?.(),'tiktok');
 let pista=fixture?pistaDeMarca(marca,'tiktok'):await pistaDeContenido(page,'tiktok');
 if(!fixture){
   const reto=await page.evaluate(()=>[...document.querySelectorAll('iframe[src*="captcha" i],iframe[src*="verify" i],[role=dialog]')].some(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility==='visible'&&(e.tagName==='IFRAME'||/verify (?:that|to continue)|verifica que eres humano|captcha|security verification|verificaci[oó]n de seguridad/i.test((e.innerText||'').slice(0,500)));})).catch(()=>false);
   if(reto)pista='challenge';
 }
 const acceso=clasificarAcceso('tiktok',{href,cookieNames,pista});
 if(acceso!=='sesion_detectada')return {...vacio,acceso};
 const handles=await page.evaluate(()=>{
  const visible=n=>{const r=n.getBoundingClientRect();return r.width>0&&r.height>0&&r.left<innerWidth&&r.top<innerHeight&&r.right>0&&r.bottom>0&&getComputedStyle(n).visibility==='visible'&&!n.closest('[hidden],[aria-hidden=true],[inert]');};
  const out=[];
  for(const a of document.querySelectorAll('a[href]')){
   if(!visible(a))continue;
   const tag=String(a.getAttribute('data-e2e')||'');
   const label=(a.getAttribute('aria-label')||a.innerText||'').trim().replace(/\s+/g,' ');
   const propio=/^(?:mi perfil|my profile|perfil|profile|ver perfil|view profile)(?:\s+@[a-z0-9_.]+)?$/i.test(label)||/^(?:profile-icon|nav-profile|profile-link)$/i.test(tag);
   if(!propio||(!a.closest('header,nav,[role=navigation]')&&!/^(?:profile-icon|nav-profile|profile-link)$/i.test(tag)))continue;
   try{const u=new URL(a.href);const m=/^\/@([a-z0-9_.]{1,24})\/?$/i.exec(u.pathname);if(u.origin===location.origin&&m&&!u.search)out.push(m[1]);}catch{}
  }
  return out;
 }).catch(()=>[]);
 const names=[...new Set(handles.map(usuarioTikTok).filter(Boolean))];
 if(names.length!==1||page.url()!==href)return vacio;
 const upload=fixture||/^\/tiktokstudio\/upload(?:\/|$)/i.test(partir(href).path);
 const tabFotos=await page.getByRole('button',{name:/^(fotos|photos|photo)$/i}).filter({visible:true}).count().catch(()=>0);
 const selectorFotos=await page.getByRole('button',{name:/^(seleccionar fotos|select photos|upload photos|subir fotos)$/i}).filter({visible:true}).count().catch(()=>0);
 const fotos=upload&&tabFotos<=1&&selectorFotos<=1&&(tabFotos===1||selectorFotos===1);
 return {acceso:'sesion_detectada',username:names[0],fotos};
}
export async function cuentaTikTokNavegador(browser,fixtureOrigin=null){
 try{
  if(!browser?.ready||!browser.context)return {acceso:'sin_confirmar',username:null,fotos:false};
  const pages=(browser.context.pages?.()||[browser.page]).filter(p=>p&&!p.isClosed?.()&&paginaDeRed('tiktok',p.url(),fixtureOrigin)&&(fixtureOrigin?(/^\/(?:login\/tiktok|tiktok|@)/.test(partir(p.url()).path)):true));
  const active=browser.page,results=[];
  for(const p of pages.slice(0,20))results.push({p,...await cuentaTikTokDePagina(p,{fixtureOrigin})});
  const a=results.find(x=>x.p===active);if(a&&['inicio_requerido','verificacion_pendiente'].includes(a.acceso))return {acceso:a.acceso,username:null,fotos:false};
  const cuentas=[...new Set(results.map(x=>x.username).filter(Boolean))];if(cuentas.length===1)return {acceso:'sesion_detectada',username:cuentas[0],fotos:results.some(x=>x.username===cuentas[0]&&x.fotos)};
  if(cuentas.length>1)return {acceso:'sin_confirmar',username:null,fotos:false};
  const solo=results.length===1?results[0]:null;return {acceso:solo?.acceso||'sin_confirmar',username:null,fotos:false};
 }catch{return {acceso:'sin_confirmar',username:null,fotos:false};}
}

export function clasificarAcceso(network, { href = '', cookieNames = [], pista = null } = {}) {
  if (!REDES_ACCESO.includes(network)) return 'sin_confirmar';
  const { host, path } = partir(href);
  const aqui = HOST[network].test(host);
  if (aqui && RUTA_RETO[network]?.test(path)) return 'verificacion_pendiente';
  if (pista === 'challenge') return 'verificacion_pendiente';
  if (aqui && RUTA_LOGIN[network]?.test(path)) return 'inicio_requerido';
  if (pista === 'login') return 'inicio_requerido';
  const tengo = COOKIES[network].some(nombre => cookieNames.includes(nombre));
  if (tengo || pista === 'sesion') return 'sesion_detectada';
  return 'sin_confirmar';
}

async function nombresDeCookie(context, network) {
  if (!context?.cookies) return [];
  const nombres = [];
  for (const origen of ORIGENES_COOKIE[network] || []) {
    try {
      for (const c of await context.cookies(origen)) {
        if (c?.value && COOKIES[network].includes(c.name)) nombres.push(c.name);
      }
    } catch { /* la lectura de cookies no debe tumbar el monitor */ }
  }
  return nombres;
}

async function leerMarca(page) {
  try {
    return await page.locator('html').evaluate(el => ({
      red: el?.getAttribute?.('data-red') || '',
      sesion: el?.getAttribute?.('data-sesion') || '',
    }));
  } catch { return { red: '', sesion: '' }; }
}

async function pistaDeContenido(page, network) {
  let href = '';
  try { href = page.url(); } catch { return null; }
  if (!HOST[network].test(partir(href).host)) return null;
  const info = await page.evaluate(() => {
    const t = (document.body?.innerText || '').slice(0, 2500);
    return {
      t,
      pass: !!document.querySelector('input[type="password"]'),
      editable: !!document.querySelector('[contenteditable="true"]'),
    };
  }).catch(() => null);
  if (!info) return null;
  if (network === 'telegram') {
    if (/log in to telegram|inicia sesi[oó]n|c[oó]digo qr|qr code|n[uú]mero de tel[eé]fono|phone number/i.test(info.t) && !info.editable) return 'login';
    if (info.editable && !info.pass) return 'sesion';
  }
  if (info.pass && /log in|iniciar sesi[oó]n|contrase[nñ]a|password/i.test(info.t)) return 'login';
  return null;
}

function pistaDeMarca(marca, network) {
  if (!marca || marca.red !== network) return null;
  if (marca.sesion === 'login') return 'login';
  if (marca.sesion === 'challenge') return 'challenge';
  if (marca.sesion === 'ok') return 'sesion';
  return null;
}

export async function detectarSesiones(browser) {
  const vacio = () => ({ facebook: 'sin_confirmar', instagram: 'sin_confirmar', tiktok: 'sin_confirmar', telegram: 'sin_confirmar' });
  try {
    const page = browser?.page || null;
    const href = page ? page.url() : (browser?.state?.url || '');
    const marca = page ? await leerMarca(page) : { red: '', sesion: '' };
    const out = {};
    for (const network of REDES_ACCESO) {
      const cookieNames = await nombresDeCookie(browser?.context, network);
      let pista = pistaDeMarca(marca, network);
      if (!pista && page && HOST[network].test(partir(href).host)) pista = await pistaDeContenido(page, network);
      out[network] = clasificarAcceso(network, { href, cookieNames, pista });
    }
    return out;
  } catch { return vacio(); }
}

export async function detectarSesion(page, network) {
  const todas = await detectarSesiones({ page, context: page.context?.(), state: { url: page.url?.() || '' } });
  return todas[network] || 'sin_confirmar';
}

async function resolverIps(hostname) {
  if (isIP(hostname)) return [hostname];
  const filas = await lookup(hostname, { all: true, verbatim: true });
  return filas.map(f => f.address);
}

function tipoDe(buf, kind) {
  if (kind === 'image') {
    if (buf.length >= 3 && buf.subarray(0, 3).toString('hex') === 'ffd8ff') return { ext: 'jpg', mime: 'image/jpeg' };
    if (buf.length >= 8 && buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { ext: 'png', mime: 'image/png' };
    if (buf.length >= 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
    return null;
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString() === 'ftyp') return { ext: 'mp4', mime: 'video/mp4' };
  if (buf.length >= 4 && buf.subarray(0, 4).toString('hex') === '1a45dfa3') return { ext: 'webm', mime: 'video/webm' };
  return null;
}

async function leerCuerpo(res, max) {
  if (!res.body) throw mediaError('No pude descargar el archivo. No pulsé nada.');
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw mediaError('El archivo es demasiado grande. No pulsé nada.');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function bajarUno(raw, kind, opts) {
  const max = kind === 'video' ? MAX_VIDEO : MAX_IMAGEN;
  let actual = raw;
  for (let hop = 0; hop < 4; hop++) {
    const u = urlDeMedioPermitida(actual, opts);
    if (!u) throw mediaError('El enlace del archivo no está permitido. No pulsé nada.');
    if (!opts.allowHttpOrigin) {
      let ips = [];
      try { ips = await resolverIps(u.hostname); } catch { throw mediaError('No pude comprobar el enlace del archivo. No pulsé nada.'); }
      if (!ips.length || ips.some(ipPrivada)) throw mediaError('El enlace del archivo no está permitido. No pulsé nada.');
    }
    const res = await fetch(u.href, {
      redirect: 'manual',
      signal: AbortSignal.timeout(opts.timeoutMs || 20_000),
      headers: { accept: kind === 'image' ? 'image/*,*/*;q=0.8' : 'video/*,*/*;q=0.8' },
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!loc) throw mediaError('No pude descargar el archivo. No pulsé nada.');
      actual = new URL(loc, u).href;
      continue;
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      throw mediaError('No pude descargar el archivo. No pulsé nada.');
    }
    const anunciado = Number(res.headers.get('content-length'));
    if (Number.isFinite(anunciado) && anunciado > max) {
      await res.body?.cancel().catch(() => {});
      throw mediaError('El archivo es demasiado grande. No pulsé nada.');
    }
    const buffer = await leerCuerpo(res, max);
    const tipo = tipoDe(buffer, kind);
    if (!tipo) throw mediaError('El archivo no es una imagen o un video válido. No pulsé nada.');
    return { buffer, mimeType: tipo.mime, ext: tipo.ext, kind };
  }
  throw mediaError('Demasiados redireccionamientos al descargar. No pulsé nada.');
}

export async function descargarMedios(media, { allowHttpOrigin = null, timeoutMs = 20_000 } = {}) {
  const files = [];
  let total = 0;
  let foto = 0;
  let video = 0;
  for (const item of media) {
    const bajado = await bajarUno(item.url, item.kind, { allowHttpOrigin, timeoutMs });
    total += bajado.buffer.length;
    if (total > MAX_TOTAL) throw mediaError('Los archivos juntos son demasiado grandes. No pulsé nada.');
    const n = bajado.kind === 'video' ? ++video : ++foto;
    const prefijo = bajado.kind === 'video' ? 'video-' : 'foto-';
    files.push({ name: prefijo + n + '.' + bajado.ext, mimeType: bajado.mimeType, buffer: bajado.buffer, kind: bajado.kind });
  }
  return files;
}

function reglaDeMedios(network, files) {
  const images = files.filter(f => f.kind === 'image');
  const videos = files.filter(f => f.kind === 'video');
  if (network === 'instagram') {
    if (videos.length || images.length < 1) {
      return { ok: false, reason: 'Instagram en el navegador publica de 1 a 10 fotos en el feed, sin video. No pulsé compartir.' };
    }
    return { ok: true, files: images };
  }
  if (network === 'tiktok') {
    if (videos.length === 1 && images.length === 0) return { ok: true, files: videos, modo: 'video' };
    if (videos.length === 0 && images.length >= 1) return { ok: true, files: images, modo: 'fotos' };
    return { ok: false, reason: 'TikTok necesita un video o fotos, no las dos cosas. No pulsé publicar.' };
  }
  return { ok: true, files };
}

function fallo(reason, evidencia = reason) {
  return { estado: 'error', published: false, repetido: false, reason, evidencia: String(evidencia || reason).slice(0, 180) };
}

function desdeDiario(previo) {
  const aMedias = !previo || previo.estado === 'intentando' || previo.estado === 'incierto';
  const estado = aMedias ? 'incierto' : previo.estado;
  const published = estado === 'publicado' || estado === 'en_revision';
  return {
    estado, published, repetido: true,
    ...(previo?.url ? { url: previo.url } : {}),
    ...(previo?.postId ? { postId: previo.postId } : {}),
    evidencia: previo?.evidencia || '',
    reason: 'Esta aprobación ya se usó (' + (previo?.estado || 'desconocido') + '). No volví a pulsar.',
  };
}

function urlLimpia(href) {
  try {
    const u = new URL(href);
    u.username = '';
    u.password = '';
    u.search = '';
    return u.origin + u.pathname + u.hash;
  } catch { return ''; }
}

function rastro(network, href) {
  try {
    const u = new URL(href);
    if (network === 'instagram') {
      const m = u.pathname.match(/\/(?:p|reel)\/([A-Za-z0-9_-]{5,})\/?$/);
      if (m) return { url: u.origin + u.pathname, postId: m[1] };
    }
    if (network === 'tiktok') {
      const m = u.pathname.match(/\/(?:@[^/]+\/)?(?:video|photo)\/(\d+)/);
      if (m) return { url: u.origin + u.pathname, postId: m[1] };
    }
  } catch { /* la URL de la pestaña no siempre es parseable */ }
  return null;
}

async function controlUnico(page, role, name) {
  const loc = page.getByRole(role, { name }).filter({ visible: true });
  await loc.first().waitFor({ timeout: 800 }).catch(() => {});
  const count = await loc.count();
  if (count !== 1) return { count, enabled: false, loc: null };
  const el = loc.first();
  const enabled = await el.isEnabled().catch(() => false) && await el.getAttribute('aria-disabled') !== 'true';
  return { count: 1, enabled, loc: el };
}
const botonUnico = (page, name) => controlUnico(page, 'button', name);

async function textbox(page, name) {
  const loc = page.getByRole('textbox', { name }).filter({ visible: true });
  if (await loc.count() !== 1) return null;
  return loc.first();
}

async function leerValor(loc) {
  return loc.evaluate(el => {
    if ((el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') && typeof el.value === 'string') return el.value;
    return el.textContent ?? '';
  }).catch(() => null);
}

async function escribir(loc, text) {
  try { await loc.fill(String(text), { timeout: 4000 }); } catch { return false; }
  if (await leerValor(loc) === text) return true;
  try {
    await loc.evaluate((el, value) => {
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') el.value = value;
      else el.textContent = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, String(text));
  } catch { return false; }
  return await leerValor(loc) === text;
}

async function cuerpo(page) {
  return page.locator('body').innerText().catch(() => '');
}

async function subirArchivos(page, files, nombre, tipoAceptado=null) {
  const acepta=async el=>{
    if(!tipoAceptado)return true;
    const accept=String(await el.getAttribute('accept')||'').toLowerCase().split(',').map(x=>x.trim());
    return accept.some(x=>tipoAceptado==='image'?x.startsWith('image/')||/^\.(jpe?g|png|webp|heic)$/.test(x):x.startsWith('video/')||/^\.(mp4|mov|webm)$/.test(x));
  };
  const boton = await botonUnico(page, nombre);
  const payload = files.map(f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer }));
  if (boton.count === 1 && boton.enabled) {
    try {
      const [fc] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 5000 }),
        boton.loc.click({ timeout: 4000 }),
      ]);
      if(!await acepta(fc.element()))return {ok:false,reason:'El selector no confirma el formato solicitado. No subí nada.'};
      if (!fc.isMultiple() && files.length > 1) return { ok: false, reason: 'El selector no acepta varios archivos juntos. No publiqué.' };
      await fc.setFiles(payload);
      return { ok: true };
    } catch { return { ok: false, reason: 'No se abrió el selector de archivos. No publiqué.' }; }
  }
  if (boton.count > 1) return { ok: false, reason: 'Hay más de un botón para adjuntar. No subí nada.' };
  const inputs = page.locator('input[type=file]');
  if (await inputs.count() !== 1) return { ok: false, reason: 'No encontré un único selector de archivos. No publiqué.' };
  const input = inputs.first();
  if(!await acepta(input))return {ok:false,reason:'El selector no confirma el formato solicitado. No subí nada.'};
  if ((await input.getAttribute('multiple')) === null && files.length > 1) return { ok: false, reason: 'El selector no acepta varios archivos juntos. No publiqué.' };
  try { await input.setInputFiles(payload, { timeout: 5000 }); }
  catch { return { ok: false, reason: 'No pude entregar los archivos al formulario. No publiqué.' }; }
  return { ok: true };
}

async function confirmarCarga(page, alive) {
  const deadline = Date.now() + 8000;
  const pista = /pie de foto|write a caption|caption|descripci|a[nñ]ade una|comentario/i;
  while (Date.now() < deadline) {
    if (!alive()) return false;
    if (await page.getByRole('textbox', { name: pista }).filter({ visible: true }).count() >= 1) return true;
    const next = await botonUnico(page, /^(siguiente|next)$/i);
    if (next.count === 1) return true;
    const t = await cuerpo(page);
    if (/fotos?\s*·\s*[1-9]|archivos?\s*·\s*[1-9]|adjuntad|seleccionad/i.test(t)) return true;
    await espera(200);
  }
  return false;
}

async function prepararInstagram(page, caption, files, alive) {
  if (!alive()) return { ok: false, result: fallo('pausa', 'Se pausó el control. No pulsé compartir.') };
  let elegir = await botonUnico(page, ELEGIR.instagram);
  if (elegir.count !== 1) {
    for (const role of ['button', 'link']) {
      const crear = await controlUnico(page, role, /^(nueva publicaci[oó]n|crear|create|new post)$/i);
      if (crear.count === 1 && crear.enabled) {
        await crear.loc.click({ timeout: 4000 });
        await espera(400);
        break;
      }
    }
  }
  const subida = await subirArchivos(page, files, ELEGIR.instagram);
  if (!subida.ok) return { ok: false, result: fallo('archivos', subida.reason) };
  if (!await confirmarCarga(page, alive)) return { ok: false, result: fallo('archivos', 'No vi las fotos en el formulario. No pulsé compartir.') };
  for (let i = 0; i < 4; i++) {
    if (!alive()) return { ok: false, result: fallo('pausa', 'Se pausó el control. No pulsé compartir.') };
    const pie = await textbox(page, /pie de foto|write a caption|caption/i);
    if (pie) {
      if (!await escribir(pie, caption)) return { ok: false, result: fallo('texto', 'No pude dejar el pie de foto exacto. No pulsé compartir.') };
      return { ok: true };
    }
    const next = await botonUnico(page, /^(siguiente|next)$/i);
    if (next.count !== 1) break;
    if (!next.enabled) return { ok: false, result: fallo('siguiente', 'Siguiente está deshabilitado. No pulsé compartir.') };
    await next.loc.click({ timeout: 4000 });
    await espera(350);
  }
  return { ok: false, result: fallo('texto', 'No encontré el campo del pie de foto. No pulsé compartir.') };
}

async function fijarPrivacidad(page, privacy,soloLeer=false) {
  const name = privacy === 'private' ? /^(solo yo|only me)\b/i : /^(p[uú]blico|everyone|public)\b/i;
  for (const role of ['radio', 'button', 'option']) {
    const loc = page.getByRole(role, { name }).filter({ visible: true });
    if (await loc.count() !== 1) continue;
    const el = loc.first();
    const marcado = () => el.evaluate(n => n.checked === true || n.getAttribute('aria-checked') === 'true' || n.getAttribute('aria-pressed') === 'true');
    if (!await marcado()&&!soloLeer) await el.click({ timeout: 3000 });
    if (await marcado()) return true;
  }
  return false;
}

// TikTok requires promotional content disclosure even for your own business.
// Only exact native controls. Never authorize ads or third-party partnerships.
async function verificarDivulgacionTikTok(page, command, alive, soloLeer=false) {
  if(command.disclosure!=='own_brand'||!alive())return false;
  const unico=async(roles,name)=>{
    const items=[];for(const role of roles){const loc=page.getByRole(role,{name}).filter({visible:true});for(let i=0;i<await loc.count();i++)items.push(loc.nth(i));}
    return items.length===1?items[0]:null;
  };
  const marcado=async(el)=>!!el&&await el.evaluate(n=>n.checked===true||n.getAttribute('aria-checked')==='true'||n.getAttribute('aria-pressed')==='true');
  const control=()=>unico(['checkbox','switch'],/^(disclose post content|disclose commercial content|divulgar contenido comercial|aviso sobre el contenido|aviso sobre contenido comercial)$/i);
  let divulgar=await control();
  if(!divulgar&&!soloLeer){const mas=await botonUnico(page,/^(show more|mostrar m[aá]s)$/i);if(mas.count===1&&mas.enabled&&alive()){await mas.loc.click({timeout:3000});divulgar=await control();}}
  if(!divulgar)return false;
  if(!await marcado(divulgar)&&!soloLeer&&alive())await divulgar.click({timeout:3000});
  if(!await marcado(divulgar))return false;
  const propia=await unico(['radio','checkbox'],/^(your brand|own brand|tu marca|marca propia)$/i);
  const tercero=await unico(['radio','checkbox'],/^(branded content|contenido de marca)$/i);
  if(!propia||!tercero||await marcado(tercero))return false;
  if(!await marcado(propia)&&!soloLeer&&alive())await propia.click({timeout:3000});
  return alive()&&await marcado(divulgar)&&await marcado(propia)&&!await marcado(tercero);
}
async function prepararTikTok(page, command, files, modo, alive) {
  if (!alive()) return { ok: false, result: fallo('pausa', 'Se pausó el control. No pulsé publicar.') };
  const tabName = modo === 'video' ? /^(video)$/i : /^(fotos|photos|photo)$/i;
  const tab = await botonUnico(page, tabName);
  if (tab.count === 1 && tab.enabled && await tab.loc.getAttribute('aria-pressed') !== 'true') {
    await tab.loc.click({ timeout: 3000 });
    await espera(300);
  }
  if(modo==='fotos'){
    const foto=await botonUnico(page,ELEGIR.tiktokFotos);
    if(foto.count!==1||!foto.enabled)return {ok:false,result:fallo('medios','TikTok Studio no mostró un selector explícito de fotos. Usa un video del catálogo. No subí nada.')};
  }
  const subida = await subirArchivos(page, files, modo === 'video' ? ELEGIR.tiktokVideo : ELEGIR.tiktokFotos,modo==='video'?'video':'image');
  if (!subida.ok) return { ok: false, result: fallo('archivos', subida.reason) };
  if (!await confirmarCarga(page, alive)) return { ok: false, result: fallo('archivos', 'No vi el archivo en TikTok. No pulsé publicar.') };
  const pie = await textbox(page, /descripci|caption|a[nñ]ade una|add a caption/i);
  if (!pie || !await escribir(pie, command.caption)) return { ok: false, result: fallo('texto', 'No pude dejar el texto exacto. No pulsé publicar.') };
  if (!await fijarPrivacidad(page, command.privacy)) return { ok: false, result: fallo('privacidad', 'No pude dejar la visibilidad pedida. No pulsé publicar.') };
  if(!await verificarDivulgacionTikTok(page,command,alive))return {ok:false,result:fallo('divulgacion_comercial','TikTok Studio no confirmó la divulgación de marca propia. Revisa el ajuste nativo. No publiqué.')};
  return { ok: true };
}

function mismoChat(titulo, id) {
  return titulo.trim().replace(/^@/, '').toLowerCase() === String(id || '').toLowerCase();
}

async function tituloDelChat(page) {
  const marca = page.locator('[data-chat-title]').filter({ visible: true });
  if (await marca.count() === 1) return (await marca.first().innerText()).trim();
  const h = page.getByRole('heading').filter({ visible: true });
  if (await h.count() === 1) return (await h.first().innerText()).trim();
  return '';
}

async function asegurarChat(page, command, alive) {
  const dest = destinoTelegram(command);
  if (dest?.invalido) return { ok: false, reason: 'destino_no_indicado', detail: 'El destino de Telegram no es válido. No envié nada.' };
  const listo = async () => {
    const box = await textbox(page, /^(mensaje|message)$/i);
    const titulo = await tituloDelChat(page);
    if (box && (!dest || mismoChat(titulo, dest.id))) return { ok: true, titulo };
    return null;
  };
  const ya = await listo();
  if (ya) return ya;
  if (!dest) return { ok: false, reason: 'destino_no_indicado', detail: 'No hay un chat abierto y el pedido no trae un canal de Telegram. No envié nada.' };
  if (!alive()) return { ok: false, reason: 'pausa', detail: 'Se pausó el control. No envié nada.' };
  const buscador = await textbox(page, /^(buscar|search)$/i);
  if (!buscador) return { ok: false, reason: 'destino_no_indicado', detail: 'No pude abrir el canal indicado. Ábrelo en Telegram Web antes de confirmar. No envié nada.' };
  if (!await escribir(buscador, dest.id)) return { ok: false, reason: 'destino_no_indicado', detail: 'No pude buscar el canal. No envié nada.' };
  await espera(300);
  const nombre = new RegExp('^@?' + dest.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
  let elegido = await botonUnico(page, nombre);
  if (elegido.count !== 1) elegido = await controlUnico(page, 'link', nombre);
  if (elegido.count !== 1 || !elegido.enabled) return { ok: false, reason: 'destino_no_indicado', detail: 'No hay un único chat con ese nombre. No envié nada.' };
  await elegido.loc.click({ timeout: 4000 });
  await espera(400);
  const abierto = await listo();
  if (!abierto) return { ok: false, reason: 'destino_no_indicado', detail: 'El chat abierto no coincide con el canal pedido. No envié nada.' };
  return abierto;
}

async function prepararTelegram(page, command, files, alive) {
  const chat = await asegurarChat(page, command, alive);
  if (!chat.ok) return { ok: false, result: fallo(chat.reason, chat.detail) };
  let captionBox = null;
  if (files.length) {
    const subida = await subirArchivos(page, files, ELEGIR.telegram);
    if (!subida.ok) return { ok: false, result: fallo('archivos', subida.reason) };
    const limite = Date.now() + 2500;
    while (Date.now() < limite && !captionBox) {
      captionBox = await textbox(page, /comentario|caption|comment/i);
      if (captionBox) break;
      await espera(200);
    }
  }
  const box = captionBox || await textbox(page, /^(mensaje|message)$/i);
  if (!box || !await escribir(box, command.caption)) return { ok: false, result: fallo('texto', 'No pude dejar el texto exacto. No pulsé enviar.') };
  return { ok: true, titulo: chat.titulo || '' };
}

function fraseNueva(pattern, before, after) {
  const hit = String(after || '').match(pattern);
  if (!hit) return '';
  if (pattern.test(String(before || ''))) return '';
  return hit[0].replace(/\s+/g, ' ').trim().slice(0, 160);
}

async function mensajesCon(page, needle) {
  if (!needle) return 0;
  return page.locator('[data-mensajes], .message, .Message').filter({ hasText: needle }).count().catch(() => 0);
}

async function observar(page, command, ctx) {
  const { ledger, key, meta, waitMs, alive, baseline, hrefAntes, msgsAntes, titulo } = ctx;
  const guardar = (value) => { try { ledger.set(key, { ...meta, ...value, at: ctx.now() }); } catch { /* la reserva ya existe */ } };
  const deadline = Date.now() + waitMs;
  let errorVisto = '';
  const aguja = command.caption.split('\n').map(s => s.trim()).find(Boolean)?.slice(0, 80) || '';
  while (Date.now() < deadline) {
    if (!alive()) break;
    await espera(400);
    let href = '';
    try { href = page.url(); } catch { /* la pestaña pudo cerrarse */ }
    const after = await cuerpo(page);
    let id = rastro(command.network, href);
    if(command.network==='tiktok'){
      const exacto=/^\/@([^/]+)\/(?:video|photo)\/(\d+)\/?$/i.exec(partir(href).path);
      if(!paginaDeRed('tiktok',href,ctx.fixtureOrigin)||href===hrefAntes||!exacto||usuarioTikTok(exacto[1])!==usuarioTikTok(command.destination))id=null;
    }
    const ok = fraseNueva(OK_TEXTO[command.network], baseline, after);
    const revision = fraseNueva(REVISION, baseline, after);
    const falloTxt = fraseNueva(FALLO, baseline, after);
    if (falloTxt) errorVisto = falloTxt;
    let telegramOk = false;
    if (command.network === 'telegram' && aguja) {
      const ahora = await mensajesCon(page, aguja);
      telegramOk = ahora > msgsAntes;
    }
    if(command.network==='tiktok'&&revision&&paginaDeRed('tiktok',href,ctx.fixtureOrigin)){
      const value={estado:'en_revision',url:id?.url||'',postId:id?.postId,evidencia:revision};guardar(value);
      return {estado:'en_revision',published:true,repetido:false,evidencia:revision,...(value.url?{url:value.url}:{}),...(value.postId?{postId:value.postId}:{})};
    }
    if (command.network==='tiktok'?!!id&&!!ok:(ok || id || telegramOk)) {
      const url = id?.url || (command.network === 'telegram' ? urlLimpia(href) : '');
      const evidencia = ok || (telegramOk ? ('El mensaje apareció en el chat' + (titulo ? ' «' + titulo.slice(0, 40) + '»' : '') + '.') : 'La red abrió la publicación.');
      const value = { estado: 'publicado', url, postId: id?.postId, evidencia };
      guardar(value);
      return { estado: 'publicado', published: true, repetido: false, evidencia, ...(url ? { url } : {}), ...(id?.postId ? { postId: id.postId } : {}) };
    }
    if (revision&&command.network!=='tiktok') {
      const value = { estado: 'en_revision', url: id?.url || '', postId: id?.postId, evidencia: revision };
      guardar(value);
      return { estado: 'en_revision', published: true, repetido: false, evidencia: revision, ...(value.url ? { url: value.url } : {}), ...(id?.postId ? { postId: id.postId } : {}) };
    }
  }
  if (errorVisto) {
    guardar({ estado: 'error', evidencia: errorVisto });
    return fallo('error_red', errorVisto);
  }
  guardar({ estado: 'incierto', evidencia: '' });
  return {
    estado: 'incierto', published: false, repetido: false,
    reason: 'Pulsé una vez, pero no vi la confirmación. No reintenté para evitar un duplicado.',
    evidencia: 'Pulsé una vez, pero no vi la confirmación. No reintenté para evitar un duplicado.',
  };
}

export async function publishSocialPost(page, command, opts = {}) {
  const alive = opts.alive || (() => true);
  const now = opts.now || (() => new Date().toISOString());
  const waitMs = opts.waitMs ?? 20_000;
  const ledger = opts.ledger;
  let reservado = false;
  let key = '';
  let meta = {};
  try {
    const pedido = validarPedidoSocial(command, { allowHttpOrigin: opts.allowHttpOrigin || null });
    if (!pedido.ok) return fallo('validacion', pedido.error);
    const cmd = pedido.command;
    if (!ledger?.get || !ledger?.set) return fallo('registro', 'No puedo comprobar publicaciones anteriores. No pulsé nada.');
    key = cmd.huella;
    let previo;
    try { previo = ledger.get(key); }
    catch { return fallo('registro', 'No puedo comprobar publicaciones anteriores. No pulsé nada.'); }
    if (previo) return desdeDiario(previo);
    if (!alive()) return fallo('pausa', 'Se pausó el control. No pulsé nada.');
    const cuentaExacta=async(esperar=false)=>{
      const limite=Date.now()+(esperar?4000:0);
      do{
        const cuenta=await cuentaTikTokDePagina(page,{fixtureOrigin:opts.allowHttpOrigin||null});
        if(cuenta.acceso==='sesion_detectada')return cuenta.username===usuarioTikTok(cmd.destination);
        if(cuenta.acceso==='inicio_requerido'||cuenta.acceso==='verificacion_pendiente'||!alive())return false;
        if(esperar)await espera(250);
      }while(Date.now()<limite);
      return false;
    };
    if(cmd.network==='tiktok'&&!await cuentaExacta())return fallo('sesion_no_iniciada','No confirmé la cuenta exacta de TikTok en esta pestaña. No publiqué.');

    let crudos;
    try { crudos = await (opts.download || descargarMedios)(cmd.media, { allowHttpOrigin: opts.allowHttpOrigin || null }); }
    catch (error) {
      return fallo('medios', error?.code === 'media' ? error.message : 'No pude descargar los archivos. No pulsé nada.');
    }
    const regla = reglaDeMedios(cmd.network, crudos);
    if (!regla.ok) return fallo('medios', regla.reason);

    const dest = cmd.network === 'telegram' ? destinoTelegram(cmd) : null;
    const hogar = typeof opts.targetFor === 'function' ? opts.targetFor(cmd.network) : null;
    const destinoUrl = hogar || (cmd.network === 'telegram' && dest?.id
      ? 'https://web.telegram.org/a/#@' + dest.id
      : HOME_URL[cmd.network]);
    try { await page.goto(destinoUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 }); }
    catch { return fallo('pagina', 'No pude abrir la red. No pulsé nada.'); }
    if (!alive()) return fallo('pausa', 'Se pausó el control. No pulsé nada.');

    let acceso = 'sin_confirmar';
    const limiteAcceso = Date.now() + 10_000;
    while (Date.now() < limiteAcceso) {
      if (!alive()) return fallo('pausa', 'Se pausó el control. No pulsé nada.');
      acceso = await detectarSesion(page, cmd.network);
      if (acceso !== 'sin_confirmar') break;
      await espera(400);
    }
    if (acceso === 'verificacion_pendiente') return fallo('verificacion_pendiente', 'La red pide una verificación. Resuélvela en el monitor. No pulsé publicar.');
    if (acceso !== 'sesion_detectada') return fallo('sesion_no_iniciada', 'La sesión no está iniciada. No escribí credenciales ni pulsé publicar.');

    if(cmd.network==='tiktok'&&!await cuentaExacta(true))return fallo('sesion_no_iniciada','TikTok Studio no mostró la cuenta aprobada. No publiqué.');
    const preparado = cmd.network === 'instagram' ? await prepararInstagram(page, cmd.caption, regla.files, alive)
      : cmd.network === 'tiktok' ? await prepararTikTok(page, cmd, regla.files, regla.modo, alive)
      : await prepararTelegram(page, cmd, regla.files, alive);
    if (!preparado.ok) return preparado.result;
    if (!alive()) return fallo('pausa', 'Se pausó el control antes de publicar. No pulsé el botón final.');

    if(cmd.network==='tiktok'&&!await cuentaExacta())return fallo('sesion_no_iniciada','La cuenta de TikTok cambió o no está visible. No publiqué.');
    if(cmd.network==='tiktok'&&!await fijarPrivacidad(page,cmd.privacy,true))return fallo('privacidad','La visibilidad aprobada cambió. No publiqué.');
    if(cmd.network==='tiktok'&&!await verificarDivulgacionTikTok(page,cmd,alive,true))return fallo('divulgacion_comercial','Cambió la divulgación comercial. No publiqué.');
    const boton = await botonUnico(page, BOTON_FINAL[cmd.network]);
    if (boton.count !== 1) return fallo('boton', boton.count > 1 ? 'Hay más de un botón final. No pulsé ninguno.' : 'No encontré el botón final. No pulsé nada.');
    if (!boton.enabled) return fallo('boton', 'El botón final está deshabilitado. No lo pulsé.');

    meta = { huella: key, sub: opts.sub, network: cmd.network, productId: cmd.productId, aprobacion: cmd.aprobacion, estado: 'intentando' };
    try { ledger.set(key, { ...meta, at: now() }); }
    catch { return fallo('registro', 'No pude guardar el intento para evitar duplicados. No pulsé nada.'); }
    reservado = true;
    await page.evaluate(() => { document.documentElement.dataset.reservado = '1'; }).catch(() => {});
    const baseline = await cuerpo(page);
    const hrefAntes = page.url();
    const aguja = cmd.caption.split('\n').map(s => s.trim()).find(Boolean)?.slice(0, 80) || '';
    const msgsAntes = cmd.network === 'telegram' ? await mensajesCon(page, aguja) : 0;
    await boton.loc.click({ timeout: 4000, noWaitAfter: true }).catch(() => {});
    return await observar(page, cmd, {
      ledger, key, meta, waitMs, alive, now, baseline, hrefAntes, msgsAntes, fixtureOrigin:opts.allowHttpOrigin||null, titulo: preparado.titulo || '',
    });
  } catch {
    if (reservado && key) {
      try { ledger.set(key, { ...meta, estado: 'incierto', at: now() }); } catch { /* ya quedó intentando */ }
      return {
        estado: 'incierto', published: false, repetido: false,
        reason: 'El intento quedó a medias. No volví a pulsar.',
        evidencia: 'El intento quedó a medias. No volví a pulsar.',
      };
    }
    return fallo('interno', 'No pude preparar la publicación. No pulsé nada.');
  }
}

export async function abrirInicioDeSesion(page, network, { target, alive = () => true, navegar=true, fixtureOrigin=null } = {}) {
  if (!REDES_ACCESO.includes(network)) return { ok: false, network, acceso: 'sin_confirmar', error: 'Red no admitida.' };
  if (!alive()) return { ok: false, network, acceso: 'sin_confirmar', error: 'Se pausó el control. No abrí la página.' };
  const url = target || LOGIN_URL[network];
  try { if(navegar)await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 }); }
  catch { return { ok: false, network, acceso: 'sin_confirmar', error: 'No pude abrir la página de inicio de sesión. No escribí nada.' }; }
  if(!alive()||!paginaDeRed(network,page.url(),fixtureOrigin))return {ok:false,network,acceso:'sin_confirmar',error:'La pestaña no terminó en el sitio oficial de la red. No confirmé el inicio de sesión.'};
  const cuenta=network==='tiktok'?await cuentaTikTokDePagina(page,{fixtureOrigin}):null;
  const acceso = cuenta?cuenta.acceso:await detectarSesion(page, network);
  let titulo = '';
  try { titulo = await page.title(); } catch { /* sin título */ }
  return { ok: true, network, acceso, url: urlLimpia(page.url()), titulo: String(titulo || '').slice(0, 180),...(cuenta?.username?{username:cuenta.username,fotos:cuenta.fotos}:{}) };
}
