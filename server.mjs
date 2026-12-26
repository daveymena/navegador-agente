import { leerMetaAiAislada, resolverVistaMetaAi } from './meta-ai-tab.mjs';
import { crearMonitorMetaAi, resolverMonitorMetaAi } from './meta-ai-monitor.mjs';
import { createMarketplaceLedger } from './marketplace-ledger.mjs';
import {poolRequested,poolStageConfig,poolRouteAllowed,makePoolStageFence} from './pool-stage-fence.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig, ensureApiToken, rotateApiToken, providerInfo, VERSION } from './config.mjs';
import { PROVIDERS, providerId } from './providers.mjs';
import { BrowserController, BrowserError, normalizeUrl } from './browser.mjs';
import { createLLM, LLMError } from './llm.mjs';
import { BrowserAgent, AgentError } from './agent.mjs';
import { Assistant, buildConversation, summarizePage } from './assistant.mjs';
import { compactMemory, memoryForPrompt, looksLikeFollowUp, resumePausedTask, recoverMemoryFromTasks } from './memory.mjs';
import { normalizeAction, ActionError } from './actions.mjs';
import { demoFields, demoValues, demoControls, demoEvidence, validatePlan } from './planner-lab.mjs';

import { resolverConsultaUbicacionMarketplace } from './marketplace-location.mjs';
import { prepareMarketplaceDraft, inspectMarketplaceDraft, publishMarketplaceDraft, consultarReciboMarketplace, openMarketplaceForm, isMarketplaceForm, MARKETPLACE, cityKey } from './marketplace-draft.mjs';
import { crearFuentePantallaPanel } from './panel-frame.mjs';
import { crearRegistroPreparacion } from './marketplace-prep-status.mjs';
import { crearMonitorFicha, identidadMonitorValida } from './marketplace-progress.mjs';
import { crearVerificadorVentasPorNegocio, ventasOrigins, VENTAS_SESSION_MS } from './ventaspro-bridge.mjs';
import { accionDesdeComando, motivoDeRiesgo, REGLA_SIN_CONFIRMAR } from './atlas-control.mjs';
import { publishSocialPost, abrirInicioDeSesion, validarPedidoSocial, detectarSesiones, cuentaTikTokNavegador, cuentaTikTokDePagina, paginaDeRed, origenDePruebaSocial, urlDeAcceso, REDES_ACCESO } from './social-publish.mjs';

const config = loadConfig();
const poolSelected=poolRequested(process.env),poolConfig=poolStageConfig(process.env,config);
const ventasSecret = config.ventasProEmbed ? process.env.VENTASPRO_BRIDGE_SECRET : undefined;
// El perfil persistente sólo atiende al propietario explícito de la instalación.
const ventasTenantId = Number(process.env.VENTASPRO_PANEL_TENANT_ID);
const verificarVentas = crearVerificadorVentasPorNegocio(ventasSecret, ventasTenantId);
const ventasSessions = new Map();
let ventasActionRunning = false;
const marketplaceTasksInTab = new WeakMap();
const pestañasAccesoRed = new Map();
const monitorFicha=crearMonitorFicha();
const registroPreparacion=crearRegistroPreparacion();
const ventasNavigationOrigins = new Set([
  'https://facebook.com', 'https://www.facebook.com', 'https://m.facebook.com',
  'https://business.facebook.com', 'https://adsmanager.facebook.com',
  'https://www.instagram.com', 'https://instagram.com',
  'https://www.tiktok.com', 'https://tiktok.com',
  'https://web.telegram.org', 'https://t.me', 'https://telegram.me',
  'https://web.whatsapp.com',
  ...ventasOrigins,
  ...String(process.env.VENTASPRO_ATLAS_ORIGINS || '').split(',').map(s => s.trim()).filter(s => /^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(s)
    // Solo para pruebas locales: un origen http de red privada, si la instalación lo permite.
    || (config.allowPrivate && /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/i.test(s))),
]);
const marketplaceLedger = createMarketplaceLedger(path.join(config.dataDir, 'marketplace-publicaciones.json'));
const socialLedger = createMarketplaceLedger(path.join(config.dataDir, 'social-publicaciones.json'));
function grantDelNegocio(grant) {
  return grant && Number.isSafeInteger(ventasTenantId) && ventasTenantId > 0 && grant.sub === ventasTenantId ? grant : null;
}

function ventasCookie(req) {
  const token = String(req.headers.cookie || '').match(/(?:^|;\s*)__Host-ventas_nav=([0-9a-f]{64})(?:;|$)/)?.[1];
  return token && ventasSessions.get(token) > Date.now() ? token : null;
}

