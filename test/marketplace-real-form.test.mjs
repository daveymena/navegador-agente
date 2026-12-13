import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { prepareMarketplaceDraft, resolveOption } from '../marketplace-draft.mjs';

// Imita la ficha real de Facebook (13-12-2026): categorías como botones con «Envío disponible»,
// sin listbox; Estado con listbox/option; descripción bajo «Más detalles»; fotos con botón y selector de archivos.
const html = '<!doctype html><meta charset=utf-8><body><div role=main>' +
  '<button id=addp type=button onclick="document.getElementById(\'f\').click()">Añadir fotos o arrastrar y soltar</button>' +
  '<input id=f type=file multiple style="display:none"><div id=cnt>Se han adjuntado 0 fotos</div>' +
  '<label>Título<input id=t></label><label>Precio<input id=p></label>' +
  '<div role=combobox tabindex=0 aria-label="Categoría" aria-expanded=false id=cat onclick="abrirCat()">Categoría</div><div id=catlist hidden></div>' +
  '<div role=combobox tabindex=0 aria-label="Estado" aria-expanded=false id=est onclick="abrirEst()">Estado</div><div id=estlist role=listbox aria-label=Estado hidden></div>' +
  '<button id=mas type=button onclick="document.getElementById(\'det\').hidden=false">Más detalles</button>' +
  '<div id=det hidden><label>Descripción<textarea id=d></textarea></label></div>' +
  '<button type=button id=sig onclick="window.sig++">Siguiente</button><button type=button onclick="window.borr++">Guardar borrador</button></div>' +
  '<script>window.sig=0;window.borr=0;' +
  'const cats=[["Herramientas",0],["Hogar",1],["Videojuegos",0],["Juguetes y juegos",1],["Bebés y niños",1],["Varios",0]];' +
  'function abrirCat(){const l=document.getElementById("catlist");l.hidden=false;document.getElementById("cat").setAttribute("aria-expanded","true");l.innerHTML="";' +
  ' for(const [n,e] of cats){const b=document.createElement("div");b.setAttribute("role","button");b.tabIndex=0;b.innerHTML=n+(e?"<br><small>Envío disponible</small>":"");' +
  ' b.onclick=()=>{document.getElementById("cat").textContent=n;l.hidden=true;document.getElementById("cat").setAttribute("aria-expanded","false")};l.appendChild(b);}}' +
  'function abrirEst(){const l=document.getElementById("estlist");l.hidden=false;l.innerHTML="";for(const n of ["Nuevo","Usado - Buen estado"]){const o=document.createElement("div");o.setAttribute("role","option");o.textContent=n;' +
  ' o.onclick=()=>{document.getElementById("est").textContent=n;l.hidden=true};l.appendChild(o);}}' +
  'document.getElementById("f").addEventListener("change",e=>{document.getElementById("cnt").textContent="Se han adjuntado "+e.target.files.length+" fotos"});' +
  '<\/script>';
const draft = { productId: 429, title: 'Peluche de prueba', price: 89000, category: ['Juguetes y entretenimiento'], condition: 'Nuevo', description: 'Ficha ficticia. No publicar.' };
const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const photos = [1, 2, 3, 4].map(n => ({ name: 'foto-' + n + '.jpg', mimeType: 'image/jpeg', buffer: jpg, hash: 'h' + n }));

test('resolveOption: exacta, o única por raíces; nunca adivina entre varias', () => {
  const names = ['herramientas', 'hogar', 'videojuegos', 'juguetes y juegos', 'bebes y ninos', 'varios'];
  assert.deepEqual(resolveOption('Juguetes y juegos', names), { name: 'juguetes y juegos', fuzzy: false });
  assert.deepEqual(resolveOption('Juguetes y entretenimiento', names), { name: 'juguetes y juegos', fuzzy: true });
  assert.equal(resolveOption('Electrónica', names), null);
  assert.equal(resolveOption('Cosas', names), null);
  assert.equal(resolveOption('Hogar y juegos', ['hogar', 'juguetes y juegos']), null);
});

test('ficha real simulada: categoría por botones, descripción bajo «Más detalles», fotos por selector; sin Siguiente ni Guardar borrador', { skip: !process.env.PLAYWRIGHT_EXECUTABLE_PATH }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  try {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(4000);
    await page.setContent(html);
    const accepts = u => u === 'about:blank';
    const r = await prepareMarketplaceDraft(page, draft, photos, { accepts });
    assert.equal(r.ready, true, JSON.stringify(r));
    assert.equal(r.published, false);
    assert.equal(r.files, 4);
    assert.equal(r.categoria, 'juguetes y juegos');
    assert.deepEqual(r.categoriaAjustada, { pedido: 'Juguetes y entretenimiento', elegido: 'juguetes y juegos' });
    assert.equal(await page.locator('#cat').textContent(), 'Juguetes y juegos');
    assert.equal(await page.locator('#est').textContent(), 'Nuevo');
    assert.equal(await page.locator('#d').inputValue(), draft.description);
    assert.equal(await page.locator('#cnt').textContent(), 'Se han adjuntado 4 fotos');
    assert.deepEqual(await page.evaluate(() => ({ sig: window.sig, borr: window.borr })), { sig: 0, borr: 0 });
    // Retomar la misma ficha no duplica fotos ni vuelve a tocar nada.
    const again = await prepareMarketplaceDraft(page, draft, photos, { accepts });
    assert.equal(again.ready, true); // ya coincide: no vuelve a subir
    assert.equal(await page.locator('#cnt').textContent(), 'Se han adjuntado 4 fotos');
  } finally { await browser.close(); }
});

