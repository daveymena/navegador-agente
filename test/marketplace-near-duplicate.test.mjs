import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createHash} from 'node:crypto';
import {prepareMarketplaceDraft,inspectMarketplaceDraft} from '../marketplace-draft.mjs';
const draft={productId:388,title:'Combo de prueba',price:300000,description:'Ficha sintética',category:['Herramientas'],condition:'Nuevo',photosSource:'a'.repeat(64)};
const params={owner:25,accepts:u=>u==='about:blank'};
const html=`<!doctype html><body><section><div id=count>Fotos · 0/10</div><button type=button onclick=f.click()>Añadir fotos</button><input id=f type=file multiple hidden><div id=gallery></div></section><label>Ubicación<input value=Cali></label><label>Título<input></label><label>Precio<input></label><label>Categoría<select><option>Selecciona la categoría</option><option>Herramientas</option></select></label><label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label><label>Descripción<textarea></textarea></label><button>Siguiente</button><button>Publicar</button><script>f.onchange=()=>{count.textContent='Fotos · '+f.files.length+'/10';for(const file of f.files){const row=document.createElement('div'),img=new Image(64,64);img.src=URL.createObjectURL(file);row.append(img);const b=document.createElement('button');b.setAttribute('aria-label','Quitar foto');row.append(b);gallery.append(row);}}</script>`;
async function fixture(page){
 const encoded=await page.evaluate(()=>[64,96,80,72].map((size,index)=>{const c=document.createElement('canvas');c.width=size;c.height=size;const x=c.getContext('2d');x.fillStyle=index<2?'#d8bc1a':index===2?'#2244aa':'#c92540';x.fillRect(0,0,size,size);x.fillStyle='#161616';x.fillRect(size/4,size/4,size/2,size/2);return c.toDataURL('image/png').split(',')[1];}));
 return encoded.map((s,i)=>{const buffer=Buffer.from(s,'base64');return {name:`foto-${i}.png`,mimeType:'image/png',buffer,hash:createHash('sha256').update(buffer).digest('hex')}});
}
test('Cuatro fotos: dos visualmente iguales a distinta resolución conservan identidad exacta de cada adjunto; sustitución por la otra variante bloquea',async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{const page=await browser.newPage();await page.setContent(html);const files=await fixture(page);const prep=await prepareMarketplaceDraft(page,draft,files,params);assert.equal(prep.ready,true,JSON.stringify(prep));assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'ready');
 await page.locator('#gallery').evaluate(el=>{const a=el.children[0],b=el.children[1];el.insertBefore(b,a);});
 await page.locator('#gallery img').nth(0).evaluate(el=>el.decode());
 assert.equal((await inspectMarketplaceDraft(page,draft,4,params)).state,'blocked');
 }finally{await browser.close()}
});