let metaMonitor;
async function ventasBridge(req, res, pathname) {
  if(pathname==='/api/ventaspro/meta-ai-monitor'&&!req.headers.origin){
    metaMonitor??=crearMonitorMetaAi({browser,occupied:()=>ventasActionRunning||!!state.activeTaskId||state.mode!=='agent',lock:()=>{ventasActionRunning=true;},unlock:()=>{ventasActionRunning=false;queueMicrotask(worker);}});
    const input=await readBody(req,8192);
    const r=await resolverMonitorMetaAi(input,{verify:verificarVentas,tenantId:ventasTenantId,enabled:req.method==='POST'&&process.env.VENTASPRO_NATIVE_PANEL==='1',monitor:metaMonitor});
    res.setHeader('Cache-Control','private, no-store');return json(res,r.status,r.body);
  }
  if(metaMonitor?.activo()&&pathname!=='/api/ventaspro/session')return fail(res,409,'Cierra el Monitor Meta AI para usar el navegador.');
  if (req.method !== 'POST') return fail(res, 405, 'Método no permitido.');
  if (pathname === '/api/ventaspro/session') {
    if (!ventasOrigins.has(req.headers.origin) || !secureCookie(req)) return fail(res, 403, 'Origen no permitido.');
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    if (req.headers['content-type'] !== 'text/plain;charset=UTF-8') return fail(res, 415, 'Formato no permitido.');
    const ticket = await readBody(req, 8192);
    if (!verificarVentas(ticket?.ticket, 'session')) return fail(res, 401, 'Acceso de VentasPro no disponible.');
    const now = Date.now();
    for (const [token, exp] of ventasSessions) if (exp <= now) ventasSessions.delete(token);
    const token = ventasCookie(req) || crypto.randomBytes(32).toString('hex');
    if (ventasSessions.size >= 64 && !ventasSessions.has(token)) return fail(res, 429, 'Demasiadas sesiones de navegador.');
    ventasSessions.set(token, now + VENTAS_SESSION_MS);
    res.setHeader('Set-Cookie', '__Host-ventas_nav=' + token + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=' + (VENTAS_SESSION_MS / 1000));
    return json(res, 200, { ok: true });
  }
  // Ubicación del filtro en la pestaña actual. Nada de startBrowser/ensure/observe/navigate.
  if (pathname === '/api/ventaspro/marketplace-location' && !req.headers.origin) {
    const input=await readBody(req,8192);
    const resultado=await resolverConsultaUbicacionMarketplace(input,{
      verificarVentas,tenantId:Number(process.env.VENTASPRO_PANEL_TENANT_ID),browser,estado:state,
      estaOcupado:()=>ventasActionRunning,
      bloquear:()=>{ventasActionRunning=true;},desbloquear:()=>{ventasActionRunning=false;},
    });
    return json(res,resultado.status,resultado.body);
  }
  // Panel nativo de VentasPro: no se comparten contraseñas, cookies ni perfiles.
  if (pathname === '/api/ventaspro/marketplace-progress' && !req.headers.origin) {
    const input=await readBody(req,8192);
    const grant=verificarVentas(input?.ticket,'marketplace-progress');
    res.setHeader('Cache-Control','private, no-store');
    if(!grant||!Number.isSafeInteger(ventasTenantId)||ventasTenantId<1||grant.sub!==ventasTenantId||!identidadMonitorValida(grant.command))return fail(res,401,'Monitor no autorizado.');
    const {frame,diagnostico}=await monitorFicha.leer(grant.command,grant.sub,browser,state,ventasActionRunning);
    return json(res,200,{ok:!!frame,frame,diagnostico});
  }
  if(pathname==='/api/ventaspro/meta-ai-preview'&&!req.headers.origin){
    const input=await readBody(req,8192);
    const r=await resolverVistaMetaAi(input,{verify:verificarVentas,tenantId:ventasTenantId,enabled:process.env.VENTASPRO_NATIVE_PANEL==='1',
      occupied:()=>ventasActionRunning||!!state.activeTaskId,lock:()=>{ventasActionRunning=true;},unlock:()=>{ventasActionRunning=false;queueMicrotask(worker);},read:()=>leerMetaAiAislada(browser)});
    res.setHeader('Cache-Control','private, no-store');return json(res,r.status,r.body);
  }
  if (pathname === '/api/ventaspro/native-panel' && !req.headers.origin) {
    const input = await readBody(req, 12_288);
    const grant = verificarVentas(input?.ticket, 'native-panel');
    const tenantId = Number(process.env.VENTASPRO_PANEL_TENANT_ID);
    if (!grant || !Number.isSafeInteger(tenantId) || tenantId < 1 || grant.sub !== tenantId ||
        process.env.VENTASPRO_NATIVE_PANEL !== '1') return fail(res, 401, 'Monitor no autorizado.');
    const cmd = grant.command;
    const tabEsperada=cmd?.tabId;
    const tabSegura=()=>tabEsperada===undefined||(/^tab-[1-9][0-9]*$/.test(tabEsperada)&&browser.ready&&browser.activeId===tabEsperada&&[...pestañasAccesoRed.values()].includes(tabEsperada));
    if(!tabSegura())return fail(res,409,'La pestaña de acceso solicitada ya no está activa. Vuelve a Redes y ábrela de nuevo.');
    const estadoControl = () => ({
      modo: state.mode === 'manual' ? 'manual' : 'atlas',
      ocupado: Boolean(state.activeTaskId || ventasActionRunning),
    });
    if (cmd?.accion === 'modo') {
      if (!['atlas', 'manual'].includes(cmd.modo)) return fail(res, 400, 'Modo no válido.');
      control.setMode(cmd.modo === 'atlas' ? 'agent' : 'manual');
      return json(res, 200, { ok: true, control: estadoControl() });
    }
    if(cmd?.accion==='sesiones'){
      if(ventasActionRunning||state.activeTaskId)return json(res,409,{error:'El navegador está atendiendo otra tarea.'});
      const sesiones=await detectarSesiones(browser);
      const tk=await cuentaTikTokNavegador(browser,origenDePruebaSocial());
      return json(res,200,{ok:true,browserReady:!!browser.ready,accesoFacebook:sesiones.facebook,accesoInstagram:sesiones.instagram,accesoTikTok:tk.acceso,cuentaTikTok:tk.username,fotosTikTok:tk.fotos,accesoTelegram:sesiones.telegram});
    }
    if (cmd?.accion === 'estado') {
      await startBrowser();
      const pageEsperada=browser.page,urlEsperada=pageEsperada?.url();
      const lectura = await pantallaPanel.leer();
      const img = lectura?.bytes;
      if((tabEsperada!==undefined&&!tabSegura())||browser.page!==pageEsperada||browser.page?.url()!==urlEsperada||!pantallaPanel.coincide(lectura))return fail(res,409,'La pestaña cambió durante la captura.');
      if (!img) return fail(res, 503, 'Imagen no disponible.');
      const actual = new URL(browser.state.url);
      // La pantalla conserva sus URL originales internamente. No exportar parámetros de autenticación.
      actual.search = '';
      actual.hash = '';
      // Sesión por red: cookies del perfil y, si la pestaña está en esa red, la pantalla. No se exportan valores.
      const sesiones = await detectarSesiones(browser);
      const accesoFacebook = sesiones.facebook;
      const tk=await cuentaTikTokNavegador(browser,origenDePruebaSocial());
      if((tabEsperada!==undefined&&!tabSegura())||browser.page!==pageEsperada||browser.page?.url()!==urlEsperada||!pantallaPanel.coincide(lectura))return fail(res,409,'La pestaña cambió durante la lectura.');
      return json(res, 200, { ok: true, tabId:browser.activeId, control: estadoControl(), imagen: img.toString('base64'), url: actual.href,
        titulo: browser.state.title || '', conectado: accesoFacebook === 'sesion_detectada', accesoFacebook,
        accesoInstagram: sesiones.instagram, accesoTikTok: tk.acceso, cuentaTikTok:tk.username, fotosTikTok:tk.fotos, accesoTelegram: sesiones.telegram,
        motor: 'navegador_agente' });
    }
    if (cmd?.accion !== 'entrada') return fail(res, 400, 'Acción no admitida.');
    if (state.mode !== 'manual' || ventasActionRunning) return fail(res, 409, 'Toma el control manual primero; espera si hay un paso en curso.');
    const { tipo } = cmd;
    const kinds = { click:'click', mover:'move', type:'type', key:'press', scroll:'scroll', atras:'back', adelante:'forward', recargar:'reload' };
    if (tipo !== 'ir' && !Object.hasOwn(kinds,tipo)) return fail(res, 400, 'Control no admitido en el panel.');
    ventasActionRunning = true;
    try {
      await startBrowser();
      if(!tabSegura())return fail(res,409,'La pestaña de acceso cambió. No se escribió ni pulsó nada.');
      if (tipo === 'ir') {
        const url = new URL(String(cmd.url || ''));
        if (!ventasNavigationOrigins.has(url.origin) || url.username || url.password) return fail(res, 403, 'Sitio no habilitado en el panel.');
        await browser.navigate(url.href, { search: false, ...(tabEsperada?{expectedTabId:tabEsperada}:{}) });
      } else {
        await browser.humanCommand({ kind:kinds[tipo], x:(Number(cmd.x)||0)*1280/1366, y:(Number(cmd.y)||0)*800/900,
          button:cmd.boton, text:String(cmd.texto||'').slice(0,2000), key:cmd.tecla, deltaY:cmd.deltaY, ...(tabEsperada?{expectedTabId:tabEsperada}:{}) });
      }
      syncBrowserState();
      return json(res, 200, { ok: true, control: { modo: 'manual', ocupado: false } });
    } catch { return fail(res, 502, 'No se pudo confirmar el control del navegador.'); }
    finally { ventasActionRunning = false; queueMicrotask(worker); }
  }

  // Consulta firmada de la misma preparación, jamás retoma, abre, carga ni
  // publica. No se acepta el tabId del cliente ni se selecciona otra pestaña.
  if(pathname==='/api/ventaspro/marketplace-draft-status'&&!req.headers.origin){
    const input=await readBody(req,8192);
    const grant=verificarVentas(input?.ticket,'marketplace-draft-status');
    const cmd=grant?.command;
    if(!grant||grant.sub!==ventasTenantId||!identidadMonitorValida(cmd)||!/^[a-f0-9]{64}$/.test(cmd.digest||''))return fail(res,401,'Estado de ficha no autorizado.');
    const r=registroPreparacion.leer(grant.sub,cmd,cmd.digest);
    const resultado=(estado,etapa,tabId)=>json(res,200,{result:{estado,etapa,...(tabId?{tabId}:{}),jobId:cmd.jobId,intentoId:cmd.intentoId,productoId:cmd.productoId,leaseOwner:cmd.leaseOwner,digest:cmd.digest}});
    if(!r)return resultado('desconocida','inicio');
    if(r.estado!=='preparada')return resultado(r.estado,r.etapa);
    if(ventasActionRunning||state.mode!=='agent'||state.activeTaskId)return resultado('no_verificada',r.etapa);
    const prueba = process.env.NODE_ENV !== 'production' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}\/[^\s]*$/.test(process.env.VENTASPRO_MARKETPLACE_TEST_URL||'')?process.env.VENTASPRO_MARKETPLACE_TEST_URL:null;
    const accepts=prueba?(u=>u.split('?')[0]===prueba.split('?')[0]):isMarketplaceForm;
    const viva=()=>state.mode==='agent'&&!state.activeTaskId&&browser.page===r.page&&browser.activeId===r.tabId&&!r.page.isClosed()&&accepts(r.page.url())&&
      marketplaceTasksInTab.get(r.page)?.preparacion===r;
    if(!viva())return resultado('no_verificada',r.etapa);
    ventasActionRunning=true;
    try{
      const estado=await inspectMarketplaceDraft(r.page,r.draft,r.count,{accepts,owner:grant.sub,alive:viva});
      if(estado.state!=='ready'||!viva()||registroPreparacion.leer(grant.sub,cmd,cmd.digest)!==r)return resultado('no_verificada',r.etapa);
      return resultado('preparada','revision',r.tabId);
    }catch{return resultado('no_verificada',r.etapa);}
    finally{ventasActionRunning=false;queueMicrotask(worker);}
  }

  if (pathname === '/api/ventaspro/marketplace-draft-state' && !req.headers.origin) {
    const input = await readBody(req, 8192);
    const grant = grantDelNegocio(verificarVentas(input?.ticket, 'marketplace-draft-state'));
    if (!grant || !grant.command || !Number.isSafeInteger(grant.command.files)) return fail(res, 401, 'Acceso de Atlas no disponible.');
    if (ventasActionRunning || state.mode !== 'agent' || state.activeTaskId) return fail(res, 409, 'El navegador está en control manual o ejecutando otra tarea.');
    ventasActionRunning = true;
    try {
      const prueba = process.env.NODE_ENV !== 'production' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}\/[^\s]*$/.test(process.env.VENTASPRO_MARKETPLACE_TEST_URL || '')
        ? process.env.VENTASPRO_MARKETPLACE_TEST_URL : null;
      const accepts = prueba ? (u => u.split('?')[0] === prueba.split('?')[0]) : isMarketplaceForm;
      const result = await browser.run(async () => inspectMarketplaceDraft(browser.page, grant.command.draft, grant.command.files, {
        accepts, owner: grant.sub, alive: () => state.mode === 'agent' && !res.destroyed,
      }));
      return json(res, 200, { result });
    } finally { ventasActionRunning = false; queueMicrotask(worker); }
  }
  if (['/api/ventaspro/marketplace-draft', '/api/ventaspro/marketplace-draft-new-preview'].includes(pathname) && !req.headers.origin) {
    const nuevaVistaSolicitada = pathname === '/api/ventaspro/marketplace-draft-new-preview';
    const ticket = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];
    const grant = grantDelNegocio(verificarVentas(ticket, 'marketplace-draft'));
    if (!grant || !/^[0-9a-f]{64}$/.test(grant.digest || '')) return fail(res, 401, 'Acceso de Atlas no disponible.');
    const input = await readBody(req, 14 * 1024 * 1024);
    const digest = crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
    if (digest !== grant.digest) return fail(res, 400, 'La ficha no coincide con el pedido autorizado.');
    const draft = input?.draft;
    const identidad=input?.monitor;
    if(identidad!==undefined&&(!nuevaVistaSolicitada||!identidadMonitorValida(identidad)||identidad.productoId!==draft?.productId||
      !Number.isSafeInteger(ventasTenantId)||ventasTenantId<1||grant.sub!==ventasTenantId))return fail(res,400,'Monitor de ficha no válido.');
    if (input?.resumeOnly !== undefined && input.resumeOnly !== true) return fail(res, 400, 'Modo de reanudación no válido.');
    if (nuevaVistaSolicitada ? input?.newPreviewTab !== true || input.resumeOnly !== undefined : input?.newPreviewTab !== undefined) {
      return fail(res, 400, 'Una ficha nueva y una reanudación son acciones distintas.');
    }
    if (typeof draft?.title !== 'string' || draft.title.length > 180 ||
      typeof draft?.description !== 'string' || draft.description.length > 4500 ||
      typeof draft?.condition !== 'string' || draft.condition.length > 80 ||
      !Array.isArray(draft.category) || draft.category.length > 4 || draft.category.some(s => typeof s !== 'string' || !s || s.length > 100) ||
      (draft.categoryFallbacks !== undefined && (!Array.isArray(draft.categoryFallbacks) || draft.categoryFallbacks.length > 3
        || draft.categoryFallbacks.some(s => typeof s !== 'string' || !s || s.length > 70))) ||
      !Array.isArray(input?.images) || input.images.length < 1 || input.images.length > 8) {
      return fail(res, 400, 'Ficha de Marketplace no válida.');
    }
    if (nuevaVistaSolicitada && (!Number.isSafeInteger(draft.productId) || draft.productId < 1 ||
        !Number.isSafeInteger(draft.price) || draft.price < 1 || !draft.title.trim() || !draft.description.trim() || !draft.condition.trim() || !draft.category.length)) {
      return fail(res, 400, 'La ficha nueva requiere una ficha completa.');
    }
    const files = [];
    for (const image of input.images) {
      if (!/^foto-[1-8]\.(jpg|png|webp)$/.test(image?.name || '') || !['image/jpeg','image/png','image/webp'].includes(image.mimeType) ||
        typeof image.data !== 'string' || image.data.length > 4_000_000 || files.some(f => f.name === image.name)) {
        return fail(res, 400, 'Una foto no cumple el formato esperado.');
      }
      const buffer = Buffer.from(image.data, 'base64');
      const formatOk = image.mimeType === 'image/jpeg' ? buffer.subarray(0,3).toString('hex') === 'ffd8ff'
        : image.mimeType === 'image/png' ? buffer.subarray(0,8).toString('hex') === '89504e470d0a1a0a'
        : buffer.subarray(0,4).toString() === 'RIFF' && buffer.subarray(8,12).toString() === 'WEBP';
      if (!formatOk) return fail(res, 400, 'El archivo no es una imagen compatible.');
      files.push({ name: image.name, mimeType: image.mimeType, buffer, hash: crypto.createHash('sha256').update(buffer).digest('hex') });
    }
    if (ventasActionRunning || state.mode !== 'agent' || state.activeTaskId) return fail(res, 409, 'El navegador está en control manual o ejecutando otra tarea.');
    const poolFence=poolSelected?makePoolStageFence(poolConfig,req.headers['x-ventaspro-pool-grant'],'prepare',input):null;
    if(poolSelected&&!poolFence)return fail(res,401,'Concesión de pool no autorizada.');
    // El mismo job firmado es de un solo inicio durante la vida del ticket,
    // incluso si se entrega otro nonce o el cliente pierde la respuesta.
    let preparacion=null;
    ventasActionRunning = true;
    const close = () => { disconnected = true; };
    let disconnected = false, vinculo=null;
    res.once('close', close);
    try {
      if(poolFence&&!await poolFence.require('start'))return fail(res,409,'La concesión perdió autoridad antes de preparar.');
      preparacion=identidad?registroPreparacion.iniciar(grant.sub,identidad,digest,draft,files.length):null;
      if(identidad&&!preparacion)return fail(res,409,'Esta preparación ya se registró o no hay capacidad; consulta su estado sin repetir.');
      registroPreparacion.etapa(preparacion,'navegador');
      await startBrowser();
      const alive = () => !disconnected && !res.destroyed && state.mode === 'agent'&&(!poolFence||poolFence.alive());
      // Solo pruebas locales: un formulario simulado en red privada (nunca en producción).
      const prueba = process.env.NODE_ENV !== 'production' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}\/[^\s]*$/.test(process.env.VENTASPRO_MARKETPLACE_TEST_URL || '')
        ? process.env.VENTASPRO_MARKETPLACE_TEST_URL : null;
      const accepts = prueba ? (u => u.split('?')[0] === prueba.split('?')[0]) : isMarketplaceForm;
      let nuevaId;
      if (nuevaVistaSolicitada) {
        if (!alive()) return fail(res, 409, 'El monitor cambió de control. No abrí la ficha.');
        if (browser.tabList().length >= 20) return fail(res, 409, 'El monitor tiene demasiadas pestañas. No moví las fichas.');
        registroPreparacion.etapa(preparacion,'pestana');
        if(poolFence&&!await poolFence.require('tab'))return fail(res,409,'Concesión vencida antes de abrir pestaña.');
        const anterior = browser.activeId;
        const creada = await browser.act({ type: 'tab', op: 'new' });
        if (!creada.newTab?.id || creada.newTab.id === anterior || creada.newTab.url !== 'about:blank') {
          return fail(res, 409, 'No pude identificar una pestaña nueva vacía. No llené ninguna ficha.');
        }
        nuevaId = creada.newTab.id;
      }
      const result = await browser.run(async () => {
        if (input.resumeOnly === true) {
          const page = browser.page;
          if (!page || page.isClosed()) return { ready: false, published: false, step: 'reanudar_formulario', reason: 'La pestaña original no está abierta. No abrí otra.' };
          return prepareMarketplaceDraft(page, draft, files, { accepts, alive, owner: grant.sub, resumeOnly: true, ...(poolFence?{fence:poolFence.require}: {}) });
        }
        if(poolFence&&!await poolFence.require('formulario'))return {ready:false,published:false,step:'fence',reason:'Concesión vencida antes del formulario.'};
        const page = nuevaId ? browser.page : await browser.prepare();
        const sigueActiva = () => alive() && (!nuevaId || (browser.activeId === nuevaId && browser.page === page));
        if (nuevaId && (!page || page.isClosed() || page.url() !== 'about:blank' || !sigueActiva())) {
          return { ready: false, published: false, step: 'formulario_nuevo', reason: 'La pestaña nueva dejó de estar activa o vacía. No modifiqué ninguna ficha.' };
        }
        registroPreparacion.vincular(preparacion,page,nuevaId);
        registroPreparacion.etapa(preparacion,'abrir_formulario');
        const opened = await openMarketplaceForm(page, { target: prueba || MARKETPLACE, accepts, alive: sigueActiva, ...(poolFence?{fence:poolFence.require}:{}) });
        if (!opened.ok) { const { ok, ...r } = opened; return r; }
        if(identidad&&nuevaId&&sigueActiva())vinculo=monitorFicha.iniciar(identidad,grant.sub,page,nuevaId,accepts);
        const frame=etapa=>{if(etapa)registroPreparacion.etapa(preparacion,etapa);return etapa?void monitorFicha.captura(vinculo,browser,state,etapa,desde=>pantallaPanel.leer(desde)):monitorFicha.invalidar(vinculo);};
        const r = await prepareMarketplaceDraft(page, draft, files, { accepts, alive: sigueActiva, owner: grant.sub, ...(vinculo?{monitor:frame}:{}), ...(poolFence?{fence:poolFence.require}:{}) });
        // Si se perdió únicamente el transporte después de verificar la
        // ficha, conservar la evidencia de esa pestaña; no hacer otro POST.
        const mismaPestana=nuevaId&&state.mode==='agent'&&!page.isClosed()&&browser.activeId===nuevaId&&browser.page===page&&accepts(page.url());
        if (nuevaId && r.ready && r.published === false && mismaPestana) {
          marketplaceTasksInTab.set(page, { productId: draft.productId, tabId: nuevaId, owner: grant.sub, preparacion });
          registroPreparacion.terminar(preparacion,'preparada');
        }
        else if (nuevaId && r.ready) return { ready: false, published: false, step: 'formulario_nuevo', reason: 'La ficha aislada dejó de estar activa. No publiqué.' };
        return r;
      });
      syncBrowserState();
      // El frame es visual, no parte de la confirmación HTTP de preparación.
      if(!nuevaVistaSolicitada)await captureFrame();
      if(res.destroyed)return;
      return json(res, 200, { ok: result.ready, result: nuevaId ? { ...result, tabId: nuevaId } : result });
    } finally {
      registroPreparacion.terminar(preparacion,'detenida');
      if(preparacion)console.info('[Marketplace] preparacion',JSON.stringify({jobId:identidad.jobId,intentoId:identidad.intentoId,estado:preparacion.estado,etapa:preparacion.etapa,duracionMs:Date.now()-preparacion.desde,transporteCerrado:disconnected}));
      monitorFicha.cerrar(vinculo); ventasActionRunning = false; res.off('close', close); queueMicrotask(worker);
    }
  }
  if (['/api/ventaspro/marketplace-publish', '/api/ventaspro/marketplace-publish-tab'].includes(pathname) && !req.headers.origin) {
    const exigePestaña = pathname === '/api/ventaspro/marketplace-publish-tab';
    // Publicación real: una aprobación firmada y de un solo uso, ligada a este anuncio. Los clics los da este endpoint,
    // no el control genérico de Atlas (que sigue bloqueando Siguiente/Publicar sin confirmación).
    const input = await readBody(req, 8192);
    const grant = grantDelNegocio(verificarVentas(input?.ticket, 'marketplace-publish'));
    const cmd = grant?.command;
    if (!grant || !cmd || !Number.isSafeInteger(cmd.productId) || typeof cmd.title !== 'string' || !Number.isSafeInteger(cmd.price)
      || typeof cmd.aprobacion !== 'string') return fail(res, 401, 'Acceso de Atlas no disponible.');
    const identidad=cmd.monitor;
    if(identidad!==undefined&&(!exigePestaña||!identidadMonitorValida(identidad)||identidad.productoId!==cmd.productId||identidad.jobId!==cmd.aprobacion||
      !Number.isSafeInteger(ventasTenantId)||ventasTenantId<1||grant.sub!==ventasTenantId))return fail(res,400,'Monitor de ficha no válido.');
    if (exigePestaña ? !/^tab-[1-9][0-9]*$/.test(cmd.tabId || '') : cmd.tabId !== undefined) return fail(res, 400, 'Falta una pestaña aislada válida para esta aprobación.');
    if (!cityKey(cmd.city)) return json(res, 200, { ok: false, result: { published: false, step: 'ubicacion', reason: 'La aprobación no incluye una ciudad válida. No pulsé nada.' } });
    if (ventasActionRunning || state.mode !== 'agent' || state.activeTaskId) return fail(res, 409, 'El navegador está en control manual o ejecutando otra tarea.');
    const poolFence=poolSelected?makePoolStageFence(poolConfig,req.headers['x-ventaspro-pool-grant'],'publish',cmd):null;
    if(poolSelected&&!poolFence)return fail(res,401,'Concesión de pool no autorizada.');
    ventasActionRunning = true;
    let vinculo=null;
    try {
      if(poolFence&&!await poolFence.require('start'))return fail(res,409,'La concesión perdió autoridad antes de publicar.');
      await startBrowser();
      const prueba = process.env.NODE_ENV !== 'production' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}\/[^\s]*$/.test(process.env.VENTASPRO_MARKETPLACE_TEST_URL || '')
        ? process.env.VENTASPRO_MARKETPLACE_TEST_URL : null;
      const accepts = prueba ? (u => u.split('?')[0] === prueba.split('?')[0]) : isMarketplaceForm;
      const result = await browser.run(async () => {
        if(poolFence&&!await poolFence.require('formulario'))return {published:false,step:'fence',reason:'Concesión vencida antes del formulario.'};
        const page = exigePestaña ? browser.page : await browser.prepare();
        const activa = () => {
          if (state.mode !== 'agent'||(poolFence&&(!poolFence.alive()||res.destroyed))) return false;
          if (!exigePestaña) return true;
          const registrada = marketplaceTasksInTab.get(page);
          return browser.activeId === cmd.tabId && browser.page === page && registrada?.productId === cmd.productId &&
            registrada.tabId === cmd.tabId && registrada.owner === grant.sub&&
            (!registrada.preparacion||!!identidad&&registroPreparacion.leer(grant.sub,identidad,registrada.preparacion.digest)===registrada.preparacion);
        };
        if (!activa()) return { published: false, step: 'formulario_nuevo', reason: 'La ficha aislada aprobada ya no es la activa. No pulsé Publicar.' };
        if(identidad)vinculo=monitorFicha.retomar(identidad,grant.sub,page,cmd.tabId,accepts);
        const frame=etapa=>etapa?void monitorFicha.captura(vinculo,browser,state,etapa,desde=>pantallaPanel.leer(desde)):monitorFicha.invalidar(vinculo);
        return publishMarketplaceDraft(page, cmd, {
          accepts, owner: grant.sub, alive: activa, ledger: marketplaceLedger,
          fixtureOrigin: prueba ? new URL(prueba).origin : undefined, ...(vinculo?{monitor:frame}:{}), ...(poolFence?{fence:poolFence.require}:{}),
        });
      });
      syncBrowserState();
      await captureFrame();
      return json(res, 200, { ok: result.published === true, result });
    } finally { monitorFicha.cerrar(vinculo); ventasActionRunning = false; queueMicrotask(worker); }
  }
  if (pathname === '/api/ventaspro/marketplace-reconcile' && !req.headers.origin) {
    const input = await readBody(req,8192);
    const grant=grantDelNegocio(verificarVentas(input?.ticket,'marketplace-reconcile'));
    // Lectura firmada, sin iniciar navegador, abrir pestaña ni pulsar controles.
    if(!grant?.command)return fail(res,401,'Acceso de Atlas no disponible.');
    if(ventasActionRunning||state.activeTaskId)return fail(res,409,'El navegador está atendiendo otra tarea.');
    ventasActionRunning=true;
    try {
      const prueba=process.env.NODE_ENV!=='production' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}\/[^\s]*$/.test(process.env.VENTASPRO_MARKETPLACE_TEST_URL||'')?process.env.VENTASPRO_MARKETPLACE_TEST_URL:null;
      const result=await consultarReciboMarketplace(browser.page,grant.command,{ledger:marketplaceLedger,owner:grant.sub,fixtureOrigin:prueba?new URL(prueba).origin:undefined});
      return json(res,200,{result});
    } finally {ventasActionRunning=false;queueMicrotask(worker);}
  }
  if (pathname === '/api/ventaspro/social-publish' && !req.headers.origin) {
    const input = await readBody(req, 32_768);
    const grant = grantDelNegocio(verificarVentas(input?.ticket, 'social-publish'));
    if (!grant) return fail(res, 401, 'Acceso de Atlas no disponible.');
    const prueba = origenDePruebaSocial();
    const pedido = validarPedidoSocial(grant.command, { allowHttpOrigin: prueba });
    if (!pedido.ok) return fail(res, 400, pedido.error);
    if (ventasActionRunning || state.mode !== 'agent' || state.activeTaskId) {
      return json(res, 409, { error: 'El navegador está en control manual o ejecutando otra tarea.', codigo: 'ocupado' });
    }
    ventasActionRunning = true;
    const close = () => { disconnected = true; };
    let disconnected = false;
    res.once('close', close);
    try {
      await startBrowser();
      if(pedido.command.network==='tiktok'){
        const pruebaDeTab=t=>paginaDeRed('tiktok',t.url,prueba)&&(!prueba||/^\/(?:login\/tiktok|tiktok|@)/.test(new URL(t.url).pathname));
        const validas=browser.tabList().filter(pruebaDeTab),preferida=validas.find(t=>t.id===pestañasAccesoRed.get('tiktok'))||(validas.length===1?validas[0]:null);
        if(!preferida)return json(res,200,{result:{estado:'error',published:false,reason:'sesion_no_iniciada',evidencia:'No hay una única pestaña propia de TikTok. Inicia sesión en Redes. No publiqué.'}});
        if(browser.activeId!==preferida.id)await browser.act({type:'tab',op:'switch',id:preferida.id});
        const propia=browser.findPage(preferida.id);
        if(!propia||browser.activeId!==preferida.id||browser.page!==propia)return json(res,200,{result:{estado:'error',published:false,reason:'sesion_no_iniciada'}});
      }
      const result = await browser.run(async () => publishSocialPost(await browser.prepare(), pedido.command, {
        ledger: socialLedger, sub: grant.sub, allowHttpOrigin: prueba,
        alive: () => !disconnected && state.mode === 'agent',
        targetFor: network => prueba ? prueba + '/' + network : null,
      }));
      syncBrowserState();
      await captureFrame();
      return json(res, 200, { result });
    } finally { ventasActionRunning = false; res.off('close', close); queueMicrotask(worker); }
  }
  if (pathname === '/api/ventaspro/open-login' && !req.headers.origin) {
    // Solo abre la pantalla de acceso. No escribe contraseñas ni pulsa Entrar: el dueño lo hace en el monitor.
    const input = await readBody(req, 8192);
    const grant = grantDelNegocio(verificarVentas(input?.ticket, 'open-login'));
    if (!grant||!Number.isSafeInteger(ventasTenantId)||ventasTenantId<1||grant.sub!==ventasTenantId) return fail(res, 401, 'Acceso de Atlas no disponible.');
    const firmada = String(grant.command?.network || '');
    const dicha = input.network == null || input.network === '' ? firmada : String(input.network);
    if (!REDES_ACCESO.includes(firmada) || dicha !== firmada) return fail(res, 400, 'Red no admitida.');
    if (ventasActionRunning || state.activeTaskId) {
      return json(res, 409, { error: 'El navegador está ejecutando otra tarea.', codigo: 'ocupado' });
    }
    ventasActionRunning = true;
    try {
      await startBrowser();
      const prueba = origenDePruebaSocial();
      // Abrir o recuperar SOLO una pestaña perteneciente a la red solicitada;
      // nunca navegar la pestaña activa de Marketplace ni perder un borrador.
      const candidata=t=>paginaDeRed(firmada,t.url,prueba)&&(!prueba||new URL(t.url).pathname==='/login/'+firmada||new URL(t.url).pathname==='/'+firmada);
      const deRed=browser.tabList().filter(candidata);
      let tab=deRed.find(t=>t.id===pestañasAccesoRed.get(firmada))||(deRed.length===1?deRed[0]:null);
      let nueva=false;
      if(!tab){
        if(browser.tabList().length>=20)return fail(res,409,'Demasiadas pestañas; no moví las fichas.');
        const anterior=browser.activeId,creada=await browser.act({type:'tab',op:'new'});
        if(!creada.newTab?.id||creada.newTab.id===anterior||creada.newTab.url!=='about:blank')return fail(res,409,'No pude identificar una pestaña nueva.');
        tab=creada.newTab;nueva=true;
      }else if(browser.activeId!==tab.id)await browser.act({type:'tab',op:'switch',id:tab.id});
      const page=browser.findPage(tab.id);
      const alive=()=>!state.activeTaskId&&!!page&&!page.isClosed()&&browser.activeId===tab.id&&browser.page===page;
      if(!alive())return fail(res,409,'La pestaña de la red dejó de estar activa; no la modifiqué.');
      const result=await browser.run(async()=>abrirInicioDeSesion(page,firmada,{target:prueba?urlDeAcceso(firmada,prueba):null,navegar:nueva,fixtureOrigin:prueba,alive}));
      if(!result.ok||!alive()||!paginaDeRed(firmada,page.url(),prueba))return json(res,200,{ok:false,network:firmada,acceso:'sin_confirmar',error:result.error||'No confirmé la pestaña de la red.'});
      pestañasAccesoRed.set(firmada,tab.id);
      syncBrowserState();
      await captureFrame();
      return json(res, 200, {...result,tabId:tab.id});
    } finally { ventasActionRunning = false; queueMicrotask(worker); }
  }
  if (pathname !== '/api/ventaspro/control' || req.headers.origin) return fail(res, 404, 'Ruta desconocida.');
  const input = await readBody(req, 8192);
  const grant = grantDelNegocio(verificarVentas(input?.ticket, 'control'));
  if (!grant) return fail(res, 401, 'Acceso de Atlas no disponible.');
  const cmd = grant.command ?? {};
  const { accion, url } = cmd;
  const traducida = accionDesdeComando(cmd);
  if (traducida.error) return fail(res, traducida.status, traducida.error);
  const confirmado = cmd.confirmado === true && typeof cmd.huella === 'string' && cmd.huella.length >= 8;
  if (accion === 'estado_tarea' || accion === 'cancelar_tarea') {
    const t = state.tasks.find(x => x.id === cmd.tareaId);
    if (!t) return fail(res, 404, 'Tarea no encontrada.');
    if (accion === 'cancelar_tarea') { cancelTask(t); changed(); }
    return json(res, 200, { ok: true, result: { tarea: { id: t.id, status: t.status, steps: t.steps, result: t.result, error: t.error } } });
  }
  if (accion === 'tarea') {
    if (state.mode !== 'agent' || state.activeTaskId || ventasActionRunning) return fail(res, 409, 'El navegador está en control manual o ejecutando otra tarea.');
    const texto = String(cmd.texto || '').trim().slice(0, 1600);
    if (!texto) return fail(res, 400, 'Describe la tarea.');
    try {
      const task = enqueueTask({ text: confirmado ? texto : texto + '\n\n' + REGLA_SIN_CONFIRMAR, startUrl: null, maxSteps: Math.min(60, Number(cmd.maxPasos) || 30) });
      task.origen = 'ventaspro';
      task.guardia = confirmado ? null : motivoDeRiesgo;
      queueMicrotask(worker);
      return json(res, 202, { ok: true, result: { tarea: { id: task.id, status: task.status } } });
    } catch (error) { return fail(res, error.status || 400, error.message); }
  }
  if (ventasActionRunning || state.mode !== 'agent' || state.activeTaskId) {
    return fail(res, 409, 'El navegador está en control manual o ejecutando otra tarea.');
  }
  ventasActionRunning = true;
  try {
    await startBrowser();
    let result;
    if (accion === 'ir') {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return fail(res, 400, 'Se necesita una URL web completa.');
      const target = new URL(url);
      if (!ventasNavigationOrigins.has(target.origin)) return fail(res, 403, 'Atlas solo abre sitios habilitados en esta integración.');
      if (target.username || target.password) return fail(res, 400, 'No pongas credenciales en un enlace.');
      result = await browser.act({ type: 'goto', url: target.href });
    } else if (traducida.action) {
      const action = traducida.action;
      // Revalidar sin renumerar: un botón que aparece antes no debe heredar un ref ya mostrado.
      const vista = ['click', 'dblclick', 'press', 'fill', 'type', 'select'].includes(action.type)
        ? await browser.observe({ maxElements: 150, maxText: 500, preserveRefs: !!action.ref }) : null;
      const el = action.ref ? vista?.elements.find(e => e.ref === action.ref && !e.hidden && !e.disabled) : null;
      if (action.ref && !el) {
        return json(res, 409, { error: 'El control cambió en pantalla. Lee el monitor de nuevo antes de actuar.', codigo: 'pantalla_cambio' });
      }
      if (action.type === 'fill' && el?.type === 'password' && !config.allowPasswords) {
        return fail(res, 403, 'Atlas no escribe contraseñas; usa el control manual.');
      }
      const riesgo = motivoDeRiesgo(action, vista);
      if (riesgo && !confirmado) {
        return json(res, 403, { error: 'Acción pública o irreversible sin confirmar en VentasPro: ' + riesgo + '.', codigo: 'requiere_confirmacion' });
      }
      result = await browser.act(action);
    }
    syncBrowserState();
    if (accion === 'ver' || traducida.action) {
      const o = await browser.observe({ maxElements: accion === 'ver' ? 60 : 32, maxText: accion === 'ver' ? 2400 : 1200 });
      result = { url: o.url, title: o.title, text: o.text, elements: o.elements
        .filter(e => !e.hidden && e.type !== 'password')
        .map(e => ({ ref: e.ref, label: String(e.name || e.label || e.placeholder || '').slice(0, 120), tag: e.tag, role: e.role, disabled: !!e.disabled })) };
    }
    await captureFrame();
    return json(res, 200, { ok: true, result: result ? { url: result.url, title: result.title, text: result.text, elements: result.elements } : null });
  } catch (error) {
    return fail(res, 502, 'No se pudo confirmar la acción: ' + String(error?.message || '').slice(0, 160));
  } finally { ventasActionRunning = false; queueMicrotask(worker); }
}
ensureApiToken(config);
const sessionToken = crypto.randomBytes(32).toString('hex');
const publicDir = config.publicDir;
const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));

