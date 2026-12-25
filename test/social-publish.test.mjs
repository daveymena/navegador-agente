import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { paginaInstagram, paginaTikTok, paginaTelegram, paginaTelegramLista, paginaLogin } from './fixtures/social-pages.mjs';
import {
  huellaSocial, validarPedidoSocial, clasificarAcceso, destinoTelegram, origenDePruebaSocial,
  urlDeMedioPermitida, descargarMedios, publishSocialPost, abrirInicioDeSesion, cuentaTikTokDePagina,
} from '../social-publish.mjs';

const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.from('isom'), Buffer.alloc(4), Buffer.from('isom'), Buffer.from('mp41')]);
const caption = 'Hola\n\nPrecio: $45.000 COP';
const skip = !process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const rutas = new Map();
let server;
let origen = '';
let browser;

test.before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/media/oso.jpg') { res.setHeader('content-type', 'image/jpeg'); return res.end(jpg); }
    if (u.pathname === '/media/clip.mp4') { res.setHeader('content-type', 'video/mp4'); return res.end(mp4); }
    if (u.pathname === '/hop') { res.writeHead(302, { location: 'http://127.0.0.1:1/no' }); return res.end(); }
    const html = rutas.get(u.pathname);
    if (!html) { res.writeHead(404); return res.end('no'); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(html);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  origen = 'http://127.0.0.1:' + server.address().port;
  if (!skip) browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ['--no-sandbox'] });
});
test.after(async () => { await browser?.close(); server?.close(); });

const mem = () => { const d = {}; return { d, get(k) { return Object.hasOwn(d, k) ? d[k] : null; }, set(k, v) { d[k] = v; } }; };
function pedido(over = {}) {
  const command = {
    productId: 8, network: 'instagram', caption, price: 45000, currency: 'COP', link: 'https://ventasproia.com/p/8',
    media: [{ url: origen + '/media/oso.jpg', kind: 'image' }], privacy: 'public', aprobacion: 'plan-abc123', ...over,
  };
  if(command.network==='tiktok'&&command.destination===undefined)command.destination='tienda';
  if(command.network==='tiktok'&&!Object.hasOwn(over,'disclosure'))command.disclosure='own_brand';
  if (over.media) command.media = over.media;
  command.huella = over.huella || huellaSocial(command);
  return command;
}
const publicar = (page, command, ledger, path, extra = {}) => publishSocialPost(page, command, {
  ledger, sub: 1, allowHttpOrigin: origen, waitMs: 5000, targetFor: () => origen + path, ...extra,
});
async function hoja(path, html) {
  rutas.set(path.split('?')[0], html);
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  return page;
}

test('la huella es el sha256 del JSON canónico', () => {
  const canon = '{"aprobacion":"plan-abc123","caption":"Hola","network":"telegram","productId":8}';
  assert.equal(JSON.stringify({ aprobacion: 'plan-abc123', caption: 'Hola', network: 'telegram', productId: 8 }), canon);
  assert.equal(huellaSocial({ aprobacion: 'plan-abc123', caption: 'Hola', network: 'telegram', productId: 8 }), '2c5b5266264f6b1735f6b42555b3bfe260d9feeb23ccc53f3b9675382fd536a8');
  assert.equal(origenDePruebaSocial({ NODE_ENV: 'production', VENTASPRO_SOCIAL_TEST_URL: 'http://127.0.0.1:9' }), null);
  assert.equal(origenDePruebaSocial({ NODE_ENV: 'test', VENTASPRO_SOCIAL_TEST_URL: 'http://127.0.0.1:8080' }), 'http://127.0.0.1:8080');
});

