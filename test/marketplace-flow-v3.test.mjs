import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {identificarAdjuntoV3,ejecutarEtapasMarketplace,ejecutarTransicionMarketplace} from '../marketplace-flow-v3.mjs';
import {prepareMarketplaceDraft,inspectMarketplaceDraft,publishMarketplaceDraft} from '../marketplace-draft.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const refs=[{w:810,h:1080,archivo:{buffer:Buffer.from('archivo-uno')}},{w:1086,h:1448,archivo:{buffer:Buffer.from('archivo-dos')}}];
const sample=(i,w=refs[i].w,h=refs[i].h)=>({w,h,coincide:true,shaOriginal:hash(refs[i].archivo.buffer),pruebaRespuesta:hash(Buffer.from('recompresion-'+i)),metricasDensas:{mae:2.38,maxBloque:3.54}}); 
test('motor V3: evidencia de cuerpo, resolución exacta y orden; mismo tamaño ambiguo, cuerpo sin prueba, pérdida de resolución y contenido distinto bloquean',async()=>{
 const a={referencias:refs,indice:0,muestra:sample(0),remoto:true,comparar:()=>true};
 assert.equal((await identificarAdjuntoV3(a)).metodo,'cuerpo_recomprimido_resolucion_unica');
 for(const invalid of [{...a,muestra:sample(0,1086,1448)},{...a,muestra:{...sample(0),shaOriginal:hash(refs[1].archivo.buffer)}},{...a,muestra:{...sample(0),metricasDensas:{mae:4,maxBloque:3}}},{...a,referencias:[refs[0],{...refs[1],w:810,h:1080}]},{...a,muestra:{...sample(0),pruebaRespuesta:null}}]){
  assert.equal((await identificarAdjuntoV3(invalid)).ok,false);
 }
});
test('motor V3: una etapa fallida no repite escrituras ni alcanza la siguiente',async()=>{
 const x=[];const a=await ejecutarEtapasMarketplace({alive:()=>true,etapas:[['titulo',()=>{x.push(1);return true}],['fotos',()=>{x.push(2);return false}],['publicar',()=>{x.push(3);return true}]]});
 assert.deepEqual(x,[1,2]);assert.equal(a.fase,'fotos');assert.deepEqual(a.recorridas,['titulo']);
});
const draft={productId:388,title:'Combo prueba',price:300000,description:'Ficha local de prueba',category:['Herramientas'],condition:'Nuevo',photosSource:'a'.repeat(64)};
const params={owner:25,accepts:u=>u==='about:blank'};
const fixture=`<!doctype html><body><section><h3 id=count>Fotos · 0/10</h3><button type=button onclick=f.click()>Añadir fotos</button><input id=f type=file multiple hidden><div id=gallery></div></section><label>Ubicación<input value=Cali></label><label>Título<input></label><label>Precio<input></label><label>Categoría<select><option>Selecciona la categoría</option><option>Herramientas</option></select></label><label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label><label>Descripción<textarea></textarea></label><aside><h2>Vista previa</h2><p>Publicado hace unos segundos en Cali</p></aside><button onclick="window.nexts++">Siguiente</button><button onclick="window.posts++">Publicar</button><script>window.nexts=window.posts=0;f.onchange=()=>{count.textContent='Fotos · '+f.files.length+'/10';Array.from(f.files).forEach((file,i)=>{const row=document.createElement('div'),img=new Image(64,64);img.src='https://cdn.qa.test/'+file.name+'.jpg';img.style.objectFit='cover';row.append(img);const b=document.createElement('button');b.setAttribute('aria-label','Suprimir foto '+(i+1)+' de '+f.files.length);row.append(b);gallery.append(row)})}</script>`;
async function archivos(page){
 const imgs=await page.evaluate(()=>[96,144,128,112].map((size,i)=>{const c=document.createElement('canvas');c.width=size;c.height=size*4/3;const x=c.getContext('2d');x.fillStyle=i<2?'#d8bc1a':i===2?'#2244aa':'#c92540';x.fillRect(0,0,c.width,c.height);x.fillStyle='#161616';x.fillRect(c.width/4,c.height/4,c.width/2,c.height/2);return [c.toDataURL('image/png').split(',')[1],c.toDataURL('image/jpeg',.94).split(',')[1]]}));
 return imgs.map(([s,j],i)=>{const buffer=Buffer.from(s,'base64');return {archivo:{name:'foto-'+i,mimeType:'image/png',buffer,hash:hash(buffer)},remoto:Buffer.from(j,'base64')}});
}
test('V3: formulario realista con cuatro fotos recomprimidas por CDN y dos resoluciones de igual diseño; no acepta cambio de orden',async()=>{
 const b=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
 try{
  const p=await b.newPage();await p.setContent(fixture);
  const files=await archivos(p);
  await p.route('https://cdn.qa.test/*.jpg',r=>{const index=Number(r.request().url().match(/foto-(\d+)\.jpg/)[1]);return r.fulfill({status:200,contentType:'image/jpeg',body:files[index].remoto});});
  const prep=await prepareMarketplaceDraft(p,draft,files.map(x=>x.archivo),params);assert.equal(prep.ready,true,JSON.stringify(prep));
  assert.equal((await inspectMarketplaceDraft(p,draft,4,params)).state,'ready');
  const result=await publishMarketplaceDraft(p,{...draft,city:'Cali',aprobacion:'qa-388-no-post'},{...params,ledger:{get:()=>null,set:()=>{throw Error('QA no publica')}}});
  assert.equal(result.step,'registro_no_disponible',JSON.stringify(result));
  assert.deepEqual(await p.evaluate(()=>[nexts,posts]),[0,0]);
  await p.locator('#gallery').evaluate(el=>{el.insertBefore(el.children[1],el.children[0]);for(let i=0;i<el.children.length;i++)el.children[i].querySelector('button').setAttribute('aria-label','Suprimir foto '+(i+1)+' de 4');});
  assert.equal((await inspectMarketplaceDraft(p,draft,4,params)).state,'blocked');
  assert.deepEqual(await p.evaluate(()=>[nexts,posts]),[0,0]);
 }finally{await b.close()}
});

test('V3 transición: Siguiente explícito y un solo Publicar; un fallo posterior jamás llama al envío otra vez',async()=>{
 let etapa=0,publicaciones=0;
 const base={alive:()=>true,observarPublicar:async()=>({count:etapa===1?1:0,enabled:true}),observarSiguiente:async()=>({count:1,enabled:true}),verificarCiudad:async()=>true,alSiguiente:async()=>{etapa++},alPublicar:async()=>{publicaciones++;return {ok:false,resultado:'sin comprobante'}},fallo:(fase,motivo)=>({fase,motivo})};
 const r=await ejecutarTransicionMarketplace(base);
 assert.equal(r.ok,false);assert.equal(publicaciones,1);assert.equal(etapa,1);
 publicaciones=0;
 const no=await ejecutarTransicionMarketplace({...base,observarPublicar:async()=>({count:2,enabled:true})});
 assert.equal(no.resultado.fase,'publicar');assert.equal(publicaciones,0);
 const ciudad=await ejecutarTransicionMarketplace({...base,verificarCiudad:async()=>false});
 assert.equal(ciudad.resultado.fase,'ubicacion');assert.equal(publicaciones,0);
});