// ---------------------------------------------------------------- estado

function loadStoredState() {
  try {
    const raw = JSON.parse(fs.readFileSync(config.stateFile, 'utf8'));
    const tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
    return {
      messages: Array.isArray(raw.messages) ? raw.messages.slice(-80) : [],
      tasks: tasks.map(task => task.status === 'running' ? { ...task, status: 'interrupted' } : task).slice(-30),
      memory: raw.memory && typeof raw.memory === 'object'
        ? { ...raw.memory, status: tasks.some(task => task.id === raw.memory.taskId && task.status === 'running') ? 'interrupted' : raw.memory.status }
        : null
    };
  } catch {
    return { messages: [], tasks: [], memory: null };
  }
}

const stored = loadStoredState();
const state = {
  mode: 'agent',
  messages: stored.messages,
  tasks: stored.tasks,
  memory: stored.memory || recoverMemoryFromTasks(stored.tasks),
  steps: [],
  activeTaskId: null
};

let browserReady = false;
let frame = null;
const clients = new Map();
let activeTask = null;
let activeAbort = null;
let activeBrowserInput = null;
let workerBusy = false;
let persistTimer = null;
let persistChain = Promise.resolve();
let emitScheduled = false;
let closed = false;

const llm = createLLM({
  apiKey: config.llm.apiKey,
  baseUrl: config.llm.baseUrl,
  model: config.llm.model
});

