import {iniciarRastreoAdjuntos,muestraAdjuntoRemotoCompleto,diagnosticarAdjuntoRemotoDetenido} from "./marketplace-image-response-proof.mjs";
import {ciudadClaveColombia,ciudadOpcionExacta} from "./marketplace-city-key.mjs";
import { createHash, randomUUID } from 'node:crypto';

const normalize = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
const memory = new WeakMap();
const MARKETPLACE = 'https://www.facebook.com/marketplace/create/item';
const TIME = 2200;

export function isMarketplaceForm(address) {
  try {
    const url = new URL(address);
    return ['https://www.facebook.com', 'https://facebook.com', 'https://m.facebook.com'].includes(url.origin)
      && /^\/marketplace\/create\/item\/?$/.test(url.pathname);
  } catch { return false; }
}
const failure = (step, reason) => ({ ready: false, published: false, step, reason });

async function unique(locator) {
  const found = locator.filter({ visible: true });
  await found.first().waitFor({ timeout: TIME }).catch(() => {});
  return await found.count() === 1 ? found.first() : null;
}
async function textField(page, label) {
  return await unique(page.getByRole('textbox', { name: label }))
    || await unique(page.getByLabel(label).and(page.locator('input:not([type=password]):not([type=file]),textarea')));
}
async function valueOf(loc) {
  return loc.evaluate(el => 'value' in el ? el.value : el.textContent ?? '');
}
async function verifyWait(read, accept) {
  for (let i = 0; i < 6; i++) {
    if (accept(await read())) return true;
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
}
async function writeField(page, label, value, equal = (a,b) => a === b, authorize = async()=>true) {
  const el = await textField(page, label);
  if (!el || !await el.isEditable()) return false;
  const before = await valueOf(el);
  if (equal(before, value)) return true;
  if (normalize(before)) return false;
  if(!await authorize())return false;
  await el.fill(value, { timeout: TIME });
  return verifyWait(() => valueOf(el), read => equal(read, value));
}

// Facebook muestra las categorías como botones/ítems de un menú (no siempre como listbox/option) y
// añade subtítulos como «Envío disponible». Se compara solo la primera línea del texto.
const OPTION_SELECTOR = '[role=option],[role=menuitem],[role=menuitemradio],[role=radio],[role=treeitem],[role=button],button,[role=link]';
const cleanName = t => normalize(String(t || '').split('\n').map(x => x.trim()).find(Boolean) || '');
const STOP = new Set(['y', 'e', 'de', 'del', 'la', 'el', 'los', 'las', 'en', 'para', 'and', 'the', 'of', 'a']);
const stems = t => normalize(t).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.slice(0, 5));
async function visibleOptions(page) {
  const loc = page.locator(OPTION_SELECTOR).filter({ visible: true });
  const raw = await loc.evaluateAll(els => els.map(e => ({
    text: (e.innerText || e.textContent || '').trim(),
    disabled: e.disabled === true || e.getAttribute('aria-disabled') === 'true',
    inForm: !!e.closest('label,form') && /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName),
  })));
  return { loc, items: raw.map((r, index) => ({ ...r, index, name: cleanName(r.text) })).filter(r => r.name && !r.disabled && !r.inForm) };
}
// Elige la opción pedida: coincidencia exacta; si no existe, la ÚNICA opción cuyo nombre comparte raíces
// de palabras con lo pedido (p. ej. «Juguetes y entretenimiento» -> «Juguetes y juegos»). Nunca adivina entre varias.
export function resolveOption(wanted, names) {
  const target = normalize(wanted);
  const exact = names.filter(n => n === target);
  if (exact.length === 1) return { name: exact[0], fuzzy: false };
  if (exact.length > 1) return null;
  const want = new Set(stems(wanted));
  if (!want.size) return null;
  const scored = names.map(n => ({ n, score: stems(n).filter(w => want.has(w)).length })).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  if (!scored.length || (scored[1] && scored[1].score === scored[0].score)) return null;
  return { name: scored[0].n, fuzzy: true };
}
// Wait briefly for the requested option to render, re-reading rather than
// re-clicking the dropdown. Stop immediately if this task loses the form.
async function esperarCategoria(read, ready, alive) {
  const until = Date.now() + TIME;
  let value;
  while (alive()) {
    value = await read();
    if (ready(value) || Date.now() >= until) return value;
    await new Promise(r => setTimeout(r, 150));
  }
  return null;
}
async function pickOption(page, wanted, alive, exactOnly = false, authorize = async()=>true) {
  const menu = await esperarCategoria(() => visibleOptions(page),
    ({ items }) => items.some(i => i.name === normalize(wanted)), alive);
  if (!menu || !alive()) return { ok: false };
  const { loc, items } = menu;
  const names = [...new Set(items.map(i => i.name))];
  const hit = exactOnly ? (names.includes(normalize(wanted)) ? { name: normalize(wanted), fuzzy: false } : null)
    : resolveOption(wanted, names);
  if (!hit) return { ok: false, available: names.slice(0, 40) };
  const matches = items.filter(i => i.name === hit.name);
  const chosen = matches.length === 1 ? matches[0] : null;
  if (!chosen) return { ok: false }; // Ambiguous: do not use a fallback.
  const option = loc.nth(chosen.index);
  const stillChosen = await option.evaluate(e => (e.innerText || e.textContent || '').trim(), undefined, { timeout: TIME });
  if (!alive() || cleanName(stillChosen) !== chosen.name) return { ok: false };
  if(!await authorize()||!alive())return {ok:false};
  await option.click({ timeout: TIME });
  return { ok: true, chosen: hit.name, fuzzy: hit.fuzzy };
}


const CATEGORY_LABEL = /^(categor[ií]a|category)(?:$|\s|:)/i;
const CATEGORY_ONLY_LABEL = /^(categor[ií]a|category)\s*:?$/i;
const categoryPrompt = /^(?:|(?:selecciona|seleccionar|select|elige|choose)(?: (?:una |la |a |the )?(?:categoria|category))?)$/;
const categoryValue = v => normalize(v).replace(/^(categoria|category)(?:\s*:\s*|\s+|$)/, '').trim();

async function findCategory(page) {
  const named = page.getByRole('combobox', { name: CATEGORY_LABEL }).filter({ visible: true });
  const visibleCount = await named.count();
  if (visibleCount === 1) return named.first();
  if (visibleCount > 1) return null;
  // On some Facebook builds the floating "Categoría" is the first line of
  // the control, not an accessible name. Do not search unrelated page text.
  const combos = page.getByRole('combobox').filter({ visible: true });
  const labels = await combos.evaluateAll(nodes => nodes.map(node =>
    (node.innerText || '').split('\n').map(line => line.trim()).find(Boolean) || ''));
  const ids = labels.flatMap((name, i) => CATEGORY_ONLY_LABEL.test(name) ? [i] : []);
  return ids.length === 1 ? combos.nth(ids[0]) : null;
}

async function selectedCategory(combo) {
  if (!combo) return null;
  const raw = await combo.evaluate(el => {
    if (el.getAttribute('aria-busy') === 'true' || el.getAttribute('aria-expanded') === 'true') return null;
    if (el instanceof HTMLSelectElement) return [el.selectedOptions[0]?.label || ''];
    const rendered = node => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
      if (!(node instanceof HTMLElement) || node.matches('[hidden],[aria-hidden=true],[role=listbox],[role=menu],[role=option],[role=menuitem]')) return '';
      const css = getComputedStyle(node);
      if (css.display === 'none' || css.visibility !== 'visible') return '';
      return [...node.childNodes].map(rendered).filter(text => text.trim()).join(' ');
    };
    const label = el.getAttribute('aria-label') || '';
    return [el.getAttribute('aria-valuetext'), 'value' in el ? el.value : '', rendered(el),
      /^(categor[ií]a|category)(?:\s|:|$)/i.test(label) ? label : ''];
  }, undefined, { timeout: TIME });
  if (!raw) return null;
  const values = [...new Set(raw.map(categoryValue).filter(v => !categoryPrompt.test(v)))];
  return values.length > 1 ? null : values[0] || '';
}

async function selectExact(page, path, info = {}, alive = () => true, exactOnly = false, authorize = async()=>true) {
  const combo = await findCategory(page);
  if (!combo) return false;
  const current = async () => selectedCategory(await findCategory(page));
  const final = normalize(path.at(-1));
  const selected = await selectedCategory(combo);
  if (selected === null && await combo.getAttribute('aria-expanded') !== 'true') return false;
  if (selected === final) { if(exactOnly)info.chosen=selected; return true; }
  // Reintento tras un ajuste: la categoría ya elegida es la única opción equivalente a la pedida.
  if (!exactOnly && selected && !/^(category|condition|categoria|estado|selecciona.*|select.*|elige.*)$/.test(selected) && resolveOption(path.at(-1), [selected])?.fuzzy) { info.chosen = selected; return true; }
  if (selected && !/^(category|condition|categoria|estado|selecciona.*|select.*|elige.*)$/.test(selected)) {
    if (path.slice(0, -1).some(part => normalize(part) === selected)) info.available = [selected];
    return false;
  }
  if (await combo.evaluate(el => el instanceof HTMLSelectElement)) {
    const observed = () => combo.locator('option').evaluateAll(els => els.filter(o => !o.disabled).map(o => o.label.trim()));
    const readOptions = () => combo.locator('option').evaluateAll((options, path) =>
      options.filter(o => !o.disabled && o.label.trim() === path.at(-1)
        && (path.length === 1 || (path.length === 2 && o.closest('optgroup')?.label.trim() === path[0])))
        .map(o => o.value), path);
    const matches = await esperarCategoria(readOptions, values => values.length > 0, alive);
    if (!alive()) return false;
    if (matches?.length === 0) info.available = await observed();
    if (matches?.length !== 1) return false;
    if(!await authorize()||!alive())return false;
    await combo.selectOption({ value: matches[0] }, { timeout: TIME });
  } else {
    if (!alive()) return false;
    if (await combo.getAttribute('aria-expanded') !== 'true') {if(!await authorize()||!alive())return false;await combo.click({ timeout: TIME });}
    if (await combo.getAttribute('aria-expanded') === 'false') {if(!await authorize()||!alive())return false;await combo.press('ArrowDown', { timeout: TIME });}
    for (const name of path) {
      const box = await unique(page.getByRole('listbox'));
      const option = box ? await unique(box.getByRole('option', { name, exact: true })) : null;
      if (!alive()) return false;
      if (option && await option.isEnabled()) {
        if(!await authorize()||!alive())return false;
        await option.click({ timeout: TIME });
        (info.visited ||= []).push(name);
        continue;
      }
      // Facebook también muestra categorías como botones que aparecen con demora.
      const picked = await pickOption(page, name, alive, exactOnly, authorize);
      if (!picked.ok) {
        if (picked.available) info.available = [...(info.visited || []), ...picked.available];
        return false;
      }
      if (picked.fuzzy) info.fuzzy = { pedido: name, elegido: picked.chosen };
      else (info.visited ||= []).push(name);
      info.chosen = picked.chosen;
      await new Promise(r => setTimeout(r, 400));
    }
  }
  const expectedFinal = info.chosen ? normalize(info.chosen) : final;
  const verificado=await verifyWait(current, actual => actual === expectedFinal);
  if(verificado&&exactOnly)info.chosen=expectedFinal;
  return verificado;
}

const L = {
  title: /^(título|titulo|title)$/i,
  price: /^(precio|price)$/i,
  description: /^(descripción|descripcion|description)$/i,
};

/** Captura real recortada a los campos del formulario. No desplaza la página,
 * no observa otras pestañas ni captura el feed/listado ni pantallas de login.
 * Si el formulario dejó de mostrar estos campos, no hay imagen. */
export async function capturarCamposMarketplace(page,draft,accepts=isMarketplaceForm){
 if(!accepts(page.url()))return null;
 const campo=async(label)=>{
  for(const loc of [page.getByRole('textbox',{name:label}).filter({visible:true}),page.getByLabel(label).and(page.locator('input:not([type=password]):not([type=file]),textarea')).filter({visible:true})]){
   if(await loc.count()===1)return loc.first();
  }
  return null;
 };
 try {
  const title=await campo(L.title),price=await campo(L.price);
  if(!title||!price)return null;
  if(![ '',draft.title ].includes(await valueOf(title))||!['',String(draft.price)].includes(String(await valueOf(price)).replace(/[^0-9]/g,'')))return null;
  // Los campos pueden quedar fuera del viewport durante la carga de fotos o
  // mientras Atlas baja. Su identidad sigue siendo verificable en el DOM.
  const priceHandle=await price.elementHandle({timeout:500});
  try{
   const medir=()=>title.evaluate((el,other)=>{
    if(!other)return null;
    const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width&&r.height&&s.visibility==='visible'&&s.display!=='none'&&Number(s.opacity)>0};
    // Nunca capturar login, chats, feed, notificaciones o un diálogo ajeno.
    if([...document.querySelectorAll('input[type=password],[role=log],[role=feed]')].some(visible))return null;
    const camposExactos=()=>{
      // Compatibilidad con formularios legacy sin contenedor semántico:
      // solo el pequeño rectángulo de los dos campos verificables.
      if([...document.querySelectorAll('[role=dialog],[aria-modal=true],dialog[open]')].some(visible))return null;
      const boxes=[el,other].map(e=>{const r=e.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.width&&r.height&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth&&(top===e||e.contains(top))?r:null;});
      if(boxes.some(x=>!x))return null;
      const x=Math.max(0,Math.floor(Math.min(...boxes.map(r=>r.x))-8)),y=Math.max(0,Math.floor(Math.min(...boxes.map(r=>r.y))-18));
      const right=Math.min(innerWidth,Math.ceil(Math.max(...boxes.map(r=>r.right))+8)),bottom=Math.min(innerHeight,Math.ceil(Math.max(...boxes.map(r=>r.bottom))+8));
      return right-x>=50&&bottom-y>=40&&right-x<=700&&bottom-y<=480?{x:x+scrollX,y:y+scrollY,width:right-x,height:bottom-y}:null;
    };
    let form=el.closest('form,[role=form]');
    if(!form||other.closest('form,[role=form]')!==form){
      // Facebook usa un compositor sin <form>. Solo aceptar un ancestro
      // semántico principal compartido, no body ni la pantalla global.
      form=el.closest('main,[role=main]');
      if(!form||other.closest('main,[role=main]')!==form)return camposExactos();
    }
    if(form.querySelector('[role=log],[role=feed],article,[role=article],input[type=password],iframe'))return camposExactos();
    // Un selector nativo inequívoco del mismo compositor sí es parte de
    // la tarea. Los diálogos sin identidad o portales externos se ocultan.
    const dialogos=[...document.querySelectorAll('[role=dialog],[aria-modal=true],dialog[open]')].filter(visible);
    for(const d of dialogos){
      const label=(d.getAttribute('aria-label')||'').trim();
      if(!form.contains(d)||! /^(categor[ií]a|category|estado|condici[oó]n|condition|ubicaci[oó]n|location)$/i.test(label)||d.querySelector('input[type=password],[role=log],[role=feed],article,iframe'))return null;
    }

    const r=form.getBoundingClientRect();
    const x=Math.max(0,Math.ceil(r.left)),y=Math.max(0,Math.ceil(r.top)),right=Math.min(innerWidth,Math.floor(r.right)),bottom=Math.min(innerHeight,Math.floor(r.bottom));
    if(right-x<50||bottom-y<40)return null;
    // El recorte abarca todo el compositor visible, incluyendo foto/preview,
    // sin desplazar la página ni capturar contenido situado fuera del formulario.
    for(const cx of [x+2,(x+right)/2,right-2])for(const cy of [y+2,(y+bottom)/2,bottom-2]){
     const top=document.elementFromPoint(cx,cy);if(!top||!form.contains(top))return null;
    }
    return {x:x+scrollX,y:y+scrollY,width:right-x,height:bottom-y};
   },priceHandle);
   const area=await medir();if(!area||!accepts(page.url()))return null;
   const frame=await page.screenshot({type:'jpeg',quality:40,timeout:1600,scale:'css',clip:area});
   if(!accepts(page.url())||JSON.stringify(await medir())!==JSON.stringify(area))return null;
   return frame;
  }finally{await priceHandle?.dispose().catch(()=>{});}
 }catch{return null;}
}

