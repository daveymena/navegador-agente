import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { inspectMarketplaceDraft, prepareMarketplaceDraft } from '../marketplace-draft.mjs';

const form = `<!doctype html><meta charset=utf-8><body>
<label>Título<input id="title"></label>
<label>Precio<input id="price"></label>
<label>Categoría<select id="cat"><option>Selecciona la categoría</option></select></label>
<label>Estado<select><option>Selecciona el estado</option><option>Nuevo</option></select></label>
<label>Descripción<textarea></textarea></label>
<input id="files" type=file multiple>
<div id="count">Se han adjuntado 0 fotos</div>
<div id="gallery"></div><button onclick="window.publishes++">Publicar</button>
<script>
window.uploads = 0; window.publishes = 0;
document.getElementById('files').addEventListener('change', e => {
  window.uploads++;
  document.getElementById('count').textContent = 'Se han adjuntado ' + e.target.files.length + ' fotos';
  const gallery = document.getElementById('gallery');
  for (const file of e.target.files) {
    const img = document.createElement('img');
    img.width = img.height = 32;
    img.src = URL.createObjectURL(file);
    gallery.append(img);
  }
});
</script>`;
const draft = { productId: 380, title: 'Combo de prueba', price: 120000, description: 'Ficha de prueba', category: ['Electrodomésticos'], condition: 'Nuevo', photosSource: 'a'.repeat(64) };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aobsAAAAASUVORK5CYII=', 'base64');
const files = [1,2,3,4].map(i => ({name:'foto-'+i+'.png',mimeType:'image/png',buffer:png,hash:'fixture-'+i}));
const opt = { accepts: url => url === 'about:blank', owner: 7 };
const readyCategory = page => page.locator('#cat').evaluate(e => e.add(new Option('Electrodomésticos', 'ok')));
const prepare = (page, extra = {}) => prepareMarketplaceDraft(page, draft, files, {...opt,...extra});
const inspect = (page, extra = {}, selected = draft) => inspectMarketplaceDraft(page, selected, files.length, {...opt,...extra});
const skip = !process.env.PLAYWRIGHT_EXECUTABLE_PATH;

test('Marketplace: categoría interrumpida retoma la misma ficha y adjunta las cuatro fotos una sola vez', {skip}, async () => {
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
  try {
    const page = await browser.newPage(); await page.setContent(form);
    assert.equal((await inspect(page)).state,'miss');
    assert.equal((await prepare(page)).step,'categoria');
    assert.equal((await inspect(page)).state,'partial');
    assert.equal((await inspect(page,{owner:8})).state,'blocked');
    assert.equal((await inspect(page,{}, {...draft,photosSource:'b'.repeat(64)})).state,'blocked');
    await readyCategory(page);
    const resumed = await prepare(page,{resumeOnly:true});
    assert.equal(resumed.ready,true,JSON.stringify(resumed));
    assert.equal(resumed.files,4);
    assert.equal((await inspect(page)).state,'ready');
    assert.equal((await prepare(page,{resumeOnly:true})).step,'reanudar_formulario');
    assert.deepEqual(await page.evaluate(() => [window.uploads,window.publishes]),[1,0]);
  } finally { await browser.close(); }
});

test('Marketplace: pestaña distinta, precio editado, contador incierto o documento nuevo no reanudan', {skip}, async () => {
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
  try {
    const page = await browser.newPage(); await page.setContent(form);
    assert.equal((await prepare(page)).step,'categoria');
    const other = await browser.newPage(); await other.setContent(form); await readyCategory(other);
    assert.equal((await prepare(other,{resumeOnly:true})).step,'reanudar_formulario');
    await page.locator('#price').fill('123456');
    assert.equal((await prepare(page,{resumeOnly:true})).step,'reanudar_formulario');
    await page.locator('#price').fill('120000');
    await page.locator('#count').evaluate(e => { e.textContent='Se han adjuntado 1 fotos'; });
    assert.equal((await prepare(page,{resumeOnly:true})).step,'reanudar_formulario');
    await page.reload(); await page.setContent(form);
    await page.locator('#title').fill(draft.title); await page.locator('#price').fill('120000');
    assert.equal((await prepare(page,{resumeOnly:true})).step,'reanudar_formulario');
    assert.equal(await page.evaluate(() => window.uploads),0);
    assert.equal(await other.evaluate(() => window.uploads),0);
  } finally { await browser.close(); }
});

test('Marketplace: detecta una categoría que carga tarde y completa la ficha sin una segunda orden', {skip}, async () => {
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
  try {
    const page = await browser.newPage(); await page.setContent(form);
    await page.locator('#cat').evaluate(el => {
      const combo = document.createElement('button');
      combo.setAttribute('role','combobox');
      combo.setAttribute('aria-label','Categoría');
      combo.setAttribute('aria-expanded','false');
      combo.textContent='Selecciona la categoría';
      window.categoryClicks=0;
      combo.onclick=()=>{
        window.categoryClicks++;
        combo.setAttribute('aria-expanded','true');
        setTimeout(()=>{
          const option=document.createElement('button');
          option.textContent='Electrodomésticos';
          option.onclick=()=>{
            combo.textContent=option.textContent;
            combo.setAttribute('aria-expanded','false');
            option.remove();
          };
          document.body.append(option);
        },2800);
      };
      el.replaceWith(combo);
    });
    const result = await prepare(page);
    assert.equal(result.ready,true,JSON.stringify(result));
    assert.deepEqual(await page.evaluate(() => [window.categoryClicks,window.uploads,window.publishes]),[1,1,0]);
  } finally { await browser.close(); }
});

test('Marketplace: si la subcategoría no existe, elige solo la familia exacta aprobada y observada', {skip}, async () => {
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox']});
  try {
    const requested = {...draft,category:['Electrodomésticos','Planchas']};
    const page = await browser.newPage(); await page.setContent(form); await readyCategory(page);
    const fallback = {...requested,categoryFallbacks:['Electrodomésticos']};
    const result = await prepareMarketplaceDraft(page,fallback,files,opt);
    assert.equal(result.ready,true,JSON.stringify(result));
    assert.equal(result.categoria,'electrodomesticos');
    assert.equal((await inspect(page,{},fallback)).state,'ready');
    assert.deepEqual(await page.evaluate(() => [window.uploads, window.publishes]),[1,0]);

    const other=await browser.newPage(); await other.setContent(form); await readyCategory(other);
    const unapproved=await prepareMarketplaceDraft(other,requested,files,opt);
    assert.equal(unapproved.step,'categoria');
    assert.equal(await other.evaluate(() => window.uploads),0);
  } finally { await browser.close(); }
});