const browser = new BrowserController({
  config,
  onChange: () => { browserReady = Boolean(browser.ready); monitorFicha.comprobar(browser,state); changed(); }
});

const pantallaPanel=crearFuentePantallaPanel(browser);

const control = {
  getMode: () => state.mode,
  setMode(mode) {
    if (!['agent', 'manual'].includes(mode)) throw new Error('Modo inválido.');
    if (state.mode === mode) return;
    if(mode==='manual')monitorFicha.perder();
    state.mode = mode;
    changed();
  },
  async waitForAgent(signal) {
    const started = Date.now();
    while (state.mode === 'manual') {
      if (signal?.aborted) throw new AgentError('Tarea cancelada.', 'cancelled');
      if (Date.now() - started > config.limits.manualWaitMs) {
        throw new AgentError('La tarea quedó pausada esperando control manual demasiado tiempo. Puedes cancelarla o volver a pedirla.', 'manual_timeout');
      }
      await sleep(180);
    }
    if (signal?.aborted) throw new AgentError('Tarea cancelada.', 'cancelled');
  }
};

// ---------------------------------------------------------------- eventos / persistencia

function sendEvent(response, name, value) {
  response.write('event: ' + name + '\ndata: ' + JSON.stringify(value) + '\n\n');
}

function emit(name, value) {
  for (const client of clients.keys()) {
    try {
      sendEvent(client, name, value);
    } catch {
      clients.delete(client);
    }
  }
}

function broadcastState() {
  for (const [client, includeToken] of clients) {
    try {
      sendEvent(client, 'state', publicState({ includeToken }));
    } catch {
      clients.delete(client);
    }
  }
}

function changed() {
  if (emitScheduled || closed) return;
  emitScheduled = true;
  setImmediate(() => {
    emitScheduled = false;
    broadcastState();
  });
  persistSoon();
}

function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const payload = JSON.stringify({ messages: state.messages.slice(-80), tasks: state.tasks.slice(-30), memory: state.memory }, null, 2);
    persistChain = persistChain.then(async () => {
      await fs.promises.mkdir(config.dataDir, { recursive: true });
      await fs.promises.writeFile(config.stateFile + '.tmp', payload);
      await fs.promises.rename(config.stateFile + '.tmp', config.stateFile);
    }).catch(error => console.error('No se pudo guardar el estado:', error.message));
  }, 150);
}

function publicTask(task) {
  if (!task) return null;
  const copy = { ...task };
  delete copy.cancelled;
  return copy;
}