// Estado no admite equivalencias: "Usado - Como nuevo" nunca vale por "Nuevo".
async function selectCondition(page, condition, info, readOnly = false, authorize = async()=>true) {
  const expected = normalize(condition);
  const combos = page.getByRole('combobox', { name: /^(estado|condici[oó]n|condition)(?:\s|:|$)/i });
  const inspect = async () => {
    const named = combos.filter({ visible: true });
    const count = await named.count();
    let combo = count === 1 ? named.first() : null;
    if (count === 0) {
      // Some custom controls expose no accessible name. Read their own leading label.
      const controls = page.locator('[role=combobox]:visible');
      const ownLabels = await controls.evaluateAll(nodes => nodes.map(node => {
        const first = [...node.childNodes].map(child => child.nodeType === Node.TEXT_NODE ? child.textContent
          : child instanceof HTMLElement ? child.innerText : '').find(text => text?.trim());
        return (first || '').trim();
      }));
      const candidates = ownLabels.flatMap((label, i) => /^(estado|condici[oó]n|condition)\s*:?$/i.test(label) ? [i] : []);
      if (candidates.length === 1) combo = controls.nth(candidates[0]);
    }
    if (!combo || !await combo.isEnabled()) return { kind: 'unclear' };
    const raw = await combo.evaluate(el => {
      if (el.getAttribute('aria-busy') === 'true' || el.getAttribute('aria-expanded') === 'true') return null;
      if (el instanceof HTMLSelectElement) return [el.selectedOptions[0]?.label ?? ''];
      // Read the collapsed control only, not the body, option list, or listing preview.
      const rendered = node => {
        if (node.nodeType === Node.TEXT_NODE) return node.textContent;
        if (!(node instanceof HTMLElement) || node.matches('[hidden],[aria-hidden=true],[role=listbox],[role=menu],[role=option],[role=menuitem],[role=menuitemradio]')) return '';
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility !== 'visible') return '';
        return [...node.childNodes].map(rendered).filter(t => t.trim()).join(' ');
      };
      const text = rendered(el);
      return [el.getAttribute('aria-valuetext'), 'value' in el ? el.value : '', text];
    }, undefined, { timeout: TIME });
    if (!raw) return { kind: 'unclear', combo };
    const values = [...new Set(raw.map(x => normalize(x).replace(/^(estado|condicion|condition)(?:\s*:\s*|\s+|$)/, ''))
      .filter(x => x && !/^(?:selecciona|seleccionar|select|elige|choose)(?:$| (?:un |una |el |la |a |the )?(?:estado|condicion|condition))$/.test(x)))];
    return { kind: values.length === 0 ? 'empty' : values.length === 1 && values[0] === expected ? 'match' : 'other', combo };
  };
  const before = await inspect();
  if (before.kind === 'match') return true;
  if (readOnly) return false;
  if (before.kind !== 'empty') { info.issue = before.kind; return false; }
  const combo = before.combo;
  if (await combo.evaluate(el => el instanceof HTMLSelectElement)) {
    const labels = await combo.locator('option').evaluateAll((options) =>
      options.filter(o => !o.disabled).map(o => o.label));
    const matches = labels.filter(l => normalize(l) === expected);
    if (matches.length !== 1) { info.issue = 'option'; return false; }
    if(!await authorize())return false;
    await combo.selectOption({ label: matches[0] }, { timeout: TIME });
  } else {
    if(!await authorize())return false;
    await combo.click({ timeout: TIME });
    if (await combo.getAttribute('aria-expanded') === 'false') {if(!await authorize())return false;await combo.press('ArrowDown', { timeout: TIME });}
    const controls = (await combo.getAttribute('aria-controls') || '').trim();
    const menu = controls && /^[\w:.-]+$/.test(controls)
      ? await unique(page.locator('[id=' + JSON.stringify(controls) + ']').filter({ visible: true }))
      : await unique(page.getByRole('listbox').or(page.getByRole('menu')));
    if (!menu) { info.issue = 'option'; return false; }
    const options = menu.getByRole('option', { name: condition, exact: true })
      .or(menu.getByRole('menuitemradio', { name: condition, exact: true }))
      .or(menu.getByRole('menuitem', { name: condition, exact: true }))
      .or(menu.getByRole('button', { name: condition, exact: true }));
    const option = await unique(options);
    if (!option || !await option.isEnabled()) { info.issue = 'option'; return false; }
    if(!await authorize())return false;
    await option.click({ timeout: TIME });
  }
  // Re-read a fresh control after React updates. Don't click again if verification fails.
  const ok = await verifyWait(async () => (await inspect()).kind, kind => kind === 'match');
  if (!ok) info.issue = 'verification';
  return ok;
}

const PHOTO_UPLOAD_ERROR = /(?:lo sentimos[^.\n]{0,80}(?:error|intentarlo)|no (?:pudimos|se pudo) (?:subir|cargar|procesar|adjuntar).{0,45}(?:foto|imagen)|error al (?:subir|cargar|procesar).{0,45}(?:foto|imagen)|(?:could not|couldn.t|unable to) (?:upload|process).{0,45}(?:photo|image))/i;

function renderedPhotoCount(visible) {
    const numbers = [...visible.matchAll(/(?:se han )?adjuntado\s+(\d+)\s+foto(?:s)?\b|(\d+)\s+photos? (?:attached|added)\b|\b(?:fotos|photos)\s*[·•:]?\s*(\d+)\s*\/\s*10\b|(?:^|\n)\s*(\d+)\s*\/\s*10\s*(?:\n|$)/gim)]
      .map(m => Number(m[1] ?? m[2] ?? m[3] ?? m[4]));
    const distinct = [...new Set(numbers)];
    return distinct.length === 1 ? distinct[0] : null;
}

export async function verifyMarketplacePhotos(page, count, stillHere, { waitMs = 12000 } = {}) {
  const deadline = Date.now() + waitMs;
  let last = null, stable = 0;
  do {
    if (!stillHere()) return failure('fotos', 'El formulario cambió antes de confirmar las fotos.');
    const visible = await page.locator('body').innerText({ timeout: 1800 }).catch(() => '');
    if (PHOTO_UPLOAD_ERROR.test(visible)) {
      return failure('fotos_rechazadas', 'Marketplace mostró un error al procesar la carga. No volví a enviar las fotos.');
    }
    last = renderedPhotoCount(visible);
    stable = last === count ? stable + 1 : 0;
    if (stable >= 2) return { ready: true, files: count };
    await new Promise(r => setTimeout(r, 450));
  } while (Date.now() < deadline);
  return failure('fotos_no_verificadas', 'Entregué los archivos al formulario, pero Marketplace no confirmó las ' + count + ' fotos' +
    (last === null ? '.' : ' (contador visible: ' + last + ').') + ' No repetí la carga.');
}


// Prueba de la ficha abierta: no abre pestañas, no pulsa y no envía archivos.
const resumeData = (draft, owner) => JSON.stringify([owner, draft.productId, draft.title, draft.price,
  draft.description, draft.category, draft.condition, draft.photosSource, draft.categoryFallbacks ?? null]);
function validResumeDraft(draft) {
  return Number.isSafeInteger(draft?.productId) && draft.productId > 0
    && typeof draft.title === 'string' && draft.title.length > 0 && draft.title.length <= 180
    && Number.isSafeInteger(draft.price) && draft.price > 0
    && typeof draft.description === 'string' && draft.description.length > 0 && draft.description.length <= 4500
    && typeof draft.condition === 'string' && draft.condition.length > 0 && draft.condition.length <= 80
    && Array.isArray(draft.category) && draft.category.length > 0 && draft.category.length <= 4
    && draft.category.every(s => typeof s === 'string' && s.length > 0 && s.length <= 100)
    && (draft.categoryFallbacks === undefined || (Array.isArray(draft.categoryFallbacks) && draft.categoryFallbacks.length <= 3
      && draft.categoryFallbacks.every(s => typeof s === 'string' && s.length > 0 && s.length <= 70)))
    && typeof draft.photosSource === 'string' && /^[0-9a-f]{64}$/.test(draft.photosSource);
}

/** Captura exclusivamente evidencia observable; los orígenes de imágenes se
 * comparan dentro del proceso y nunca se devuelven al usuario ni se descargan.
 * La región de adjuntos se identifica por contador y control de carga, o
 * controles de quitar foto únicos. Si no es inequívoca, conserva la guarda
 * estricta de página completa (no se eligen N imágenes arbitrarias). */
async function fotosVisibles(page) {
  return page.evaluate(() => {
    const visible = el => {
      const style=getComputedStyle(el);
      return !!el.getClientRects().length && style.visibility==='visible' && style.display!=='none';
    };
    const selector='img[src],img[srcset],[style*="background"],[role="img"]';
    const elementos=[...document.querySelectorAll(selector)];
    const adjuntos = root => {
      const imgs=[...root.querySelectorAll(selector)];
      return imgs.flatMap(el=>{
        const r=el.getBoundingClientRect();
        if(r.width<24||r.height<24||!visible(el))return [];
        const source=el instanceof HTMLImageElement
          ? (el.complete&&el.naturalWidth?el.currentSrc||el.src:'')
          : getComputedStyle(el).backgroundImage;
        return source&&source!=='none'?[{src:source,index:elementos.indexOf(el)}]:[];
      });
    };
    const sources=root=>[...new Set(adjuntos(root).map(x=>x.src))];
    const labels = [...document.querySelectorAll('button,[role="button"]')].filter(visible);
    const label = el => (el.getAttribute('aria-label')||String(el.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.innerText||'').join(' ').trim()||el.getAttribute('title')||el.innerText||'').trim();
    const add = labels.filter(el=>/^(?:añadir fotos|agregar fotos|add photos)(?:\b|$)|^(?:(?:añadir|añade|agregar|agrega)\s+(?:(?:una?|más)\s+)?fotos?|add\s+(?:(?:a|more)\s+)?photos?)\s*[.:]?$/i.test(label(el)));
    const files = [...document.querySelectorAll('input[type="file"]')].filter(el=>!el.disabled);
    const isCounter = value => /^(?:se han )?adjuntado\s+\d+\s+fotos?\b|^\d+\s+photos? (?:attached|added)\b|^(?:fotos|photos)\s*[·•:]?\s*\d+\s*\/\s*10\b|^\d+\s*\/\s*10$/i.test(value.trim());
    const leafCounters=[...document.querySelectorAll('div,span,p,label,small,h1,h2,h3,h4,[role="heading"]')].filter(el=>(el.textContent||'').length<=160&&isCounter(el.textContent||'')&&visible(el)&&isCounter(el.innerText||'')&&
      ![...el.children].some(x=>visible(x)&&isCounter(x.innerText||'')));
    const counter=leafCounters.length===1?leafCounters[0]:null;
    const upload=add.length===1?add[0]:add.length===0&&files.length===1?files[0]:null;
    let region=null;
    if(counter&&upload){
      let el=upload;
      // El ancestro común más pequeño debe ser una sección de fotos, no un
      // formulario con títulos, precios, ubicación o contenido de vista previa.
      while(el&&el!==document.body&&el!==document.documentElement&&!el.contains(counter))el=el.parentElement;
      if(el&&el!==document.body&&el!==document.documentElement&&
        !el.querySelector('input:not([type="file"]):not([type="hidden"]),textarea,select,[role="textbox"],[role="combobox"],[contenteditable="true"]')&&
        ![...el.querySelectorAll('h1,h2,h3,[role="heading"]')].some(x=>/vista previa|preview/i.test(x.innerText||'')))region=el;
    }
    const remove=labels.filter(el=>/^(?:eliminar|quitar|borrar|suprimir) (?:la |esta )?(?:foto|imagen|fotografía)(?:\s+\d+(?:\s+de\s+\d+)?)?$|^(?:remove|delete) (?:photo|image)(?:\s+\d+)?$/i.test(label(el)));
    // En producción Facebook usa «Suprimir foto N de T» junto a dos
    // contadores. Los índices visibles deben describir todas las filas,
    // una sola vez y en orden DOM; nunca tomar las miniaturas «Ver foto».
    const enumerados=remove.map(el=>/^suprimir foto (\d+) de (\d+)$/i.exec(label(el)));
    const hayEnumerados=enumerados.some(Boolean);
    const ordenValido=!hayEnumerados||enumerados.every((m,i)=>m&&Number(m[1])===i+1&&Number(m[2])===remove.length);
    if(hayEnumerados&&!ordenValido)region=null;
    let rows=null,rowElements=null;
    if(ordenValido&&remove.length>0&&remove.length<=8){
      const found=[],elements=[];
      for(const control of remove){
        let match=null,el=control.parentElement;
        for(let i=0;i<5&&el&&el!==document.body&&el!==document.documentElement;i++,el=el.parentElement){
          if(remove.filter(r=>el.contains(r)).length!==1||el.querySelector('input,textarea,select,[role="textbox"],[role="combobox"]'))break;
          const one=sources(el);
          if(one.length===1){match=one[0];const candidates=adjuntos(el);elements.push(candidates.length===1?{...candidates[0],control:labels.indexOf(control)}:null);break;}
          if(one.length>1)break;
        }
        if(!match){found.length=0;break;}
        found.push(match);
      }
      if(found.length===remove.length&&new Set(found).size===found.length){rows=found;rowElements=elements;}
    }
    return {epoch:performance.timeOrigin,urls:sources(document),region:region?sources(region):null,rows,adjuntos:rows?rowElements:region?adjuntos(region):null};
  });
}
// Comparar los píxeles decodificados del archivo aprobado con las imágenes
// visibles del formulario. Una URL o un contador por sí solos no identifican
// el archivo. Las lecturas bloqueadas por el navegador se consideran inciertas.
async function muestrasMarketplace(page, files) {
  const visuales=await page.evaluate(async archivos=>{
    const result=[];
    for(const f of archivos){
      const bytes=Uint8Array.from(atob(f.data),c=>c.charCodeAt(0));
      const image=await createImageBitmap(new Blob([bytes],{type:f.type}));
      try{
        const canvas=document.createElement('canvas');canvas.width=canvas.height=32;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        if(!ctx||!image.width||!image.height)return null;
        ctx.fillStyle='#fff';ctx.fillRect(0,0,32,32);ctx.drawImage(image,0,0,32,32);
        const rgba=ctx.getImageData(0,0,32,32).data,rgb=[];
        for(let i=0;i<rgba.length;i+=4)rgb.push(rgba[i],rgba[i+1],rgba[i+2]);
        result.push({ratio:image.width/image.height,rgb});
      }finally{image.close();}
    }
    return result;
  },files.map(f=>({type:f.mimeType,data:f.buffer.toString('base64')})));
  // Referencias locales a los archivos aprobados para render exacto del
  // fallback; no se guardan como base64 ni se exponen por el monitor.
  return visuales?.map((v,i)=>({...v,archivo:files[i]}))??null;
}

export function coincideMuestraMarketplace(a,b){
  if(!a||!b||!Number.isFinite(a.ratio)||!Number.isFinite(b.ratio)||a.ratio<=0||b.ratio<=0||
    !Array.isArray(a.rgb)||!Array.isArray(b.rgb)||a.rgb.length!==3072||b.rgb.length!==3072||
    Math.abs(Math.log(a.ratio/b.ratio))>.03)return false;
  let total=0;const bloques=new Array(64).fill(0);
  for(let i=0;i<a.rgb.length;i++){
    const d=Math.abs(a.rgb[i]-b.rgb[i]);total+=d;
    const pixel=Math.floor(i/3),x=pixel%32,y=Math.floor(pixel/32);
    bloques[Math.floor(y/4)*8+Math.floor(x/4)]+=d;
  }
  return total/3072<=7&&bloques.every(d=>d/48<=18);
}

