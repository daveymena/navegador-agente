import { createHash } from 'node:crypto';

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
async function writeField(page, label, value, equal = (a,b) => a === b) {
  const el = await textField(page, label);
  if (!el || !await el.isEditable()) return false;
  const before = await valueOf(el);
  if (equal(before, value)) return true;
  if (normalize(before)) return false;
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
async function pickOption(page, wanted, alive, exactOnly = false) {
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

async function selectExact(page, path, info = {}, alive = () => true, exactOnly = false) {
  const combo = await findCategory(page);
  if (!combo) return false;
  const current = async () => selectedCategory(await findCategory(page));
  const final = normalize(path.at(-1));
  const selected = await selectedCategory(combo);
  if (selected === null && await combo.getAttribute('aria-expanded') !== 'true') return false;
  if (selected === final) return true;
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
    await combo.selectOption({ value: matches[0] }, { timeout: TIME });
  } else {
    if (!alive()) return false;
    if (await combo.getAttribute('aria-expanded') !== 'true') await combo.click({ timeout: TIME });
    if (await combo.getAttribute('aria-expanded') === 'false') await combo.press('ArrowDown', { timeout: TIME });
    for (const name of path) {
      const box = await unique(page.getByRole('listbox'));
      const option = box ? await unique(box.getByRole('option', { name, exact: true })) : null;
      if (!alive()) return false;
      if (option && await option.isEnabled()) {
        await option.click({ timeout: TIME });
        (info.visited ||= []).push(name);
        continue;
      }
      // Facebook también muestra categorías como botones que aparecen con demora.
      const picked = await pickOption(page, name, alive, exactOnly);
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
  return verifyWait(current, actual => actual === expectedFinal);
}

const L = {
  title: /^(título|titulo|title)$/i,
  price: /^(precio|price)$/i,
  description: /^(descripción|descripcion|description)$/i,
};

// Estado no admite equivalencias: "Usado - Como nuevo" nunca vale por "Nuevo".
async function selectCondition(page, condition, info, readOnly = false) {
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
    await combo.selectOption({ label: matches[0] }, { timeout: TIME });
  } else {
    await combo.click({ timeout: TIME });
    if (await combo.getAttribute('aria-expanded') === 'false') await combo.press('ArrowDown', { timeout: TIME });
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
    await option.click({ timeout: TIME });
  }
  // Re-read a fresh control after React updates. Don't click again if verification fails.
  const ok = await verifyWait(async () => (await inspect()).kind, kind => kind === 'match');
  if (!ok) info.issue = 'verification';
  return ok;
}

const PHOTO_UPLOAD_ERROR = /(?:lo sentimos[^.\n]{0,80}(?:error|intentarlo)|no (?:pudimos|se pudo) (?:subir|cargar|procesar|adjuntar).{0,45}(?:foto|imagen)|error al (?:subir|cargar|procesar).{0,45}(?:foto|imagen)|(?:could not|couldn.t|unable to) (?:upload|process).{0,45}(?:photo|image))/i;

function renderedPhotoCount(visible) {
    const numbers = [...visible.matchAll(/(?:se han )?adjuntado\s+(\d+)\s+foto(?:s)?\b|(\d+)\s+photos? (?:attached|added)\b|\b(?:fotos|photos)\s*[·•:]\s*(\d+)\s*\/\s*10\b|(?:^|\n)\s*(\d+)\s*\/\s*10\s*(?:\n|$)/gim)]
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
  draft.description, draft.category, draft.condition, draft.photosSource, draft.categoryFallbacks ?? []]);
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

async function fotosVisibles(page) {
  // El contador por sí solo no distingue reemplazar una foto por otra.
  return page.evaluate(() => {
    const visibles = [...document.querySelectorAll('img[src],img[srcset],[style*="background-image"]')];
    const urls = visibles.flatMap(el => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width < 24 || r.height < 24 || !el.getClientRects().length || style.visibility !== 'visible') return [];
      const source = el instanceof HTMLImageElement
        ? (el.complete && el.naturalWidth ? el.currentSrc || el.src : '')
        : style.backgroundImage;
      return source && source !== 'none' ? [source] : [];
    });
    return { epoch: performance.timeOrigin, urls: [...new Set(urls)] };
  });
}
async function fotoYDocumento(page, expected, anteriores) {
  const gallery = await fotosVisibles(page);
  if (!anteriores || !gallery.epoch || anteriores.epoch !== gallery.epoch || gallery.urls.length > 150) return null;
  // Deben aparecer recursos nuevos tras la carga: avatares u otras imágenes
  // que ya estaban dibujadas no prueban la identidad de los adjuntos.
  const nuevas = gallery.urls.filter(url => !anteriores.urls.includes(url));
  if (nuevas.length < expected) return null;
  return { epoch: gallery.epoch, urls: nuevas, count: expected, proof: createHash('sha256').update(JSON.stringify({ epoch: gallery.epoch, nuevas })).digest('hex') };
}

