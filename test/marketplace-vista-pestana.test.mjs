import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import { API_TOKEN, startApp } from './helpers.mjs';

const secret = 'a5'.repeat(32);
const sign=(scope, options={})=>{
  const body=Buffer.from(JSON.stringify({aud:'navegador-ventaspro',sub:1,scope,exp:Date.now()+15000,nonce:randomBytes(16).toString('hex'),...options})).toString('base64url');
  return body+'.'+createHmac('sha256',Buffer.from(secret,'hex')).update(body).digest('hex');
};
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qMkAAAAASUVORK5CYII=';
const draft={productId:429,title:'Peluche ficticio',price:89000,description:'Prueba solamente.',category:['Juguetes y juegos'],condition:'Nuevo',photosSource:'f'.repeat(64)};
const html=`<!doctype html><meta charset=utf-8><title>Crear publicación</title>
<div id=cnt>Se han adjuntado 0 fotos</div>
<label>Título<input></label><label>Precio<input></label>
<label>Categoría<select><option>Selecciona la categoría</option><option>Juguetes y juegos</option></select></label>
<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>
<label>Descripción<textarea></textarea></label><input type=file id=f multiple><div id=gallery></div>
<button id=publish>Publicar</button>
<script>
document.getElementById('publish').onclick=()=>fetch('/publicar',{method:'POST'});
document.getElementById('f').onchange=e=>{
 const files=[...e.target.files]; document.getElementById('cnt').textContent='Se han adjuntado '+files.length+' fotos';
 for(const f of files){const image=new Image(64,64);image.src=URL.createObjectURL(f);document.getElementById('gallery').append(image);}
 fetch('/upload',{method:'POST'});
};
</script>`;