function publicState({ includeToken = false } = {}) {
  const info = browser.state;
  return {
    version: VERSION,
    mode: state.mode,
    browserReady: info.ready,
    url: info.url,
    title: info.title,
    tabs: info.tabs,
    configured: Boolean(llm.configured),
    provider: providerInfo(config),
    headless: config.chrome.headless,
    persistKey: Boolean(config.persistLlmKey),
    allowPasswords: Boolean(config.allowPasswords),
    publicAccess: Boolean(config.publicAccess),
    authRequired: !config.publicAccess && Boolean(config.password),
    realBrowsing: config.allowExternal,
    startUrl: config.startUrl,
    ...(includeToken ? { apiToken: config.apiToken } : {}),
    activeTaskId: state.activeTaskId,
    memory: state.memory ? { objective: state.memory.objective, url: state.memory.url, status: state.memory.status, updatedAt: state.memory.updatedAt } : null,
    limits: {
      maxSteps: config.limits.maxSteps,
      actionTimeout: config.limits.actionTimeout,
      navTimeout: config.limits.navTimeout,
      manualWaitMs: config.limits.manualWaitMs
    },
    downloads: browser.downloads.slice(-10),
    messages: state.messages.slice(-80),
    tasks: state.tasks.slice(-30).map(publicTask),
    steps: state.steps.slice(-60)
  };
}

function message(role, text, actor = '', kind = 'info') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const entry = { id: crypto.randomUUID(), role, actor, text: clean.slice(0, 1500), kind, time: Date.now() };
  state.messages.push(entry);
  state.messages = state.messages.slice(-80);
  emit('message', entry);
  changed();
  return entry;
}

function addStep(input) {
  const entry = {
    id: crypto.randomUUID(),
    taskId: state.activeTaskId,
    seq: state.steps.length + 1,
    actor: String(input.actor || 'Sistema'),
    action: String(input.action || '').slice(0, 120),
    summary: String(input.summary || '').slice(0, 600),
    status: ['ok', 'error', 'info'].includes(input.status) ? input.status : 'info',
    time: Date.now()
  };
  state.steps.push(entry);
  state.steps = state.steps.slice(-300);
  if (activeTask) {
    activeTask.steps = (activeTask.steps || 0) + 1;
    emitTask(activeTask);
  }
  emit('step', entry);
  changed();
  return entry;
}

function emitTask(task) {
  emit('task', publicTask(task));
}

// ---------------------------------------------------------------- cola de tareas

function cancelTask(task) {
  if (!task || !['queued', 'running', 'interrupted'].includes(task.status)) return false;
  task.cancelled = true;
  if (task.status === 'queued') task.status = 'cancelled';
  if (task === activeTask) {
    try { activeAbort?.abort(); } catch {}
  }
  emitTask(task);
  changed();
  return true;
}

async function worker() {
  if (poolSelected || workerBusy || closed || ventasActionRunning) return;
  workerBusy = true;
  try {
    while (true) {
      const task = state.tasks.find(item => item.status === 'queued');
      if (!task) break;
      if (task.cancelled) { task.status = 'cancelled'; emitTask(task); continue; }
      activeTask = task;
      state.activeTaskId = task.id;
      activeAbort = new AbortController();
      task.status = 'running';
      task.startedAt = Date.now();
      task.finishedAt = null;
      task.error = null;
      task.result = null;
      task.steps = 0;
      emitTask(task);
      changed();
      if (!task.assistant) message('Sistema', 'Tarea iniciada: ' + task.text, 'Sistema', 'task');
      try {
        if (task.assistant) await runAssistantTask(task, activeAbort.signal);
        else if (task.demo) await runDemoTask(task, activeAbort.signal);
        else await runAgentTask(task, activeAbort.signal);
        if (task.cancelled) throw new AgentError('Tarea cancelada.', 'cancelled');
        task.status = 'done';
        if (!task.assistant) message('Sistema', 'Tarea completada.', 'Sistema', 'done');
      } catch (error) {
        if (task.cancelled || error.code === 'cancelled' || activeAbort.signal.aborted) {
          task.status = 'cancelled';
          message('Sistema', 'Tarea cancelada.', 'Sistema', 'cancelled');
        } else {
          task.status = 'failed';
          task.error = String(error.message || error).slice(0, 800);
          message('Sistema', 'No pude completar la tarea: ' + task.error, 'Sistema', 'error');
          addStep({ actor: 'Sistema', action: 'error', summary: task.error, status: 'error' });
        }
      } finally {
        task.finishedAt = Date.now();
        if (task.status === 'running') task.status = task.cancelled ? 'cancelled' : 'failed';
        activeTask = null;
        activeAbort = null;
        activeBrowserInput = null;
        state.activeTaskId = null;
        if (state.memory?.taskId === task.id) state.memory.status = task.status;
        if (state.mode === 'manual') {
          state.mode = 'agent';
          message('Sistema', 'Tarea terminada. El control vuelve al agente.', 'Sistema', 'info');
        }
        emitTask(task);
        changed();
        persistSoon();
      }
    }
  } finally {
    workerBusy = false;
    if (state.tasks.some(item => item.status === 'queued') && !closed) queueMicrotask(worker);
  }
}

function enqueueTask({ text, startUrl = null, demo = false, useAI = false, maxSteps = null, assistant = false }) {
  const clean = String(text || '').trim().slice(0, 2000);
  if (!clean) throw Object.assign(new Error('Escribe una tarea.'), { status: 400 });
  if (assistant && activeTask && state.mode === 'manual' && !activeTask.cancelled && activeBrowserInput) {
    state.memory = resumePausedTask(activeTask, activeBrowserInput, clean, state.memory);
    message('user', clean, 'Usuario', 'user');
    message('Sistema', 'Instrucción añadida a la tarea activa. Continúo desde el formulario actual.', 'Sistema', 'resume');
    control.setMode('agent');
    emitTask(activeTask);
    changed();
    return activeTask;
  }
  if (activeTask && state.mode === 'manual' && !activeTask.cancelled) {
    const paused = activeTask;
    cancelTask(paused);
    message('Sistema', 'La tarea anterior estaba pausada esperando control manual; la cancelé para atender tu nuevo mensaje. Pulsa «Devolver al agente» si quieres reanudar una tarea pausada en el futuro.', 'Sistema', 'info');
  }
  if (assistant && activeTask && state.mode === 'agent' && activeBrowserInput && !activeTask.cancelled && looksLikeFollowUp(clean)) {
    cancelTask(activeTask);
    message('Sistema', 'Detuve la acción en curso para incorporar tu corrección. Retomaré desde el último paso guardado.', 'Sistema', 'resume');
  }
  if (demo && useAI && !llm.configured) throw Object.assign(new Error('Configura una clave de API para usar el planificador con IA.'), { status: 400 });
  if ((!demo || assistant) && !llm.configured) throw Object.assign(new Error('Solo falta la clave API: pégala en Ajustes. La demo local funciona sin clave.'), { status: 400 });
  if (!demo && !assistant && !config.allowExternal) throw Object.assign(new Error('Esta instalación ejecuta solo la demo aislada.'), { status: 400 });
  if (startUrl) normalizeUrl(startUrl, config);
  const requestedSteps = Number(maxSteps);
  const task = {
    id: crypto.randomUUID(),
    text: clean,
    startUrl: startUrl || null,
    demo: Boolean(demo),
    assistant: Boolean(assistant),
    engine: assistant ? 'assistant' : demo ? (useAI ? 'llm' : 'rules') : 'agent',
    maxSteps: Number.isFinite(requestedSteps) && requestedSteps > 0 ? Math.max(1, Math.min(300, requestedSteps)) : null,
    status: 'queued',
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    steps: 0,
    result: null,
    error: null
  };
  state.tasks.push(task);
  state.tasks = state.tasks.slice(-30);
  message('user', clean, 'Usuario', 'user');
  emitTask(task);
  changed();
  persistSoon();
  queueMicrotask(worker);
  return task;
}

async function waitForTask(task, timeoutMs = 600000) {
  const started = Date.now();
  while (['queued', 'running'].includes(task.status)) {
    if (Date.now() - started > timeoutMs) {
      throw Object.assign(new Error('La tarea superó el tiempo de espera de ' + Math.round(timeoutMs / 1000) + 's; sigue en ejecución.'), { status: 504, taskId: task.id });
    }
    await sleep(250);
  }
  return task;
}

// ---------------------------------------------------------------- tarea de agente

async function runAgentTask(task, signal) {
  const agent = new BrowserAgent({
    browser,
    llm,
    config,
    signal,
    guard: task.guardia || null,
    control,
    onMessage: item => message('agent', item.text, item.actor || 'Navegador', item.kind || 'info'),
    onStep: entry => addStep(entry),
    onCheckpoint: checkpoint => {
      state.memory = compactMemory({ taskId: task.id, objective: task.text, browserTask: activeBrowserInput?.text || task.text, checkpoint, status: checkpoint.status });
      changed();
    }
  });
  activeBrowserInput = { text: task.text, startUrl: task.startUrl, maxSteps: task.maxSteps || config.limits.maxSteps };
  const result = await agent.run(activeBrowserInput);
  task.result = { success: true, summary: result.summary, evidence: result.evidence || '' };
  message('Sistema', 'Resultado: ' + result.summary + (result.evidence ? ' · Evidencia: ' + result.evidence : ''), 'Sistema', 'done');
  emitTask(task);
}

// ---------------------------------------------------------------- tarea del asistente (charla + acción)

async function runAssistantTask(task, signal) {
  const assistant = new Assistant({ llm, signal });
  let page = null;
  try {
    if (browser.ready) page = summarizePage(await browser.observe({ maxText: 1500, maxElements: 30 }));
  } catch {}
  const history = buildConversation(state.messages, { excludeText: task.text });
  addStep({ actor: 'Asistente', action: 'pensar', summary: 'Analizando el mensaje y decidiendo si responde o navega' });
  const decision = await assistant.decide({
    text: task.text,
    history,
    page,
    memory: memoryForPrompt(state.memory),
    datetime: new Date().toLocaleString('es-CO', { dateStyle: 'full', timeStyle: 'short' })
  });
  task.mode = decision.action;
  emitTask(task);

  if (decision.action === 'reply' || decision.action === 'clarify') {
    message('agent', decision.message, 'Asistente', decision.action === 'clarify' ? 'question' : 'chat');
    addStep({ actor: 'Asistente', action: decision.action, summary: decision.message.slice(0, 400), status: 'ok' });
    task.result = { success: true, summary: decision.message, evidence: '' };
    emitTask(task);
    return;
  }

  message('agent', decision.ack || 'Entendido, lo hago en el navegador.', 'Asistente', 'chat');
  const previousMemory = state.memory;
  const continuing = previousMemory && (decision.continue === true || (decision.continue !== false && looksLikeFollowUp(task.text)));
  const continuation = continuing ? previousMemory : null;
  task.browserTask = decision.task;
  if (continuation) task.continuedFrom = continuation.taskId;
  state.memory = compactMemory({ taskId: task.id, objective: task.text, browserTask: decision.task, checkpoint: continuation || {}, status: 'running' });
  changed();
  const browserAgent = new BrowserAgent({
    browser,
    llm,
    config,
    signal,
    control,
    onMessage: item => message('agent', item.text, item.actor || 'Navegador', item.kind || 'info'),
    onStep: entry => addStep(entry),
    onCheckpoint: checkpoint => {
      state.memory = compactMemory({ taskId: task.id, objective: continuation?.objective || task.text, browserTask: activeBrowserInput?.text || decision.task, checkpoint, status: checkpoint.status });
      changed();
    }
  });
  let result;
  try {
    activeBrowserInput = { text: decision.task, continuation, maxSteps: task.maxSteps || Math.max(config.limits.maxSteps, 90) };
    result = await browserAgent.run(activeBrowserInput);
  } catch (error) {
    message('agent', 'No pude completar la acción: ' + (error.message || 'error desconocido'), 'Asistente', 'error');
    throw error;
  }
  let finalPage = null;
  try {
    finalPage = summarizePage(await browser.observe({ maxText: 1500, maxElements: 30 }));
  } catch {}
  let finalMessage = result.summary;
  try {
    const composed = await assistant.compose({ request: task.text, task: decision.task, result, page: finalPage });
    if (composed) finalMessage = composed;
  } catch {}
  message('agent', finalMessage, 'Asistente', 'done');
  task.result = { success: true, summary: finalMessage, evidence: result.evidence || '' };
  emitTask(task);
}

// ---------------------------------------------------------------- tarea demo local

async function withDemoPage(fn, signal) {
  while (true) {
    if (signal.aborted) throw new AgentError('Tarea cancelada.', 'cancelled');
    if (state.mode === 'manual') {
      await sleep(180);
      continue;
    }
    return browser.run(fn);
  }
}

