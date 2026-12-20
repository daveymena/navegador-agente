// Solo los destinos conocidos. Un botón de pestaña nunca recibe una URL libre.
const REDES = Object.freeze({
  instagram: { sitio: 'Instagram', url: 'https://www.instagram.com/', hosts: ['instagram.com', 'www.instagram.com'] },
  telegram: { sitio: 'Telegram', url: 'https://web.telegram.org/', hosts: ['web.telegram.org'] },
  tiktok: { sitio: 'TikTok', url: 'https://www.tiktok.com/', hosts: ['tiktok.com', 'www.tiktok.com'] },
});
export const redesDePestana = Object.keys(REDES);

export function redDePestana(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
    return Object.entries(REDES).find(([, r]) => r.hosts.includes(u.hostname))?.[0] ?? null;
  } catch { return null; }
}

export function etiquetaDePestana(url) {
  const red = redDePestana(url);
  return red ? REDES[red].sitio : null;
}

export function elegirPestanaRed(red, tabs) {
  if (typeof red !== 'string' || !Object.hasOwn(REDES, red)) return { estado: 'red_invalida' };
  const coincidencias = tabs.filter(t => redDePestana(t.url) === red);
  if (coincidencias.some(t => t.active)) return { estado: 'ya_activa' };
  if (coincidencias.length === 1) return { estado: 'accion', accion: { type: 'tab', op: 'switch', id: coincidencias[0].id } };
  if (coincidencias.length > 1) return { estado: 'varias_pestanas' };
  if (tabs.length >= 20) return { estado: 'limite' };
  return { estado: 'accion', accion: { type: 'tab', op: 'new', url: REDES[red].url } };
}