async function fotoVisualDocumento(page,expected,anteriores,visuales,rastreo){
  if(!anteriores?.epoch||!Array.isArray(visuales)||visuales.length!==expected)return {reason:'sin_evidencia'};
  const epoch=await page.evaluate(()=>performance.timeOrigin);
  if(epoch!==anteriores.epoch)return {reason:'documento'};
  const gallery=await fotosVisibles(page);
  if(gallery.epoch!==epoch||gallery.urls.length>150)return {reason:'documento'};
  // Solo adjuntos del formulario. Una vista previa puede conservar la imagen
  // original aunque alguien sustituya el adjunto.
  const region=gallery.rows??gallery.region;
  const fuentes=region?.filter(src=>!anteriores.urls.includes(src));
  if(!region)return {reason:'galeria_sin_region'};
  if(!fuentes||fuentes.length!==expected||new Set(fuentes).size!==expected)return {reason:'galeria_conteo'};
  const samples=fuentes.every(s=>/^https:\/\//i.test(s))?[]:await muestrasVisiblesMarketplace(page,anteriores.urls);
  if(!samples)return {reason:'galeria'};
  const chosen=[];
  for(let i=0;i<fuentes.length;i++){
    const remoto=/^https:\/\//i.test(fuentes[i]);
    let sample=remoto?null:samples.find(s=>s.src===fuentes[i]);
    if(!sample){
      const elementos=gallery.adjuntos?.filter(x=>x?.src===fuentes[i]);
      if(elementos?.length!==1)return {reason:'adjunto_ambiguo'};
      if(remoto){
        // Siempre cuerpo completo observado del IMG remoto exacto. Una
        // captura, canvas o vista previa jamás sustituye esa prueba.
        sample=await muestraAdjuntoRemotoCompleto(page,elementos[0],visuales[i],rastreo,fotosVisibles);
      }else{
        sample=await muestraCssLocalConControl(page,elementos[0],visuales[i]);
        if(!sample)sample=await muestraAdjuntoVisibleMarketplace(page,elementos[0],visuales[i]);
      }
    }
    if(!sample){
      // Solo clase del origen, nunca URL o datos de la imagen. Permite
      // distinguir miniatura local ilegible de una remota sin prueba.
      const css=/^url\("/.test(fuentes[i]),uri=css?fuentes[i].slice(5,-2):fuentes[i];
      const tipo=/^blob:/i.test(uri)?'blob':/^data:image\//i.test(uri)?'data':/^https?:/i.test(uri)?'remoto':'otro';
      return {reason:'pixeles_no_verificables',origenAdjunto:(css?'css_':'img_')+tipo,...(!css&&tipo==='remoto'&&rastreo?{evidenciaRespuesta:rastreo.diagnostico(fuentes[i])}:{})};
    }
    if(!coincideMuestraMarketplace(visuales[i],sample)){
      return {reason:visuales.some((v,j)=>j!==i&&coincideMuestraMarketplace(v,sample))?'galeria_cambio':'galeria'};
    }
    if(visuales.some((v,j)=>j!==i&&coincideMuestraMarketplace(v,sample)))return {reason:'sin_evidencia'};
    chosen.push({index:i,src:sample.src,...(sample.layout?{layout:sample.layout}:{}),...(sample.pruebaRespuesta?{pruebaRespuesta:sample.pruebaRespuesta}:{})});
  }
  const alFinal=await fotosVisibles(page);
  const final=(alFinal.rows??alFinal.region)?.filter(src=>!anteriores.urls.includes(src));
  if(alFinal.epoch!==epoch||JSON.stringify(final)!==JSON.stringify(fuentes))return {reason:'galeria_cambio'};
  return {tipo:'visual',huella:createHash('sha256').update(JSON.stringify({epoch,chosen})).digest('hex')};
}

// Prueba completa del archivo raster local que genera el propio formulario.
// No hay fetch, URL remota, cookies ni screenshot de una vista previa.
// Solo se usa si la única superposición es el botón semántico de quitar
// foto ligado al mismo adjunto. Una miniatura cuadrada CSS cover/contain
// puede representar una foto rectangular: se decodifica la fuente local
// COMPLETA (no los píxeles del crop), incluida la parte fuera de la caja.
// La geometría/estilo se fija en la prueba para detectar cambios posteriores.
async function muestraCssLocalConControl(page,adjunto,esperada){
  if(!Number.isSafeInteger(adjunto.control))return null;
  const comprobar=async()=>{
    const g=await fotosVisibles(page),rows=g.adjuntos?.filter(x=>x?.src===adjunto.src);
    return rows?.length===1&&rows[0].control===adjunto.control&&rows[0].index===adjunto.index;
  };
  if(!await comprobar())return null;
  try{
    const muestra=await page.evaluate(async({adjunto,ratio})=>{
      const selector='img[src],img[srcset],[style*="background"],[role="img"]';
      const el=document.querySelectorAll(selector)[adjunto.index];
      const labels=[...document.querySelectorAll('button,[role="button"]')].filter(e=>!!e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&getComputedStyle(e).display!=='none');
      const control=labels[adjunto.control];
      if(!el||el instanceof HTMLImageElement||!control)return null;
      const nombre=(control.getAttribute('aria-label')||String(control.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.innerText||'').join(' ').trim()||control.getAttribute('title')||control.innerText||'').trim();
      if(!/^(?:eliminar|quitar|borrar|suprimir) (?:la |esta )?(?:foto|imagen|fotografía)(?:\s+\d+(?:\s+de\s+\d+)?)?$|^(?:remove|delete) (?:photo|image)(?:\s+\d+)?$/i.test(nombre))return null;
      const css=getComputedStyle(el),rect=el.getBoundingClientRect(),b=control.getBoundingClientRect();
      const source=css.backgroundImage,match=source.match(/^url\("([^"]+)"\)$/);
      if(!match||source!==adjunto.src)return null;
      const uri=match[1];
      if(!/^blob:/i.test(uri)&&!/^data:image\/(?:png|jpeg|webp|gif|avif);base64,/i.test(uri))return null;
      if(uri.startsWith('blob:')&&new URL(uri).origin!==location.origin)return null;
      if(css.backgroundRepeat!=='no-repeat'||!['100% 100%','cover','contain'].includes(css.backgroundSize)||
        rect.width<32||rect.height<32||rect.width>1024||rect.height>1024||
        rect.x<0||rect.y<0||rect.right>innerWidth||rect.bottom>innerHeight||
        // No aceptar una caja que distorsiona 100% 100%; cover/contain son
        // miniaturas legítimas y la proporción REAL se valida al decodificar.
        (css.backgroundSize==='100% 100%'&&Math.abs(Math.log(rect.width/rect.height/ratio))>.015))return null;
      const layoutDe=()=>{
        const c=getComputedStyle(el),r=el.getBoundingClientRect();
        return JSON.stringify([r.width,r.height,c.backgroundSize,c.backgroundPosition,c.backgroundRepeat,c.borderRadius]);
      };
      const layout=layoutDe();
      const overlap=r=>Math.max(0,Math.min(r.right,rect.right)-Math.max(r.left,rect.left))*Math.max(0,Math.min(r.bottom,rect.bottom)-Math.max(r.top,rect.top));
      if(overlap(b)<=0||overlap(b)/(rect.width*rect.height)>.20||b.x<rect.x+rect.width*.55||b.y>rect.y+rect.height*.35)return null;
      if(el.children.length)return null;
      for(let a=el;a;a=a.parentElement){const st=getComputedStyle(a);
        if(st.opacity!=='1'||st.transform!=='none'||st.filter!=='none'||st.clipPath!=='none'||st.maskImage!=='none')return null;
        for(const pseudo of ['::before','::after']){const ps=getComputedStyle(a,pseudo);if(ps.content!=='none'&&ps.content!=='normal'&&ps.display!=='none'&&ps.visibility==='visible')return null;}}
      const todos=document.querySelectorAll('*');if(todos.length>20000)return null;
      for(const otro of todos){
        if(otro===el||otro.contains(el)||el.contains(otro)||otro===control||control.contains(otro)||otro.contains(control)&&otro.contains(el))continue;
        if(!overlap(otro.getBoundingClientRect()))continue;
        const st=getComputedStyle(otro);if(st.display!=='none'&&st.visibility==='visible'&&st.opacity!=='0')return null;
      }
      const img=new Image();img.src=uri;
      let timer;
      try{await Promise.race([img.decode(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('decode_timeout')),1000);})]);}
      finally{clearTimeout(timer);}
      if(!el.isConnected||!control.isConnected||getComputedStyle(el).backgroundImage!==source||layoutDe()!==layout||!img.naturalWidth||!img.naturalHeight)return null;
      if(Math.abs(Math.log((img.naturalWidth/img.naturalHeight)/ratio))>.015)return null;
      const canvas=document.createElement('canvas');canvas.width=canvas.height=32;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)return null;
      ctx.fillStyle='#fff';ctx.fillRect(0,0,32,32);ctx.drawImage(img,0,0,32,32);
      const rgba=ctx.getImageData(0,0,32,32).data,rgb=[];
      for(let i=0;i<rgba.length;i+=4)rgb.push(rgba[i],rgba[i+1],rgba[i+2]);
      return {src:source,ratio:img.naturalWidth/img.naturalHeight,rgb,layout};
    },{adjunto,ratio:esperada.ratio});
    return muestra&&await comprobar()?muestra:null;
  }catch{return null;}
}

// Fallback sin acceder al contenido de origen remoto: exclusivamente los
// píxeles ya renderizados en el elemento inequívoco del adjunto, no el preview.
async function muestraAdjuntoVisibleMarketplace(page,adjunto,esperada){
  const selector='img[src],img[srcset],[style*="background"],[role="img"]';
  const locator=page.locator(selector).nth(adjunto.index);
  let handle=null;
  const enAdjuntos=async()=>{
    const g=await fotosVisibles(page),candidatos=g.adjuntos?.filter(x=>x?.src===adjunto.src);
    return candidatos?.length===1&&candidatos[0].index===adjunto.index;
  };
  const comprobar=()=>handle.evaluate((el,{selector,adjunto,ratio})=>{
    if(!el||!el.isConnected||document.querySelectorAll(selector)[adjunto.index]!==el)return null;
    const css=getComputedStyle(el),rect=el.getBoundingClientRect();
    const img=el instanceof HTMLImageElement;
    const src=img?el.currentSrc||el.src:css.backgroundImage;
    if(src!==adjunto.src||css.visibility!=='visible'||css.display==='none'||
      css.opacity!=='1'||css.transform!=='none'||css.filter!=='none'||css.clipPath!=='none'||
      [css.borderTopWidth,css.borderLeftWidth,css.borderRightWidth,css.borderBottomWidth,
       css.paddingTop,css.paddingLeft,css.paddingRight,css.paddingBottom,
       css.borderTopLeftRadius,css.borderTopRightRadius,css.borderBottomLeftRadius,css.borderBottomRightRadius].some(x=>parseFloat(x)!==0)||
      rect.width<32||rect.height<32||rect.width>1024||rect.height>1024||rect.x<0||rect.y<0||
      rect.right>innerWidth||rect.bottom>innerHeight||Math.abs(Math.log((rect.width/rect.height)/ratio))>.015)return null;
    if(img){
      if(!el.complete||!el.naturalWidth||!el.naturalHeight||
        Math.abs(Math.log((el.naturalWidth/el.naturalHeight)/ratio))>.015||
        !['fill','contain','cover'].includes(css.objectFit)||css.objectPosition!=='50% 50%')return null;
      if(css.objectFit!=='fill'&&Math.abs(rect.width/ratio-rect.height)>.5)return null;
    }else{
      // Nunca interpretar capas, crop, mosaicos ni gradientes CSS. Solo
      // una imagen que llena una caja del mismo aspecto de la aprobada.
      if(!/^url\("[^"]+"\)$/.test(src)||css.backgroundSize!=='100% 100%'||css.backgroundRepeat!=='no-repeat'||css.backgroundPosition!=='0% 0%')return null;
    }
    // No aceptar una superposición ni siquiera si sus píxeles coinciden.
    // elementFromPoint solo no detecta pointer-events:none; además examinar
    // cajas DOM solapadas (de forma conservadora, sin inferir z-index).
    if(el.children.length)return null;
    const overlap=r=>r.right>rect.left&&r.left<rect.right&&r.bottom>rect.top&&r.top<rect.bottom;
    const todos=document.querySelectorAll('*');if(todos.length>20000)return null;
    for(const otro of todos){
      if(otro===el||otro.contains(el)||el.contains(otro))continue;
      if(!overlap(otro.getBoundingClientRect()))continue;
      const st=getComputedStyle(otro);
      if(st.display!=='none'&&st.visibility==='visible'&&st.opacity!=='0')return null;
    }
    for(let a=el;a;a=a.parentElement){
      const st=getComputedStyle(a);if(st.opacity!=='1'||st.transform!=='none'||st.filter!=='none'||st.clipPath!=='none'||st.maskImage!=='none')return null;
      for(const pseudo of ['::before','::after']){
        const ps=getComputedStyle(a,pseudo);
        if(ps.content!=='none'&&ps.content!=='normal'&&ps.display!=='none'&&ps.visibility==='visible')return null;
      }
    }
    for(let y=1;y<16;y++)for(let x=1;x<16;x++){
      const hit=document.elementFromPoint(rect.x+rect.width*x/16,rect.y+rect.height*y/16);
      if(hit!==el)return null;
    }
    return {src,epoch:performance.timeOrigin,x:rect.x+scrollX,y:rect.y+scrollY,width:rect.width,height:rect.height,scrollX,scrollY};
  },{selector,adjunto,ratio:esperada.ratio});
  try{
    if(!esperada.archivo||!await enAdjuntos())return null;
    handle=await locator.elementHandle({timeout:1000});if(!handle||!await enAdjuntos())return null;
    const antes=await comprobar();if(!antes)return null;
    const png=await page.screenshot({type:'png',clip:{x:antes.x,y:antes.y,width:antes.width,height:antes.height},timeout:2000});
    const despues=await comprobar();
    if(!despues||JSON.stringify(antes)!==JSON.stringify(despues)||!await enAdjuntos())return null;
    const sample=await page.evaluate(async ({data,aprobada,tipo})=>{
      const image=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}));
      const original=await createImageBitmap(new Blob([Uint8Array.from(atob(aprobada),c=>c.charCodeAt(0))],{type:tipo}));
      try{
        const canvas=document.createElement('canvas');canvas.width=canvas.height=32;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)return null;
        const tomar=img=>{ctx.fillStyle='#fff';ctx.fillRect(0,0,32,32);ctx.drawImage(img,0,0,32,32);
          const rgba=ctx.getImageData(0,0,32,32).data,rgb=[];
          for(let i=0;i<rgba.length;i+=4)rgb.push(rgba[i],rgba[i+1],rgba[i+2]);return rgb;};
        const render=document.createElement('canvas');render.width=image.width;render.height=image.height;
        const r=render.getContext('2d');if(!r)return null;
        r.fillStyle='#fff';r.fillRect(0,0,render.width,render.height);r.drawImage(original,0,0,render.width,render.height);
        const ratio=image.width/image.height;
        return {real:{ratio,rgb:tomar(image)},aprobada:{ratio,rgb:tomar(render)}};
      }finally{image.close();original.close();}
    },{data:png.toString('base64'),aprobada:esperada.archivo.buffer.toString('base64'),tipo:esperada.archivo.mimeType});
    if(!sample||!coincideMuestraMarketplace(sample.real,sample.aprobada)||!await enAdjuntos())return null;
    return {...sample.real,src:adjunto.src};
  }catch{return null;}finally{await handle?.dispose().catch(()=>{});}
}
async function muestrasVisiblesMarketplace(page, anteriores){
  return page.evaluate(({anteriores})=>{
    const lado=32,result=[],seen=new Set();
    for(const img of document.querySelectorAll('img')){
      const rect=img.getBoundingClientRect(),style=getComputedStyle(img),src=img.currentSrc||img.src;
      if(!src||seen.has(src)||anteriores.includes(src)||!img.complete||!img.naturalWidth||
        rect.width<24||rect.height<24||style.visibility!=='visible'||style.display==='none')continue;
      seen.add(src);if(seen.size>150)return null;
      try{
        const canvas=document.createElement('canvas');canvas.width=canvas.height=lado;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)continue;
        ctx.fillStyle='#fff';ctx.fillRect(0,0,lado,lado);ctx.drawImage(img,0,0,lado,lado);
        const rgba=ctx.getImageData(0,0,lado,lado).data,rgb=[];
        for(let i=0;i<rgba.length;i+=4)rgb.push(rgba[i],rgba[i+1],rgba[i+2]);
        result.push({src,ratio:img.naturalWidth/img.naturalHeight,rgb});
      }catch{/* No aceptar imágenes cuyos píxeles no son accesibles. */}
    }
    return result;
  },{anteriores:anteriores??[]});
}
async function fotoYDocumento(page, expected, anteriores, modo) {
  const gallery=await fotosVisibles(page);
  if(!anteriores||!gallery.epoch||anteriores.epoch!==gallery.epoch||gallery.urls.length>150)return {reason:'documento'};
  // Una vez fijado un método no se puede degradar a otro, ni elegir un
  // subconjunto diferente si desaparece la galería. Conserva orden de fotos.
  const nuevas=(urls,prev)=>urls?.filter(url=>!prev.includes(url))??null;
  const filas=gallery.rows?.length===expected?nuevas(gallery.rows,anteriores.urls):null;
  const zona=anteriores.region!==null?nuevas(gallery.region,anteriores.region):null;
  const tipo=modo||(gallery.rows!==null?'adjuntos':anteriores.region!==null?'region':'pagina');
  const fuentes=tipo==='adjuntos'&&filas?.length===expected?filas:
    tipo==='region'&&zona?.length===expected?zona:tipo==='pagina'?nuevas(gallery.urls,anteriores.urls):null;
  if(!fuentes||fuentes.length<expected||(tipo!=='pagina'&&fuentes.length!==expected))return {reason:'galeria'};
  return {tipo,huella:createHash('sha256').update(JSON.stringify({epoch:gallery.epoch,tipo,fuentes})).digest('hex')};
}
const coincideFirma=(actual,guardada)=>!!actual?.huella&&actual.tipo===guardada?.tipo&&actual.huella===guardada.huella;
const etiquetaFirma=reason=>({titulo:'título',precio:'precio',descripcion:'descripción',categoria:'categoría',estado:'condición',contador_fotos:'contador de fotos',documento:'documento del formulario',galeria:'galería de adjuntos',galeria_sin_region:'sección de adjuntos no identificada',galeria_conteo:'cantidad de miniaturas verificables distinta',adjunto_ambiguo:'adjunto ambiguo',pixeles_no_verificables:'píxeles de miniatura no verificables',galeria_cambio:'identidad u orden de las fotos',sin_evidencia:'identidad de adjuntos',lectura_no_verificada:'lectura de la ficha'})[reason]||'verificación de la ficha';
function falloFirma(actual){
  const reason=actual?.reason||(actual?.huella?'galeria_cambio':'lectura_no_verificada');
  return {diagnosticoFicha:reason,detalle:etiquetaFirma(reason)};
}
async function firmaVerificada(page, draft, count, category, anteriores, modo, visuales,rastreo) {
  const title=await textField(page,L.title);
  if(!title||await valueOf(title)!==draft.title)return {reason:'titulo'};
  const price=await textField(page,L.price);
  if(!price||(await valueOf(price)).replace(/[^0-9]/g,'')!==String(draft.price))return {reason:'precio'};
  const description=await textField(page,L.description);
  if(!description||await valueOf(description)!==draft.description)return {reason:'descripcion'};
  if(await selectedCategory(await findCategory(page))!==category)return {reason:'categoria'};
  if(!await selectCondition(page,draft.condition,{},true))return {reason:'estado'};
  const body=await page.locator('body').innerText({timeout:TIME});
  if(PHOTO_UPLOAD_ERROR.test(body)||renderedPhotoCount(body)!==count)return {reason:'contador_fotos'};
  return visuales ? fotoVisualDocumento(page,count,anteriores,visuales,rastreo) : {reason:'sin_evidencia'};
}

