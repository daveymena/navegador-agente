// Control de Atlas (VentasPro) sobre este navegador.
// Reglas puras y comprobables: qué acciones puede pedir Atlas y cuáles son
// públicas o irreversibles (publicar, enviar, pagar, borrar, reaccionar...).
// Esas solo se ejecutan si VentasPro firmó el comando con confirmado=true, lo
// que VentasPro solo hace tras el botón «Confirmar: <acción>» (huellaPlan).

export const ACCIONES_ATLAS = new Set(['ver', 'ir', 'scroll', 'captura', 'click', 'escribir', 'tecla', 'atras', 'tarea', 'estado_tarea', 'cancelar_tarea']);

export const PATRON_RIESGO = /\b(publica\w*|publish\w*|post(ear|ea|s)?|compart\w*|share|enviar|env[ií]a\w*|send|submit|pagar|paga|pay\w*|compr\w*|buy|checkout|pedido|order|confirm\w*|elimin\w*|borr\w*|delete|remove|quitar|me gusta|like|reaccion\w*|coment\w*|comment|seguir|follow|unirme|unirse|join|promocion\w*|promot\w*|boost|impuls\w*|aceptar|accept|bloquear|block|reportar|report|siguiente paso: publicar|guardar borrador|save draft)\b/i;
// En el formulario de Marketplace, avanzar o guardar también es un paso final.
export const PATRON_FINAL_MARKETPLACE = /\b(siguiente|next|continuar|continue|guardar|save|borrador|draft|listo|done)\b/i;
const esFormularioMarketplace = url => /^https:\/\/(?:www\.|m\.)?facebook\.com\/marketplace\/(?:create|edit)\b/i.test(String(url || ''))
  // Solo pruebas locales: el formulario simulado también cuenta como formulario de Marketplace.
  || (process.env.NODE_ENV !== 'production' && !!process.env.VENTASPRO_MARKETPLACE_TEST_URL && String(url || '').startsWith(process.env.VENTASPRO_MARKETPLACE_TEST_URL.split('?')[0]));

// Pantallas de acceso: Atlas no pulsa Entrar / Siguiente (eso enviaría el login). El dueño lo hace en el monitor.
const PATRON_ENTRAR = /\b(log ?in|sign ?in|iniciar sesi[oó]n|entrar|siguiente|next|continuar|continue)\b/i;
function esPaginaDeAcceso(url) {
  const s = String(url || '');
  if (/^https:\/\/(?:www\.|m\.)?facebook\.com\/login(?:[/?#]|$)/i.test(s)) return true;
  if (/^https:\/\/(?:www\.)?instagram\.com\/accounts\/login(?:[/?#]|$)/i.test(s)) return true;
  if (/^https:\/\/(?:www\.)?tiktok\.com\/login(?:[/?#]|$)/i.test(s)) return true;
  const prueba = process.env.NODE_ENV !== 'production' ? String(process.env.VENTASPRO_SOCIAL_TEST_URL || '').replace(/\/$/, '') : '';
  return !!prueba && s.startsWith(prueba) && /\/login\/(?:facebook|instagram|tiktok|telegram)(?:[/?#]|$)/.test(s);
}

export const PATRON_BUSQUEDA = /\b(buscar|busca|search|filtrar|filter)\b/i;

function textoDelObjetivo(action, observation) {
  const partes = [action?.text, action?.selector, action?.name];
  const ref = action?.ref;
  if (ref && Array.isArray(observation?.elements)) {
    const el = observation.elements.find(e => e.ref === ref);
    if (el) partes.push(el.name, el.label, el.value, el.placeholder, el.role === 'button' ? 'boton' : '');
  }
  return partes.filter(v => typeof v === 'string' && v).join(' ').slice(0, 400);
}

/** Devuelve el motivo si la acción es pública/irreversible; null si es segura. */
export function motivoDeRiesgo(action, observation) {
  if (!action || typeof action !== 'object') return null;
  const tipo = String(action.type || '');
  const objetivo = textoDelObjetivo(action, observation);
  if (['click', 'dblclick'].includes(tipo) && PATRON_RIESGO.test(objetivo)) return 'clic en «' + objetivo.slice(0, 80) + '»';
  if (['click', 'dblclick'].includes(tipo) && esFormularioMarketplace(observation?.url) && PATRON_FINAL_MARKETPLACE.test(objetivo)) return 'clic final de Marketplace «' + objetivo.slice(0, 80) + '»';
  if (['click', 'dblclick'].includes(tipo) && esPaginaDeAcceso(observation?.url) && PATRON_ENTRAR.test(objetivo)) return 'inicio de sesión «' + objetivo.slice(0, 80) + '»';
  if (tipo === 'press' && /^(enter|numpadenter)$/i.test(String(action.key || '')) && !PATRON_BUSQUEDA.test(objetivo)) return 'Enter puede enviar o publicar';
  if (['fill', 'type'].includes(tipo) && action.submit && !PATRON_BUSQUEDA.test(objetivo)) return 'enviar el formulario';
  if (tipo === 'select' && PATRON_RIESGO.test(String(action.label || action.value || ''))) return 'opción «' + String(action.label || action.value).slice(0, 60) + '»';
  return null;
}

/** Valida el comando firmado y lo traduce a la acción del navegador. */
export function accionDesdeComando(cmd) {
  const accion = String(cmd?.accion || '');
  if (!ACCIONES_ATLAS.has(accion)) return { error: 'Esta acción no está habilitada desde Atlas.', status: 403 };
  const target = {};
  if (typeof cmd.ref === 'string' && /^(?:f\d+)?e\d{1,5}$/.test(cmd.ref)) target.ref = cmd.ref;
  else if (typeof cmd.texto === 'string' && cmd.texto.trim() && accion === 'click') target.text = cmd.texto.trim().slice(0, 200);
  else if (typeof cmd.campo === 'string' && cmd.campo.trim()) target.text = cmd.campo.trim().slice(0, 200);
  switch (accion) {
    case 'click':
      if (!target.ref && !target.text) return { error: 'Indica ref o texto del elemento.', status: 400 };
      return { action: { type: 'click', ...target } };
    case 'escribir': {
      if (!target.ref && !target.text) return { error: 'Indica ref o campo donde escribir.', status: 400 };
      const value = String(cmd.valor ?? cmd.texto ?? '').slice(0, 4000);
      return { action: { type: 'fill', ...target, value, submit: cmd.enviar === true } };
    }
    case 'tecla': {
      const key = String(cmd.tecla || '');
      if (!['Enter', 'Tab', 'Escape', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(key)) return { error: 'Tecla no admitida.', status: 400 };
      return { action: { type: 'press', key, ...target } };
    }
    case 'atras': return { action: { type: 'back' } };
    case 'scroll': return { action: { type: 'scroll', deltaY: Math.max(-1600, Math.min(1600, Number(cmd.deltaY) || 400)) } };
    default: return { accion };
  }
}

/** Instrucción adicional para una tarea autónoma que Atlas no confirmó. */
export const REGLA_SIN_CONFIRMAR = 'REGLA DE VENTASPRO: esta tarea NO está confirmada para publicar, enviar, comentar, reaccionar, pagar, comprar ni borrar. Lee, navega, prepara borradores y detente antes de cualquier botón final; informa qué falta.';
