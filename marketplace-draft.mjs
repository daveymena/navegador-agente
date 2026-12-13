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
  condition: /^(estado|condición|condicion|condition)$/i,
  description: /^(descripción|descripcion|description)$/i,
};

// Si el campo de fotos no es un único <input type=file> accesible, se abre el selector con el botón «Añadir fotos».
async function uploadViaChooser(page, files, saved, routeStillValid, catInfo) {
  const step = 'fotos';
  const fail = reason => failure(step, reason);
  if (saved.photoAttempt) return fail('Ya hubo un intento de subir fotos. Revísalas en pantalla para no duplicarlas.');
  const button = await unique(page.getByRole('button', { name: /^(añadir fotos|agregar fotos|add photos)/i }));
  if (!button) return fail('No encontré el botón «Añadir fotos» ni un único campo de fotos.');
  saved.photoAttempt = true;
  const chooser = page.waitForEvent('filechooser', { timeout: TIME * 2 });
  await button.click({ timeout: TIME });
  const fc = await chooser.catch(() => null);
  if (!fc) return fail('Facebook no abrió el selector de fotos. No repetí la subida.');
  if (!fc.isMultiple() && files.length !== 1) return fail('El selector no acepta todas las fotos juntas.');
  await fc.setFiles(files.map(({ name, mimeType, buffer }) => ({ name, mimeType, buffer })), { timeout: TIME * 3 });
  if (!routeStillValid()) return fail('La página cambió o se pausó el control.');
  // Facebook cuenta las fotos adjuntas en pantalla («Se han adjuntado N fotos» / «N/10»).
  const countOk = async () => {
    const txt = await page.locator('body').innerText().catch(() => '');
    const m = /(\d+)\s*\/\s*10\b/.exec(txt) || /adjuntado\s+(\d+)\s+foto/i.exec(txt) || /(\d+)\s+photos? (?:attached|added)/i.exec(txt);
    return m ? Number(m[1]) : -1;
  };
  let n = -1;
  for (let i = 0; i < 20 && n !== files.length; i++) { n = await countOk(); if (n !== files.length) await new Promise(r => setTimeout(r, 500)); }
  if (n !== files.length) return fail('No pude comprobar que se adjuntaran las ' + files.length + ' fotos (Facebook muestra ' + (n < 0 ? 'ningún contador' : n) + '). No repetí la subida.');
  return { ready: true, published: false, step: 'revision', files: files.length, url: page.url(), ...(catInfo.chosen ? { categoria: catInfo.chosen } : {}), ...(catInfo.fuzzy ? { categoriaAjustada: catInfo.fuzzy } : {}) };
}

// Prepara solo un formulario abierto. No existe una operación de envío en este controlador.
export async function prepareMarketplaceDraft(page, draft, files, { accepts = isMarketplaceForm, alive = () => true } = {}) {
  const routeStillValid = () => accepts(page.url()) && alive();
  if (!routeStillValid()) return failure('formulario', 'Abre el formulario de Marketplace en esta sesión y deja el control a Atlas.');
  if (!draft || !Number.isSafeInteger(draft.productId) || draft.productId < 1
    || !draft.title || !Number.isSafeInteger(draft.price) || draft.price < 1 || !draft.description
    || !Array.isArray(draft.category) || !draft.category.length || !draft.condition
    || !Array.isArray(files) || !files.length) return failure('datos', 'Faltan datos o fotos de la ficha.');
  const identity = JSON.stringify([draft.productId, draft.title, draft.price, draft.description, draft.category, draft.condition, files.map(f => f.hash)]);
  let saved = memory.get(page);
  if (saved?.identity !== identity && saved) return failure('formulario', 'Ya hay otra ficha en esta pestaña. Abre un formulario nuevo para no sobrescribirla.');
  const firstTitle = await textField(page, L.title);
  if (!firstTitle || !routeStillValid()) return failure('titulo', 'No encontré un único campo de título.');
  if (!saved && normalize(await valueOf(firstTitle))) return failure('formulario', 'La ficha ya tiene datos y no está vinculada a este pedido.');
  if (!saved) {
    saved = { identity, photoAttempt: false };
    memory.set(page, saved);
  }
  let step = 'titulo';
  try {
    const catInfo = {};
    const operations = [
      ['titulo', () => writeField(page, L.title, draft.title)],
      ['precio', () => writeField(page, L.price, String(draft.price), (a,b) => a.replace(/[^0-9]/g, '') === b)],
      ['categoria', () => selectExact(page, L.category, draft.category, catInfo)],
      ['estado', () => selectExact(page, L.condition, [draft.condition])],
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
        if (key === 'categoria' && catInfo.available) {
          f.reason = 'La categoría «' + draft.category.join(' > ') + '» no existe en Marketplace. Opciones reales: ' + catInfo.available.join(', ') + '. Conservé la ficha; elige una de esas.';
          f.opciones = catInfo.available;
        }
        return f;
      }
    }
    step = 'fotos';
    if (!routeStillValid()) return failure(step, 'La página cambió o se pausó el control.');
    const photos = page.locator('input[type=file]:enabled');
    const nInputs = await photos.count();
    if (nInputs !== 1) {
      return await uploadViaChooser(page, files, saved, routeStillValid, catInfo) ;
    }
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
    if (!routeStillValid()) return failure(step, 'La página cambió o se pausó el control.');
    return { ready: true, published: false, step: 'revision', files: files.length, url: page.url(), ...(catInfo.chosen ? { categoria: catInfo.chosen } : {}), ...(catInfo.fuzzy ? { categoriaAjustada: catInfo.fuzzy } : {}) };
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

export { MARKETPLACE };
