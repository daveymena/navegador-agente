import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import { startApp } from './helpers.mjs';

const secret = 'b2'.repeat(32);
const jpgs = ["/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAYI/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnQCOaRAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf//Z","/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCcAI9AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/2Q=="];
const sign = (scope, extras = {}) => {
  const body = Buffer.from(JSON.stringify({ aud: 'navegador-ventaspro', scope, sub: 1, exp: Date.now() + 25_000, nonce: randomBytes(16).toString('hex'), ...extras })).toString('base64url');
  return body + '.' + createHmac('sha256', Buffer.from(secret, 'hex')).update(body).digest('hex');
};
const testThumb = n => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><text x="10" y="30">${n}</text></svg>`);
const form = '<!doctype html><meta charset=utf-8><title>Crear publicación</title><body><div id=s1><section id=adjuntos><div id=cnt>Fotos · 0/10 Puedes añadir un máximo de 10 fotos</div>' +
  '<button type=button id=addp onclick="document.getElementById(\'f\').click()">Añadir fotos o arrastrar y soltar</button><input id=f type=file multiple style="display:none"><div id=gallery></div></section>' +
  '<label>Ubicación<input id=ciudad value="Cali"></label><div role=listbox id=cityOptions></div>' +
  '<label>Título<input id=t></label><label>Precio<input id=p></label>' +
  '<label>Categoría<select><option>Selecciona la categoría</option><option>Juguetes y juegos</option></select></label>' +
  '<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>' +
  '<label>Descripción<textarea id=d></textarea></label>' +
  '<button type=button id=sig style="position:fixed;left:100px;top:100px;width:120px;height:40px" onclick="document.title=\'SIG\';document.getElementById(\'s1\').hidden=true;document.getElementById(\'s2\').hidden=false">Siguiente</button></div>' +
  '<div id=s2 hidden><button type=button style="position:fixed;left:100px;top:100px;width:120px;height:40px" onclick="document.title=\'Crear publicación\';document.getElementById(\'s2\').hidden=true;document.getElementById(\'s1\').hidden=false;document.getElementById(\'lateSidebar\').append(document.createElement(\'img\'));document.getElementById(\'lateSidebar\').firstChild.src=thumbs[2]">Atrás</button><button type=button onclick="setTimeout(()=>{history.pushState({},\'\',\'/marketplace/item/777\');document.body.innerHTML=\'<main><h1>Peluche endpoint</h1><p>Tu anuncio se publicó.</p></main>\'},300)">Publicar</button></div><h2>Vista previa</h2><p id=ciudadPreview>Publicado hace unos segundos en Cali</p>' +
  '<div id=lateSidebar></div>' +
  '<script>const thumbs=' + JSON.stringify([1, 2, 3].map(testThumb)) + ';document.getElementById("f").addEventListener("change",e=>{document.getElementById("cnt").textContent="Fotos · "+e.target.files.length+"/10 Puedes añadir un máximo de 10 fotos";for(const file of e.target.files){const image=new Image(64,64);image.src=URL.createObjectURL(file);document.getElementById("gallery").append(image);}})<\/script>';

test('endpoint de publicación: firma obligatoria, control manual del dueño, bloqueo a Atlas y un solo intento por aprobación', async () => {
  const mock = http.createServer((req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(form); });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  const target = 'http://127.0.0.1:' + mock.address().port + '/marketplace/create/item/';
  const app = await startApp({ env: { APP_PASSWORD: 'ClaveFicticia123', PUBLIC_ACCESS: '0', ALLOW_PRIVATE_NETWORK: '0', VENTASPRO_EMBED: '1',
    VENTASPRO_BRIDGE_SECRET: secret, VENTASPRO_NATIVE_PANEL: '1', VENTASPRO_PANEL_TENANT_ID: '1', VENTASPRO_MARKETPLACE_TEST_URL: target, NODE_ENV: 'test' } });
  try {
    const post = (path, body, headers = {}) => fetch(app.baseUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const control = cmd => post('/api/ventaspro/control', { ticket: sign('control', { command: cmd }) });
    const panel = cmd => post('/api/ventaspro/native-panel', { ticket: sign('native-panel', { command: cmd }) });
    const publish = (cmd, ticketExtras = {}) => post('/api/ventaspro/marketplace-publish', { ticket: sign('marketplace-publish', { command: cmd, ...ticketExtras }) });
    const cmd = { productId: 429, title: 'Peluche endpoint', price: 89000, city: 'Cali', aprobacion: 'turno-e2e-001' };

    assert.equal((await post('/api/ventaspro/marketplace-publish', { ticket: 'x' })).status, 401);
    assert.equal((await post('/api/ventaspro/marketplace-publish', { ticket: sign('control', { command: cmd }) })).status, 401); // scope equivocado
    // Sin ficha preparada no pulsa nada.
    const sinFicha = await (await publish(cmd)).json();
    assert.equal(sinFicha.ok, false);

    // Ficha preparada por el endpoint de borrador (abre el formulario simulado, llena, sube fotos).
    const body = { draft: { productId: 429, title: 'Peluche endpoint', price: 89000, category: ['Juguetes y juegos'], categoryFallbacks: [], condition: 'Nuevo', description: 'Ficha ficticia.', photosSource: '3'.repeat(64) },
      images: [1, 2].map(n => ({ name: 'foto-' + n + '.jpg', mimeType: 'image/jpeg', data: jpgs[n-1] })) };
    const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const prep = await fetch(app.baseUrl + '/api/ventaspro/marketplace-draft', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sign('marketplace-draft', { digest }) }, body: JSON.stringify(body) });
    const prepared = await prep.json();
    assert.equal(prepared.result.ready, true, JSON.stringify(prepared));
    assert.equal(prepared.result.categoria,'juguetes y juegos');

    const state = (command, sub = 1) => post('/api/ventaspro/marketplace-draft-state', { ticket: sign('marketplace-draft-state', { command, sub }) });
    const toInspect = { draft: body.draft, files: body.images.length };
    assert.equal((await state(toInspect, 2)).status, 401);
    const actual = await (await state(toInspect)).json();
    assert.equal(actual.result.state, 'ready', JSON.stringify(actual));
    const {categoryFallbacks,...legacyDraft}=body.draft;
    assert.equal((await (await state({...toInspect,draft:legacyDraft})).json()).result.state,'blocked');
    assert.equal((await (await state({...toInspect, draft: {...body.draft, title: 'Otra ficha'}})).json()).result.state, 'blocked');
    assert.equal((await (await publish({...cmd,city:undefined})).json()).result.step, 'ubicacion');

    // Atlas NO puede pulsar Siguiente por el control genérico.
    const bloqueado = await control({ accion: 'click', texto: 'Siguiente' });
    assert.equal(bloqueado.status, 403);
    assert.equal((await bloqueado.json()).codigo, 'requiere_confirmacion');
    assert.equal((await (await panel({ accion: 'estado' })).json()).titulo, 'Crear publicación');

    // El dueño toma el control: su clic manual en Siguiente SÍ funciona (el bloqueo es solo para Atlas).
    assert.equal((await panel({ accion: 'modo', modo: 'manual' })).status, 200);
    assert.equal((await publish(cmd)).status, 409); // con control manual Atlas no publica
    assert.equal((await control({ accion: 'ver' })).status, 409);
    const humano = await panel({ accion: 'entrada', tipo: 'click', x: 160 * 1366 / 1280, y: 120 * 900 / 800 });
    assert.equal(humano.status, 200);
    assert.equal((await (await panel({ accion: 'estado' })).json()).titulo, 'SIG');
    // El dueño regresa a la ficha para que Atlas compruebe la ciudad en el campo visible.
    assert.equal((await panel({ accion: 'entrada', tipo: 'click', x: 160 * 1366 / 1280, y: 120 * 900 / 800 })).status, 200);
    assert.equal((await (await panel({ accion: 'estado' })).json()).titulo, 'Crear publicación');
    assert.equal((await panel({ accion: 'modo', modo: 'atlas' })).status, 200);

    // Con la aprobación firmada y la ubicación verificada, publica y comprueba el resultado.
    const ok = await (await publish(cmd)).json();
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.result.estado, 'publicada');
    // Mismo intento otra vez: no pulsa de nuevo.
    const otra = await (await publish(cmd)).json();
    assert.equal(otra.result.repetido, true);
    // El registro sobrevive al reinicio: queda en el volumen de datos.
  } finally { await app.stop?.(); mock.close(); }
});


test('preparacion aislada #21: respuesta perdida, consulta firmada y no repetición', {timeout:60000}, async()=>{
 let aperturas=0;
 const mock=http.createServer((req,res)=>{aperturas++;setTimeout(()=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(form);},500);});
 await new Promise(r=>mock.listen(0,'127.0.0.1',r));
 const target='http://127.0.0.1:'+mock.address().port+'/marketplace/create/item/';
 const app=await startApp({env:{APP_PASSWORD:'ClaveFicticia123',PUBLIC_ACCESS:'0',ALLOW_PRIVATE_NETWORK:'0',VENTASPRO_EMBED:'1',
   VENTASPRO_BRIDGE_SECRET:secret,VENTASPRO_NATIVE_PANEL:'1',VENTASPRO_PANEL_TENANT_ID:'1',VENTASPRO_MARKETPLACE_TEST_URL:target,NODE_ENV:'test'}});
 const identidad={jobId:'11111111-1111-4111-8111-111111111111',leaseOwner:'worker-1',intentoId:21,productoId:397};
 const body={draft:{productId:397,title:'Corrector de Hombros x2',price:89900,category:['Juguetes y juegos'],categoryFallbacks:[],condition:'Nuevo',description:'Ficha ficticia.',photosSource:'3'.repeat(64)},images:jpgs.map((data,i)=>({name:'foto-'+(i+1)+'.jpg',mimeType:'image/jpeg',data})),newPreviewTab:true,monitor:identidad};
 const digest=createHash('sha256').update(JSON.stringify(body)).digest('hex'),command={...identidad,digest};
 const post=(path,body,headers={})=>fetch(app.baseUrl+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 const estado=(cmd=command,sub=1)=>post('/api/ventaspro/marketplace-draft-status',{ticket:sign('marketplace-draft-status',{command:cmd,sub})});
 const preparar=()=>post('/api/ventaspro/marketplace-draft-new-preview',body,{Authorization:'Bearer '+sign('marketplace-draft',{digest})});
 try{
  assert.equal((await (await estado()).json()).result.estado,'desconocida');
  assert.equal((await estado(command,2)).status,401);
  // Proxy descartó la primera respuesta exitosa; no se reenvía el cuerpo.
  const perdida=preparar();let inicio;
  for(let i=0;i<30;i++){inicio=(await (await estado()).json()).result;if(inicio.estado==='en_curso')break;await new Promise(r=>setTimeout(r,50));}
  assert.equal(inicio.estado,'en_curso');
  assert.equal((await preparar()).status,409);
  await perdida.then(async r=>{assert.equal(r.status,200); /* el caller pierde la respuesta */ await r.body.cancel();});
  const recuperada=(await (await estado()).json()).result;
  assert.equal(recuperada.estado,'preparada',JSON.stringify(recuperada));
  assert.match(recuperada.tabId,/^tab-[1-9][0-9]*$/);assert.equal(recuperada.intentoId,21);assert.equal(recuperada.digest,digest);
  assert.equal((await preparar()).status,409);
  for(const cmd of [{...command,digest:'b'.repeat(64)},{...command,leaseOwner:'otro'},{...command,intentoId:22},{...command,productoId:398}])assert.equal((await (await estado(cmd)).json()).result.estado,'desconocida');
  const cmd={productId:397,title:'Corrector de Hombros x2',price:89900,city:'Cali',tabId:recuperada.tabId,aprobacion:'22222222-2222-4222-8222-222222222222'};
  for(const monitor of [undefined,{...identidad,jobId:cmd.aprobacion}]){
    const rechazo=await post('/api/ventaspro/marketplace-publish-tab',{ticket:sign('marketplace-publish',{command:{...cmd,...(monitor?{monitor}:{})}})});
    const out=await rechazo.json();assert.equal(out.result.published,false);assert.equal(out.result.step,'formulario_nuevo');
  }
  const panel=await post('/api/ventaspro/native-panel',{ticket:sign('native-panel',{command:{accion:'estado'}})});
  assert.equal((await panel.json()).titulo,'Crear publicación');
  assert.equal(aperturas,1);
 }finally{await app.stop?.();mock.close();}
});