async function esFormularioVacio(page) {
  const title = await textField(page, L.title);
  const price = await textField(page, L.price);
  if (!title || !price || normalize(await valueOf(title)) || normalize(await valueOf(price))) return false;
  const descriptions = page.getByRole('textbox', { name: L.description }).filter({ visible: true });
  const n = await descriptions.count();
  if (n > 1 || (n === 1 && normalize(await valueOf(descriptions.first())))) return false;
  const category = await findCategory(page);
  if (category && await selectedCategory(category) !== '') return false;
  const choices = page.getByRole('combobox', { name: /^(categoría|categoria|category|estado|condition)(?:$|\s|:)/i }).filter({ visible: true });
  const picked = await choices.evaluateAll(els => els.map(el => el instanceof HTMLSelectElement
    ? el.selectedOptions[0]?.label || '' : ('value' in el && el.value) || el.textContent || ''));
  if (!picked.every(v => !normalize(v) || /^(?:selecciona|select|elige|(?:category|categoria|condition|estado)$)/.test(normalize(v)))) return false;
  const body = await page.locator('body').innerText({ timeout: TIME });
  return !PHOTO_UPLOAD_ERROR.test(body) && renderedPhotoCount(body) === 0;
}

// A category interruption precedes the file chooser. Only resume a draft
// tied to this browser document, with the exact fields and a verified empty photo area.
async function verificaFichaParcial(page, saved, draft) {
  if (!saved.resume.epoch || await page.evaluate(() => performance.timeOrigin) !== saved.resume.epoch) return false;
  const title = await textField(page, L.title);
  const price = await textField(page, L.price);
  if (!title || !price || await valueOf(title) !== draft.title
    || (await valueOf(price)).replace(/[^0-9]/g, '') !== String(draft.price)) return false;
  const body = await page.locator('body').innerText({ timeout: TIME });
  if (PHOTO_UPLOAD_ERROR.test(body) || renderedPhotoCount(body) !== 0) return false;
  return page.locator('input[type=file]').evaluateAll(els => els.every(el => !el.files?.length));
}

export async function inspectMarketplaceDraft(page, draft, count, {
  accepts = isMarketplaceForm, alive = () => true, owner,
} = {}) {
  const revisaRuta = () => page && !page.isClosed() && accepts(page.url()) && alive();
  if (!validResumeDraft(draft) || !Number.isSafeInteger(count) || count < 1 || count > 8
    || !Number.isSafeInteger(owner) || owner < 1) return { state: 'blocked' };
  if (!page || page.isClosed() || !accepts(page.url())) return { state: 'miss' };
  if (!revisaRuta()) return { state: 'blocked' };
  const saved = memory.get(page);
  if (!saved || !saved.resume) {
    // Un formulario de identidad desconocida no es permiso para descargar ni
    // tocar fotos. Solo una ficha visible y vacía permite preparación nueva.
    if (!saved && await esFormularioVacio(page).catch(() => false) && revisaRuta()) return { state: 'miss' };
    return { state: 'blocked' };
  }
  if (saved.resume.key !== resumeData(draft, owner)) return { state: 'blocked' };
  // Un fallo anterior a las fotos todavía puede completar la misma ficha por
  // el controlador normal. Un envío de archivos incierto nunca se repite.
  if (!saved.photoAttempt) {
    const same = await verificaFichaParcial(page, saved, draft).catch(() => false);
    return same && revisaRuta() ? { state: 'partial' } : { state: 'blocked' };
  }
  if (!saved.ready || saved.photoCount !== count || !saved.resume.proof?.huella) return { state: 'blocked' };
  const current = await firmaVerificada(page, draft, count, saved.resume.category, saved.resume.anteriores,saved.resume.proof.tipo,saved.resume.visuales,saved.resume.rastreo).catch(() => null);
  if (!coincideFirma(current,saved.resume.proof) || !revisaRuta()) return { state: 'blocked' };
  const ciudad = await ciudadVisibleDeFichaMarketplace(page);
  if (!revisaRuta()) return { state: 'blocked' };
  return { state: 'ready', files: count, categoria: saved.resume.category, ...(ciudad ? { ciudad } : {}) };
}

async function guardarContinuidad(page, saved, draft, catInfo) {
  if (!saved.resume) return;
  saved.resume.category = normalize(catInfo.chosen || draft.category.at(-1));
  // Facebook puede mostrar el contador antes de renderizar las miniaturas.
  // Esperar la evidencia sin volver a cargar archivos.
  for(let i=0;i<8;i++){
    saved.resume.proof=await firmaVerificada(page,draft,saved.photoCount,saved.resume.category,
      saved.resume.anteriores,'visual',saved.resume.visuales,saved.resume.rastreo).catch(()=>null);
    if(saved.resume.proof?.huella)return true;
    if(i<7)await new Promise(r=>setTimeout(r,500));
  }
  return false;
}

// Informe únicamente diagnóstico, jamás evidencia de identidad o permiso de envío.
// No restaura el tracker perdido ni modifica DOM, pestaña, formulario o archivos.
async function diagnosticarCapasAdjuntas(page,saved,routeStillValid){
  const prev=saved.resume?.anteriores;
  if(!prev?.epoch||!routeStillValid()||saved.photoCount<1||saved.photoCount>8)return null;
  const g=await fotosVisibles(page);
  if(g.epoch!==prev.epoch||!g.rows||g.rows.length!==saved.photoCount||!g.adjuntos?.every(Boolean)||!routeStillValid())return null;
  const info=await page.evaluate(({epoch,adjuntos})=>{
    if(performance.timeOrigin!==epoch)return null;
    const selector='img[src],img[srcset],[style*="background"],[role="img"]';
    const imgs=document.querySelectorAll(selector);
    const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&getComputedStyle(e).display!=='none';
    const controls=[...document.querySelectorAll('button,[role="button"]')].filter(visible);
    const trans=v=>v==='transparent'||v==='rgba(0, 0, 0, 0)'||/^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(v);
    const tag=e=>['div','span','button','a','label','img','canvas','svg','video','object','iframe','embed'].includes(e.localName)?e.localName:'otro';
    const role=e=>{const r=e.getAttribute('role');return !r?'sin_rol':['button','img','link','presentation','none'].includes(r)?r:'otro';};
    const paint=st=>{
      const flags=[];
      if(st.backgroundImage!=='none'||!trans(st.backgroundColor))flags.push('fondo');
      if(st.boxShadow!=='none'||st.textShadow!=='none')flags.push('sombra');
      if(['Top','Right','Bottom','Left'].some(k=>parseFloat(st['border'+k+'Width'])>0&&!trans(st['border'+k+'Color'])&&st['border'+k+'Style']!=='none')||parseFloat(st.outlineWidth)>0&&st.outlineStyle!=='none'&&!trans(st.outlineColor))flags.push('borde');
      if(st.filter!=='none'||st.backdropFilter&&st.backdropFilter!=='none')flags.push('filtro');
      if(st.maskImage!=='none')flags.push('mascara');if(st.mixBlendMode!=='normal')flags.push('mezcla');return flags;
    };
    const resultados=[];
    for(let i=0;i<adjuntos.length;i++){
      const a=adjuntos[i],el=imgs[a.index],ctrl=controls[a.control];
      if(!(el instanceof HTMLImageElement)||!el.complete||el.currentSrc!==a.src||!ctrl||!visible(el))return null;
      let fila=el.parentElement,prof=0;while(fila&&!fila.contains(ctrl)&&prof++<5)fila=fila.parentElement;
      if(!fila||fila===document.body||fila===document.documentElement||!fila.contains(ctrl)||prof>=5)return null;
      const r=el.getBoundingClientRect(),clases=new Set(),tags=new Set(),roles=new Set(),motivos=new Set();let hits=0;
      for(const x of [.06,.17,.28,.39,.5,.61,.72,.83,.94])for(const y of [.06,.17,.28,.39,.5,.61,.72,.83,.94]){
        const top=document.elementFromPoint(r.left+r.width*x,r.top+r.height*y);if(top===el){clases.add('img');continue;}
        if(top&&(top===ctrl||ctrl.contains(top))){clases.add('control');continue;}
        if(top?.contains(el)){clases.add('ancestro');continue;}
        if(!top||!fila.contains(top)){clases.add('ajeno');continue;}
        clases.add('hermano');hits++;tags.add(tag(top));roles.add(role(top));
        if(getComputedStyle(top).pointerEvents==='none')motivos.add('puntero');
        let n=top,depth=0;
        while(n&&!n.contains(el)){
          if(++depth>5){motivos.add('profundidad');break;}
          if(!fila.contains(n)){motivos.add('vinculo_fila');break;}
          if(!(n instanceof HTMLElement)||!n.matches('div,span,button,a,label'))motivos.add('tipo');
          if(n.matches('[role="img"]'))motivos.add('rol');
          if(n.contains(ctrl)||ctrl.contains(n)||el.contains(n))motivos.add('vinculo_control');
          const st=getComputedStyle(n);if(st.visibility!=='visible'||st.display==='none'||Number(st.opacity)<=0)motivos.add('visibilidad');
          for(const k of paint(st))motivos.add(k);
          if([...n.childNodes].some(c=>c.nodeType===Node.TEXT_NODE&&c.textContent.trim()))motivos.add('texto');
          for(const pseudo of ['::before','::after']){const ps=getComputedStyle(n,pseudo);if(ps.content!=='none'&&ps.content!=='normal'&&ps.display!=='none'&&ps.visibility==='visible'&&Number(ps.opacity)>0&&(!['""',"''"].includes(ps.content)||paint(ps).length))motivos.add('pseudo');}
          n=n.parentElement;
        }
        if(!n||!fila.contains(n))motivos.add('vinculo_fila');
      }
      resultados.push({foto:i+1,hits,clases:[...clases].sort(),tags:[...tags].sort(),roles:[...roles].sort(),motivos:[...motivos].sort()});
    }
    return resultados;
  },{epoch:g.epoch,adjuntos:g.adjuntos});
  if(!routeStillValid()||!info)return null;
  const final=await fotosVisibles(page);
  if(final.epoch!==g.epoch||JSON.stringify(final.rows)!==JSON.stringify(g.rows))return null;
  // Segunda allowlist previa a retornar/loguear. Nunca propagar datos libres.
  const allowed={clases:['img','control','ancestro','ajeno','hermano'],tags:['div','span','button','a','label','img','canvas','svg','video','object','iframe','embed','otro'],roles:['sin_rol','button','img','link','presentation','none','otro'],motivos:['puntero','profundidad','vinculo_fila','tipo','rol','vinculo_control','visibilidad','fondo','sombra','borde','filtro','mascara','mezcla','texto','pseudo']};
  if(!Array.isArray(info)||info.length!==saved.photoCount||!info.every((r,i)=>r.foto===i+1&&Number.isInteger(r.hits)&&r.hits>=0&&r.hits<=81&&Object.entries(allowed).every(([k,v])=>Array.isArray(r[k])&&r[k].length<=v.length&&r[k].every(x=>v.includes(x)))))return null;
  return info.map(r=>({foto:r.foto,hits:r.hits,...Object.fromEntries(Object.keys(allowed).map(k=>[k,r[k]]))}));
}

async function falloPreparacion(page,saved,routeStillValid){
  const d=falloFirma(saved.resume?.proof);
  // Diagnóstico enumerado, sin URL de imagen, datos de producto, sesión ni contenido.
  const tipo=saved.resume?.proof?.origenAdjunto;
  const origenAdjunto=typeof tipo==='string'&&/^(css|img)_(blob|data|remoto|otro)$/.test(tipo)?tipo:null;
  const evidencia=saved.resume?.proof?.evidenciaRespuesta;
  const evidenciaRespuesta=['rastreo_cerrado','sin_respuesta_observada','solicitudes_ambiguas','respuesta_observada','vinculo_no_verificado','dom_no_verificado','dom_fuente','dom_geometria','dom_proporcion_fuente','dom_ajuste','dom_control','dom_control_geometria','dom_control_oculto','dom_oculto','dom_transformacion','dom_recorte_css','dom_pseudo_superpuesto','dom_estructura','dom_superpuesto_hit','dom_hit_fila','dom_hit_ancestro_fuera','dom_hit_hermano','dom_hit_hermano_tipo','dom_hit_hermano_rol','dom_hit_hermano_vinculo_control','dom_hit_hermano_fondo','dom_hit_hermano_sombra','dom_hit_hermano_borde','dom_hit_hermano_filtro','dom_hit_hermano_mascara','dom_hit_hermano_mezcla','dom_hit_hermano_visibilidad','dom_hit_hermano_texto','dom_hit_hermano_pseudo','dom_hit_hermano_vinculo_fila','dom_hit_hermano_puntero','dom_hit_hermano_profundidad','dom_hit_otro','dom_crop_cuerpo','dom_crop_limite','dom_crop_captura','dom_crop_geometria','dom_crop_insuficiente','dom_crop_diferente','dom_superpuesto_pintura','dom_visibilidad_insuficiente','dom_limite','cabeceras_no_verificables','tamano_no_verificable','cuerpo_no_disponible','decodificacion_no_verificada','cuerpo_identidad_distinta','adjunto_ambiguo'].includes(evidencia)?evidencia:null;
  const diagnFis=['pixeles_no_verificables','galeria','galeria_cambio','sin_evidencia'].includes(d.diagnosticoFicha);
  const capasAdjuntas=diagnFis?await diagnosticarCapasAdjuntas(page,saved,routeStillValid).catch(()=>null):null;
  if(capasAdjuntas)console.warn('[Marketplace] diagnostico_adjuntos '+JSON.stringify(capasAdjuntas));
  let diagnosticoCuerpos=null;
  if(capasAdjuntas&&routeStillValid()){
    const g=await fotosVisibles(page).catch(()=>null);
    if(g?.epoch===saved.resume?.anteriores?.epoch&&g.rows?.length===saved.photoCount&&g.adjuntos?.every(Boolean)){
      const informes=[];
      for(let i=0;i<g.adjuntos.length&&routeStillValid();i++)informes.push(await diagnosticarAdjuntoRemotoDetenido(page,g.adjuntos[i],i,saved.resume.visuales,saved.resume.rastreo,fotosVisibles));
      const final=await fotosVisibles(page).catch(()=>null);
      if(routeStillValid()&&informes.length===saved.photoCount&&final?.epoch===g.epoch&&JSON.stringify(final.rows)===JSON.stringify(g.rows))diagnosticoCuerpos=informes;
    }
  }
  if(diagnosticoCuerpos)console.warn('[Marketplace] diagnostico_cuerpo_crop '+JSON.stringify(diagnosticoCuerpos));
  console.warn('[Marketplace] pre-envio fotos: '+d.diagnosticoFicha+(origenAdjunto?' origen_adjunto='+origenAdjunto:'')+(evidenciaRespuesta?' evidencia_respuesta='+evidenciaRespuesta:''));
  return {...failure('fotos','No pude verificar las fotos cargadas ('+d.detalle+'). Revisa la ficha antes de continuar.'),diagnosticoFicha:d.diagnosticoFicha,...(origenAdjunto?{origenAdjunto}:{}),...(evidenciaRespuesta?{evidenciaRespuesta}:{}),...(capasAdjuntas?{capasAdjuntas}:{}),...(diagnosticoCuerpos?{diagnosticoCuerpos}:{})};
}