async function runDemoTask(task, signal) {
  const engine = task.engine === 'llm' ? 'llm' : 'rules';
  message('agent', 'Abriré el formulario, completaré la solicitud de prueba y comprobaré el resultado.', 'Coordinador');
  await browser.navigate(config.demo.url, { search: false });
  addStep({ actor: 'Navegador', action: 'goto', summary: 'Abrir el formulario de demostración' });
  const page = browser.page;
  if (!page) throw new AgentError('El navegador no está disponible.', 'no_browser');
  const grounded = () => {
    if (!browser.ready || browser.page !== page || page.isClosed() || page.url() !== config.demo.url) {
      throw new AgentError('La página cambió durante la tarea. No continué el formulario.', 'page_changed');
    }
  };
  const controlField = field => page.getByLabel(demoControls[field], { exact: true });
  const verifyFields = async () => {
    grounded();
    for (const field of demoFields) {
      if (await controlField(field).inputValue({ timeout: 3500 }) !== demoValues[field]) return false;
    }
    return true;
  };

  let order = [...demoFields];
  if (engine === 'llm') {
    const available = await withDemoPage(async () => {
      grounded();
      const fields = [];
      for (const field of demoFields) {
        const controlLocator = controlField(field);
        if (await controlLocator.count() === 1 && await controlLocator.isEditable()) fields.push(field);
      }
      if (fields.length !== demoFields.length) throw new AgentError('No están disponibles todos los campos esperados.', 'demo_fields');
      return fields;
    }, signal);
    const response = await llm.complete({
      system: 'Ordena campos de un formulario ficticio. Devuelve SOLO JSON {"order":["campo", ...]}. Incluye cada campo exactamente una vez; no incluyas acciones, selectores ni URLs.',
      user: JSON.stringify({ campos: available, proposito: 'llenar un formulario de demostración' }),
      json: true,
      signal,
      maxTokens: 300
    });
    order = validatePlan(response.data);
    message('agent', 'La IA propuso el orden de los campos. El navegador comprobará los controles antes de actuar.', 'Navegador');
  } else {
    message('agent', 'Formulario abierto. Lo completaré con las reglas de la demo.', 'Navegador');
  }
  addStep({ actor: 'Navegador', action: 'plan', summary: 'Orden de campos: ' + order.join(', ') });

  const result = page.getByRole('status').filter({ hasText: 'Solicitud guardada' });
  let evidence = '';
  for (const field of order) {
    await withDemoPage(async () => {
      grounded();
      if (await result.isVisible()) return;
      const controlLocator = controlField(field);
      if (await controlLocator.count() !== 1 || !await controlLocator.isVisible() || !await controlLocator.isEditable()) {
        throw new AgentError('El campo «' + demoControls[field] + '» no está disponible.', 'demo_field');
      }
      if (field === 'service') await controlLocator.selectOption({ label: demoValues[field] }, { timeout: 3500 });
      else await controlLocator.fill(demoValues[field], { timeout: 3500 });
      if (await controlLocator.inputValue({ timeout: 3500 }) !== demoValues[field]) {
        throw new AgentError('La página no confirmó «' + demoControls[field] + '».', 'demo_verify');
      }
    }, signal);
    addStep({ actor: 'Navegador', action: 'fill', summary: 'Rellenó «' + demoControls[field] + '»', status: 'ok' });
  }

  await withDemoPage(async () => {
    grounded();
    if (!await result.isVisible()) {
      if (!await verifyFields()) throw new AgentError('El formulario cambió. No pulsé Guardar.', 'demo_changed');
      const submit = page.getByRole('button', { name: 'Guardar solicitud', exact: true });
      if (await submit.count() !== 1 || !await submit.isEnabled()) throw new AgentError('Guardar no está disponible.', 'demo_submit');
      await submit.click({ timeout: 3500 });
    }
    await result.waitFor({ state: 'visible', timeout: 3500 });
    evidence = (await result.innerText()).trim();
    if (evidence !== demoEvidence || !await verifyFields()) {
      throw new AgentError('La página no confirmó la solicitud esperada. No repetí Guardar.', 'demo_verify');
    }
  }, signal);
  addStep({ actor: 'Navegador', action: 'click', summary: 'Pulsó «Guardar solicitud»', status: 'ok' });
  message('agent', 'Verificado en la página: ' + evidence, 'Verificador', 'done');
  addStep({ actor: 'Verificador', action: 'verify', summary: evidence, status: 'ok' });
  task.result = { success: true, summary: 'Formulario de demostración completado.', evidence };
  emitTask(task);
}

// ---------------------------------------------------------------- navegación / control

function syncBrowserState() {
  browserReady = Boolean(browser.ready);
  changed();
}

function networkNavigationFailure(error) {
  return /ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ERR_CONNECTION_REFUSED|ERR_ADDRESS_UNREACHABLE|ERR_INTERNET_DISCONNECTED|ERR_TUNNEL_CONNECTION_FAILED|ERR_DNS/i
    .test(String(error?.message || ''));
}

async function startBrowser() {
  const wasReady = browser.ready;
  await browser.start();
  syncBrowserState();
  if (clients.size) {
    await ensureStreaming().catch(() => {});
    await primeFrame();
  }
  if (!wasReady && browser.ready) console.log('Chrome listo: ' + browser.state.url);
  return browser.state;
}

let warmupTimer = null;
function scheduleBrowserWarmup() {
  if (!config.autoStartBrowser || browser.ready || warmupTimer) return;
  warmupTimer = setTimeout(() => {
    warmupTimer = null;
    if (browser.ready || closed) return;
    startBrowser().catch(error => console.error('No se pudo iniciar Chrome al abrir la interfaz:', error.message));
  }, 120);
  warmupTimer.unref?.();
}

// ---------------------------------------------------------------- utilidades HTTP

function json(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(payload);
}

function fail(res, status, message) {
  return json(res, status, { error: String(message || 'Error.') });
}

function secureCookie(req) {
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
}

function sessionAuthorized(req) {
  if (config.publicAccess || !config.password) return true;
  const cookies = String(req.headers.cookie || '');
  return cookies.split(';').some(part => part.trim() === 'navigator_session=' + sessionToken);
}

function apiTokenFrom(req, url) {
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) return match[1].trim();
  return String(url.searchParams.get('token') || '').trim();
}

function apiAuthorized(req, url) {
  const supplied = apiTokenFrom(req, url);
  if (!supplied) return false;
  const a = crypto.createHash('sha256').update(supplied).digest();
  const b = crypto.createHash('sha256').update(config.apiToken).digest();
  return crypto.timingSafeEqual(a, b);
}

function corsHeaders() {
  if (!config.corsOrigin) return {};
  return {
    'Access-Control-Allow-Origin': config.corsOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600'
  };
}

async function readBody(req, maxBytes = 262144) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error('La solicitud es demasiado grande.'), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('El cuerpo debe ser JSON válido.'), { status: 400 });
  }
}

async function readBinary(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error('El archivo supera el límite de ' + Math.round(maxBytes / 1024 / 1024) + ' MB.'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readUploadedFile(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) throw Object.assign(new Error('El archivo supera el límite de 20 MB.'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// ---------------------------------------------------------------- ajustes

function applySettings(input = {}) {
  let restartRequired = false;
  const targetId = input.llmProvider === undefined ? config.llm.id : String(input.llmProvider);
  if (!PROVIDERS[targetId]) throw Object.assign(new Error('Proveedor de IA no reconocido.'), { status: 400 });
  config.llmProfiles[config.llm.id] = {
    apiKey: config.llm.apiKey, baseUrl: config.llm.baseUrl, model: config.llm.model
  };
  const selected = config.llmProfiles[targetId] || PROVIDERS[targetId];
  if (targetId === 'custom' && !selected.baseUrl && !input.llmBaseUrl) {
    throw Object.assign(new Error('Indica la URL del proveedor personalizado.'), { status: 400 });
  }
  const patch = {
    apiKey: selected.apiKey || (targetId === 'ollama' ? 'ollama' : ''),
    baseUrl: selected.baseUrl || PROVIDERS.deepseek.baseUrl,
    model: selected.model || PROVIDERS.deepseek.model
  };
  if (typeof input.llmApiKey === 'string' && input.llmApiKey.trim()) patch.apiKey = input.llmApiKey.trim();
  if (typeof input.apiKey === 'string' && input.apiKey.trim()) patch.apiKey = input.apiKey.trim();
  if (input.clearKey === true) patch.apiKey = '';
  if (typeof input.llmBaseUrl === 'string' && input.llmBaseUrl.trim()) {
    let value;
    try {
      value = new URL(input.llmBaseUrl.trim());
    } catch {
      throw Object.assign(new Error('La URL del proveedor no es válida.'), { status: 400 });
    }
    if (value.protocol !== 'https:' && !(value.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(value.hostname))) {
      throw Object.assign(new Error('La URL del proveedor debe usar HTTPS, salvo Ollama local.'), { status: 400 });
    }
    if (targetId !== 'custom' && input.llmBaseUrl.trim().replace(/\/+$/, '') !== PROVIDERS[targetId].baseUrl) {
      throw Object.assign(new Error('Selecciona «Otro compatible con OpenAI» para usar una dirección distinta.'), { status: 400 });
    }
    patch.baseUrl = input.llmBaseUrl.trim();
  }
  if (typeof input.llmModel === 'string' && input.llmModel.trim()) patch.model = input.llmModel.trim().slice(0, 120);
  llm.setConfig(patch);
  config.llm.apiKey = patch.apiKey;
  config.llm.baseUrl = patch.baseUrl;
  config.llm.model = patch.model;
  config.llm.id = targetId === 'custom' ? 'custom' : providerId(patch.baseUrl);
  config.llm.provider = PROVIDERS[config.llm.id].name;
  config.llmProfiles[config.llm.id] = { apiKey: patch.apiKey, baseUrl: patch.baseUrl, model: patch.model };
  if (config.persistLlmKey) {
    try {
      fs.writeFileSync(config.llmProfilesFile, JSON.stringify({
        active: config.llm.id, providers: config.llmProfiles
      }, null, 2), { mode: 0o600 });
      if (config.llm.apiKey) {
        fs.writeFileSync(config.llmConfigFile, JSON.stringify({
          apiKey: config.llm.apiKey,
          baseUrl: config.llm.baseUrl,
          model: config.llm.model
        }, null, 2), { mode: 0o600 });
      } else {
        fs.rmSync(config.llmConfigFile, { force: true });
      }
    } catch (error) {
      console.error('No se pudo guardar la configuración de IA en disco:', error.message);
    }
  }
  if (typeof input.headless === 'boolean' && input.headless !== config.chrome.headless) {
    restartRequired = true;
    config.chrome.headless = input.headless;
  }
  if (typeof input.allowPasswords === 'boolean') config.allowPasswords = input.allowPasswords;
  changed();
  return { ...providerInfo(config), headless: config.chrome.headless, allowPasswords: config.allowPasswords, restartRequired };
}

// ---------------------------------------------------------------- OpenAPI

function openapiDocument() {
  const bearer = [{ bearerAuth: [] }];
  const ok = { description: 'Operación correcta' };
  const err = { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
  return {
    openapi: '3.1.0',
    info: {
      title: 'Navegador Agente API',
      version: VERSION,
      description: 'Control programático total de un navegador Chrome real: tareas de agente, acciones, observación, capturas y pestañas. Autenticación Bearer con AGENT_API_TOKEN.'
    },
    servers: [{ url: 'http://' + config.host + ':' + config.port }],
    security: bearer,
    paths: {
      '/api/v1/health': { get: { summary: 'Salud del servicio', responses: { 200: ok, 401: err } } },
      '/api/v1/state': { get: { summary: 'Estado completo (sin token)', responses: { 200: ok, 401: err } } },
      '/api/v1/events': {
        get: {
          summary: 'Eventos SSE (state, frame, step, message, task)',
          parameters: [{ name: 'token', in: 'query', required: false, schema: { type: 'string' } }],
          responses: { 200: { description: 'text/event-stream' }, 401: err }
        }
      },
      '/api/v1/tasks': {
        post: {
          summary: 'Crear tarea de agente',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/TaskInput' } } } },
          responses: { 200: ok, 202: ok, 400: err, 401: err }
        },
        get: { summary: 'Listar tareas', parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } }], responses: { 200: ok, 401: err } }
      },
      '/api/v1/tasks/{id}': {
        get: { summary: 'Consultar tarea', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok, 401: err, 404: err } }
      },
      '/api/v1/tasks/{id}/cancel': {
        post: { summary: 'Cancelar tarea', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok, 401: err, 404: err } }
      },
      '/api/v1/browser/actions': {
        post: {
          summary: 'Ejecutar una acción del navegador',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { action: { type: 'object' }, observe: { type: 'boolean' } } } } } },
          responses: { 200: ok, 400: err, 401: err }
        }
      },
      '/api/v1/browser/observe': {
        post: {
          summary: 'Observar el DOM actual',
          requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { maxElements: { type: 'integer' }, maxText: { type: 'integer' } } } } } },
          responses: { 200: ok, 401: err }
        }
      },
      '/api/v1/browser/screenshot': {
        get: {
          summary: 'Captura de pantalla (imagen)',
          parameters: [
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['jpeg', 'png'], default: 'jpeg' } },
            { name: 'quality', in: 'query', schema: { type: 'integer', default: 70 } },
            { name: 'token', in: 'query', schema: { type: 'string' } }
          ],
          responses: { 200: { description: 'Imagen' }, 401: err, 503: err }
        }
      },
      '/api/v1/browser/tabs': {
        get: { summary: 'Listar pestañas', responses: { 200: ok, 401: err } },
        post: {
          summary: 'Crear, cambiar o cerrar pestaña',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { op: { type: 'string', enum: ['new', 'switch', 'close', 'list'] }, id: { type: 'string' }, url: { type: 'string' } }, required: ['op'] } } } },
          responses: { 200: ok, 400: err, 401: err }
        }
      },
      '/api/v1/control': {
        post: {
          summary: 'Cambiar entre control del agente y manual',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { mode: { type: 'string', enum: ['agent', 'manual'] } }, required: ['mode'] } } } },
          responses: { 200: ok, 400: err, 401: err }
        }
      },
      '/api/v1/settings': {
        post: {
          summary: 'Configurar proveedor de IA',
          requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { llmApiKey: { type: 'string' }, llmBaseUrl: { type: 'string' }, llmModel: { type: 'string' }, headless: { type: 'boolean' } } } } } },
          responses: { 200: ok, 400: err, 401: err }
        }
      },
      '/api/v1/openapi.json': { get: { summary: 'Este documento', responses: { 200: ok } } }
    },
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
      schemas: {
        Error: { type: 'object', properties: { error: { type: 'string' } }, required: ['error'] },
        TaskInput: {
          type: 'object',
          properties: {
            task: { type: 'string' }, text: { type: 'string' }, startUrl: { type: 'string' },
            wait: { type: 'boolean' }, timeoutMs: { type: 'integer' }, maxSteps: { type: 'integer' }
          }
        }
      }
    }
  };
}