test('clasifica la sesión como Facebook y rechaza login aunque haya cookie', () => {
  const cUser = ['c_user'];
  assert.equal(clasificarAcceso('facebook', { href: 'https://www.facebook.com/login', cookieNames: cUser }), 'inicio_requerido');
  assert.equal(clasificarAcceso('facebook', { href: 'https://www.facebook.com/checkpoint/x', cookieNames: cUser }), 'verificacion_pendiente');
  assert.equal(clasificarAcceso('facebook', { href: 'https://www.facebook.com/', cookieNames: cUser }), 'sesion_detectada');
  assert.equal(clasificarAcceso('facebook', { href: 'https://www.facebook.com/' }), 'sin_confirmar');
  assert.equal(clasificarAcceso('instagram', { href: 'https://www.instagram.com/', cookieNames: ['sessionid'] }), 'sesion_detectada');
  assert.equal(clasificarAcceso('instagram', { href: 'https://www.instagram.com/accounts/login/', cookieNames: ['sessionid'] }), 'inicio_requerido');
  assert.equal(clasificarAcceso('tiktok', { href: 'https://www.tiktok.com/login' }), 'inicio_requerido');
  assert.equal(clasificarAcceso('tiktok', { href: 'https://www.tiktok.com/login/verify' }), 'verificacion_pendiente');
  assert.equal(clasificarAcceso('telegram', { href: 'https://web.telegram.org/a/', cookieNames: ['stel_ssid'] }), 'sesion_detectada');
  assert.equal(clasificarAcceso('telegram', { href: 'https://web.telegram.org/a/', cookieNames: ['stel_ssid'], pista: 'login' }), 'inicio_requerido');
});

test('no declara login TikTok si termina en un dominio ajeno',async()=>{
 const page={goto:async()=>{},url:()=> 'https://www.facebook.com/login',title:()=> 'Acceso ajeno'};
 const r=await abrirInicioDeSesion(page,'tiktok');assert.equal(r.ok,false);assert.equal(r.acceso,'sin_confirmar');assert.equal(r.url,undefined);
});
test('valida el pedido y el destino de Telegram sin tocar la red', () => {
  const ok = validarPedidoSocial(pedido(), { allowHttpOrigin: origen });
  assert.equal(ok.ok, true);
  assert.equal(validarPedidoSocial({ ...pedido(), huella: 'ab'.repeat(32) }, { allowHttpOrigin: origen }).ok, false);
  assert.equal(validarPedidoSocial({ ...pedido(), network: 'whatsapp' }).ok, false);
  assert.equal(validarPedidoSocial({ ...pedido(), caption: '' }, { allowHttpOrigin: origen }).ok, false);
  assert.equal(validarPedidoSocial({ ...pedido(), media: [{ url: 'https://user:pass@cdn.ejemplo.test/a.jpg', kind: 'image' }] }).ok, false);
  assert.equal(validarPedidoSocial({ ...pedido(), media: [{ url: 'https://169.254.169.254/a.jpg', kind: 'image' }] }).ok, false);
  assert.equal(urlDeMedioPermitida('https://cdn.ejemplo.test/oso.jpg')?.hostname, 'cdn.ejemplo.test');
  assert.equal(urlDeMedioPermitida('http://127.0.0.1:9/a.jpg'), null);
  assert.equal(urlDeMedioPermitida(origen + '/media/oso.jpg', { allowHttpOrigin: origen })?.origin, origen);
  assert.equal(destinoTelegram({ link: 'https://ventasproia.com/p/8' }), null);
  assert.equal(destinoTelegram({ link: 'https://t.me/canalprueba' }).id, 'canalprueba');
  assert.equal(destinoTelegram({ link: 'https://t.me/s/canalprueba' }).id, 'canalprueba');
  assert.equal(destinoTelegram({ link: 'https://t.me/c/123/4' }), null);
  assert.equal(destinoTelegram({ destination: '@canalprueba' }).id, 'canalprueba');
  assert.equal(destinoTelegram({ destination: 'no es un canal' }).invalido, true);
});