// Si el campo de fotos no es un único <input type=file> accesible, se abre el selector con el botón «Añadir fotos».
async function uploadViaChooser(page, files, saved, routeStillValid, catInfo, draft, authorize = async()=>true) {
  const step = 'fotos';
  const fail = reason => failure(step, reason);
  const button = await unique(page.getByRole('button', { name: /^(?:añadir fotos|agregar fotos|add photos)(?:\b|$)|^(?:(?:añadir|añade|agregar|agrega)\s+(?:(?:una?|más)\s+)?fotos?|add\s+(?:(?:a|more)\s+)?photos?)\s*[.:]?$/i }));
  if (!button) return fail('No encontré el botón «Añadir fotos» ni un único campo de fotos.');
  if(!await authorize()||!routeStillValid())return fail('La concesión de fotos venció. No abrí el selector.');
  saved.photoAttempt = true;
  const [fc] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: TIME * 2 }),
    button.click({ timeout: TIME }),
  ]);
  if (!routeStillValid() || await fc.element().ownerFrame() !== page.mainFrame()) return fail('El formulario cambió antes de seleccionar las fotos.');
  if (await fc.element().evaluate(el => (el.files?.length ?? 0) > 0)) return fail('El selector de fotos ya tiene archivos. No los reemplacé.');
  if (!fc.isMultiple() && files.length !== 1) return fail('El selector no acepta todas las fotos juntas.');
  if(!await authorize()||!routeStillValid())return fail('La concesión de fotos venció. No cargué archivos.');
  await fc.setFiles(files.map(({ name, mimeType, buffer }) => ({ name, mimeType, buffer })), { timeout: TIME * 3 });
  if (!routeStillValid()) return fail('La página cambió o se pausó el control.');
  const result = await verifyMarketplacePhotos(page, files.length, routeStillValid);
  if (!result.ready) return result;
  if(!await authorize()||!routeStillValid())return fail('La concesión de verificación venció. No confirmé la ficha.');
  saved.ready = true;
  saved.photoCount = files.length;
  if(saved.resume&&!await guardarContinuidad(page,saved,draft,catInfo)){saved.ready=false;return await falloPreparacion(page,saved,routeStillValid);}
  return { ready: true, published: false, step: 'revision', files: files.length, url: page.url(), ciudad: await ciudadVisibleDeFichaMarketplace(page), ...(catInfo.chosen ? { categoria: catInfo.chosen } : {}), ...(catInfo.fuzzy ? { categoriaAjustada: catInfo.fuzzy } : {}) };
}

// Prepara solo un formulario abierto. No existe una operación de envío en este controlador.
export async function prepareMarketplaceDraft(page, draft, files, { accepts = isMarketplaceForm, alive = () => true, owner, resumeOnly = false, monitor, fence } = {}) {
  const routeStillValid = () => accepts(page.url()) && alive();
  const permit=async step=>routeStillValid()&&(!fence||await fence(step))&&routeStillValid();
  if (!routeStillValid()) return failure('formulario', 'Abre el formulario de Marketplace en esta sesión y deja el control a Atlas.');
  if (!draft || !Number.isSafeInteger(draft.productId) || draft.productId < 1
    || !draft.title || !Number.isSafeInteger(draft.price) || draft.price < 1 || !draft.description
    || !Array.isArray(draft.category) || !draft.category.length || !draft.condition
    || !Array.isArray(files) || !files.length) return failure('datos', 'Faltan datos o fotos de la ficha.');
  const identity = JSON.stringify([draft.productId, draft.title, draft.price, draft.description, draft.category, draft.condition, files.map(f => f.hash), owner ?? null, draft.photosSource ?? null, draft.categoryFallbacks ?? null]);
  let saved = memory.get(page);
  if (owner !== undefined && (!Number.isSafeInteger(owner) || owner < 1 || !validResumeDraft(draft)))
    return failure('datos','Falta la identidad verificable de la ficha. No cargué fotos.');
  if (resumeOnly) {
    const state = await inspectMarketplaceDraft(page, draft, files.length, { accepts, alive, owner });
    if (state.state !== 'partial') return failure('reanudar_formulario', 'La ficha parcial cambió o ya no está verificable. No abrí otra ni cargué fotos.');
  }
  if (saved?.identity !== identity && saved) return failure('formulario', 'Ya hay otra ficha en esta pestaña. Abre un formulario nuevo para no sobrescribirla.');
  // Una ficha con fotos ya entregadas no puede adquirir otra huella bajo
  // la misma aprobación por volver a preparar. Solo lectura de la original.
  if(saved?.resume&&saved.photoAttempt){
    const estado=await inspectMarketplaceDraft(page,draft,files.length,{accepts,alive,owner});
    if(estado.state!=='ready')return failure('reanudar_formulario','La ficha o sus fotos originales ya no coinciden. No cambié los campos ni repetí la carga.');
    return {ready:true,published:false,step:'revision',files:estado.files,url:page.url(),categoria:estado.categoria,...(estado.ciudad?{ciudad:estado.ciudad}:{})};
  }
  const firstTitle = await textField(page, L.title);
  if (!firstTitle || !routeStillValid()) return failure('titulo', 'No encontré un único campo de título.');
  if (!saved && normalize(await valueOf(firstTitle))) return failure('formulario', 'La ficha ya tiene datos y no está vinculada a este pedido.');
  if (!saved) {
    saved = { identity, photoAttempt: false, productId: draft.productId, title: draft.title, price: draft.price, ready: false };
    if (Number.isSafeInteger(owner) && owner > 0 && validResumeDraft(draft)) {
      saved.resume = { key: resumeData(draft, owner), draft, owner, epoch: await page.evaluate(() => performance.timeOrigin) };
    }
    memory.set(page, saved);
  }
  saved.ready = false;
  const etapaMonitor=async etapa=>{try{await monitor?.(etapa);}catch{}};
  await etapaMonitor('formulario');
  let step = 'titulo';
  try {
    const catInfo = {}, conditionInfo = {};
    const operations = [
      ['titulo', () => writeField(page, L.title, draft.title, undefined, ()=>permit('titulo'))],
      ['precio', () => writeField(page, L.price, String(draft.price), (a,b) => a.replace(/[^0-9]/g, '') === b, ()=>permit('precio'))],
      ['categoria', async () => {
        if (await selectExact(page, draft.category, catInfo, routeStillValid, Array.isArray(draft.categoryFallbacks), ()=>permit('categoria'))) return true;
        if (!routeStillValid() || !catInfo.available) return false;
        const observed = new Set(catInfo.available.map(normalize));
        const alternate = draft.categoryFallbacks?.find(name => observed.has(normalize(name)));
        if (!alternate || !await selectExact(page, [alternate], {}, routeStillValid, true, ()=>permit('categoria'))) return false;
        catInfo.chosen = normalize(alternate);
        catInfo.fuzzy = { pedido: draft.category.join(' > '), elegido: alternate };
        return true;
      }],
      ['estado', () => selectCondition(page, draft.condition, conditionInfo, false, ()=>permit('estado'))],
      ['descripcion', async () => {
        if (!await textField(page, L.description)) {
          // Facebook agrupa la descripción bajo «Más detalles»: solo se expande, no se envía nada.
          const more = await unique(page.getByRole('button', { name: /^(más detalles|mas detalles|more details)/i }));
          if (more) { if(!await permit('descripcion'))return false;await more.click({ timeout: TIME }); await new Promise(r => setTimeout(r, 500)); }
        }
        return writeField(page, L.description, draft.description, undefined, ()=>permit('descripcion'));
      }],
    ];
    for (const [key, operation] of operations) {
      step = key;
      await etapaMonitor(key);
      if (!await permit(key)) return failure(step, 'La página cambió o se pausó el control.');
      if (!await operation()) {
        const f = failure(step, 'No pude verificar un único valor. Conservé la ficha para revisar.');
        if (key === 'estado') f.reason = conditionInfo.issue === 'option'
          ? 'No encontré una única opción exacta para el estado solicitado en su menú. No cambié el estado ni envié fotos.'
          : 'No pude confirmar el estado solicitado en el selector de Marketplace. Conservé la ficha sin enviar fotos.';
        if (key === 'categoria' && catInfo.available) {
          f.reason = 'La categoría «' + draft.category.join(' > ') + '» no existe en Marketplace. Opciones reales: ' + catInfo.available.join(', ') + '. Conservé la ficha; elige una de esas.';
          f.opciones = catInfo.available;
        }
        return f;
      }
    }
    step = 'fotos';
    await etapaMonitor(step);
    if (!routeStillValid()) return failure(step, 'La página cambió o se pausó el control.');
    const finish = async () => {
      const confirmed = await verifyMarketplacePhotos(page, files.length, routeStillValid);
      if (!confirmed.ready) return confirmed;
      saved.ready = true;
      saved.photoCount = files.length;
      await etapaMonitor('revision');
      if(saved.resume&&!await guardarContinuidad(page,saved,draft,catInfo)){
        saved.ready=false;
        return await falloPreparacion(page,saved,routeStillValid);
      }
      return { ready: true, published: false, step: 'revision', files: files.length, url: page.url(), ciudad: await ciudadVisibleDeFichaMarketplace(page), ...(catInfo.chosen ? { categoria: catInfo.chosen } : {}), ...(catInfo.fuzzy ? { categoriaAjustada: catInfo.fuzzy } : {}) };
    };
    if (saved.photoAttempt) return await finish();
    const currentText = await page.locator('body').innerText({ timeout: TIME });
    if (PHOTO_UPLOAD_ERROR.test(currentText) || (renderedPhotoCount(currentText) ?? 0) > 0) {
      return failure(step, 'El formulario ya tiene fotos o un error pendiente. No añadí ni reemplacé archivos.');
    }
    if(saved.resume){
      saved.resume.anteriores=await fotosVisibles(page).catch(()=>null);
      saved.resume.visuales=await muestrasMarketplace(page,files).catch(()=>null);
      if(!saved.resume.anteriores?.epoch||!Array.isArray(saved.resume.visuales)||saved.resume.visuales.some(v=>!v))
        return failure('fotos','No pude identificar los archivos aprobados antes de cargarlos. No envié fotos.');
      saved.resume.rastreo=iniciarRastreoAdjuntos(page);
    }
    const photos = page.locator('input[type=file]:visible:enabled');
    const nInputs = await photos.count();
    if (nInputs !== 1) return await uploadViaChooser(page, files, saved, routeStillValid, catInfo, draft, ()=>permit('fotos'));
    const reported = () => photos.evaluate(e => [...(e.files || [])].map(f => [f.name,f.size]));
    const expected = files.map(f => [f.name,f.buffer.length]);
    const matches = values => JSON.stringify(values) === JSON.stringify(expected);
    const current = await reported();
    if (!matches(current)) {
      if (current.length || saved.photoAttempt) return failure(step, 'Ya había fotos o un intento pendiente. Revísalas en pantalla para no duplicarlas.');
      if (await photos.getAttribute('multiple') === null && files.length !== 1) return failure(step, 'El control no acepta todas las fotos juntas.');
      if(!await permit('fotos'))return failure(step,'La concesión de fotos venció. No cargué archivos.');
      saved.photoAttempt = true;
      await photos.setInputFiles(files.map(({name,mimeType,buffer})=>({name,mimeType,buffer})), { timeout: TIME });
      if (!await verifyWait(reported, matches)) return failure(step, 'No se pudo comprobar el archivo seleccionado. No repetí la subida.');
    }
    if(!await permit('revision'))return failure('revision','La concesión de revisión venció. No confirmé ficha.');
    return await finish();
  } catch {
    if(saved)saved.ready=false;
    return failure(step, 'El formulario cambió o venció la espera. No se hizo ningún envío.');
  }finally{if(!saved?.ready)saved?.resume?.rastreo?.cerrar();}
}

// Abre el formulario de Marketplace en la pestaña de Atlas (nunca se le pide al dueño que lo abra).
// Solo navega; no escribe ni pulsa nada. Si Facebook pide sesión o verificación, se detiene.
export async function openMarketplaceForm(page, { target = MARKETPLACE, accepts = isMarketplaceForm, alive = () => true, timeout = 20_000, fence } = {}) {
  if (accepts(page.url())) return { ok: true, navigated: false };
  if (!alive()||(fence&&!await fence('formulario'))||!alive()) return { ok: false, ...failure('formulario', 'Se pausó el control antes de abrir el formulario.') };
  try {
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout });
  } catch {
    return { ok: false, ...failure('formulario', 'No pude abrir el formulario de Marketplace. No se escribió nada.') };
  }
  const blocked = () => {
    try {
      const u = new URL(page.url());
      return /(^|\.)facebook\.com$/i.test(u.hostname) && /^\/(?:login|checkpoint|two_step_verification|confirmemail)(?:[/.]|$)/i.test(u.pathname);
    } catch { return false; }
  };
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (!alive()) return { ok: false, ...failure('formulario', 'Se pausó el control mientras abría el formulario.') };
    if (blocked()) return { ok: false, ...failure('sesion', 'Facebook pide iniciar sesión o una verificación. Resuélvela en el monitor y vuelve a intentarlo.') };
    if (accepts(page.url()) && await textField(page, L.title).catch(() => null)) {
      memory.delete(page); // formulario recién abierto: no hay ficha previa vinculada
      return { ok: true, navigated: true };
    }
    await new Promise(r => setTimeout(r, 400));
  }
  return { ok: false, ...failure('formulario', 'El formulario de Marketplace no terminó de cargar. No se escribió nada.') };
}

// ---------------------------------------------------------------------------------------------
// Publicación real. Solo se llama desde el endpoint firmado por VentasPro (aprobación de un plan
// concreto con el botón Confirmar). Una aprobación = un intento: se anota en un registro ANTES de pulsar
// Publicar y, si ya hay una anotación, nunca se vuelve a pulsar (se informa lo que pasó la primera vez).
// ---------------------------------------------------------------------------------------------
const PUBLISH_OK = /(tu (anuncio|publicaci[oó]n|art[ií]culo) (se )?(ha )?(public[oó]|est[aá] publicad[oa]|ya est[aá] (activ[oa]|publicad[oa]))|se ha publicado|your listing (is|was) (published|live)|listing is live|listing was published|publicaci[oó]n (publicada|creada))/i;
const PUBLISH_PENDING = /(en revisi[oó]n|pendiente de revisi[oó]n|revisaremos|se est[aá] publicando|est[aá] siendo revisad|pending review|being reviewed|under review|we.re reviewing|is being published)/i;
const PUBLISH_ERROR = /(no se pudo publicar|no pudimos publicar|algo sali[oó] mal|ha ocurrido un error|se produjo un error|error al publicar|couldn.t (publish|post)|something went wrong|could not (publish|post)|no cumple|infring|violates|no puedes publicar|no se puede publicar)/i;
export function marketplaceItemIdentity(address, fixtureOrigin) {
  try {
    const u = new URL(address);
    const result = /^\/marketplace\/item\/(\d+)\/?$/i.exec(u.pathname);
    if ((u.origin !== 'https://www.facebook.com' && u.origin !== fixtureOrigin) || u.username || u.password || !result) return null;
    return { url: u.origin + '/marketplace/item/' + result[1] + '/', listingId: result[1] };
  } catch { return null; }
}
const SELLER_LIST_URL = /^\/marketplace\/(?:you\/selling|selling|profile|you\/listings)(?:\/|$)/i;
const NEW_REVIEW = /(?:esta publicación se está revisando|esta publicación está en revisión|tu anuncio está en revisión|this listing is being reviewed)/i;
const ITEM_PUBLISHED_TIME = /(?:^|\n)\s*(?:publicad[oa] (?:hace|el|ayer|hoy)|listed (?:about|on|yesterday|today|\d))/i;