// ---------------------------------------------------------------- rutas internas

async function internalRoutes(req, res, url, embedToken = null) {
  const pathname = url.pathname;
  if(metaMonitor?.activo()&&(pathname.startsWith('/api/browser')||req.method==='POST'))return fail(res,409,'Cierra el Monitor Meta AI para usar el navegador.');
  if (req.method === 'GET' && pathname === '/api/state') return json(res, 200, publicState({ includeToken: !embedToken }));
  if (req.method === 'GET' && pathname === '/api/events') return sse(req, res, !embedToken, embedToken);
  if (embedToken && (pathname.startsWith('/api/settings') || pathname === '/api/history/clear')) return fail(res, 403, 'Disponible solo en el panel independiente.');

  if (req.method === 'POST' && pathname === '/api/settings') {
    const input = await readBody(req);
    return json(res, 200, applySettings(input));
  }
  if (req.method === 'POST' && pathname === '/api/settings/verify') {
    if (!llm.configured) return fail(res, 400, 'Pega una clave API y guárdala antes de probar la conexión.');
    const started = Date.now();
    try {
      const response = await llm.complete({
        system: 'Eres un verificador de conexión. Responde SOLO JSON válido: {"ok":true}.',
        user: 'Verificación de conexión. Responde {"ok":true}.',
        json: true,
        maxTokens: 40,
        retries: 0
      });
      return json(res, 200, {
        ok: true,
        model: llm.model,
        baseUrl: llm.baseUrl,
        latencyMs: Date.now() - started,
        answer: response?.data?.ok === true
      });
    } catch (error) {
      const status = Number(error.status) || 0;
      let text = error.message;
      if (status === 401 || status === 403) text = 'El proveedor rechazó la clave API (HTTP ' + status + '). Revisa la clave.';
      else if (error.code === 'network' || error.code === 'cancelled') text = 'No se pudo conectar con el proveedor. Revisa tu conexión o la Base URL.';
      return fail(res, 400, text);
    }
  }
  if (req.method === 'POST' && pathname === '/api/settings/rotate-token') {
    const rotated = rotateApiToken(config);
    changed();
    return json(res, 200, { apiToken: rotated });
  }
  if (req.method === 'POST' && pathname === '/api/history/clear') {
    for (const task of [...state.tasks]) {
      if (['running', 'queued'].includes(task.status)) cancelTask(task);
    }
    state.messages = [];
    state.tasks = [];
    state.memory = null;
    state.steps = [];
    state.activeTaskId = null;
    broadcastState();
    persistSoon();
    return json(res, 200, { ok: true });
  }
  if (req.method === 'POST' && pathname === '/api/browser/start') {
    const info = await startBrowser();
    await captureFrame();
    return json(res, 200, { url: info.url, title: info.title, tabs: info.tabs });
  }
  if (req.method === 'POST' && pathname === '/api/control') {
    if (ventasActionRunning) return fail(res, 409, 'Atlas está terminando un paso; espera un momento para tomar el control.');
    const input = await readBody(req);
    if (!['agent', 'manual'].includes(input.mode)) return fail(res, 400, 'Modo inválido.');
    control.setMode(input.mode);
    return json(res, 200, { mode: state.mode });
  }
  if (req.method === 'GET' && pathname === '/api/browser/observe') {
    await startBrowser();
    const observation = await browser.observe();
    return json(res, 200, { observation });
  }
  if (req.method === 'POST' && pathname === '/api/browser/navigate') {
    if (ventasActionRunning) return fail(res, 409, 'Atlas está terminando un paso.');
    const input = await readBody(req);
    await startBrowser();
    let result;
    try {
      result = await browser.navigate(input.url, { search: true });
    } catch (error) {
      if (!networkNavigationFailure(error)) throw error;
      const query = String(input.url || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '').trim();
      result = await browser.navigate('https://duckduckgo.com/?q=' + encodeURIComponent(query), { search: false });
      result.fallback = true;
      result.message = 'No se pudo abrir «' + query + '»; se buscó en la web.';
    }
    syncBrowserState();
    await captureFrame();
    return json(res, 200, result);
  }
  if (req.method === 'POST' && pathname === '/api/browser/command') {
    if (state.mode !== 'manual') return fail(res, 409, 'Toma el control para interactuar manualmente.');
    const input = await readBody(req);
    const result = await browser.humanCommand(input);
    if (input.kind !== 'move') {
      syncBrowserState();
      void captureFrame();
    }
    return json(res, 200, result);
  }
  if (req.method === 'POST' && pathname === '/api/browser/tab') {
    if (ventasActionRunning) return fail(res, 409, 'Atlas está terminando un paso.');
    const input = await readBody(req);
    await startBrowser();
    const result = await browser.act({ type: 'tab', op: String(input.op || 'list'), id: input.id, url: input.url });
    syncBrowserState();
    return json(res, 200, { tabs: browser.tabList(), url: result.url, title: result.title });
  }
  if (req.method === 'POST' && pathname === '/api/browser/upload') {
    if (state.mode !== 'manual') return fail(res, 409, 'Toma el control antes de subir el archivo.');
    const fileName = decodeURIComponent(String(req.headers['x-file-name'] || 'archivo.bin'));
    const mimeType = String(req.headers['content-type'] || 'application/octet-stream');
    const buffer = await readUploadedFile(req);
    if (!buffer.length) return fail(res, 400, 'El archivo está vacío.');
    const result = await browser.humanUpload({ name: fileName, mimeType, buffer });
    return json(res, 200, result);
  }
  if (req.method === 'POST' && pathname === '/api/tasks') {
    const input = await readBody(req);
    const task = enqueueTask({
      text: input.text,
      demo: input.demo === true,
      useAI: input.useAI === true,
      assistant: input.assistant === true,
      startUrl: input.startUrl || null,
      maxSteps: input.maxSteps
    });
    return json(res, 202, { task: publicTask(task) });
  }
  if (req.method === 'POST' && pathname === '/api/tasks/cancel') {
    const input = await readBody(req);
    const task = state.tasks.find(item => item.id === input.id);
    if (!task) return fail(res, 404, 'Tarea no encontrada.');
    if (!cancelTask(task)) return fail(res, 404, 'La tarea ya terminó.');
    return json(res, 200, { ok: true, task: publicTask(task) });
  }
  if (req.method === 'POST' && pathname === '/api/tasks/cancel-all') {
    let cancelled = 0;
    for (const task of state.tasks) {
      if (['running', 'queued'].includes(task.status) && cancelTask(task)) cancelled++;
    }
    if (cancelled) message('Sistema', 'Se cancelaron ' + cancelled + ' tarea(s) pendientes.', 'Sistema', 'info');
    return json(res, 200, { ok: true, cancelled });
  }
  return fail(res, 404, 'Ruta desconocida.');
}

// ---------------------------------------------------------------- rutas públicas /api/v1