async function firmaVerificada(page, draft, count, category, anteriores) {
  const title = await textField(page, L.title);
  const price = await textField(page, L.price);
  const description = await textField(page, L.description);
  const currentCategory = await selectedCategory(await findCategory(page));
  if (!(title && price && description) || currentCategory !== category || !await selectCondition(page, draft.condition, {}, true)
    || await valueOf(title) !== draft.title || (await valueOf(price)).replace(/[^0-9]/g, '') !== String(draft.price)
    || await valueOf(description) !== draft.description) return null;
  const body = await page.locator('body').innerText({ timeout: TIME });
  const actual = renderedPhotoCount(body);
  if (PHOTO_UPLOAD_ERROR.test(body) || actual === null || actual < 1 || (count !== null && actual !== count)) return null;
  return fotoYDocumento(page, actual, anteriores);
}

// El contador solo no autoriza cambios. Un recorte exige que cada recurso
// visible corresponda a un adjunto conocido, en el mismo documento y orden.
function esRecorteVerificado(original, actual) {
  if (!actual || !original || actual.epoch !== original.epoch ||
    actual.count >= original.count || actual.urls.length !== actual.count ||
    original.urls.length !== original.count) return false;
  let cursor = 0;
  return actual.urls.every(url => {
    const index = original.urls.indexOf(url, cursor);
    if (index < 0) return false;
    cursor = index + 1;
    return true;
  });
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
  accepts = isMarketplaceForm, alive = () => true, owner, conservarFotosAbiertas = false,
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
  if (!saved.ready || saved.photoCount !== count || !saved.resume.proof) return { state: 'blocked' };
  const current = await firmaVerificada(page, draft, conservarFotosAbiertas ? null : count, saved.resume.category, saved.resume.anteriores).catch(() => null);
  const original = saved.resume.proof;
  if (!current || !(current.proof === original.proof && current.count === count ||
    conservarFotosAbiertas && esRecorteVerificado(original, current)) || !revisaRuta()) return { state: 'blocked' };
  return { state: 'ready', files: current.count, categoria: saved.resume.category,
    ...(conservarFotosAbiertas ? { continuidad: current.proof } : {}) };
}

/** Same native tab/tenant only; no navigation, uploads, save or publish.
 * Replaces the fingerprint only after the live inputs and entire gallery agree.
 */
export async function editMarketplaceDraft(page, draft, count, changes, {
  accepts = isMarketplaceForm, alive = () => true, owner,
} = {}) {
  const blocked = { state: 'blocked', published: false };
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return blocked;
  if (Object.keys(changes).some(k => k !== 'price' && k !== 'description')) {
    return { state: 'unsupported_edit', published: false };
  }
  const next = { ...draft, ...changes };
  if (!validResumeDraft(next)) return blocked;
  const stillHere = () => page && !page.isClosed() && accepts(page.url()) && alive();
  const prior = await inspectMarketplaceDraft(page, draft, count, { accepts, alive, owner }).catch(() => null);
  const saved = page && memory.get(page);
  if (prior?.state !== 'ready' || !saved?.resume?.proof || !stillHere()) return blocked;
  const unchanged = next.price === draft.price && next.description === draft.description;
  if (!unchanged) {
    const price = await textField(page, L.price);
    const description = await textField(page, L.description);
    if (!price || !description || !stillHere()) return blocked;
    // If React or Facebook interrupts a write, the old receipt stays unusable.
    const replace = async (loc, before, after, equal = (a,b) => a === b) => {
      if (!stillHere() || !await loc.isEditable() || !equal(await valueOf(loc), before)) return false;
      await loc.fill(after, { timeout: TIME });
      return verifyWait(() => valueOf(loc), current => equal(current, after));
    };
    saved.ready = false;
    try {
      if (next.price !== draft.price &&
          (!stillHere() || !await replace(price, String(draft.price), String(next.price), (a,b) => a.replace(/[^0-9]/g, '') === b))) return blocked;
      if (next.description !== draft.description &&
          (!stillHere() || !await replace(description, draft.description, next.description))) return blocked;
      const current = await firmaVerificada(page, next, count, saved.resume.category, saved.resume.anteriores);
      if (!current || current.proof !== saved.resume.proof.proof || !stillHere()) return blocked;
      const identity = JSON.parse(saved.identity);
      identity[2] = next.price;
      identity[3] = next.description;
      saved.identity = JSON.stringify(identity);
      saved.price = next.price;
      saved.resume = { ...saved.resume, draft: next, key: resumeData(next, owner), proof: current };
      saved.ready = true;
    } catch { return blocked; }
  }
  return { state: 'ready', changed: !unchanged, published: false, files: count, price: next.price, description: next.description, categoria: saved.resume.category };
}

