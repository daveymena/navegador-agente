import { createHmac, timingSafeEqual } from 'node:crypto';

// Paneles de VentasPro que pueden incrustar/controlar este navegador. VENTASPRO_ORIGINS
// (coma) permite otro dominio propio; solo https, salvo localhost para pruebas.
const origenesExtra = String(process.env.VENTASPRO_ORIGINS || '').split(',').map(s => s.trim())
  .filter(s => /^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(s) || /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/i.test(s));
export const ventasOrigins = new Set(['https://ventasproia.com', 'https://www.ventasproia.com', ...origenesExtra]);
export const VENTAS_SESSION_MS = 6 * 60_000;

export function crearVerificadorVentas(secret, now = Date.now) {
  const usados = new Map();
  return (ticket, scope) => {
    if (!/^[0-9a-f]{64}$/.test(secret ?? '') || typeof ticket !== 'string' || ticket.length > 8192) return null;
    const [body, mac, extra] = ticket.split('.');
    if (extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(body) || !/^[0-9a-f]{64}$/.test(mac ?? '')) return null;
    const expected = createHmac('sha256', Buffer.from(secret, 'hex')).update(body).digest();
    if (!timingSafeEqual(expected, Buffer.from(mac, 'hex'))) return null;
    const time = now();
    let payload;
    try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
    if (!payload || payload.aud !== 'navegador-ventaspro' || payload.scope !== scope
      || !Number.isSafeInteger(payload.sub) || payload.sub < 1
      || !Number.isSafeInteger(payload.exp) || payload.exp <= time || payload.exp > time + 30_000
      || !/^[0-9a-f]{32}$/.test(payload.nonce ?? '')) return null;
    for (const [nonce, expiry] of usados) if (expiry <= time) usados.delete(nonce);
    if (usados.has(payload.nonce) || usados.size >= 4096) return null;
    usados.set(payload.nonce, payload.exp);
    return payload;
  };
}

// Un perfil persistente pertenece a un solo negocio, identificado explícitamente.
export function idTitularVentas(raw) {
  if (typeof raw !== 'string' || !/^[1-9][0-9]*$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) ? id : null;
}

export function crearVerificadorVentasPorNegocio(secret, tenantId, now = Date.now) {
  const verificar = crearVerificadorVentas(secret, now);
  return (ticket, scope) => {
    if (!Number.isSafeInteger(tenantId) || tenantId < 1) return null;
    const grant = verificar(ticket, scope);
    return grant?.sub === tenantId ? grant : null;
  };
}
