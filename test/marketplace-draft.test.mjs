import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { prepareMarketplaceDraft, isMarketplaceForm } from '../marketplace-draft.mjs';

const draft = { productId: 35, title: 'Ficha ficticia de prueba', price: 130000, category: ['Belleza'], condition: 'Nuevo', description: 'No publicar. Ficha de prueba.' };
const photo = { name:'foto-1.png', mimeType:'image/png', buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKw0AAAAASUVORK5CYII=','base64'), hash:'sample' };
const html = `<form>
<label>Título<input></label><label>Precio<input type=number></label>
<label>Categoría<select><option>Selecciona la categoría</option><option>Belleza</option><option>Herramientas</option></select></label>
<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>
<label>Descripción<textarea></textarea></label>
<label>Fotos<input type=file multiple></label><div id=cnt>Fotos · 0/10</div><button>Publicar</button>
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
    assert.deepEqual(result,{ready:true,published:false,step:'revision',files:1,url:page.url()});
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
