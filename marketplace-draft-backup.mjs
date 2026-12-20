import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const DURACION = 7 * 24 * 60 * 60_000;
const TAMAÑO_FICHA = 14 * 1024 * 1024;
const TAMAÑO_NEGOCIO = 70 * 1024 * 1024;
const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

const huella = buffer => createHash('sha256').update(buffer).digest('hex');
const carpeta = (raiz, tenantId) => Number.isSafeInteger(tenantId) && tenantId > 0 && raiz
  ? path.join(raiz, 'marketplace-draft-backups', String(tenantId)) : null;

function foto(f) {
  if (!/^foto-[1-8]\.(jpg|png|webp)$/.test(f?.name || '') ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(f.mimeType) ||
      !Buffer.isBuffer(f.buffer) || f.buffer.length > 3_000_000) return null;
  const hash = huella(f.buffer);
  if (hash !== f.hash) return null;
  return { name: f.name, mimeType: f.mimeType, hash, data: f.buffer.toString('base64') };
}

function datos(f) {
  if (!f || !Number.isSafeInteger(f.productId) || f.productId < 1 ||
      !Number.isSafeInteger(f.price) || f.price < 1 ||
      typeof f.title !== 'string' || !f.title || f.title.length > 180 ||
      typeof f.description !== 'string' || !f.description || f.description.length > 4500 ||
      typeof f.condition !== 'string' || !f.condition || f.condition.length > 80 ||
      !Array.isArray(f.category) || !f.category.length || f.category.length > 4 ||
      f.category.some(s => typeof s !== 'string' || !s || s.length > 100) ||
      typeof f.photosSource !== 'string' || !f.photosSource || f.photosSource.length > 180) return null;
  const categoryFallbacks = Array.isArray(f.categoryFallbacks)
    ? f.categoryFallbacks.filter(x => typeof x === 'string' && x && x.length <= 70).slice(0,3) : [];
  return { productId: f.productId, title: f.title, price: f.price, description: f.description,
    condition: f.condition, category: f.category, categoryFallbacks, photosSource: f.photosSource };
}

export async function guardarRespaldoMarketplace(raiz, tenantId, ficha, files, ahora = Date.now()) {
  const dir = carpeta(raiz, tenantId);
  const draft = datos(ficha);
  if (!dir || !draft || !Array.isArray(files) || files.length < 1 || files.length > 8) return null;
  const photos = files.map(foto);
  if (photos.some(f => !f) || new Set(photos.map(f => f.name)).size !== photos.length ||
      new Set(photos.map(f => f.hash)).size !== photos.length) return null;
  const id = randomUUID();
  const body = JSON.stringify({ version: 1, tenantId, id, at: ahora, draft, photos });
  const bytes = Buffer.byteLength(body);
  if (bytes > TAMAÑO_FICHA) return null;
  const temporal = path.join(dir, id + '.tmp');
  try {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    let usado = 0;
    for (const name of await fs.readdir(dir)) {
      if (!name.endsWith('.json') || !ID.test(name.slice(0, -5))) continue;
      const file = path.join(dir, name);
      const st = await fs.lstat(file);
      if (!st.isFile()) continue;
      if (ahora - st.mtimeMs > DURACION) { await fs.unlink(file); continue; }
      usado += st.size;
    }
    if (usado + bytes > TAMAÑO_NEGOCIO) return null;
    await fs.writeFile(temporal, body, { flag: 'wx', mode: 0o600 });
    await fs.rename(temporal, path.join(dir, id + '.json'));
    return id;
  } catch {
    return null;
  } finally {
    await fs.unlink(temporal).catch(() => {});
  }
}

export async function leerRespaldoMarketplace(raiz, tenantId, id, ahora = Date.now()) {
  const dir = carpeta(raiz, tenantId);
  if (!dir || !ID.test(String(id))) return null;
  try {
    const file = path.join(dir, id + '.json');
    const st = await fs.lstat(file);
    if (!st.isFile() || st.size > TAMAÑO_FICHA) return null;
    const r = JSON.parse(await fs.readFile(file, 'utf8'));
    if (r.version !== 1 || r.id !== id || r.tenantId !== tenantId ||
        typeof r.at !== 'number' || !Number.isFinite(r.at) || ahora - r.at < -5000 ||
        ahora - r.at > DURACION || !Array.isArray(r.photos) || r.photos.length < 1 ||
        r.photos.length > 8) return null;
    const draft = datos(r.draft);
    const files = r.photos.map(f => ({ name: f.name, mimeType: f.mimeType, hash: f.hash, buffer: Buffer.from(f.data, 'base64') }));
    if (!draft || files.some(f => !foto(f)) || new Set(files.map(f => f.name)).size !== files.length ||
        new Set(files.map(f => f.hash)).size !== files.length) return null;
    return { draft, files };
  } catch {
    return null;
  }
}