async function guardarContinuidad(page, saved, draft, catInfo) {
  if (!saved.resume) return;
  saved.resume.category = normalize(catInfo.chosen || draft.category.at(-1));
  saved.resume.proof = await firmaVerificada(page, draft, saved.photoCount, saved.resume.category, saved.resume.anteriores).catch(() => null);
}

// Si el campo de fotos no es un único <input type=file> accesible, se abre el selector con el botón «Añadir fotos».
async function uploadViaChooser(page, files, saved, routeStillValid, catInfo, draft) {
  const step = 'fotos';
  const fail = reason => failure(step, reason);
  const button = await unique(page.getByRole('button', { name: /^(añadir fotos|agregar fotos|add photos)/i }));
  if (!button) return fail('No encontré el botón «Añadir fotos» ni un único campo de fotos.');
  saved.photoAttempt = true;
  const [fc] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: TIME * 2 }),
    button.click({ timeout: TIME }),
  ]);
  if (!routeStillValid() || await fc.element().ownerFrame() !== page.mainFrame()) return fail('El formulario cambió antes de seleccionar las fotos.');
  if (await fc.element().evaluate(el => (el.files?.length ?? 0) > 0)) return fail('El selector de fotos ya tiene archivos. No los reemplacé.');
  if (!fc.isMultiple() && files.length !== 1) return fail('El selector no acepta todas las fotos juntas.');
  await fc.setFiles(files.map(({ name, mimeType, buffer }) => ({ name, mimeType, buffer })), { timeout: TIME * 3 });
  if (!routeStillValid()) return fail('La página cambió o se pausó el control.');
  const result = await verifyMarketplacePhotos(page, files.length, routeStillValid);
  if (!result.ready) return result;
  saved.ready = true;
  saved.photoCount = files.length;
  await guardarContinuidad(page, saved, draft, catInfo);
  return { ready: true, published: false, step: 'revision', files: files.length, url: page.url(), ...(catInfo.chosen ? { categoria: catInfo.chosen } : {}), ...(catInfo.fuzzy ? { categoriaAjustada: catInfo.fuzzy } : {}) };
}

