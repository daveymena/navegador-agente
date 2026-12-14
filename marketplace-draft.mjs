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
async function pickOption(page, name, wanted) {
  const { loc, items } = await visibleOptions(page);
  const names = [...new Set(items.map(i => i.name))];
  const hit = resolveOption(wanted, names);
  if (!hit) return { ok: false, available: names.slice(0, 40) };
  const matches = items.filter(i => i.name === hit.name);
  const chosen = matches.length === 1 ? matches[0] : null;
  if (!chosen) return { ok: false, available: names.slice(0, 40) };
  await loc.nth(chosen.index).click({ timeout: TIME });
  return { ok: true, chosen: hit.name, fuzzy: hit.fuzzy };
}

async function selectExact(page, label, path, info = {}) {
  let combo = await unique(page.getByRole('combobox', { name: label }));
  if (!combo) return false;
  const current = async () => normalize(await combo.evaluate(el => {
    if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.label ?? '';
    return ('value' in el && el.value) || el.textContent || '';
  }));
  const final = normalize(path.at(-1));
  const selected = await current();
  if (selected === final) return true;
  // Reintento tras un ajuste: la categoría ya elegida es la única opción equivalente a la pedida.
  if (selected && !/^(category|condition|categoria|estado|selecciona.*|select.*|elige.*)$/.test(selected) && resolveOption(path.at(-1), [selected])?.fuzzy) { info.chosen = selected; return true; }
  if (selected && !/^(category|condition|categoria|estado|selecciona.*|select.*|elige.*)$/.test(selected)) return false;
  if (await combo.evaluate(el => el instanceof HTMLSelectElement)) {
    if (path.length !== 1) return false;
    const matches = await combo.locator('option').evaluateAll((options, expected) =>
      options.filter(o => !o.disabled && o.label.trim() === expected).map(o => o.value), path[0]);
    if (matches.length !== 1) return false;
    await combo.selectOption({ value: matches[0] }, { timeout: TIME });
  } else {
    await combo.click({ timeout: TIME });
    if (await combo.getAttribute('aria-expanded') === 'false') await combo.press('ArrowDown', { timeout: TIME });
    for (const name of path) {
      const box = await unique(page.getByRole('listbox'));
      const option = box ? await unique(box.getByRole('option', { name, exact: true })) : null;
      if (option && await option.isEnabled()) { await option.click({ timeout: TIME }); continue; }
      // Facebook: categorías como botones de un menú desplegable.
      await new Promise(r => setTimeout(r, 300));
      const picked = await pickOption(page, name, name);
      if (!picked.ok) { info.available = picked.available; return false; }
      if (picked.fuzzy) info.fuzzy = { pedido: name, elegido: picked.chosen };
      info.chosen = picked.chosen;
      await new Promise(r => setTimeout(r, 400));
    }
  }
  combo = await unique(page.getByRole('combobox', { name: label }));
  const expectedFinal = info.chosen ? normalize(info.chosen) : final;
  return !!combo && await verifyWait(current, actual => actual === expectedFinal);
}

const L = {
  title: /^(título|titulo|title)$/i,
  price: /^(precio|price)$/i,
  category: /^(categoría|categoria|category)$/i,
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
      if (el.getAttribute('aria-busy') === 'true') return null;
      if (el.getAttribute('aria-expanded') === 'true') return { expanded: true };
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
    // Solo acepta que el menú ya abierto pertenece a este control si declara
    // su vínculo; no interactúa con un menú ambiguo de una categoría anterior.
    if (!Array.isArray(raw)) {
      return (await combo.getAttribute('aria-controls') || '').trim() ? { kind: 'expanded', combo } : { kind: 'unclear', combo };
    }
    const values = [...new Set(raw.map(x => normalize(x).replace(/^(estado|condicion|condition)(?:\s*:\s*|\s+|$)/, ''))
      .filter(x => x && !/^(?:selecciona|seleccionar|select|elige|choose)(?:$| (?:un |una |el |la |a |the )?(?:estado|condicion|condition))$/.test(x)))];
    return { kind: values.length === 0 ? 'empty' : values.length === 1 && values[0] === expected ? 'match' : 'other', combo };
  };
  const before = await inspect();
  if (before.kind === 'match') return true;
  if (readOnly) return false;
  if (!['empty', 'expanded'].includes(before.kind)) { info.issue = before.kind; return false; }
  const combo = before.combo;
  if (await combo.evaluate(el => el instanceof HTMLSelectElement)) {
    const labels = await combo.locator('option').evaluateAll((options) =>
      options.filter(o => !o.disabled).map(o => o.label));
    const matches = labels.filter(l => normalize(l) === expected);
    if (matches.length !== 1) { info.issue = 'option'; return false; }
    await combo.selectOption({ label: matches[0] }, { timeout: TIME });
  } else {
    if (before.kind !== 'expanded') {
      await combo.click({ timeout: TIME });
      if (await combo.getAttribute('aria-expanded') === 'false') await combo.press('ArrowDown', { timeout: TIME });
    }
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
  draft.description, draft.category, draft.condition, draft.photosSource]);
