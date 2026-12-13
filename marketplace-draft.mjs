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

async function selectExact(page, label, path) {
  let combo = await unique(page.getByRole('combobox', { name: label }));
  if (!combo) return false;
  const current = async () => normalize(await combo.evaluate(el => {
    if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.label ?? '';
    return ('value' in el && el.value) || el.textContent || '';
  }));
  const final = normalize(path.at(-1));
  const selected = await current();
  if (selected === final) return true;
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
      if (!box) return false;
      const option = await unique(box.getByRole('option', { name, exact: true }));
      if (!option || !await option.isEnabled()) return false;
      await option.click({ timeout: TIME });
    }
  }
  combo = await unique(page.getByRole('combobox', { name: label }));
  return !!combo && await verifyWait(current, actual => actual === final);
}

const L = {
  title: /^(título|titulo|title)$/i,
  price: /^(precio|price)$/i,
  category: /^(categoría|categoria|category)$/i,
  condition: /^(estado|condición|condicion|condition)$/i,
  description: /^(descripción|descripcion|description)$/i,
};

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
    const operations = [
      ['titulo', () => writeField(page, L.title, draft.title)],
      ['precio', () => writeField(page, L.price, String(draft.price), (a,b) => a.replace(/[^0-9]/g, '') === b)],
      ['categoria', () => selectExact(page, L.category, draft.category)],
      ['estado', () => selectExact(page, L.condition, [draft.condition])],
      ['descripcion', () => writeField(page, L.description, draft.description)],
    ];
    for (const [key, operation] of operations) {
      step = key;
      if (!routeStillValid()) return failure(step, 'La página cambió o se pausó el control.');
      if (!await operation()) return failure(step, 'No pude verificar un único valor. Conservé la ficha para revisar.');
    }
    step = 'fotos';
    if (!routeStillValid()) return failure(step, 'La página cambió o se pausó el control.');
    const photos = page.locator('input[type=file]:enabled');
    if (await photos.count() !== 1) return failure(step, 'No encontré un único campo para fotos.');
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
    return { ready: true, published: false, step: 'revision', files: files.length, url: page.url() };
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