export async function inspectMarketplaceListingDetail(page, title) {
  // Exclude recommendation cards/sidebars and require one matching visible main heading.
  const candidates = await page.locator('main h1,[role="main"] h1,main [role="heading"][aria-level="1"],[role="main"] [role="heading"][aria-level="1"]')
    .filter({ visible: true }).evaluateAll(headings => headings.map(heading => ({
      title: heading.innerText,
      context: heading.closest('main,[role="main"]')?.innerText || '',
    }))).catch(() => []);
  const exact = candidates.filter(x => normalize(x.title) === normalize(title));
  return exact.length === 1 ? exact[0].context || null : null;
}
async function anuncioEnListado(page, title, fixtureOrigin) {
  const wanted = normalize(title);
  // A title and a badge elsewhere in the seller list don't identify one item.
  const cards = await page.locator('article,[role=article],[role=listitem]').filter({ visible: true }).evaluateAll(els => els.map(el => ({
    text: el.innerText,
    urls: Array.from(el.querySelectorAll('a[href]')).map(a => a.href),
  }))).catch(() => []);
  const matching = cards.filter(c => c.text.split('\n').some(line => normalize(line) === wanted));
  if (matching.length !== 1) return null;
  const card = matching[0];
  const links = [...new Set(card.urls.flatMap(link => {
    const item = marketplaceItemIdentity(link, fixtureOrigin); return item ? [item.url] : [];
  }))];
  return { text: card.text, item: links.length === 1 ? marketplaceItemIdentity(links[0], fixtureOrigin) : null };
}