function validResumeDraft(draft) {
  return Number.isSafeInteger(draft?.productId) && draft.productId > 0
    && typeof draft.title === 'string' && draft.title.length > 0 && draft.title.length <= 180
    && Number.isSafeInteger(draft.price) && draft.price > 0
    && typeof draft.description === 'string' && draft.description.length > 0 && draft.description.length <= 4500
    && typeof draft.condition === 'string' && draft.condition.length > 0 && draft.condition.length <= 80
    && Array.isArray(draft.category) && draft.category.length > 0 && draft.category.length <= 4
    && draft.category.every(s => typeof s === 'string' && s.length > 0 && s.length <= 100)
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
  return createHash('sha256').update(JSON.stringify({ epoch: gallery.epoch, nuevas })).digest('hex');
}

async function firmaVerificada(page, draft, count, category, anteriores) {
  const title = await textField(page, L.title);
  const price = await textField(page, L.price);
  const description = await textField(page, L.description);
  const combo = await unique(page.getByRole('combobox', { name: L.category }));
  const currentCategory = combo && normalize(await combo.evaluate(el => el instanceof HTMLSelectElement
    ? el.selectedOptions[0]?.label ?? '' : ('value' in el && el.value) || el.textContent || ''));
  if (!(title && price && description) || currentCategory !== category || !await selectCondition(page, draft.condition, {}, true)
    || await valueOf(title) !== draft.title || (await valueOf(price)).replace(/[^0-9]/g, '') !== String(draft.price)
    || await valueOf(description) !== draft.description) return null;
  const body = await page.locator('body').innerText({ timeout: TIME });
  if (PHOTO_UPLOAD_ERROR.test(body) || renderedPhotoCount(body) !== count) return null;
  return fotoYDocumento(page, count, anteriores);
}

async function esFormularioVacio(page) {
  const title = await textField(page, L.title);
  const price = await textField(page, L.price);
  if (!title || !price || normalize(await valueOf(title)) || normalize(await valueOf(price))) return false;
  const descriptions = page.getByRole('textbox', { name: L.description }).filter({ visible: true });
  const n = await descriptions.count();
  if (n > 1 || (n === 1 && normalize(await valueOf(descriptions.first())))) return false;
  const choices = page.getByRole('combobox', { name: /^(categoría|categoria|category|estado|condition)(?:$|\s|:)/i }).filter({ visible: true });
  const picked = await choices.evaluateAll(els => els.map(el => el instanceof HTMLSelectElement
    ? el.selectedOptions[0]?.label || '' : ('value' in el && el.value) || el.textContent || ''));
  if (!picked.every(v => !normalize(v) || /^(?:selecciona|select|elige|(?:category|categoria|condition|estado)$)/.test(normalize(v)))) return false;
  const body = await page.locator('body').innerText({ timeout: TIME });
  return !PHOTO_UPLOAD_ERROR.test(body) && renderedPhotoCount(body) === 0;
}

