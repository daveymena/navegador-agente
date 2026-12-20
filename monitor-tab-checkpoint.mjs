import fs from 'node:fs';
import path from 'node:path';

const ARCHIVO = 'atlas-monitor-tabs.json';
const LIMITE = 20;
const DURACION = 7 * 24 * 60 * 60_000;
const DESTINOS = new Set([
  'https://www.facebook.com/marketplace/create/item',
  'https://www.instagram.com/',
  'https://www.tiktok.com/',
  'https://web.telegram.org/',
]);

export function destinoRecuperable(texto) {
  try {
    const u = new URL(texto);
    if (u.username || u.password || u.search || u.hash) return null;
    return DESTINOS.has(u.href) ? u.href : null;
  } catch {
    return null;
  }
}

export function leerPestanasMonitor(dir, validar = destinoRecuperable, ahora = Date.now()) {
  if (!dir) return [];
  try {
    const archivo = path.join(dir, ARCHIVO);
    const st = fs.lstatSync(archivo);
    if (!st.isFile() || st.size > 8192) return [];
    const data = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    if (data?.v !== 1 || typeof data.at !== 'number' || !Number.isFinite(data.at) ||
       ahora - data.at < -5000 || ahora - data.at > DURACION || !Array.isArray(data.urls)) return [];
    return data.urls.slice(0, LIMITE).map(validar).filter(Boolean);
  } catch {
    return [];
  }
}

export function guardarPestanasMonitor(dir, urls, validar = destinoRecuperable, ahora = Date.now()) {
  if (!dir) return false;
  const lista = urls.slice(0, LIMITE).map(validar).filter(Boolean);
  const archivo = path.join(dir, ARCHIVO);
  const temporal = archivo + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(temporal, JSON.stringify({ v: 1, at: ahora, urls: lista }), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporal, archivo);
    return true;
  } catch {
    return false;
  } finally {
    try { fs.unlinkSync(temporal); } catch {}
  }
}