async function apiRoutes(req, res, url) {
  const pathname = url.pathname;
  if (config.corsOrigin) {
    for (const [key, value] of Object.entries(corsHeaders())) res.setHeader(key, value);
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (!apiAuthorized(req, url)) return json(res, 401, { error: 'No autorizado.' }, corsHeaders());
  if(metaMonitor?.activo()&&(pathname.startsWith('/api/v1/browser')||req.method==='POST'))return json(res,409,{error:'Cierra el Monitor Meta AI para usar el navegador.'},corsHeaders());

  if (req.method === 'GET' && pathname === '/api/v1/openapi.json') {
    return json(res, 200, openapiDocument(), corsHeaders());
  }
  if (req.method === 'GET' && pathname === '/api/v1/health') {
    return json(res, 200, { ok: true, version: VERSION, browserReady: Boolean(browser.ready) }, corsHeaders());
  }
  if (req.method === 'GET' && pathname === '/api/v1/state') {
    return json(res, 200, publicState({ includeToken: false }), corsHeaders());
  }
  if (req.method === 'GET' && pathname === '/api/v1/events') return sse(req, res, false);

  if (pathname === '/api/v1/tasks' && req.method === 'POST') {
    const input = await readBody(req);
    const task = enqueueTask({
      text: input.task || input.text,
      startUrl: input.startUrl || null,
      maxSteps: input.maxSteps,
      demo: input.demo === true,
      useAI: input.useAI === true,
      assistant: input.assistant === true
    });
    if (input.wait === true) {
      const finished = await waitForTask(task, Math.min(Number(input.timeoutMs) || 600000, 600000));
      return json(res, 200, { task: publicTask(finished) }, corsHeaders());
    }
    return json(res, 202, { task: publicTask(task) }, corsHeaders());
  }
  if (pathname === '/api/v1/tasks' && req.method === 'GET') {
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 20));
    return json(res, 200, { tasks: state.tasks.slice(-limit).map(publicTask) }, corsHeaders());
  }
  if (pathname === '/api/v1/tasks/cancel-all' && req.method === 'POST') {
    let cancelled = 0;
    for (const task of state.tasks) {
      if (['running', 'queued'].includes(task.status) && cancelTask(task)) cancelled++;
    }
    return json(res, 200, { ok: true, cancelled }, corsHeaders());
  }
  const taskMatch = pathname.match(/^\/api\/v1\/tasks\/([0-9a-f-]{8,})\/cancel$/i);
  if (taskMatch && req.method === 'POST') {
    const task = state.tasks.find(item => item.id === taskMatch[1]);
    if (!task) return json(res, 404, { error: 'Tarea no encontrada.' }, corsHeaders());
    if (!cancelTask(task)) return json(res, 409, { error: 'La tarea ya terminó.' }, corsHeaders());
    return json(res, 200, { ok: true, task: publicTask(task) }, corsHeaders());
  }
  const oneTask = pathname.match(/^\/api\/v1\/tasks\/([0-9a-f-]{8,})$/i);
  if (oneTask && req.method === 'GET') {
    const task = state.tasks.find(item => item.id === oneTask[1]);
    if (!task) return json(res, 404, { error: 'Tarea no encontrada.' }, corsHeaders());
    return json(res, 200, { task: publicTask(task) }, corsHeaders());
  }

  if (pathname === '/api/v1/browser/actions' && req.method === 'POST') {
    const input = await readBody(req);
    const raw = input.action && typeof input.action === 'object' ? input.action : input;
    const action = normalizeAction(raw);
    await startBrowser();
    const result = await browser.act(action);
    syncBrowserState();
    const payload = { ok: true, action, summary: result.summary, result };
    if (input.observe === true) payload.observation = await browser.observe();
    return json(res, 200, payload, corsHeaders());
  }
  if (pathname === '/api/v1/browser/observe' && req.method === 'POST') {
    const input = await readBody(req);
    await startBrowser();
    const observation = await browser.observe({ maxElements: input.maxElements, maxText: input.maxText });
    return json(res, 200, { observation }, corsHeaders());
  }
  if (pathname === '/api/v1/browser/screenshot' && req.method === 'GET') {
    const format = url.searchParams.get('format') === 'png' ? 'png' : 'jpeg';
    const quality = Number(url.searchParams.get('quality')) || 70;
    await startBrowser();
    const buffer = await browser.screenshot({ format, quality });
    if (!buffer) return json(res, 503, { error: 'La captura no está disponible en este momento.' }, corsHeaders());
    res.writeHead(200, {
      'Content-Type': format === 'png' ? 'image/png' : 'image/jpeg',
      'Content-Length': buffer.length,
      'Cache-Control': 'no-store',
      ...corsHeaders()
    });
    return res.end(buffer);
  }
  if (pathname === '/api/v1/browser/tabs' && req.method === 'GET') {
    await startBrowser();
    return json(res, 200, { tabs: browser.tabList() }, corsHeaders());
  }
  if (pathname === '/api/v1/browser/tabs' && req.method === 'POST') {
    const input = await readBody(req);
    const op = String(input.op || 'list');
    if (!['new', 'switch', 'close', 'list'].includes(op)) return json(res, 400, { error: 'Operación de pestaña inválida.' }, corsHeaders());
    await startBrowser();
    const result = await browser.act({ type: 'tab', op, id: input.id, url: input.url });
    syncBrowserState();
    return json(res, 200, { tabs: browser.tabList(), url: result.url, title: result.title }, corsHeaders());
  }
  if (pathname === '/api/v1/control' && req.method === 'POST') {
    const input = await readBody(req);
    if (!['agent', 'manual'].includes(input.mode)) return json(res, 400, { error: 'Modo inválido.' }, corsHeaders());
    control.setMode(input.mode);
    return json(res, 200, { mode: state.mode }, corsHeaders());
  }
  if (pathname === '/api/v1/settings' && req.method === 'POST') {
    const input = await readBody(req);
    return json(res, 200, applySettings(input), corsHeaders());
  }
  return json(res, 404, { error: 'Ruta desconocida.' }, corsHeaders());
}

// ---------------------------------------------------------------- SSE

function sse(req, res, includeToken, embedToken = null) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...(includeToken ? {} : corsHeaders())
  });
  clients.set(res, includeToken);
  const expiryCheck = embedToken ? setInterval(() => {
    if (!(ventasSessions.get(embedToken) > Date.now())) res.end();
  }, 15_000).unref() : null;
  res.once('close', () => { if (expiryCheck) clearInterval(expiryCheck); });
  sendEvent(res, 'state', publicState({ includeToken }));
  if (frame) sendEvent(res, 'frame', frame);
  ensureStreaming().then(() => primeFrame()).catch(() => {});
  req.on('close', () => {
    clients.delete(res);
    if (!clients.size) browser.stopStreaming().catch(() => {});
  });
  req.on('error', () => {
    clients.delete(res);
    if (!clients.size) browser.stopStreaming().catch(() => {});
  });
  return undefined;
}

setInterval(() => {
  for (const client of clients.keys()) {
    try {
      client.write(': ping\n\n');
    } catch {
      clients.delete(client);
    }
  }
}, 20000).unref();

let capturing = false;
let streamingPromise = null;
async function ensureStreaming() {
  if (!browser.ready || browser.streaming) return Boolean(browser.streaming);
  if (streamingPromise) return streamingPromise;
  streamingPromise = browser.startStreaming((data, metadata) => {
    const width = Number(metadata.deviceWidth) || 1280;
    const height = Number(metadata.deviceHeight) || 800;
    frame = { image: 'data:image/jpeg;base64,' + data, width, height };
    if (clients.size) emit('frame', frame);
  }).catch(error => {
    console.error('No se pudo iniciar el streaming CDP; se usarán capturas periódicas:', error.message);
    return false;
  }).finally(() => { streamingPromise = null; });
  return streamingPromise;
}
async function primeFrame() {
  if (!browser.ready) return;
  try {
    const bytes = await browser.screenshot({ format: 'jpeg', quality: config.limits.captureQuality });
    if (bytes) {
      frame = { image: 'data:image/jpeg;base64,' + bytes.toString('base64'), width: 1280, height: 800 };
      if (clients.size) emit('frame', frame);
    }
  } catch {}
}
async function captureFrame() {
  if (browser.streaming) return;
  if (!clients.size || capturing || !browser.ready) return;
  capturing = true;
  try {
    const bytes = await browser.screenshot({ format: 'jpeg', quality: config.limits.captureQuality });
    if (bytes) {
      frame = { image: 'data:image/jpeg;base64,' + bytes.toString('base64'), width: 1280, height: 800 };
      emit('frame', frame);
    }
  } catch {} finally {
    capturing = false;
  }
}
async function captureTick() {
  try { await captureFrame(); } finally {
    if (!closed) setTimeout(captureTick, config.limits.captureIntervalMs).unref();
  }
}
setTimeout(captureTick, 150).unref();

// ---------------------------------------------------------------- estáticos

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/inicio': ['inicio.html', 'text/html; charset=utf-8'],
  '/demo': ['demo.html', 'text/html; charset=utf-8']
};

function serveStatic(res, pathname) {
  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }
  const entry = STATIC[pathname];
  if (!entry) return false;
  try {
    const data = fs.readFileSync(path.join(publicDir, entry[0]));
    res.writeHead(200, {
      'Content-Type': entry[1],
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(data);
    return true;
  } catch {
    fail(res, 404, 'Archivo no encontrado.');
    return true;
  }
}

// ---------------------------------------------------------------- servidor

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    res.setHeader('Content-Security-Policy', config.ventasProEmbed
      ? 'frame-ancestors ' + [...ventasOrigins].join(' ')
      : "frame-ancestors 'none'");

    if (req.method === 'GET' && pathname === '/healthz') {
      // No arranca Chromium: un healthcheck no puede reintentar el navegador en bucle.
      const browserState = browser.healthState();
      const ok = browserState.status !== 'error';
      return json(res, ok ? 200 : 503, {
        ok, version: VERSION, browserReady: Boolean(browser.ready), browser: browserState.status, marketplaceIsolatedTab: true, marketplaceReviewReceipt: true, marketplaceVisualProof: 1,
        busy: Boolean(ventasActionRunning || state.activeTaskId),
        ...(browserState.error ? { browserError: browserState.error } : {})
      });
    }
    // Selecting pool mode never silently falls back to legacy. No manual,
    // tasks, social, login, static warmup or generic browser mutation route.
    if(poolSelected&&(!poolRouteAllowed(pathname,poolConfig)||req.headers.origin||!req.headers['x-ventaspro-pool-grant']))return fail(res,403,'Instalación reservada al ejecutor pool de laboratorio.');
    if (pathname.startsWith('/api/ventaspro/')) return await ventasBridge(req, res, pathname);
    if (pathname.startsWith('/api/v1/')) {
      return await apiRoutes(req, res, url);
    }
    if (req.method === 'POST' && req.headers.origin) {
      const scheme = secureCookie(req) ? 'https:' : 'http:';
      if (req.headers.origin !== scheme + '//' + req.headers.host) {
        return fail(res, 403, 'Origen no permitido.');
      }
    }
    if (req.method === 'POST' && pathname === '/api/login') {
      if (config.publicAccess) return json(res, 200, { ok: true, publicAccess: true });
      const input = await readBody(req);
      const supplied = crypto.createHash('sha256').update(String(input.password || '')).digest();
      const expected = crypto.createHash('sha256').update(config.password).digest();
      if (!config.password || crypto.timingSafeEqual(supplied, expected)) {
        res.setHeader('Set-Cookie', 'navigator_session=' + sessionToken + '; HttpOnly; SameSite=Strict; Path=/' + (secureCookie(req) ? '; Secure' : ''));
        return json(res, 200, { ok: true });
      }
      return fail(res, 401, 'Contraseña incorrecta.');
    }
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      if (serveStatic(res, pathname)) {
        scheduleBrowserWarmup();
        return;
      }
    }
    if (req.method === 'GET' && serveStatic(res, pathname)) return;

    const embedToken = ventasCookie(req);
    if (!embedToken && !sessionAuthorized(req)) {
      return fail(res, 401, 'Debes iniciar sesión.');
    }
    if (pathname.startsWith('/api/')) {
      if (!['GET', 'POST'].includes(req.method)) return fail(res, 405, 'Método no permitido.');
      return await internalRoutes(req, res, url, embedToken);
    }
    return fail(res, 404, 'Ruta desconocida.');
  } catch (error) {
    console.error('Solicitud:', error.message);
    if (!res.headersSent) {
      const status = Number.isInteger(error.status) ? error.status : 400;
      json(res, status, { error: String(error.message || 'Error inesperado.') });
    } else {
      res.end();
    }
  }
});

server.on('clientError', (error, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error('El puerto ' + config.port + ' ya está en uso. Cierra la instancia anterior o cambia PORT.');
  } else {
    console.error('Error del servidor:', error.message);
  }
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  const address = 'http://' + (config.host === '0.0.0.0' ? '127.0.0.1' : config.host) + ':' + config.port;
  console.log('');
  console.log('  Navegador Agente v' + VERSION + ' · ' + address);
  console.log('  Modo: ' + (config.allowExternal ? 'navegación real' : 'demo aislado') + ' · Chrome ' + (config.chrome.headless ? 'headless' : 'visible'));
  console.log('  IA: ' + (llm.configured ? providerInfo(config).name + ' · ' + config.llm.model : 'sin clave (demo local disponible)'));
  console.log('  Acceso: ' + (config.publicAccess ? 'PÚBLICO SIN CONTRASEÑA (PUBLIC_ACCESS=1)' : config.password ? 'protegido con APP_PASSWORD' : 'local sin contraseña'));
  console.log('  API v1: requiere token de acceso.');
  console.log('');
  if (config.autoStartBrowser&&!poolSelected) {
    setTimeout(() => {
      if (browser.ready || closed) return;
      startBrowser().catch(error => console.error('No se pudo iniciar Chrome al arrancar:', error.message));
    }, 150).unref();
  }
});

async function shutdown(signal) {
  if (closed) return;
  closed = true;
  try { await browser.stop(); } catch {}
  try { server.close(); } catch {}
  persistSoon();
  console.log('\nCerrando (' + signal + ')…');
  setTimeout(() => process.exit(0), 400).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', error => console.error('Promesa rechazada:', error?.message || error));

export { server, browser, config, state };