// Confirmación sin enlace en el listado nuevo de Facebook. No basta encontrar
// el título, el precio o el aviso en cualquier lugar de la página.
const EXACT_TOAST = /^(?:anuncio publicado|listing published)[.!]?$/i;
const exactToastIn = text => String(text || '').split(/\r?\n/).some(line => EXACT_TOAST.test(line.trim()));
function diaEnZona(date,timeZone='America/Bogota') {
  const d = new Date(date);
  if (!Number.isFinite(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('es-CO', {timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);
  return Object.fromEntries(parts.filter(p=>['year','month','day'].includes(p.type)).map(p=>[p.type,Number(p.value)]));
}
export function fechaPublicacionReciente(line, at, observadoAt=new Date().toISOString(), {toastFresco=false}={}) {
  const n=normalize(line), elapsed=Date.parse(observadoAt)-Date.parse(at);
  if(!Number.isFinite(elapsed)||elapsed<0||!/^disponible · publicad[oa] (?:el |hoy)/.test(n))return false;
  // La interfaz de Facebook puede mostrar el día UTC mientras el negocio
  // usa Colombia. No se acepta el día siguiente por cercanía al calendario:
  // debe corresponder exactamente al instante del clic en alguna de ambas
  // zonas, con el toast ligado al intento y dentro de la ventana de evidencia
  // de dos horas ya utilizada para revisar la antigüedad del detalle.
  if(toastFresco&&elapsed>7200_000)return false;
  const zonas=toastFresco?['America/Bogota','UTC']:['America/Bogota'];
  const m=/^disponible · publicad[oa] el (\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{4}))?$/.exec(n);
  const mismo=(a,b)=>Boolean(a&&b&&a.day===b.day&&a.month===b.month&&a.year===b.year);
  return zonas.some(zona=>{
    const dia=diaEnZona(at,zona);if(!dia)return false;
    if(n==='disponible · publicado hoy'||n==='disponible · publicada hoy')return mismo(dia,diaEnZona(observadoAt,zona));
    return Boolean(m&&Number(m[1])===dia.day&&Number(m[2])===dia.month&&(!m[3]||Number(m[3])===dia.year));
  });
}
export async function tarjetaRevisionSinEnlace(page, expected, at, observadoAt, {toastFresco=false}={}) {
  if(EXACT_TOAST.test(expected.title.trim()))return null;
  const card = await page.evaluate(({titulo, precio}) => {
    const norm = v => String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
    const visible = e => !!e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
    const items = Array.from(document.querySelectorAll('body *')).filter(e=>visible(e)&&norm(e.innerText)===titulo
      && !Array.from(e.children).some(c=>visible(c)&&norm(c.innerText)===titulo));
    if(items.length!==1) return null;
    const precioValido = text => /^\$\s*\d+(?:[ .]\d{3})*(?:\s*COP)?$/i.test(text.trim()) && Number(text.replace(/\D/g,''))===precio;
    let el=items[0];
    for(let i=0; el && el!==document.body && i<12; i++,el=el.parentElement){
      const raw=el.innerText||'';
      if(raw.length>1600) break;
      const lines=raw.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
      const normLines=lines.map(norm);
      const titles=normLines.filter(l=>l===titulo);
      const prices=lines.filter(l=>/^\$\s*\d+(?:[ .]\d{3})*(?:\s*COP)?$/i.test(l));
      const dates=lines.filter(l=>/^disponible · publicad[oa] /i.test(norm(l)));
      const badges=normLines.filter(l=>/^(?:esta publicacion se esta revisando|esta publicacion esta en revision)[.!]?$/.test(l));
      const controls=Array.from(el.querySelectorAll('button,[role=button]')).filter(visible).map(e=>norm(e.innerText||e.getAttribute('aria-label')));
      const sold=(controls.length?controls:normLines).filter(l=>l==='marcar como agotado');
      const promote=(controls.length?controls:normLines).filter(l=>l==='promocionar publicacion');
      if(titles.length>1 || prices.length>1 || dates.length>1 || badges.length>1 || sold.length>1 || promote.length>1) return null;
      const titleIndex=normLines.indexOf(titulo);
      // La fila de precio y disponibilidad debe seguir al título (evita juntar
      // un encabezado ajeno con la tarjeta vecina). El aviso pertenece arriba.
      const core=titleIndex>=1&&precioValido(lines[titleIndex+1]||'')&&lines[titleIndex+2]===dates[0]&&
        normLines[titleIndex-1]===badges[0]&&/^publicado en marketplace · [0-9. ]+ clics? en la publicacion$/.test(normLines[titleIndex+3]||'');
      if(core && titles.length===1 && prices.length===1 && precioValido(prices[0]) && dates.length===1 && badges.length===1
          && sold.length===1 && promote.length===1 && !normLines.some(l=>/^(borrador|guardad[oa] como borrador|draft)$/.test(l))) {
        return {fecha:dates[0],badge:'Esta publicación se está revisando'};
      }
    }
    return null;
  },{titulo:normalize(expected.title),precio:expected.price}).catch(()=>null);
  return card && fechaPublicacionReciente(card.fecha, at, observadoAt,{toastFresco}) ? card : null;
}
// A fresh item URL, when visible, is stronger than a toast or title alone.
 // Only the authenticated seller's own listing view; no navigation, reload,
 // click, network/API interception or private details. If the list cannot
 // demonstrate a complete visible snapshot, do not establish a baseline.
const VENTA_PROPIA = /^\/marketplace\/(?:you\/selling|selling|you\/listings)\/?$/i;
function rutaVentaPropia(url, fixtureOrigin){
  try{const u=new URL(url);return (u.origin==='https://www.facebook.com'||u.origin===fixtureOrigin)&&VENTA_PROPIA.test(u.pathname);}catch{return false;}
}
export async function instantaneaRecibosPropios(page, expected, fixtureOrigin){
 if(!page||page.isClosed()||!rutaVentaPropia(page.url(),fixtureOrigin))return null;
 const address=page.url();
 const raw=await page.evaluate(({title,price})=>{
  const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
  const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const main=[...document.querySelectorAll('main,[role=main]')].filter(visible);
  if(main.length!==1)return null;
  const root=main[0],text=root.innerText||'';
  // Fail closed for list pagination/virtualized panes, dialogs, unrelated
  // seller profiles, or inability to prove the visible list is complete.
  if(!/^(?:tus anuncios|tus publicaciones|your listings)$/im.test(text)||
      /(?:ver m[aá]s|cargar m[aá]s|show more|load more|siguiente|next page)/i.test(text)||
      document.querySelector('[role=dialog],[aria-modal=true]')||
      document.documentElement.scrollHeight>innerHeight+5||
      [...root.querySelectorAll('*')].some(e=>visible(e)&&['auto','scroll'].includes(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight+5))return null;
  const wanted=norm(title),items=[...root.querySelectorAll('*')].filter(e=>visible(e)&&norm(e.innerText)===wanted&&!Array.from(e.children).some(c=>visible(c)&&norm(c.innerText)===wanted));
  const hits=[];
  function money(l){return /^\$\s*\d+(?:[ .]\d{3})*(?:\s*COP)?$/i.test(l.trim())&&Number(l.replace(/\D/g,''))===price}
  for(const leaf of items){
   let e=leaf,match=null;
   for(let i=0;e&&e!==root&&i<12;i++,e=e.parentElement){
    const ls=(e.innerText||'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean),ns=ls.map(norm);
    if(ns.filter(x=>x===wanted).length!==1||ls.join(' ').length>1600)break;
    const index=ns.indexOf(wanted);
    if(!money(ls[index+1]||''))continue;
    const date=ls[index+2]||'';
    if(!/^disponible · publicad[oa] /i.test(norm(date)))continue;
    const review=ns.some(l=>/^(?:esta publicacion se esta revisando|esta publicacion esta en revision)[.!]?$/.test(l));
    const urls=[...new Set([...e.querySelectorAll('a[href]'),...(e.matches('a[href]')?[e]:[])].map(a=>a.href).filter(h=>/\/marketplace\/item\/\d+/.test(h)))];
    const controls=[...e.querySelectorAll('button,[role=button]')].filter(visible).map(c=>norm(c.innerText||c.getAttribute('aria-label')));
    if(urls.length===1&&controls.filter(x=>x==='marcar como agotado'||x==='mark as sold').length===1&&controls.filter(x=>x==='promocionar publicacion'||x==='boost listing').length===1&&!ns.some(l=>/^(?:borrador|draft|vendido|sold)$/.test(l))){match={url:urls[0],date,review};break;}
   }
   if(!match)return null; // a card without an exact link can hide a duplicate
   hits.push(match);
  }
  return hits;
 },{title:expected.title,price:expected.price}).catch(()=>null);
 if(page.isClosed()||page.url()!==address||!Array.isArray(raw)||raw.length>30)return null;
 const cards=[];
 for(const x of raw){const item=marketplaceItemIdentity(x.url,fixtureOrigin);if(!item||cards.some(a=>a.listingId===item.listingId))return null;cards.push({...item,date:x.date,review:x.review===true});}
 return cards;
}
// Search only a dedicated, already-open own seller tab. Never click an
// action button on a listing. Results must be complete after the exact search;
// an unknown result/card/detail invalidates the entire snapshot.
const SEARCH_LISTINGS=/^(?:buscar (?:tus )?(?:anuncios|publicaciones|art[ií]culos)|search (?:your )?listings)$/i;
async function scopeBuscadorPropio(page,expected,fixtureOrigin){
 if(!rutaVentaPropia(page.url(),fixtureOrigin))return null;
 const scope=page.locator('main,[role=main]').filter({visible:true});
 if(await scope.count()!==1||!/(?:^|\n)(?:tus anuncios|tus publicaciones|your listings)(?:\n|$)/i.test(await scope.innerText().catch(()=>' ')))return null;
 const fields=scope.getByRole('searchbox',{name:SEARCH_LISTINGS}).or(scope.getByRole('textbox',{name:SEARCH_LISTINGS})).or(scope.getByPlaceholder(SEARCH_LISTINGS)).filter({visible:true});
 return await fields.count()===1?{scope,field:fields.first()}:null;
}
async function tarjetasBusquedaPropia(page,expected){
 return page.evaluate(({title,price})=>{
  const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
  const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const mains=[...document.querySelectorAll('main,[role=main]')].filter(visible);
  if(mains.length!==1)return null;
  const root=mains[0],text=root.innerText||'';
  if(!/^(?:tus anuncios|tus publicaciones|your listings)$/im.test(text)||
    /(?:ver m[aá]s|cargar m[aá]s|show more|load more|siguiente|next page|cargando|loading)/i.test(text)||
    [...document.querySelectorAll('[role=dialog],[aria-modal=true],[aria-busy=true]')].some(visible)||
    document.documentElement.scrollHeight>innerHeight+5||
    [...root.querySelectorAll('*')].some(e=>visible(e)&&['auto','scroll'].includes(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight+5))return null;
  const wanted=norm(title),items=[...root.querySelectorAll('*')].filter(e=>visible(e)&&norm(e.innerText)===wanted&&!Array.from(e.children).some(c=>visible(c)&&norm(c.innerText)===wanted));
  // A stale/unfiltered list can contain the exact title as well. Every own
  // card control must belong to an exact-title match, not another result.
  const allControls=[...root.querySelectorAll('button,[role=button]')].filter(visible).map(c=>norm(c.innerText||c.getAttribute('aria-label')));
  if(allControls.filter(x=>x==='marcar como agotado'||x==='mark as sold').length!==items.length||
    allControls.filter(x=>x==='promocionar publicacion'||x==='boost listing').length!==items.length)return null;
  if(/(?:mostrando|showing)\s+\d+\s+(?:de|of)\s+\d+/i.test(text))return null;
  // No implicit empty result: the application must explicitly report no matches.
  if(!items.length)return /^(?:no hay resultados|no se encontraron (?:anuncios|publicaciones|resultados)|no results found|no listings found)[.!]?$/im.test(text)?[]:null;
  if(items.length>5)return null;
  const hits=[];
  for(const leaf of items){
   let e=leaf,match=null;
   for(let i=0;e&&e!==root&&i<12;i++,e=e.parentElement){
    const ls=(e.innerText||'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean),ns=ls.map(norm),index=ns.indexOf(wanted);
    if(ns.filter(x=>x===wanted).length!==1||ls.join(' ').length>1600)break;
    const p=ls[index+1]||'',date=ls[index+2]||'';
    if(!/^\$\s*\d+(?:[ .]\d{3})*(?:\s*COP)?$/i.test(p)||Number(p.replace(/\D/g,''))!==price||!/^disponible · publicad[oa] /i.test(norm(date)))continue;
    const controls=[...e.querySelectorAll('button,[role=button]')].filter(visible).map(c=>norm(c.innerText||c.getAttribute('aria-label')));
    if(controls.filter(x=>x==='marcar como agotado'||x==='mark as sold').length!==1||controls.filter(x=>x==='promocionar publicacion'||x==='boost listing').length!==1||ns.some(l=>/^(?:borrador|draft|vendido|sold)$/.test(l)))continue;
    // A title inside an action control is not a safe detail opener.
    const control=leaf.closest('button,[role=button],a[href]');
    if(control&&control!==leaf&&!control.contains(e)&&norm(control.innerText)!==wanted)continue;
    const review=ns.some(l=>/^(?:esta publicacion se esta revisando|esta publicacion esta en revision)[.!]?$/.test(l));
    match={date,review};break;
   }
   if(!match)return null;hits.push(match);
  }
  return hits;
 },{title:expected.title,price:expected.price}).catch(()=>null);
}
async function identidadDetallePropio(page,expected,fixtureOrigin){
 const detail=await page.evaluate(({title,price,city})=>{
  const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
  const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const heads=[...document.querySelectorAll('body *')].filter(e=>visible(e)&&norm(e.innerText)==='tu publicacion'&&!Array.from(e.children).some(c=>visible(c)&&norm(c.innerText)==='tu publicacion'));
  if(heads.length!==1)return null;
  for(let e=heads[0],i=0;e&&e!==document.body&&i<14;i++,e=e.parentElement){
   const raw=e.innerText||'';if(raw.length>3000)break;
   const lines=raw.split(/\r?\n/).map(norm).filter(Boolean);
   const p=lines.filter(l=>/^\$\s*\d+(?:[ .]\d{3})* · disponible · /.test(l));
   if(lines.filter(l=>l===norm(title)).length!==1||p.length!==1||!lines.includes('publicado en 1 lugar'))continue;
   const parts=p[0].split(' · ');
   if(parts.length!==3||Number(parts[0].replace(/\D/g,''))!==price||parts[2]!==norm(city))return null;
   const urls=[...new Set([...e.querySelectorAll('a[href]')].filter(visible).map(a=>a.href).filter(h=>/\/marketplace\/item\/\d+\/?(?:[?#]|$)/.test(h)))];
   return {urls,review:lines.some(l=>/^(?:esta publicacion se esta revisando|esta publicacion esta en revision)[.!]?$/.test(l)),
     age:lines.find(l=>/^publicacion: hace /.test(l))||null};
  }
  return null;
 },{title:expected.title,price:expected.price,city:expected.city}).catch(()=>null);
 if(!detail)return null;
 const ids=[...detail.urls.map(u=>marketplaceItemIdentity(u,fixtureOrigin)),marketplaceItemIdentity(page.url(),fixtureOrigin)].filter(Boolean);
 const unique=[...new Map(ids.map(x=>[x.listingId,x])).values()];
 return unique.length===1?{...unique[0],review:detail.review,age:detail.age}:null;
}
async function buscarRecibosPropios(page,expected,fixtureOrigin,{alive=()=>true,refresh=false,authorize=async()=>true}={}){
 if(!alive()||!rutaVentaPropia(page.url(),fixtureOrigin))return null;
 if(refresh)try{if(!await authorize()||!alive())return null;await page.reload({waitUntil:'domcontentloaded',timeout:3000});}catch{return null;}
 const buscador=await scopeBuscadorPropio(page,expected,fixtureOrigin);if(!buscador||!alive())return null;
 try{if(!await authorize()||!alive())return null;await buscador.field.fill(expected.title,{timeout:1500});if(!await authorize()||!alive())return null;await buscador.field.press('Enter',{timeout:1500});}catch{return null;}
 // Wait for the explicitly filtered list to settle rather than use a stale
 // response. Two identical observations, no spinner and exact search value.
 const end=Date.now()+2200;let cards=null,prev=null,repeats=0;
 while(Date.now()<end&&alive()&&rutaVentaPropia(page.url(),fixtureOrigin)){
  if(await buscador.field.inputValue().catch(()=>null)!==expected.title)return null;
  const next=await tarjetasBusquedaPropia(page,expected),str=JSON.stringify(next);
  repeats=next!==null&&str===prev?repeats+1:0;prev=str;
  if(repeats>=4){cards=next;break;}
  await new Promise(r=>setTimeout(r,160));
 }
 if(!cards)return null;
 const address=page.url(),out=[],deadline=Date.now()+9000;
 for(let index=0;index<cards.length;index++){
  if(Date.now()>deadline||!alive()||page.url()!==address||JSON.stringify(await tarjetasBusquedaPropia(page,expected))!==JSON.stringify(cards))return null;
  const titles=buscador.scope.getByText(expected.title,{exact:true}).filter({visible:true});
  if(await titles.count()!==cards.length)return null;
  try{if(!await authorize()||!alive())return null;await titles.nth(index).click({timeout:1200});}catch{return null;}
  let d=null;const until=Date.now()+1300;
  while(Date.now()<until&&alive()){d=await identidadDetallePropio(page,expected,fixtureOrigin);if(d)break;await new Promise(r=>setTimeout(r,100));}
  if(!d||out.some(x=>x.listingId===d.listingId)||d.review!==cards[index].review)return null;
  out.push({...d,date:cards[index].date});
  // Only close the own listing modal; never click other controls or tabs.
  if(page.url()===address){
   const dialog=page.locator('[role=dialog],[aria-modal=true]').filter({visible:true});
   if(await dialog.count()!==1)return null;
   const close=dialog.getByRole('button',{name:/^(cerrar|close)$/i}).filter({visible:true});
   if(!alive()||await close.count()!==1)return null;
   try{if(!await authorize()||!alive())return null;await close.click({timeout:1200});}catch{return null;}
  }else if(marketplaceItemIdentity(page.url(),fixtureOrigin)&&alive()){
   try{if(!await authorize()||!alive())return null;await page.goBack({waitUntil:'domcontentloaded',timeout:2500});}catch{return null;}
  }else return null;
 }
 if(Date.now()>deadline||!alive()||page.url()!==address||JSON.stringify(await tarjetasBusquedaPropia(page,expected))!==JSON.stringify(cards))return null;
 return out;
}
export async function baselineReciboPropio(page,expected,fixtureOrigin,now=()=>new Date().toISOString(),alive=()=>true,authorize=async()=>true){
 const candidates=(page?.context?.().pages?.()||[]).filter(p=>p!==page&&!p.isClosed()&&rutaVentaPropia(p.url(),fixtureOrigin));
 if(candidates.length!==1)return null;
 const at=now();
 const tieneBuscador=await scopeBuscadorPropio(candidates[0],expected,fixtureOrigin);
 const cards=tieneBuscador?null:await Promise.race([instantaneaRecibosPropios(candidates[0],expected,fixtureOrigin),new Promise(r=>setTimeout(()=>r(null),1200))]);
 if(cards&&rutaVentaPropia(candidates[0].url(),fixtureOrigin))return {at,ids:cards.map(c=>c.listingId).sort()};
 if(!alive())return null;
 let buscados=null;
 try{buscados=await buscarRecibosPropios(candidates[0],expected,fixtureOrigin,{alive,authorize});}catch{}
 finally{if(alive()&&!page.isClosed()&&await authorize())await page.bringToFront().catch(()=>{});}
 return buscados?{at:now(),ids:buscados.map(c=>c.listingId).sort(),metodo:'busqueda_propietario'}:null;
}
export async function nuevoReciboPropio(page,expected,receipt,fixtureOrigin,observadoAt,alive=null,authorize=async()=>true){
 const b=receipt?.baselinePropio,at=receipt?.intentoAt;
 const tiempoBase=Date.parse(b?.at),tiempoClic=Date.parse(at),tiempoObs=Date.parse(observadoAt);
 // The bound ledger records the snapshot before the only final click.
 // Compare within a bounded 120-second observation window, never infer
 // from an old receipt or from an incomplete or ambiguously linked list.
 if(!b||!Array.isArray(b.ids)||b.ids.length>30||b.ids.some(x=>!/^\d+$/.test(String(x)))||
    ![tiempoBase,tiempoClic,tiempoObs].every(Number.isFinite)||tiempoClic-tiempoBase<0||tiempoClic-tiempoBase>5000||
    tiempoObs-tiempoClic<0||tiempoObs-tiempoClic>120000)return null;
 let now;
 if(b.metodo==='busqueda_propietario'){
  const tabs=(page.context().pages()||[]).filter(p=>p!==page&&!p.isClosed()&&rutaVentaPropia(p.url(),fixtureOrigin));
  if(tabs.length!==1||!alive||!alive())return null;
  try{now=await buscarRecibosPropios(tabs[0],expected,fixtureOrigin,{alive,refresh:true,authorize});}catch{}
  finally{if(alive()&&!page.isClosed()&&await authorize())await page.bringToFront().catch(()=>{});}
 }else now=await instantaneaRecibosPropios(page,expected,fixtureOrigin);
 if(!now)return null;
 if(b.ids.some(id=>!now.some(c=>c.listingId===id)))return null;
 const novedades=now.filter(c=>!b.ids.includes(c.listingId));
 if(novedades.length!==1)return null;
 const c=novedades[0];
 // Require review badge, exact price/title and availability, and date
 // consistent with original click. Day-only date without baseline is not
 // sufficient; unrelated same-day cards were captured in the baseline.
 if(!c.review||!fechaPublicacionReciente(c.date,at,observadoAt))return null;
 if(b.metodo==='busqueda_propietario'){
  const m=/^publicacion: hace (?:aproximadamente )?(un|una|\d{1,3}) (segundos?|minutos?)$/.exec(c.age||'');
  if(!m)return null;
  const age=(/^\d+$/.test(m[1])?Number(m[1]):1)*(m[2].startsWith('min')?60:1),elapsed=(tiempoObs-tiempoClic)/1000;
  const precision=m[2].startsWith('min')?45:3;
  if(age+precision<elapsed||age-precision>elapsed+30)return null;
 }
 return {url:c.url,listingId:c.listingId,evidencia:'Nueva identidad exacta en lista propia, comparada con prueba anterior al clic'};
}
// Modal de la ficha ya abierta: lectura solamente. El título, precio,
 // ciudad, estado y reloj deben pertenecer a la misma ficha.
export async function detalleRevisionVisible(page, expected, intentoAt, observedAt) {
  const modal=await page.evaluate(({titulo,precio,ciudad})=>{
    const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
    const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    const heads=Array.from(document.querySelectorAll('body *')).filter(e=>visible(e)&&norm(e.innerText)==='tu publicacion'&&!Array.from(e.children).some(c=>visible(c)&&norm(c.innerText)==='tu publicacion'));
    if(heads.length!==1)return null;
    let node=heads[0];
    for(let i=0;node&&node!==document.body&&i<14;i++,node=node.parentElement){
      const raw=node.innerText||'';
      if(raw.length>3000)break;
      const ls=raw.split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(norm);
      const titles=ls.filter(l=>l===titulo);
      const prices=ls.filter(l=>/^\$\s*\d+(?:[ .]\d{3})* · disponible · /.test(l));
      const badge=ls.filter(l=>/^(esta publicacion esta en revision|esta publicacion se esta revisando)[.!]?$/.test(l));
      const ages=ls.filter(l=>/^publicacion: hace /.test(l));
      if(titles.length>1||prices.length>1||ages.length>1||badge.length>1)return null;
      if(titles.length===1&&prices.length===1&&badge.length===1&&ages.length===1&&ls.includes('publicado en 1 lugar')){
        const parts=prices[0].split(' · ');
        if(parts.length===3&&Number(parts[0].replace(/\D/g,''))===precio&&parts[2]===ciudad)return {age:ages[0]};
      }
    }
    return null;
  },{titulo:normalize(expected.title),precio:expected.price,ciudad:normalize(expected.city)}).catch(()=>null);
  if(!modal)return null;
  const m=/^publicacion: hace (?:aproximadamente )?(un|una|\d{1,3}) (segundos?|minutos?)$/.exec(modal.age);
  if(!m)return null;
  const qty=/^[0-9]+$/.test(m[1])?Number(m[1]):1;
  const age=qty*(m[2].startsWith('min')?60:1);
  const elapsed=(Date.parse(observedAt)-Date.parse(intentoAt))/1000;
  if(!Number.isFinite(elapsed)||elapsed<0||elapsed>7200||age>7200)return null;
  const precision=m[2].startsWith('min')?45:3;
  // Los recibos antiguos registraban el final de la espera de 25 s (no el clic).
  if(age+precision<elapsed||age-precision>elapsed+30)return null;
  return {evidencia:'Detalle exacto en revisión con precio, ciudad y antigüedad compatible',antiguedadSegundos:age};
}
export async function consultarReciboMarketplace(page, expected, {ledger, owner, now=()=>new Date().toISOString(), fixtureOrigin}={}) {
  const none=()=>({confirmado:false,estado:'incierta'});
  if(!ledger||!expected||!Number.isSafeInteger(expected.productId)||expected.productId<1||!Number.isSafeInteger(expected.price)||expected.price<1||
     typeof expected.title!=='string'||!expected.title.trim()||!cityKey(expected.city)||!/^[\w.:-]{6,120}$/.test(expected.aprobacion||''))return none();
  let receipt;
  try{receipt=ledger.get(expected.aprobacion+':'+expected.productId);}catch{return none();}
  if(!receipt)return none();
  const bound=receipt.productId===expected.productId&&receipt.title===expected.title&&receipt.price===expected.price&&cityKey(receipt.city)===cityKey(expected.city)&&receipt.owner===owner;
  const legacy=receipt.productId===undefined&&receipt.title===undefined&&receipt.owner===undefined;
  if(!bound&&!legacy)return none();
  if(bound&&['publicada','en_revision'].includes(receipt.estado)){
    const item=marketplaceItemIdentity(receipt.url,fixtureOrigin);
    if(receipt.estado==='publicada'&&!item)return none();
    return {confirmado:true,estado:receipt.estado,evidencia:receipt.evidencia,url:item?.url,intentoAt:receipt.intentoAt};
  }
  if(!['intentando','incierto'].includes(receipt.estado)||!page||page.isClosed())return none();
  const at=receipt.intentoAt||receipt.at;
  let url;try{url=new URL(page.url());}catch{return none();}
  if((url.origin!=='https://www.facebook.com'&&url.origin!==fixtureOrigin)||!SELLER_LIST_URL.test(url.pathname))return none();
  if(bound&&receipt.baselinePropio){const nuevo=await nuevoReciboPropio(page,expected,receipt,fixtureOrigin,now());if(nuevo)return {confirmado:true,estado:'en_revision',...nuevo,intentoAt:at};}
  const card=bound&&receipt.requiereIdentidadPropia!==true&&receipt.baselinePropio?.metodo!=='busqueda_propietario'&&receipt.toastFresco===true?await tarjetaRevisionSinEnlace(page,expected,at,now(),{toastFresco:true}):null;
  if(card)return {confirmado:true,estado:'en_revision',evidencia:'Recibo de toast fresco y tarjeta exacta del día',intentoAt:at};
  // El recibo histórico no guardaba el aviso. No se convierte automáticamente
  // en éxito por una tarjeta posterior: el usuario puede revisar el detalle.
  const modal=await detalleRevisionVisible(page,expected,at,now());
  if(modal)return {confirmado:false,estado:'incierta',observado:'en_revision',evidencia:modal.evidencia,intentoAt:at};
  return none();
}

// Vigila el mensaje transitorio durante el clic, sin modificar campos ni
// navegar. Se descarta cualquier aviso que ya estuviera visible antes.
async function iniciarObservacionToast(page, token) {
  await page.evaluate(key=>{
    const exact=()=> (document.body?.innerText||'').split(/\r?\n/).some(l=>/^(?:anuncio publicado|listing published)[.!]?$/i.test(l.trim()));
    const state={seen:false,observer:null};
    if(exact()) return;
    state.observer=new MutationObserver(()=>{if(exact()){state.seen=true;state.observer.disconnect();}});
    state.observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','style','class','aria-hidden']});
    window[key]=state;
  },token).catch(()=>{});
}
async function observarToast(page,token,text){
  if(exactToastIn(text)) return true;
  return await page.evaluate(key=>window[key]?.seen===true,token).catch(()=>false);
}
async function cerrarObservacionToast(page,token){
  await page.evaluate(key=>{window[key]?.observer?.disconnect();delete window[key];},token).catch(()=>{});
}
async function bodyText(page) { return await page.locator('body').innerText().catch(() => ''); }
// Keep an exact city match (Cali is not Mexicali or a borough).
const CITY_LABEL = /^(ubicaci[oó]n|location|ciudad|city)$/i;
export function cityKey(value) {
  return ciudadClaveColombia(value);
}
function oneCity(text, city) {
  return cityKey(text) === city;
}
function cityFields(page) {
  return page.getByRole('textbox', { name: CITY_LABEL })
    .or(page.getByRole('combobox', { name: CITY_LABEL }))
    .or(page.getByLabel(CITY_LABEL).and(page.locator('input')))
    .filter({ visible: true });
}

async function verifiedMarketplaceCity(page, city, allowNoField = false) {
  if (!city) return false;
  const fields = cityFields(page);
  const count = await fields.count();
  if (count > 1 || (count !== 1 && !allowNoField)) return false;
  if (count === 1) {
    const field = fields.first();
    if (!await field.isEnabled() || await field.getAttribute('aria-expanded') === 'true') return false;
    if (!oneCity(await valueOf(field), city)) return false;
  }
  // Entering text alone is not enough. Facebook's listing preview must also
  // show that city as the listing's location, not in a suggestion or search filter.
  const visible = await bodyText(page);
  const preview = /(?:^|\n)\s*(?:vista previa(?: de la publicaci[oó]n)?|preview)\s*(?:\n|$)/i.exec(visible);
  if (!preview) return false;
  const body = visible.slice(preview.index + preview[0].length);
  // The location banner is above the details and user-written description.
  const lines = body.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 12);
  const details = lines.findIndex(line => /^(detalles|details)$/i.test(line));
  if (details >= 0) lines.length = details;
  const locations = [];
  for (let i = 0; i < lines.length; i++) {
    const here = lines[i].trim();
    const message = /^(?:publicad[oa]\b.+?\ben|listed\b.+?\bin)\s*(.*)$/i.exec(here);
    if (!message) continue;
    const value = (message[1].trim() || lines[i + 1]?.trim() || '').replace(/\.$/, '');
    if (value) locations.push(value);
  }
  return locations.length === 1 && oneCity(locations[0], city);
}


export async function ciudadVisibleDeFichaMarketplace(page) {
  try {
    const fields = cityFields(page);
    if (await fields.count() !== 1) return undefined;
    const value = String(await valueOf(fields.first()) || '').trim();
    const key = cityKey(value);
    return key && await verifiedMarketplaceCity(page, key) ? value : undefined;
  } catch {
    return undefined;
  }
}

// Select one explicit city from the real list; typing alone never passes verification.
async function selectMarketplaceCity(page, city, requested, alive, authorize = async()=>true) {
  if (await verifiedMarketplaceCity(page, city)) return true;
  if (!alive()) return false;
  const fields = cityFields(page);
  if (await fields.count() !== 1) return false;
  const field = fields.first();
  if (typeof requested !== 'string' || !await field.isEditable()) return false;
  if(!await authorize()||!alive())return false;
  await field.fill(requested.trim(), { timeout: 1500 });
  const options = page.getByRole('option').filter({ visible: true });
  await options.first().waitFor({ timeout: 2200 }).catch(() => {});
  const exact = [];
  for (let i = 0; i < await options.count(); i++) {
    const opt = options.nth(i);
    const label = await opt.innerText().catch(() => '');
    if (ciudadOpcionExacta(label, city)) exact.push(opt);
  }
  if (exact.length !== 1 || !alive()) return false;
  if(!await authorize()||!alive())return false;
  await exact[0].click({ timeout: 1800 });
  const until = Date.now() + 1800;
  do {
    if (!alive()) return false;
    if (await verifiedMarketplaceCity(page, city)) return true;
    await new Promise(resolve => setTimeout(resolve, 150));
  } while (Date.now() < until);
  return false;
}

async function actionButton(page, name) {
  const loc = page.getByRole('button', { name }).filter({ visible: true });
  await loc.first().waitFor({ timeout: 1500 }).catch(() => {});
  const n = await loc.count();
  if (n !== 1) return { count: n, enabled: false, loc: null };
  const enabled = await loc.first().isEnabled().catch(() => false) && await loc.first().getAttribute('aria-disabled') !== 'true';
  return { count: 1, enabled, loc: loc.first() };
}
async function buttonNames(page) {
  return (await page.getByRole('button').filter({ visible: true }).evaluateAll(els => els.map(e => (e.innerText || e.getAttribute('aria-label') || '').trim().split('\n')[0]).filter(Boolean)).catch(() => [])).slice(0, 25);
}

export async function publishMarketplaceDraft(page, expected, { accepts = isMarketplaceForm, alive = () => true, ledger, now = () => new Date().toISOString(), waitMs = 25_000, fixtureOrigin, owner, monitor, fence } = {}) {
  const etapaMonitor=async etapa=>{try{await monitor?.(etapa);}catch{}};
  const base = { ready: false, published: false };
  const out = (step, reason, extra = {}) => ({ ...base, step, reason, ...extra });
  if (!ledger || !expected || !Number.isSafeInteger(expected.productId) || !expected.aprobacion || !/^[\w.:-]{6,120}$/.test(String(expected.aprobacion))) {
    return out('aprobacion', 'Falta la aprobación de este anuncio. No pulsé nada.');
  }
  const key = expected.aprobacion + ':' + expected.productId;
  let previo;
  try { previo = ledger.get(key); }
  catch { return out('registro_no_disponible', 'No puedo comprobar publicaciones anteriores. No pulsé Publicar.'); }
  if (previo) {
    return { ...base, ready: false, step: 'ya_intentado', repetido: true, published: previo.estado === 'publicada' || previo.estado === 'en_revision',
      estado: previo.estado, url: previo.url, listingId: previo.listingId, evidencia: previo.evidencia,
      reason: 'Esta aprobación ya se usó (' + previo.estado + '). No volví a pulsar Publicar.' };
  }
  const saved = memory.get(page);
  if (!saved?.ready || saved.productId !== expected.productId || saved.title !== expected.title || saved.price !== expected.price) {
    return out('ficha', 'La ficha preparada en esta pestaña no coincide con la aprobada (o no está lista). No pulsé nada.');
  }
  if (!accepts(page.url()) || !alive()) return out('formulario', 'La página cambió o se pausó el control. No pulsé nada.');
  await etapaMonitor('revision');
  // Si el campo de título es visible debe seguir siendo el aprobado (en un paso posterior ya no se muestra).
  const titleNow = await textField(page, L.title);
  if (titleNow && await valueOf(titleNow) !== expected.title) return out('ficha', 'El título del formulario ya no es el aprobado. No pulsé nada.',{diagnosticoFicha:'titulo'});

  // Si la ficha recibió una evidencia completa, también se exige al reutilizarla
  // con una aprobación posterior; el contador solo no detecta un reemplazo.
  if (saved.resume) {
    if(Number.isSafeInteger(owner)&&owner!==saved.resume.owner)return out('ficha','La ficha corresponde a otro negocio. No pulsé nada.');
    if(!saved.resume.proof?.huella)return out('ficha','No pude comprobar la identidad de las fotos originales. No pulsé Siguiente ni Publicar.',{diagnosticoFicha:saved.resume.proof?.reason||'sin_evidencia'});
    const current=await firmaVerificada(page,saved.resume.draft,saved.photoCount,saved.resume.category,saved.resume.anteriores,saved.resume.proof.tipo,saved.resume.visuales,saved.resume.rastreo).catch(()=>null);
    if(!coincideFirma(current,saved.resume.proof)||!accepts(page.url())||!alive()){
      const d=falloFirma(current);return out('ficha','La ficha o sus fotos cambiaron después de verificarlas ('+d.detalle+'). No pulsé Siguiente ni Publicar.',{diagnosticoFicha:d.diagnosticoFicha});
    }
  }
  const confirmedPhotos = await verifyMarketplacePhotos(page, saved.photoCount, () => accepts(page.url()) && alive(), { waitMs: 1800 });
  if (!confirmedPhotos.ready) return out(confirmedPhotos.step, confirmedPhotos.reason + ' No pulsé Siguiente ni Publicar.');

  const expectedCity = cityKey(expected.city);
  const failCity = () => out('ubicacion', 'No pude comprobar que la ciudad seleccionada coincida exactamente con la del plan aprobado. No publiqué.');
  const sigue = () => accepts(page.url()) && alive();
  const permit=async step=>alive()&&(!fence||await fence(step))&&alive();
  if (!expectedCity || !await selectMarketplaceCity(page, expectedCity, expected.city, sigue, ()=>permit('ubicacion')).catch(() => false)) return failCity();
  await etapaMonitor('ubicacion');
  if(saved.resume){
    const current=await firmaVerificada(page,saved.resume.draft,saved.photoCount,saved.resume.category,saved.resume.anteriores,saved.resume.proof.tipo,saved.resume.visuales,saved.resume.rastreo).catch(()=>null);
    if(!coincideFirma(current,saved.resume.proof)||!sigue()){
      const d=falloFirma(current);return out('ficha','La ficha o sus fotos cambiaron al confirmar ubicación ('+d.detalle+'). No pulsé Siguiente ni Publicar.',{diagnosticoFicha:d.diagnosticoFicha});
    }
  }

  let clickedPublish = false;
  let after = '';
  let baseline = '';
  let intentoAt = '', toastFresco = false, baselinePropio=null;
  const tokenToast = '__ventasproToaster_' + randomUUID().replace(/-/g,'');
  for (let paso = 0; paso < 4 && !clickedPublish; paso++) {
    if (!sigue()) return out('siguiente', 'Se pausó el control antes de publicar. No pulsé Publicar.');
    const pub = await actionButton(page, /^(publicar|publish)$/i);
    if (pub.count === 1) {
      if (!pub.enabled) return out('publicar', 'El botón Publicar está deshabilitado: Facebook pide completar algo. No lo pulsé.', { botones: await buttonNames(page) });
      // Cuando Siguiente oculta el campo, la vista previa aún tiene que confirmar la ciudad.
      if (!await verifiedMarketplaceCity(page, expectedCity, paso > 0).catch(() => false) || !sigue()) return failCity();
      await etapaMonitor('publicar');
      await etapaMonitor(null);
      // Anotar ANTES de pulsar: si algo falla después, jamás se repite.
      baseline = await bodyText(page);
      if(Number.isSafeInteger(owner)&&owner>0)baselinePropio=await baselineReciboPropio(page,expected,fixtureOrigin,now,sigue,()=>permit('baseline'));
      // The dedicated seller search cannot authorize a changed form.
      if(!sigue()||!await verifiedMarketplaceCity(page,expectedCity,paso>0).catch(()=>false))return failCity();
      intentoAt = now();
      if (!exactToastIn(baseline)) await iniciarObservacionToast(page,tokenToast);
      try { ledger.set(key, { estado: 'intentando', at: intentoAt, intentoAt, productId:expected.productId, title:expected.title, price:expected.price, city:expected.city, owner, requiereIdentidadPropia:Number.isSafeInteger(owner)&&owner>0, ...(baselinePropio?{baselinePropio}:{}) }); }
      catch { await cerrarObservacionToast(page,tokenToast); return out('registro_no_disponible', 'No pude guardar el intento para evitar duplicados. No pulsé Publicar.'); }
      if (!sigue()) { saved.resume?.rastreo?.cerrar(); await cerrarObservacionToast(page,tokenToast); return out('formulario','El control cambió antes del clic. No pulsé Publicar.'); }
      if(!await permit('publicar')||!sigue()){saved.resume?.rastreo?.cerrar();await cerrarObservacionToast(page,tokenToast);return out('fence','No confirmé la concesión final; no pulsé Publicar. Intento reservado para revisión.');}
      await pub.loc.click({ timeout: 4000 }).catch(() => {});
      clickedPublish = true;
      // Desde la reserva y el único clic no se vuelve a verificar/cargar
      // adjuntos. Liberar cuerpos incluso si Meta no cambia de documento.
      saved.resume?.rastreo?.cerrar();
      break;
    }
    if (pub.count > 1) return out('publicar', 'Hay más de un botón Publicar visible. No pulsé ninguno.');
    const next = await actionButton(page, /^(siguiente|next)$/i);
    if (next.count !== 1) return out('siguiente', 'No encontré un único botón Siguiente ni Publicar. No pulsé nada más.', { botones: await buttonNames(page) });
    if (!next.enabled) return out('siguiente', 'Siguiente está deshabilitado: falta completar algo en la ficha. No lo pulsé.', { botones: await buttonNames(page) });
    if (!await verifiedMarketplaceCity(page, expectedCity, paso > 0).catch(() => false) || !sigue()) return failCity();
    await etapaMonitor(null);
    if(!await permit('siguiente')||!sigue())return out('fence','Concesión vencida antes de Siguiente. No publiqué.');
    await next.loc.click({ timeout: 4000 });
    await new Promise(r => setTimeout(r, 1500));
  }
  if (!clickedPublish) return out('publicar', 'Después de Siguiente no apareció el botón Publicar. No publiqué.', { botones: await buttonNames(page) });

  // A partir de aquí ya se pulsó Publicar: solo se observa. Nunca se vuelve a pulsar.
  const deadline = Date.now() + waitMs;
  let estado = 'incierto', evidencia = '', errorVisto = '', consultaBusquedaHecha=false;
  const guardarResultado = (value) => {
    // La reserva ya quedó guardada antes del clic; si falla esta actualización, no se pierde.
    try { ledger.set(key, { intentoAt, productId:expected.productId, title:expected.title, price:expected.price, city:expected.city, owner, requiereIdentidadPropia:Number.isSafeInteger(owner)&&owner>0, toastFresco, ...(baselinePropio?{baselinePropio}:{}), ...value }); } catch {}
  };
  while (Date.now() < deadline) {
    if(fence&&!alive())break;
    await new Promise(r => setTimeout(r, 150));
    let pathname = '';
    const address = page.url();
    try { const u = new URL(address); if ((u.origin === 'https://www.facebook.com' || u.origin === fixtureOrigin)) pathname = u.pathname; } catch {}
    after = await bodyText(page);
    if(pathname && !exactToastIn(baseline) && !toastFresco && await observarToast(page,tokenToast,after)) {
      toastFresco = true; guardarResultado({ estado:'intentando',at:now() });
    }
    const identity = marketplaceItemIdentity(address, fixtureOrigin);
    const detail = identity ? await inspectMarketplaceListingDetail(page, expected.title) : null;
    const isListing = Boolean(identity && detail);
    const sellerList = SELLER_LIST_URL.test(pathname);
    const card = sellerList ? await anuncioEnListado(page, expected.title, fixtureOrigin) : null;
    const errNow = PUBLISH_ERROR.exec(after);
    if(sellerList&&baselinePropio&&!errNow&&(!consultaBusquedaHecha||baselinePropio.metodo!=='busqueda_propietario')){
      consultaBusquedaHecha=true;
      const nuevo=await nuevoReciboPropio(page,expected,{baselinePropio,intentoAt},fixtureOrigin,now(),alive,()=>permit('recibo'));
      if(nuevo){guardarResultado({estado:'en_revision',...nuevo,at:now()});await cerrarObservacionToast(page,tokenToast);return {ready:true,published:true,estado:'en_revision',...nuevo,step:'en_revision'};}
    }

    if(sellerList&&Number.isSafeInteger(owner)&&owner>0)continue;
    if (sellerList && toastFresco && !errNow && await tarjetaRevisionSinEnlace(page,expected,intentoAt,now(),{toastFresco:true})) {
      const evidencia = 'Anuncio publicado · tarjeta exacta con revisión y fecha de hoy';
      guardarResultado({estado:'en_revision',evidencia,at:now()});
      await cerrarObservacionToast(page,tokenToast);
      return {ready:true,published:true,estado:'en_revision',evidencia,step:'en_revision'};
    }
    if (!sellerList && errNow && !PUBLISH_ERROR.test(baseline)) errorVisto = errNow[0];

    // Pending review wins over any provisional "published" label. On a seller list,
    // require that the review notice actually belong to this card.
    const pending = sellerList
      ? (card?.text ? NEW_REVIEW.exec(card.text) || PUBLISH_PENDING.exec(card.text) : null)
      : detail ? NEW_REVIEW.exec(detail) || PUBLISH_PENDING.exec(detail) : NEW_REVIEW.exec(after) || PUBLISH_PENDING.exec(after);
    if (pending && (sellerList || isListing || !PUBLISH_PENDING.test(baseline))) {
      estado = 'en_revision'; evidencia = pending[0];
      const item = card?.item || (isListing ? identity : null);
      if (item) {
        guardarResultado({ estado, ...item, evidencia, at: now() });
        await cerrarObservacionToast(page,tokenToast);
        return { ready: true, published: true, estado, ...item, evidencia, step: 'en_revision' };
      }
      estado = 'incierto';
      continue;
    }
    // The seller list, a title match, or an unrelated "published" message isn't
    // enough. Wait for an individual item with evidence that it was published.
    const checked = isListing && (PUBLISH_OK.exec(detail)?.[0] || ITEM_PUBLISHED_TIME.exec(detail)?.[0]?.trim());
    if (checked) {
      estado = 'publicada'; evidencia = checked;
      guardarResultado({ estado, ...identity, evidencia, at: now() });
      await cerrarObservacionToast(page,tokenToast);
      return { ready: true, published: true, estado, ...identity, evidencia, step: 'publicado' };
    }
  }
  if (estado === 'incierto' && errorVisto) { estado = 'error'; evidencia = errorVisto; }
  const url = '';
  guardarResultado({ estado, url, evidencia, at: now() });
  await cerrarObservacionToast(page,tokenToast);
  if (estado === 'error') return { ready: false, published: false, estado, url, evidencia, step: 'error_facebook', reason: 'Facebook mostró un error al publicar («' + evidencia + '»). No reintenté para evitar duplicados.' };
  return { ready: false, published: false, estado: 'incierto', url, step: 'incierto',
    reason: 'Pulsé Publicar una vez, pero no vi la confirmación de Facebook en 25 s. No reintenté para evitar un duplicado: revisa Mis anuncios o el monitor.' };
}

export { MARKETPLACE };