// Prepara solo un formulario abierto. No existe una operación de envío en este controlador.
export async function prepareMarketplaceDraft(page, draft, files, { accepts = isMarketplaceForm, alive = () => true, owner, resumeOnly = false } = {}) {
  const routeStillValid = () => accepts(page.url()) && alive();
  if (!routeStillValid()) return failure('formulario', 'Abre el formulario de Marketplace en esta sesión y deja el control a Atlas.');
  if (!draft || !Number.isSafeInteger(draft.productId) || draft.productId < 1
    || !draft.title || !Number.isSafeInteger(draft.price) || draft.price < 1 || !draft.description
    || !Array.isArray(draft.category) || !draft.category.length || !draft.condition
    || !Array.isArray(files) || !files.length) return failure('datos', 'Faltan datos o fotos de la ficha.');
  const identity = JSON.stringify([draft.productId, draft.title, draft.price, draft.description, draft.category, draft.condition, files.map(f => f.hash), owner ?? null, draft.photosSource ?? null, draft.categoryFallbacks ?? []]);
  let saved = memory.get(page);
  if (resumeOnly) {
    const state = await inspectMarketplaceDraft(page, draft, files.length, { accepts, alive, owner });
    if (state.state !== 'partial') return failure('reanudar_formulario', 'La ficha parcial cambió o ya no está verificable. No abrí otra ni cargué fotos.');
  }
  if (saved?.identity !== identity && saved) return failure('formulario', 'Ya hay otra ficha en esta pestaña. Abre un formulario nuevo para no sobrescribirla.');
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
  let step = 'titulo';
  try {
    const catInfo = {}, conditionInfo = {};
    const operations = [
      ['titulo', () => writeField(page, L.title, draft.title)],
      ['precio', () => writeField(page, L.price, String(draft.price), (a,b) => a.replace(/[^0-9]/g, '') === b)],
      ['categoria', async () => {
        if (await selectExact(page, draft.category, catInfo, routeStillValid, !!draft.categoryFallbacks?.length)) return true;
        if (!routeStillValid() || !catInfo.available) return false;
        const observed = new Set(catInfo.available.map(normalize));
        const alternate = draft.categoryFallbacks?.find(name => observed.has(normalize(name)));
        if (!alternate || !await selectExact(page, [alternate], {}, routeStillValid, true)) return false;
        catInfo.chosen = normalize(alternate);
        catInfo.fuzzy = { pedido: draft.category.join(' > '), elegido: alternate };
        return true;
      }],
      ['estado', () => selectCondition(page, draft.condition, conditionInfo)],
      ['descripcion', async () => {
        if (!await textField(page, L.description)) {
          // Facebook agrupa la descripción bajo «Más detalles»: solo se expande, no se envía nada.
          const more = await unique(page.getByRole('button', { name: /^(más detalles|mas detalles|more details)/i }));
          if (more) { await more.click({ timeout: TIME }); await new Promise(r => setTimeout(r, 500)); }
        }
        return writeField(page, L.description, draft.description);
      }],
    ];
    for (const [key, operation] of operations) {
      step = key;
      if (!routeStillValid()) return failure(step, 'La página cambió o se pausó el control.');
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
    if (!routeStillValid()) return failure(step, 'La página cambió o se pausó el control.');
    const finish = async () => {
      const confirmed = await verifyMarketplacePhotos(page, files.length, routeStillValid);
      if (!confirmed.ready) return confirmed;
      saved.ready = true;
      saved.photoCount = files.length;
      await guardarContinuidad(page, saved, draft, catInfo);
      return { ready: true, published: false, step: 'revision', files: files.length, url: page.url(), ...(catInfo.chosen ? { categoria: catInfo.chosen } : {}), ...(catInfo.fuzzy ? { categoriaAjustada: catInfo.fuzzy } : {}) };
    };
    if (saved.photoAttempt) return await finish();
    const currentText = await page.locator('body').innerText({ timeout: TIME });
    if (PHOTO_UPLOAD_ERROR.test(currentText) || (renderedPhotoCount(currentText) ?? 0) > 0) {
      return failure(step, 'El formulario ya tiene fotos o un error pendiente. No añadí ni reemplacé archivos.');
    }
    if (saved.resume) saved.resume.anteriores = await fotosVisibles(page).catch(() => null);
    const photos = page.locator('input[type=file]:visible:enabled');
    const nInputs = await photos.count();
    if (nInputs !== 1) return await uploadViaChooser(page, files, saved, routeStillValid, catInfo, draft);
    const reported = () => photos.evaluate(e => [...(e.files || [])].map(f => [f.name,f.size]));
    const expected = files.map(f => [f.name,f.buffer.length]);
    const matches = values => JSON.stringify(values) === JSON.stringify(expected);
    const current = await reported();
    if (!matches(current)) {
      if (current.length || saved.photoAttempt) return failure(step, 'Ya había fotos o un intento pendiente. Revísalas en pantalla para no duplicarlas.');
      if (await photos.getAttribute('multiple') === null && files.length !== 1) return failure(step, 'El control no acepta todas las fotos juntas.');
      saved.photoAttempt = true;
      await photos.setInputFiles(files.map(({name,mimeType,buffer})=>({name,mimeType,buffer})), { timeout: TIME });
      if (!await verifyWait(reported, matches)) return failure(step, 'No se pudo comprobar el archivo seleccionado. No repetí la subida.');
    }
    return await finish();
  } catch {
    return failure(step, 'El formulario cambió o venció la espera. No se hizo ningún envío.');
  }
}

// Abre el formulario de Marketplace en la pestaña de Atlas (nunca se le pide al dueño que lo abra).
// Solo navega; no escribe ni pulsa nada. Si Facebook pide sesión o verificación, se detiene.
export async function openMarketplaceForm(page, { target = MARKETPLACE, accepts = isMarketplaceForm, alive = () => true, timeout = 20_000 } = {}) {
  if (accepts(page.url())) return { ok: true, navigated: false };
  if (!alive()) return { ok: false, ...failure('formulario', 'Se pausó el control antes de abrir el formulario.') };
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

async function bodyText(page) { return await page.locator('body').innerText().catch(() => ''); }
// Keep an exact city match (Cali is not Mexicali or a borough).
const CITY_LABEL = /^(ubicaci[oó]n|location|ciudad|city)$/i;
export function cityKey(value) {
  if (typeof value !== 'string') return null;
  const key = normalize(value);
  return key && key.length <= 100 && /^[a-z0-9][a-z0-9 .,'-]*$/.test(key) ? key : null;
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

// Select one explicit city from the real list; typing alone never passes verification.
async function selectMarketplaceCity(page, city, requested, alive) {
  if (await verifiedMarketplaceCity(page, city)) return true;
  if (!alive()) return false;
  const fields = cityFields(page);
  if (await fields.count() !== 1) return false;
  const field = fields.first();
  if (typeof requested !== 'string' || !await field.isEditable()) return false;
  await field.fill(requested.trim(), { timeout: 1500 });
  const options = page.getByRole('option').filter({ visible: true });
  await options.first().waitFor({ timeout: 2200 }).catch(() => {});
  const exact = [];
  for (let i = 0; i < await options.count(); i++) {
    const opt = options.nth(i);
    const label = ((await opt.innerText().catch(() => '')).trim().split(/\r?\n/)[0] || '').trim();
    if (oneCity(label, city)) exact.push(opt);
  }
  if (exact.length !== 1 || !alive()) return false;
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

export async function publishMarketplaceDraft(page, expected, { accepts = isMarketplaceForm, alive = () => true, ledger, now = () => new Date().toISOString(), waitMs = 25_000, fixtureOrigin, owner } = {}) {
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
  // Si el campo de título es visible debe seguir siendo el aprobado (en un paso posterior ya no se muestra).
  const titleNow = await textField(page, L.title);
  if (titleNow && await valueOf(titleNow) !== expected.title) return out('ficha', 'El título del formulario ya no es el aprobado. No pulsé nada.');

  // Si la ficha recibió una evidencia completa, también se exige al reutilizarla
  // con una aprobación posterior; el contador solo no detecta un reemplazo.
  let photoCount = saved.photoCount;
  if (expected.continuidad !== undefined && (!saved.resume?.proof || saved.resume.owner !== owner)) return out('ficha', 'No pude comprobar el borrador abierto. No pulsé nada.');
  if (saved.resume?.proof) {
    const original = saved.resume.proof;
    const signedSnapshot = typeof expected.continuidad === 'string' && /^[0-9a-f]{64}$/.test(expected.continuidad);
    const current = await firmaVerificada(page, saved.resume.draft, signedSnapshot ? null : saved.photoCount, saved.resume.category, saved.resume.anteriores).catch(() => null);
    if (!current || (expected.continuidad !== undefined && (!signedSnapshot || current.proof !== expected.continuidad)) ||
        !(current.proof === original.proof && current.count === saved.photoCount ||
          signedSnapshot && esRecorteVerificado(original, current)) || !accepts(page.url()) || !alive()) return out('ficha',
      'La ficha o sus fotos cambiaron después de verificarlas. No pulsé Siguiente ni Publicar.');
    photoCount = current.count;
  }
  const confirmedPhotos = await verifyMarketplacePhotos(page, photoCount, () => accepts(page.url()) && alive(), { waitMs: 1800 });
  if (!confirmedPhotos.ready) return out(confirmedPhotos.step, confirmedPhotos.reason + ' No pulsé Siguiente ni Publicar.');

  const expectedCity = cityKey(expected.city);
  const failCity = () => out('ubicacion', 'No pude comprobar que la ciudad seleccionada coincida exactamente con la del plan aprobado. No publiqué.');
  const sigue = () => accepts(page.url()) && alive();
  if (!expectedCity || !await selectMarketplaceCity(page, expectedCity, expected.city, sigue).catch(() => false)) return failCity();

  let clickedPublish = false;
  let after = '';
  let baseline = '';
  for (let paso = 0; paso < 4 && !clickedPublish; paso++) {
    if (!sigue()) return out('siguiente', 'Se pausó el control antes de publicar. No pulsé Publicar.');
    const pub = await actionButton(page, /^(publicar|publish)$/i);
    if (pub.count === 1) {
      if (!pub.enabled) return out('publicar', 'El botón Publicar está deshabilitado: Facebook pide completar algo. No lo pulsé.', { botones: await buttonNames(page) });
      // Cuando Siguiente oculta el campo, la vista previa aún tiene que confirmar la ciudad.
      if (!await verifiedMarketplaceCity(page, expectedCity, paso > 0).catch(() => false) || !sigue()) return failCity();
      // Anotar ANTES de pulsar: si algo falla después, jamás se repite.
      baseline = await bodyText(page);
      try { ledger.set(key, { estado: 'intentando', at: now() }); }
      catch { return out('registro_no_disponible', 'No pude guardar el intento para evitar duplicados. No pulsé Publicar.'); }
      await pub.loc.click({ timeout: 4000 }).catch(() => {});
      clickedPublish = true;
      break;
    }
    if (pub.count > 1) return out('publicar', 'Hay más de un botón Publicar visible. No pulsé ninguno.');
    const next = await actionButton(page, /^(siguiente|next)$/i);
    if (next.count !== 1) return out('siguiente', 'No encontré un único botón Siguiente ni Publicar. No pulsé nada más.', { botones: await buttonNames(page) });
    if (!next.enabled) return out('siguiente', 'Siguiente está deshabilitado: falta completar algo en la ficha. No lo pulsé.', { botones: await buttonNames(page) });
    if (!await verifiedMarketplaceCity(page, expectedCity, paso > 0).catch(() => false) || !sigue()) return failCity();
    await next.loc.click({ timeout: 4000 });
    await new Promise(r => setTimeout(r, 1500));
  }
  if (!clickedPublish) return out('publicar', 'Después de Siguiente no apareció el botón Publicar. No publiqué.', { botones: await buttonNames(page) });

  // A partir de aquí ya se pulsó Publicar: solo se observa. Nunca se vuelve a pulsar.
  const deadline = Date.now() + waitMs;
  let estado = 'incierto', evidencia = '', errorVisto = '';
  const guardarResultado = (value) => {
    // La reserva ya quedó guardada antes del clic; si falla esta actualización, no se pierde.
    try { ledger.set(key, value); } catch {}
  };
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 700));
    let pathname = '';
    const address = page.url();
    try { const u = new URL(address); if ((u.origin === 'https://www.facebook.com' || u.origin === fixtureOrigin)) pathname = u.pathname; } catch {}
    after = await bodyText(page);
    const identity = marketplaceItemIdentity(address, fixtureOrigin);
    const detail = identity ? await inspectMarketplaceListingDetail(page, expected.title) : null;
    const isListing = Boolean(identity && detail);
    const sellerList = SELLER_LIST_URL.test(pathname);
    const card = sellerList ? await anuncioEnListado(page, expected.title, fixtureOrigin) : null;
    const errNow = PUBLISH_ERROR.exec(after);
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
      return { ready: true, published: true, estado, ...identity, evidencia, step: 'publicado' };
    }
  }
  if (estado === 'incierto' && errorVisto) { estado = 'error'; evidencia = errorVisto; }
  const url = '';
  guardarResultado({ estado, url, evidencia, at: now() });
  if (estado === 'error') return { ready: false, published: false, estado, url, evidencia, step: 'error_facebook', reason: 'Facebook mostró un error al publicar («' + evidencia + '»). No reintenté para evitar duplicados.' };
  return { ready: false, published: false, estado: 'incierto', url, step: 'incierto',
    reason: 'Pulsé Publicar una vez, pero no vi la confirmación de Facebook en 25 s. No reintenté para evitar un duplicado: revisa Mis anuncios o el monitor.' };
}

export { MARKETPLACE };

