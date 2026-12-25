import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { prepareMarketplaceDraft, isMarketplaceForm } from '../marketplace-draft.mjs';

const draft = { productId: 35, title: 'Ficha ficticia de prueba', price: 130000, category: ['Belleza'], condition: 'Nuevo', description: 'No publicar. Ficha de prueba.' };
const photo = { name:'foto-1.png', mimeType:'image/png', buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKw0AAAAASUVORK5CYII=','base64'), hash:'sample' };
const image={...photo,buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAFAAAABQCAIAAAABc2X6AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAA10lEQVR4nO3XUQ1EQQhDUfRcH2N7tK2HTSZ8vJMgAFpoy9zTp2rWOzBwGM5K54YjWlFptnS3TVLwSNJKtEyWzvOQb+nsGwZb6gUEsw45hnsKwaxDjuEwnJXODUe0otJs6X6gZr0DA4fhrHRuOKIVlWZLd9skBY8krUTLZOk8D/mWzr5hsKVeQDDrkGO4pxDMOuQYDsNZ6dxwRCsqzZbuB2rWOzBwGM5K54YjWlFptnS3TVLwSNJKtEyWzvOQb+nsGwZb6gUEsw45hnsKwaxDjuEwnJXubwh+5z5mtLq9dVYAAAAASUVORK5CYII=','base64')};
const html = `<form>
<label>Título<input></label><label>Precio<input type=number></label>
<label>Categoría<select><option>Selecciona la categoría</option><option>Belleza</option><option>Herramientas</option></select></label>
<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>
<label>Descripción<textarea></textarea></label>
<section><label>Fotos<input type=file multiple></label><div id=cnt>Fotos · 0/10</div></section><button>Publicar</button>
</form><script>document.querySelector("input[type=file]").addEventListener("change",e=>{document.getElementById("cnt").textContent="Fotos · "+e.target.files.length+"/10"});
window.sends=0;window.selects=0;
document.querySelector('form').addEventListener('submit', e=>{e.preventDefault();window.sends++;});
document.querySelector('input[type=file]').addEventListener('change',()=>window.selects++);
</script>`;
test('solo permite el formulario de Marketplace de Meta', () => {
  assert.equal(isMarketplaceForm('https://www.facebook.com/marketplace/create/item'),true);
  assert.equal(isMarketplaceForm('https://www.facebook.com/marketplace/item/12'),false);
  assert.equal(isMarketplaceForm('https://www.facebook.com.otro.test/marketplace/create/item'),false);
});
test('una ficha ficticia conserva los campos y las fotos, no envía ni duplica al retomar', { skip: !process.env.PLAYWRIGHT_EXECUTABLE_PATH }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args:['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport:{width:390,height:800},hasTouch:true,isMobile:true });
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    await page.setContent(html);
    const accepts = url => url === 'about:blank';
    const paused = await prepareMarketplaceDraft(page,draft,[photo],{accepts, alive:()=>false});
    assert.equal(paused.ready,false);
    assert.equal(await page.getByLabel('Título').inputValue(),'');
    const result=await prepareMarketplaceDraft(page,draft,[photo],{accepts});
    assert.deepEqual(result,{ready:true,published:false,step:'revision',files:1,url:page.url(),ciudad:undefined});
    assert.equal((await prepareMarketplaceDraft(page,{...draft,productId:36},[photo],{accepts})).ready,false);
    const again = await prepareMarketplaceDraft(page,draft,[photo],{accepts});
    assert.equal(again.ready,true);
    assert.deepEqual(await page.evaluate(()=>({sends:window.sends,selects:window.selects})),{sends:0,selects:1});
    const other = await context.newPage();
    await other.setContent(html);
    const wrong = await prepareMarketplaceDraft(other,{...draft,category:['Tecnología']},[photo],{accepts});
    assert.equal(wrong.step,'categoria');
    assert.equal(await other.evaluate(()=>window.selects),0);
  } finally { await browser.close(); }
});


test('la evidencia visual compara contenido y conserva el orden', async () => {
  const { coincideMuestraMarketplace } = await import('../marketplace-draft.mjs');
  const original={ratio:1,rgb:Array(3072).fill(80)};
  assert.equal(coincideMuestraMarketplace(original,{ratio:1,rgb:Array(3072).fill(82)}),true);
  assert.equal(coincideMuestraMarketplace(original,{ratio:1,rgb:Array(3072).fill(180)}),false);
  assert.equal(coincideMuestraMarketplace(original,{ratio:2,rgb:original.rgb}),false);
});

test('la ficha autorizada exige miniaturas verificadas y detecta sustituciones', {skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH}, async()=>{
  const {inspectMarketplaceDraft}=await import('../marketplace-draft.mjs');
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();
    const accepts=url=>url==='about:blank';
    const authorized={...draft,photosSource:'a'.repeat(64)};

    const fixture=html+`<script>
      document.querySelector('input[type=file]').addEventListener('change',e=>{
        const img=document.createElement('img');img.width=80;img.height=80;
        img.src=URL.createObjectURL(e.target.files[0]);document.querySelector('section').appendChild(img);
      });
    </script>`;
    await page.setContent(fixture);
    const result=await prepareMarketplaceDraft(page,authorized,[image],{accepts,owner:42});
    assert.equal(result.ready,true,JSON.stringify(result));
    assert.equal((await inspectMarketplaceDraft(page,authorized,1,{accepts,owner:42})).state,'ready');
    await page.locator('img').evaluate(img=>{img.src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="blue"/></svg>')});
    await page.locator('img').evaluate(img=>img.decode());
    assert.equal((await inspectMarketplaceDraft(page,authorized,1,{accepts,owner:42})).state,'blocked');
    assert.equal(await page.evaluate(()=>window.selects),1);
  }finally{await browser.close();}
});

test('un contador sin miniaturas no deja lista la ficha autorizada', {skip:!process.env.PLAYWRIGHT_EXECUTABLE_PATH}, async()=>{
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();await page.setContent(html);
    const r=await prepareMarketplaceDraft(page,{...draft,photosSource:'a'.repeat(64)},[image],{accepts:u=>u==='about:blank',owner:42});
    assert.equal(r.ready,false);
    assert.equal(await page.evaluate(()=>window.selects),1);
  }finally{await browser.close();}
});