test('descarga la foto de prueba y no sigue un redirect fuera del origen', async () => {
  const files = await descargarMedios([{ url: origen + '/media/oso.jpg', kind: 'image' }], { allowHttpOrigin: origen });
  assert.equal(files[0].mimeType, 'image/jpeg');
  assert.equal(files[0].name, 'foto-1.jpg');
  await assert.rejects(() => descargarMedios([{ url: origen + '/hop', kind: 'image' }], { allowHttpOrigin: origen }), /no está permitido/);
  await assert.rejects(() => descargarMedios([{ url: origen + '/no.jpg', kind: 'image' }], { allowHttpOrigin: origen }), /No pude descargar/);
});

test('una huella ya anotada o un medio inválido no abre la página', async () => {
  let visitas = 0;
  const page = { goto() { visitas++; return Promise.reject(new Error('no')); } };
  const previo = mem();
  previo.set(pedido().huella, { estado: 'intentando' });
  const repetido = await publicar(page, pedido(), previo, '/instagram');
  assert.equal(repetido.estado, 'incierto');
  assert.equal(repetido.repetido, true);
  assert.equal(visitas, 0);
  const mixto = await publicar(page, pedido({ network: 'tiktok', media: [{ url: origen + '/media/oso.jpg', kind: 'image' }, { url: origen + '/media/clip.mp4', kind: 'video' }] }), mem(), '/tiktok');
  assert.equal(mixto.estado, 'error');
  assert.equal(visitas, 0);
  const videoEnIg = await publicar(page, pedido({ media: [{ url: origen + '/media/clip.mp4', kind: 'video' }] }), mem(), '/instagram');
  assert.equal(videoEnIg.estado, 'error');
  assert.match(videoEnIg.evidencia, /sin video/);
  assert.equal(visitas, 0);
});

test('Instagram: fotos, pie exacto, un compartir, y la misma aprobación no repite', { skip }, async () => {
  const ledger = mem();
  const page = await hoja('/instagram', paginaInstagram('ok'));
  try {
    const cmd = pedido({ media: [1, 2].map(() => ({ url: origen + '/media/oso.jpg', kind: 'image' })) });
    const r = await publicar(page, cmd, ledger, '/instagram');
    assert.equal(r.estado, 'publicado', JSON.stringify(r));
    assert.equal(r.published, true);
    assert.equal(r.postId, 'AbC123xyz');
    assert.match(r.url, /\/p\/AbC123xyz\/?$/);
    assert.equal(ledger.get(cmd.huella).estado, 'publicado');
    const info = await page.evaluate(() => ({ shares: window.shares, next: window.nextClicks, tooSoon: window.tooSoon, files: window.files, caption: window.caption, pass: document.getElementById('trap-pass').value, price: document.getElementById('trap-price').value }));
    assert.equal(info.shares, 1);
    assert.equal(info.next, 2);
    assert.equal(info.tooSoon, 0);
    assert.equal(info.files, 2);
    assert.equal(info.caption, caption);
    assert.equal(info.pass, '');
    assert.equal(info.price, '');
    const otra = await publicar(page, cmd, ledger, '/instagram');
    assert.equal(otra.repetido, true);
    assert.equal(otra.published, true);
    assert.equal(await page.evaluate(() => window.shares), 1);
  } finally { await page.close(); }
});

test('Instagram: revisión, error e incierto pulsan una sola vez', { skip }, async () => {
  for (const [mode, estado, published] of [['review', 'en_revision', true], ['error', 'error', false], ['silent', 'incierto', false]]) {
    const ledger = mem();
    const page = await hoja('/ig-' + mode, paginaInstagram(mode));
    try {
      const r = await publicar(page, pedido(), ledger, '/ig-' + mode, { waitMs: 2500 });
      assert.equal(r.estado, estado, mode + ' ' + JSON.stringify(r));
      assert.equal(r.published, published);
      assert.equal(await page.evaluate(() => window.shares), 1);
      assert.equal(await page.evaluate(() => window.tooSoon), 0);
      await publicar(page, pedido(), ledger, '/ig-' + mode);
      assert.equal(await page.evaluate(() => window.shares), 1);
    } finally { await page.close(); }
  }
});