export async function inspectMarketplaceDraft(page, draft, count, {
  accepts = isMarketplaceForm, alive = () => true, owner,
} = {}) {
  const revisaRuta = () => page && !page.isClosed() && accepts(page.url()) && alive();
  if (!validResumeDraft(draft) || !Number.isSafeInteger(count) || count < 1 || count > 8
    || !Number.isSafeInteger(owner) || owner < 1) return { state: 'blocked' };
  if (!page || !accepts(page.url())) return { state: 'miss' };
  if (!revisaRuta()) return { state: 'blocked' };
  const saved = memory.get(page);
  if (!saved || !saved.resume) {
    // Un formulario de identidad desconocida no es permiso para descargar ni
    // tocar fotos. Solo una ficha visible y vacía permite preparación nueva.
    if (!saved && await esFormularioVacio(page).catch(() => false) && revisaRuta()) return { state: 'miss' };
    return { state: 'blocked', reason: 'ficha_sin_vinculo' };
  }
  if (saved.resume.key !== resumeData(draft, owner)) return { state: 'blocked', reason: 'ficha_distinta' };
  // Un fallo anterior a las fotos todavía puede completar la misma ficha por
  // el controlador normal. Un envío de archivos incierto nunca se repite.
  if (!saved.photoAttempt) {
    const epoch = await page.evaluate(() => performance.timeOrigin).catch(() => null);
    const body = await page.locator('body').innerText({ timeout: TIME }).catch(() => '');
    if (!epoch || saved.resume.epoch !== epoch || !revisaRuta()) return { state: 'blocked', reason: 'documento_distinto' };
    if (PHOTO_UPLOAD_ERROR.test(body) || renderedPhotoCount(body) !== 0) return { state: 'blocked', reason: 'fotos_sin_confirmar' };
    const title = await textField(page, L.title).catch(() => null);
    const price = await textField(page, L.price).catch(() => null);
    const t = title && await valueOf(title).catch(() => null);
    const p = price && await valueOf(price).then(v => v.replace(/[^0-9]/g, '')).catch(() => null);
    if (t !== draft.title || p === null || (p !== '' && p !== String(draft.price)) || !revisaRuta()
      || epoch !== await page.evaluate(() => performance.timeOrigin).catch(() => null)) return { state: 'blocked', reason: 'ficha_distinta' };
    return { state: 'partial' };
  }
  if (!saved.ready || saved.photoCount !== count || !saved.resume.proof) return { state: 'blocked', reason: 'fotos_sin_confirmar' };
  const current = await firmaVerificada(page, draft, count, saved.resume.category, saved.resume.anteriores).catch(() => null);
  if (!current || current !== saved.resume.proof || !revisaRuta()) return { state: 'blocked', reason: 'fotos_sin_confirmar' };
  return { state: 'ready', files: count, categoria: saved.resume.category };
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
  if (resumeOnly) {
    const resume = await inspectMarketplaceDraft(page, draft, files.length, { accepts, alive, owner });
    if (resume.state === 'ready') return { ready: true, published: false, step: 'revision', files: resume.files, categoria: resume.categoria };
    if (resume.state !== 'partial') return failure('reanudar_formulario', 'La ficha parcial ya no se puede vincular al mismo formulario vacío de fotos. No abrí otra ni envié archivos.');
  }
  const identity = JSON.stringify([draft.productId, draft.title, draft.price, draft.description, draft.category, draft.condition, files.map(f => f.hash), owner ?? null, draft.photosSource ?? null]);
  let saved = memory.get(page);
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
  if (saved.resume && saved.resume.epoch !== await page.evaluate(() => performance.timeOrigin)) {
    return failure('reanudar_formulario', 'El documento se recargó o cambió. No modifiqué la ficha ni subí fotos.');
  }
  // Un segundo intento directo tampoco puede volver a tocar campos de una ficha
  // con envío previo: únicamente inspecciona el resultado ya verificable.
  if (saved.photoAttempt) {
    const previous = await inspectMarketplaceDraft(page, draft, files.length, { accepts, alive, owner });
    if (previous.state === 'ready') return { ready: true, published: false, step: 'revision', files: previous.files, categoria: previous.categoria };
    return failure('fotos_no_verificadas', 'Ya hubo un intento de carga que no se puede verificar. No repetí los campos ni la carga.');
  }
  saved.ready = false;
  const mismoDocumento = async () => routeStillValid() && (!saved.resume ||
    saved.resume.epoch === await page.evaluate(() => performance.timeOrigin).catch(() => null)) && routeStillValid();
  let step = 'titulo';
  try {
    const catInfo = {}, conditionInfo = {};
    const operations = [
      ['titulo', () => writeField(page, L.title, draft.title)],
      ['precio', () => writeField(page, L.price, String(draft.price), (a,b) => a.replace(/[^0-9]/g, '') === b)],
      ['categoria', () => selectExact(page, L.category, draft.category, catInfo)],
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
      if (!await mismoDocumento()) return failure(step, 'La página cambió o se pausó el control.');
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
    if (!await mismoDocumento()) return failure(step, 'La página cambió o se pausó el control.');
    const finish = async () => {
      const confirmed = await verifyMarketplacePhotos(page, files.length, routeStillValid);
      if (!confirmed.ready) return confirmed;
      saved.ready = true;
      saved.photoCount = files.length;
      await guardarContinuidad(page, saved, draft, catInfo);
      return { ready: true, published: false, step: 'revision', files: files.length, url: page.url(), ...(catInfo.chosen ? { categoria: catInfo.chosen } : {}), ...(catInfo.fuzzy ? { categoriaAjustada: catInfo.fuzzy } : {}) };
    };
    const currentText = await page.locator('body').innerText({ timeout: TIME });
    if (PHOTO_UPLOAD_ERROR.test(currentText) || (resumeOnly ? renderedPhotoCount(currentText) !== 0 : (renderedPhotoCount(currentText) ?? 0) > 0)) {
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
    if (!await mismoDocumento()) return failure(step, 'El formulario cambió antes de adjuntar archivos.');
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
const ITEM_URL = /^\/marketplace\/item\/\d+\/?$/i;
const SELLER_LIST_URL = /^\/marketplace\/(?:you\/selling|selling|profile|you\/listings)(?:\/|$)/i;
const NEW_REVIEW = /(?:esta publicación se está revisando|esta publicación está en revisión|tu anuncio está en revisión|this listing is being reviewed)/i;
const ITEM_PUBLISHED_TIME = /(?:^|\n)\s*(?:publicad[oa] (?:hace|el|ayer|hoy)|listed (?:about|on|yesterday|today|\d))/i;

async function anuncioEnListado(page, title) {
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
    try { const u = new URL(link); return u.origin === 'https://www.facebook.com' && ITEM_URL.test(u.pathname) ? [u.origin + u.pathname] : []; }
    catch { return []; }
  }))];
  return { text: card.text, url: links.length === 1 ? links[0] : null };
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

export async function publishMarketplaceDraft(page, expected, { accepts = isMarketplaceForm, alive = () => true, ledger, now = () => new Date().toISOString(), waitMs = 25_000 } = {}) {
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
      estado: previo.estado, url: previo.url, evidencia: previo.evidencia,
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
  if (saved.resume?.proof) {
    const current = await firmaVerificada(page, saved.resume.draft, saved.photoCount, saved.resume.category, saved.resume.anteriores).catch(() => null);
    if (current !== saved.resume.proof || !accepts(page.url()) || !alive()) return out('ficha',
      'La ficha o sus fotos cambiaron después de verificarlas. No pulsé Siguiente ni Publicar.');
  }
  const confirmedPhotos = await verifyMarketplacePhotos(page, saved.photoCount, () => accepts(page.url()) && alive(), { waitMs: 1800 });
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
    let pathname = '', urlNow = '';
    try { const u = new URL(page.url()); pathname = u.pathname; urlNow = u.origin + u.pathname; } catch {}
    after = await bodyText(page);
    const hasTitle = after.split('\n').some(line => normalize(line) === normalize(expected.title));
    const isListing = ITEM_URL.test(pathname) && hasTitle;
    const sellerList = SELLER_LIST_URL.test(pathname);
    const card = sellerList ? await anuncioEnListado(page, expected.title) : null;
    const errNow = PUBLISH_ERROR.exec(after);
    if (!sellerList && errNow && !PUBLISH_ERROR.test(baseline)) errorVisto = errNow[0];

    // Pending review wins over any provisional "published" label. On a seller list,
    // require that the review notice actually belong to this card.
    const pending = sellerList
      ? (card?.text ? NEW_REVIEW.exec(card.text) || PUBLISH_PENDING.exec(card.text) : null)
      : NEW_REVIEW.exec(after) || PUBLISH_PENDING.exec(after);
    if (pending && (sellerList || isListing || !PUBLISH_PENDING.test(baseline))) {
      estado = 'en_revision'; evidencia = pending[0];
      const url = card?.url || (isListing ? urlNow : '');
      guardarResultado({ estado, url, evidencia, at: now() });
      return { ready: true, published: true, estado, url, evidencia, step: 'en_revision' };
    }
    // The seller list, a title match, or an unrelated "published" message isn't
    // enough. Wait for an individual item with evidence that it was published.
    const checked = isListing && (PUBLISH_OK.exec(after)?.[0] || ITEM_PUBLISHED_TIME.exec(after)?.[0]?.trim());
    if (checked) {
      estado = 'publicada'; evidencia = checked;
      guardarResultado({ estado, url: urlNow, evidencia, at: now() });
      return { ready: true, published: true, estado, url: urlNow, evidencia, step: 'publicado' };
    }
  }
  if (estado === 'incierto' && errorVisto) { estado = 'error'; evidencia = errorVisto; }
  let url = ''; try { const u = new URL(page.url()); url = u.origin + u.pathname; } catch {}
  guardarResultado({ estado, url, evidencia, at: now() });
  if (estado === 'error') return { ready: false, published: false, estado, url, evidencia, step: 'error_facebook', reason: 'Facebook mostró un error al publicar («' + evidencia + '»). No reintenté para evitar duplicados.' };
  return { ready: false, published: false, estado: 'incierto', url, step: 'incierto',
    reason: 'Pulsé Publicar una vez, pero no vi la confirmación de Facebook en 25 s. No reintenté para evitar un duplicado: revisa Mis anuncios o el monitor.' };
}

export { MARKETPLACE };