test('HTTP + Chromium: vista previa nueva preserva otras pestañas y no publica', async () => {
  const visitas = [];
  const formulario = http.createServer((req, res) => {
    visitas.push(req.url);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(req.url === '/' ? html : '');
  });
  await new Promise(resolve => formulario.listen(0, '127.0.0.1', resolve));
  const target = 'http://127.0.0.1:' + formulario.address().port + '/';
  let app;
  try {
    app = await startApp({env:{
      APP_PASSWORD:'local-prueba-pass', PUBLIC_ACCESS:'0', ALLOW_PRIVATE_NETWORK:'0', VENTASPRO_EMBED:'1',
      VENTASPRO_BRIDGE_SECRET:secret, VENTASPRO_NATIVE_PANEL:'1', VENTASPRO_PANEL_TENANT_ID:'1',
      VENTASPRO_MARKETPLACE_TEST_URL:target, NODE_ENV:'test', CHROME_CHANNEL:'',
    }});
    const health = await (await fetch(app.baseUrl+'/healthz')).json();
    assert.equal(health.marketplaceIsolatedTab,true);
    const jsonHeaders = {'Content-Type':'application/json'};
    const tabs = async (action) => {
      const response = await fetch(app.baseUrl + '/api/v1/browser/tabs', {method: action ? 'POST' : 'GET',
        headers:{...jsonHeaders, Authorization:'Bearer '+API_TOKEN}, ...(action ? {body:JSON.stringify(action)} : {})});
      const payload = await response.json();
      assert.equal(response.status, 200, JSON.stringify(payload));
      return payload.tabs;
    };
    const inspect = async ficha => {
      const ticket = sign('marketplace-draft-state', {command:{draft:ficha, files:1}});
      return (await (await fetch(app.baseUrl+'/api/ventaspro/marketplace-draft-state',
        {method:'POST', headers:jsonHeaders, body:JSON.stringify({ticket})})).json()).result;
    };
    const prepare = async (route, ficha, options={}, signingBody) => {
      const body = {draft:ficha, images:[{name:'foto-1.png',mimeType:'image/png',data:png}], ...options};
      const digest = createHash('sha256').update(JSON.stringify(signingBody ?? body)).digest('hex');
      const response = await fetch(app.baseUrl + '/api/ventaspro/' + route, {method:'POST',
        headers:{...jsonHeaders, Authorization:'Bearer '+sign('marketplace-draft',{digest})}, body:JSON.stringify(body)});
      return {status:response.status, ...await response.json()};
    };
    const unrelated = app.baseUrl + '/inicio?red=otra';
    const original = (await tabs({op:'new', url:unrelated})).find(tab=>tab.active);
    assert.equal(original.url, unrelated);

    assert.equal((await prepare('marketplace-draft-new-preview', draft)).status,400);
    assert.equal((await prepare('marketplace-draft-new-preview', draft,{newPreviewTab:true,resumeOnly:true})).status,400);
    assert.equal((await prepare('marketplace-draft-new-preview', draft,{newPreviewTab:true},{})).status,400);
    assert.equal((await prepare('marketplace-draft', draft,{newPreviewTab:true})).status,400);
    assert.equal((await tabs()).find(tab=>tab.active).id, original.id);
    assert.equal(visitas.length,0);

    const first = await prepare('marketplace-draft-new-preview', draft,{newPreviewTab:true});
    assert.equal(first.result?.ready, true, JSON.stringify(first));
    assert.equal(first.result.published, false);
    assert.match(first.result.tabId, /^[\w-]+$/);
    assert.notEqual(first.result.tabId, original.id);
    assert.equal((await tabs()).find(tab=>tab.id===original.id)?.url, unrelated);
    assert.equal((await inspect(draft))?.state, 'ready');

    const other = {...draft,productId:171,title:'Lazo de prueba',price:42000,photosSource:'e'.repeat(64)};
    const second = await prepare('marketplace-draft-new-preview',other,{newPreviewTab:true});
    assert.equal(second.result?.ready,true,JSON.stringify(second));
    assert.match(second.result.tabId, /^[\w-]+$/);
    assert.notEqual(second.result.tabId,first.result.tabId);
    assert.equal((await inspect(other))?.state,'ready');
    const publish = async (route, command) => {
      const ticket = sign('marketplace-publish', {command});
      const response = await fetch(app.baseUrl+'/api/ventaspro/'+route,
        {method:'POST',headers:jsonHeaders,body:JSON.stringify({ticket})});
      return {status:response.status,...await response.json()};
    };
    const pedido = {productId:draft.productId,title:draft.title,price:draft.price,city:'Cali',aprobacion:'fixture-tab-approval',tabId:first.result.tabId};
    const switched = await publish('marketplace-publish-tab',pedido);
    assert.equal(switched.result?.published,false);
    assert.equal(switched.result?.step,'formulario_nuevo');
    assert.equal((await publish('marketplace-publish',pedido)).status,400);
    const {tabId:_omit,...sinTab}=pedido;
    assert.equal((await publish('marketplace-publish-tab',sinTab)).status,400);
    const wrongProduct = await publish('marketplace-publish-tab',{...pedido,tabId:second.result.tabId});
    assert.equal(wrongProduct.result?.published,false);
    assert.equal(wrongProduct.result?.step,'formulario_nuevo');
    assert.equal(visitas.filter(url=>url==='/publicar').length,0);

    const beforeResume = await tabs();
    const prohibited = await prepare('marketplace-draft',draft,{resumeOnly:true});
    assert.equal(prohibited.result?.ready,false);
    assert.deepEqual((await tabs()).map(({id,url})=>[id,url]),beforeResume.map(({id,url})=>[id,url]));
    assert.equal((await inspect(other))?.state,'ready');

    await tabs({op:'switch',id:first.result.tabId});
    assert.equal((await inspect(draft))?.state,'ready');
    assert.equal((await tabs()).find(tab=>tab.id===original.id)?.url,unrelated);
    assert.equal(visitas.filter(url=>url==='/').length,2);
    assert.equal(visitas.filter(url=>url==='/upload').length,2);
    assert.equal(visitas.filter(url=>url==='/publicar').length,0);
  } finally {
    await app?.stop();
    await new Promise(resolve=>formulario.close(resolve));
  }
});