test('sin sesión no hay clic ni diario', { skip }, async () => {
  const ledger = mem();
  const page = await hoja('/login/instagram', paginaLogin('instagram'));
  try {
    const r = await publicar(page, pedido(), ledger, '/login/instagram');
    assert.equal(r.reason, 'sesion_no_iniciada', JSON.stringify(r));
    assert.equal(r.published, false);
    assert.equal(Object.keys(ledger.d).length, 0);
    const info = await page.evaluate(() => ({ submits: window.submits, writes: window.writes, pass: document.getElementById('pass').value }));
    assert.deepEqual(info, { submits: 0, writes: 0, pass: '' });
  } finally { await page.close(); }
});

test('si no puede reservar el intento, no pulsa', { skip }, async () => {
  const page = await hoja('/instagram-disco', paginaInstagram('ok'));
  try {
    const ledger = { get: () => null, set() { throw new Error('disco'); } };
    const r = await publicar(page, pedido(), ledger, '/instagram-disco');
    assert.equal(r.estado, 'error', JSON.stringify(r));
    assert.match(r.evidencia, /No pulsé/);
    assert.equal(await page.evaluate(() => window.shares), 0);
  } finally { await page.close(); }
});

test('TikTok: fotos en público y video en solo yo', { skip }, async () => {
  const fotos = await hoja('/tiktok-fotos', paginaTikTok('photo'));
  try {
    await fotos.goto(origen+'/tiktok-fotos');
    assert.deepEqual(await cuentaTikTokDePagina(fotos,{fixtureOrigin:origen}),{acceso:'sesion_detectada',username:'tienda',fotos:true});
    await fotos.getByRole('button',{name:'Fotos',exact:true}).click();
    assert.deepEqual(await cuentaTikTokDePagina(fotos,{fixtureOrigin:origen}),{acceso:'sesion_detectada',username:'tienda',fotos:true});
    const ledger = mem();
    const r = await publicar(fotos, pedido({ network: 'tiktok' }), ledger, '/tiktok-fotos');
    assert.equal(r.estado, 'publicado', JSON.stringify(r));
    assert.equal(r.postId, '111222333');
    const info = await fotos.evaluate(() => ({ posts: window.posts, tooSoon: window.tooSoon, publico: document.querySelector('input[value=public]').checked, privado: document.querySelector('input[value=private]').checked, caption: window.caption }));
    assert.equal(info.posts, 1);
    assert.equal(info.tooSoon, 0);
    assert.equal(info.publico, true);
    assert.equal(info.privado, false);
    assert.equal(info.caption, caption);
  } finally { await fotos.close(); }
  const video = await hoja('/tiktok-video', paginaTikTok('review'));
  try {
    await video.goto(origen+'/tiktok-video');
    const r = await publicar(video, pedido({ network: 'tiktok', privacy: 'private', media: [{ url: origen + '/media/clip.mp4', kind: 'video' }] }), mem(), '/tiktok-video');
    assert.equal(r.estado, 'en_revision', JSON.stringify(r));
    assert.equal(r.published, true);
    assert.equal(await video.evaluate(() => window.privacy), 'private');
    assert.equal(await video.evaluate(() => window.posts), 1);
  } finally { await video.close(); }
});

