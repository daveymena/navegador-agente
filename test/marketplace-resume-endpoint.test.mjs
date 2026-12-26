import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import { startApp } from './helpers.mjs';

const secret = 'a5'.repeat(32);
const sign=(scope, options={})=>{
  const body=Buffer.from(JSON.stringify({aud:'navegador-ventaspro',sub:1,scope,exp:Date.now()+15000,nonce:randomBytes(16).toString('hex'),...options})).toString('base64url');
  return body+'.'+createHmac('sha256',Buffer.from(secret,'hex')).update(body).digest('hex');
};
const jpgs = ["/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAYI/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnQCOaRAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf//Z","/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCcAI9AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/2Q=="];
const draft={productId:429,title:'Peluche ficticio',price:89000,description:'Prueba solamente.',category:['Juguetes y juegos'],condition:'Nuevo',photosSource:'f'.repeat(64)};
const html=`<!doctype html><meta charset=utf-8><title>Crear publicación</title>
<section id=adjuntos><div id=cnt>Fotos · 0/10 Puedes añadir un máximo de 10 fotos</div>
<button type=button id=addp onclick="document.getElementById('f').click()">Añadir fotos o arrastrar y soltar</button><input type=file id=f multiple style="display:none"><div id=gallery></div></section>
<label>Título<input></label><label>Precio<input></label>
<label>Categoría<select><option>Selecciona la categoría</option><option>Juguetes y juegos</option></select></label>
<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>
<label>Descripción<textarea></textarea></label>
<button id=publish>Publicar</button>
<script>
document.getElementById('publish').onclick=()=>fetch('/publicar',{method:'POST'});
document.getElementById('f').onchange=e=>{
 const files=[...e.target.files]; document.getElementById('cnt').textContent='Fotos · '+files.length+'/10 Puedes añadir un máximo de 10 fotos';
 for(const f of files){const image=new Image(64,64);image.src=URL.createObjectURL(f);document.getElementById('gallery').append(image);}
 fetch('/upload',{method:'POST'});
};
</script>`;

test('HTTP: sesión firmada, lee solo misma ficha, no navega/sube/publica al retomar', async()=>{
  const seen=[];
  const appForm=http.createServer((req,res)=>{
    seen.push(req.url);
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(req.url==='/' ? html : '');
  });
  await new Promise(r=>appForm.listen(0,'127.0.0.1',r));
  const target='http://127.0.0.1:'+appForm.address().port+'/';
  let app;
  try {
    app=await startApp({env:{APP_PASSWORD:'local-prueba-pass',PUBLIC_ACCESS:'0',ALLOW_PRIVATE_NETWORK:'0',
      VENTASPRO_EMBED:'1',VENTASPRO_BRIDGE_SECRET:secret,VENTASPRO_NATIVE_PANEL:'1',VENTASPRO_PANEL_TENANT_ID:'1',
      VENTASPRO_MARKETPLACE_TEST_URL:target,NODE_ENV:'test',CHROME_CHANNEL:''}});
    const post=(route,body,headers={})=>fetch(app.baseUrl+'/api/ventaspro/'+route,{
      method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),
    });
    const state=(overrides={},payload={})=>post('marketplace-draft-state',{ticket:sign('marketplace-draft-state',{
      command:{draft:{...draft,...overrides},files:2},...payload,
    })});
    assert.equal((await post('marketplace-draft-state',{ticket:sign('marketplace-publish',{command:{draft,files:2}})})).status,401);
    assert.equal((await state({},{sub:2})).status,401);
    assert.deepEqual((await (await state()).json()).result,{state:'miss'});
    assert.equal(seen.length,0);
    const body={draft,images:jpgs.map((data,i)=>({name:'foto-'+(i+1)+'.jpg',mimeType:'image/jpeg',data}))};
    const digest=createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const prepared=await (await post('marketplace-draft',body,{Authorization:'Bearer '+sign('marketplace-draft',{digest})})).json();
    assert.equal(prepared.result?.ready,true,JSON.stringify(prepared));
    assert.equal((await (await state()).json()).result?.state,'ready');
    assert.equal((await (await state({productId:394})).json()).result?.state,'blocked');
    assert.equal((await (await state({photosSource:'a'.repeat(64)})).json()).result?.state,'blocked');
    assert.equal(seen.filter(s=>s==='/').length,1);
    assert.equal(seen.filter(s=>s==='/upload').length,1);
    assert.equal(seen.filter(s=>s==='/publicar').length,0);
  } finally {
    await app?.stop();
    appForm.close();
  }
});