test('categoría inexistente: se detiene y lista las opciones reales, sin elegir nada', { skip: !process.env.PLAYWRIGHT_EXECUTABLE_PATH }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  try {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(4000);
    await page.setContent(html);
    const r = await prepareMarketplaceDraft(page, { ...draft, category: ['Electrónica'] }, photos, { accepts: u => u === 'about:blank' });
    assert.equal(r.ready, false);
    assert.equal(r.step, 'categoria');
    assert.match(r.reason, /Opciones reales: .*juguetes y juegos/i);
    assert.equal(await page.locator('#cat').textContent(), 'Categoría');
  } finally { await browser.close(); }
});

test('si hay varios campos de archivo, usa el botón «Añadir fotos» y comprueba el contador', { skip: !process.env.PLAYWRIGHT_EXECUTABLE_PATH }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  try {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(4000);
    await page.setContent(html.replace(' multiple style="display:none"',' multiple').replace('<div id=cnt>', '<input type=file id=otro><div id=cnt>'));
    const r = await prepareMarketplaceDraft(page, draft, photos, { accepts: u => u === 'about:blank' });
    assert.equal(r.ready, true, JSON.stringify(r));
    assert.equal(await page.locator('#cnt').textContent(), 'Se han adjuntado 4 fotos');
    assert.equal(await page.locator('#otro').evaluate(el => el.files.length), 0);
    assert.deepEqual(await page.evaluate(() => ({ sig: window.sig, borr: window.borr })), { sig: 0, borr: 0 });
  } finally { await browser.close(); }
});

test('Estado compuesto y menú alternativo: verifica Nuevo, carga 4 fotos una vez, sin publicar', { skip: !process.env.PLAYWRIGHT_EXECUTABLE_PATH }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent(html
      .replace('aria-label="Estado" aria-expanded=false id=est', 'aria-controls="estlist" id=est')
      .replace('role=listbox aria-label=Estado', 'role=menu aria-label=Estado')
      .replace('o.setAttribute("role","option")', 'o.setAttribute("role","menuitemradio")')
      .replace('document.getElementById("est").textContent=n', 'document.getElementById("est").innerHTML="<span>Estado</span><span>"+n+"</span><span style=display:none>Usado</span>"')
      .replace('window.sig=0;', 'window.sig=0;window.loads=0;')
      .replace('e=>{document.getElementById("cnt")', 'e=>{window.loads++; document.getElementById("cnt")'));
    const accepts = u => u === 'about:blank';
    for (let i = 0; i < 2; i++) {
      const r = await prepareMarketplaceDraft(page, draft, photos, { accepts });
      assert.equal(r.ready, true, JSON.stringify(r));
      assert.equal(r.published, false);
      assert.equal(r.files, 4);
    }
    assert.deepEqual(await page.evaluate(() => [window.loads, window.sig, window.borr]), [1,0,0]);
  } finally { await browser.close(); }
});

test('Estado: Usado - Como nuevo, evidencia en conflicto o un control ambiguo nunca habilitan fotos', { skip: !process.env.PLAYWRIGHT_EXECUTABLE_PATH }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  try {
    const variants = [
      html.replace('>Estado</div><div id=estlist', '>Estado<span>Usado - Como nuevo</span></div><div id=estlist'),
      html.replace('aria-expanded=false id=est', 'aria-valuetext="Usado" aria-expanded=false id=est').replace('>Estado</div><div id=estlist', '>Estado<span>Nuevo</span></div><div id=estlist'),
      html.replace('<div id=estlist', '<div role=combobox aria-label=Estado>Nuevo</div><div id=estlist'),
    ];
    for (const fixture of variants) {
      const page = await browser.newPage();
      await page.setContent(fixture);
      const r = await prepareMarketplaceDraft(page, draft, photos, { accepts: u => u === 'about:blank' });
      assert.equal(r.step, 'estado', JSON.stringify(r));
      assert.equal(r.published, false);
      assert.equal(await page.locator('#cnt').textContent(), 'Se han adjuntado 0 fotos');
      await page.close();
    }
  } finally { await browser.close(); }
});
