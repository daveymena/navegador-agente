import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { confirmarTarjetaActivaMarketplace, prepareMarketplaceDraft, publishMarketplaceDraft } from '../marketplace-draft.mjs';

const draft = {productId:385,title:'Combo 8 En 1 Pronova',price:160000,city:'Cali',condition:'Nuevo',
  category:['Salud y belleza'],description:'Foto y ficha de prueba.',photosSource:'1'.repeat(64)};
const img = (color,i) => ({name:`img-${i}.svg`,mimeType:'image/svg+xml',buffer:Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/></svg>`),hash:`hash-${i}`});
const files=['red','blue','green','orange'].map(img);
const seller=(status,price,title=draft.title,id=123456) => `<article><a href="/marketplace/item/${id}/">${title}</a><p>${price}</p><p>${status}</p></article>`;
const form=`<!doctype html><meta charset=utf-8><title>Crear publicación</title>
<div id=count>Se han adjuntado 0 fotos</div><input type=file multiple id=photos><div id=gallery></div>
<label>Título<input></label><label>Precio<input></label>
<label>Categoría<select><option>Selecciona la categoría</option><option>Salud y belleza</option></select></label>
<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>
<label>Descripción<textarea></textarea></label><label>Ubicación<input value="Cali"></label>
<p>Vista previa</p><p>Publicado en Cali</p><p>Detalles</p>
<button id=publish>Publicar</button>
<script>
photos.onchange=()=>{ count.textContent='Se han adjuntado '+photos.files.length+' fotos';for(const f of photos.files){const photo=new Image(64,64);photo.src=URL.createObjectURL(f);gallery.append(photo)} };
publish.onclick=async()=>{await fetch('/clic',{method:'POST'});location.href='/marketplace/you/selling';};
</script>`;

test('la tarjeta requiere estado explícito, enlace y precio exacto; nunca toma estado del título',()=>{
  const item={listingId:'123456',url:'https://www.facebook.com/marketplace/item/123456/'};
  for (const [txt,hasLink,expected] of [
    ['Combo\n$160.000\nActivo',true,true], ['Combo\nCOP $160,000\nActive',true,true],
    ['Combo\n$160.000\nEn revisión\nActivo',true,false], ['Combo\n$160.000\nActivo\nVendido',true,false],
    ['Combo\n$160.000\nActivo',false,false], ['Combo\n$120.000\nActivo',true,false],
    ['Combo\n$160.000\nPromocionar',true,false],['Activo\n$160.000',true,false],
  ]) assert.equal(confirmarTarjetaActivaMarketplace({text:txt,item:hasLink?item:null},txt.split('\n')[0],160000),expected,txt);
});

test('Chromium: clic único y verificación en Mis anuncios sin aviso emergente', async () => {
  let submitted=0, body='';
  const server=http.createServer((req,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8');
    if(req.url==='/clic'){submitted++;res.end('ok');}
    else if(req.url==='/marketplace/you/selling') res.end('<h1>Mis anuncios</h1>'+body);
    else res.end(form);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const url=origin+'/marketplace/create/item';
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
    let cases=[
      [seller('Activo','$160.000'),'publicada'],
      [seller('En revisión','$160.000'),'en_revision'],
      [seller('Activo','$160.000')+seller('Activo','$160.000',draft.title,654321),'incierto'],
      [seller('Borrador','$160.000')+seller('Activo','$160.000','Otro producto',654321),'incierto'],
    ];
    for(const [i,[markup,expected]] of cases.entries()){
      body=markup;
      const page=await browser.newPage();
      await page.goto(url);
      const accepts=u=>u===url;
      const prepared=await prepareMarketplaceDraft(page,draft,files,{accepts,owner:22});
      assert.equal(prepared.ready,true,JSON.stringify(prepared));
      const records=new Map();
      const cmd={...draft,aprobacion:'pronova-test-'+i};
      const options={accepts,ledger:records,fixtureOrigin:origin,waitMs:2000};
      const result=await publishMarketplaceDraft(page,cmd,options);
      assert.equal(result.estado,expected,JSON.stringify(result));
      if(expected!=='incierto') assert.equal(result.url,origin+'/marketplace/item/123456/');
      assert.equal(submitted,i+1);
      const again=await publishMarketplaceDraft(page,cmd,options);
      assert.equal(again.repetido,true);
      assert.equal(submitted,i+1);
      await page.close();
    }
  } finally {
    if(browser) await browser.close();
    await new Promise(r=>server.close(r));
  }
});