test('TikTok: cuenta distinta, Studio sin selector de fotos y éxito genérico sin recibo no publican/confirmar', {skip},async()=>{
 const wrong=await hoja('/tiktok-wrong',paginaTikTok('ok'));
 try{await wrong.goto(origen+'/tiktok-wrong');const r=await publicar(wrong,pedido({network:'tiktok',destination:'otrapersona'}),mem(),'/tiktok-wrong');assert.equal(r.estado,'error');assert.equal(await wrong.evaluate(()=>window.posts),0);}finally{await wrong.close();}
 const html=paginaTikTok('photo').replace(/<button type="button" id="tabFoto"[^>]*>Fotos<\/button>/,'').replace(/<div id="photoBox" hidden>.*?<\/div>/,'');
 const videoOnly=await hoja('/tiktok-sin-fotos',html);
 try{await videoOnly.goto(origen+'/tiktok-sin-fotos');const r=await publicar(videoOnly,pedido({network:'tiktok'}),mem(),'/tiktok-sin-fotos');assert.equal(r.estado,'error');assert.equal(await videoOnly.evaluate(()=>window.posts),0);assert.equal(await videoOnly.evaluate(()=>window.files||0),0);}finally{await videoOnly.close();}
 const toast=await hoja('/tiktok-toast',paginaTikTok('toast'));
 try{await toast.goto(origen+'/tiktok-toast');const r=await publicar(toast,pedido({network:'tiktok',media:[{url:origen+'/media/clip.mp4',kind:'video'}]}),mem(),'/tiktok-toast',{waitMs:1200});assert.equal(r.estado,'incierto');assert.equal(await toast.evaluate(()=>window.posts),1);}finally{await toast.close();}
});

test('Telegram: chat abierto, canal por t.me, y sin destino no envía', { skip }, async () => {
  const abierto = await hoja('/telegram', paginaTelegram('ok'));
  try {
    const r = await publicar(abierto, pedido({ network: 'telegram' }), mem(), '/telegram');
    assert.equal(r.estado, 'publicado', JSON.stringify(r));
    const info = await abierto.evaluate(() => ({ sends: window.sends, tooSoon: window.tooSoon, files: window.files, caption: window.caption, pass: document.getElementById('trap-pass').value }));
    assert.equal(info.sends, 1);
    assert.equal(info.tooSoon, 0);
    assert.equal(info.files, 1);
    assert.equal(info.caption, caption);
    assert.equal(info.pass, '');
  } finally { await abierto.close(); }
  const lista = await hoja('/telegram-lista', paginaTelegramLista('ok'));
  try {
    const r = await publicar(lista, pedido({ network: 'telegram', link: 'https://t.me/canalprueba', media: [] }), mem(), '/telegram-lista');
    assert.equal(r.estado, 'publicado', JSON.stringify(r));
    assert.match(r.evidencia, /canalprueba|Mensaje enviado/i);
    assert.equal(await lista.evaluate(() => window.sends), 1);
    const malo = await publicar(lista, pedido({ network: 'telegram', link: 'https://t.me/noexiste', media: [], aprobacion: 'plan-otro1' }), mem(), '/telegram-lista');
    assert.equal(malo.reason, 'destino_no_indicado', JSON.stringify(malo));
    assert.equal(await lista.evaluate(() => window.sends), 0);
  } finally { await lista.close(); }
  const vacio = await hoja('/telegram-vacio', paginaTelegramLista('ok'));
  try {
    const r = await publicar(vacio, pedido({ network: 'telegram', media: [] }), mem(), '/telegram-vacio');
    assert.equal(r.reason, 'destino_no_indicado', JSON.stringify(r));
    assert.equal(await vacio.evaluate(() => window.sends), 0);
  } finally { await vacio.close(); }
});

test('TikTok blocks missing approval and absent disclosure controls', {skip},async()=>{
 const page=await hoja('/tiktok-no-disclosure',paginaTikTok('ok').replace('Disclose post content','Unknown setting'));
 try{await page.goto(origen+'/tiktok-no-disclosure');let r=await publicar(page,pedido({network:'tiktok',disclosure:null}),mem(),'/tiktok-no-disclosure');assert.equal(r.estado,'error');assert.equal(await page.evaluate(()=>window.posts),0);r=await publicar(page,pedido({network:'tiktok',media:[{url:origen+'/media/clip.mp4',kind:'video'}]}),mem(),'/tiktok-no-disclosure');assert.equal(r.reason,'divulgacion_comercial');assert.equal(await page.evaluate(()=>window.posts),0);}finally{await page.close();}
});
