import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { API_TOKEN, startApp } from './helpers.mjs';

const secret = '56'.repeat(32);
const sign = (scope, options={}) => {
  const body = Buffer.from(JSON.stringify({ aud:'navegador-ventaspro', sub:1, scope,
    exp:Date.now()+20000, nonce:randomBytes(16).toString('hex'), ...options })).toString('base64url');
  return body+'.'+createHmac('sha256', Buffer.from(secret,'hex')).update(body).digest('hex');
};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qMkAAAAASUVORK5CYII=','base64');
const hash = data => createHash('sha256').update(data).digest('hex');
const html=`<!doctype html><meta charset=utf-8><title>Crear publicación</title>
<div id=cnt>Se han adjuntado 0 fotos</div><label>Título<input></label><label>Precio<input></label>
<label>Categoría<select><option>Selecciona la categoría</option><option>Juguetes y juegos</option></select></label>
<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>
<label>Descripción<textarea></textarea></label><input type=file id=f multiple><div id=gallery></div><button id=publish>Publicar</button>
<script>
document.getElementById('publish').onclick=()=>fetch('/publicar',{method:'POST'});
document.getElementById('f').onchange=async e=>{
  const files=[...e.target.files];document.getElementById('cnt').textContent='Se han adjuntado '+files.length+' fotos';
  for(const f of files){const image=new Image(64,64);image.src=URL.createObjectURL(f);document.getElementById('gallery').append(image);}
  const sums=await Promise.all(files.map(async f=>[...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('')));
  await fetch('/upload',{method:'POST',body:JSON.stringify(sums)});
};
</script>`;
const bodyFor=(id,marks)=>({
  draft:{productId:id,title:'Ficha '+id,price:89000,description:'Copy exacto '+id,category:['Juguetes y juegos'],condition:'Nuevo',photosSource:hash(String(id))},
  images:marks.map((n,i)=>({name:'foto-'+(i+1)+'.png',mimeType:'image/png',data:Buffer.concat([png,Buffer.from([n])]).toString('base64')})),
});
const hashes = body => body.images.map(f=>hash(Buffer.from(f.data,'base64')));

test('recuperación firmada: dos fichas conservan sus propios bytes y orden tras otro arranque', async()=>{
  const seen=[], uploads=[];
  const srv=http.createServer(async(req,res)=>{
    seen.push(req.url);
    if(req.url==='/upload'){const parts=[];for await(const c of req)parts.push(c);uploads.push(JSON.parse(Buffer.concat(parts)));}
    res.setHeader('Content-Type','text/html; charset=utf-8');res.end(req.url==='/'?html:'');
  });
  await new Promise(r=>srv.listen(0,'127.0.0.1',r));
  const target='http://127.0.0.1:'+srv.address().port+'/';
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'marketplace-backup-restart-'));
  const config={APP_PASSWORD:'local-prueba-pass',PUBLIC_ACCESS:'0',ALLOW_PRIVATE_NETWORK:'0',
    VENTASPRO_EMBED:'1',VENTASPRO_BRIDGE_SECRET:secret,VENTASPRO_NATIVE_PANEL:'1',VENTASPRO_PANEL_TENANT_ID:'1',
    VENTASPRO_MARKETPLACE_TEST_URL:target,VENTASPRO_MARKETPLACE_BACKUP:'1',NODE_ENV:'test',CHROME_CHANNEL:''};
  let app;
  const post=(route,body,headers={})=>fetch(app.baseUrl+'/api/ventaspro/'+route,{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),
  });
  const newTab=async()=>{
    const r=await fetch(app.baseUrl+'/api/v1/browser/tabs',{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+API_TOKEN},body:JSON.stringify({op:'new'})});
    const d=await r.json();
    assert.equal(r.status,200,JSON.stringify(d));
    return d.tabs.find(t=>t.active).id;
  };
  const prep=async b=>{
    const r=await (await post('marketplace-draft',b,{Authorization:'Bearer '+sign('marketplace-draft',{digest:hash(JSON.stringify(b))})})).json();
    assert.equal(r.result?.ready,true,JSON.stringify(r));
    assert.match(r.result.backupId,/^[a-f0-9-]{36}$/);
    return r.result.backupId;
  };
  const restore=(backupId,tabId,extra={},scope='marketplace-draft-restore')=>post('marketplace-draft-restore',{
    ticket:sign(scope,{command:{backupId,tabId},...extra}),
  });
  try {
    const a=bodyFor(394,[1,2]), b=bodyFor(429,[4,3]);
    app=await startApp({env:config});
    const ida=await prep(a);
    await newTab();
    const idb=await prep(b);
    assert.deepEqual(uploads,[hashes(a),hashes(b)]);
    await fs.cp(path.join(app.dataDir,'marketplace-draft-backups'),path.join(dir,'marketplace-draft-backups'),{recursive:true});
    await app.stop();app=await startApp({env:{...config,DATA_DIR:dir}});
    const ta=await newTab();
    assert.equal((await restore(ida,ta,{sub:2})).status,401);
    assert.equal((await restore(ida,ta,{},'marketplace-publish')).status,401);
    assert.equal((await restore(ida,'tab-999')).status,409);
    assert.equal(uploads.length,2);
    const r=await (await restore(ida,ta)).json();
    assert.equal(r.result?.ready,true,JSON.stringify(r));
    assert.equal((await restore(idb,ta)).status,409);
    const tb=await newTab();
    assert.equal((await restore(ida,tb)).status,409);
    const r2=await (await restore(idb,tb)).json();
    assert.equal(r2.result?.ready,true,JSON.stringify(r2));
    assert.deepEqual(uploads,[hashes(a),hashes(b),hashes(a),hashes(b)]);
    assert.equal(seen.filter(x=>x==='/publicar').length,0);
  } finally {
    await app?.stop();
    await fs.rm(dir,{recursive:true,force:true});
    srv.close();
  }
});
