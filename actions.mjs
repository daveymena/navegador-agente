/** Validación y normalización de acciones del agente. */

import { normalizeUrl } from './browser.mjs';

export const ACTION_TYPES = Object.freeze([
  'goto', 'navigate', 'click', 'dblclick', 'fill', 'type', 'select', 'check', 'uncheck',
  'press', 'hover', 'scroll', 'wait', 'back', 'forward', 'reload', 'tab', 'upload', 'save', 'extract', 'search', 'drag'
]);

const STRING_FIELDS = [
  'ref', 'selector', 'text', 'role', 'url', 'key', 'op', 'id', 'name', 'what', 'label', 'to', 'state', 'query',
  'toRef', 'toSelector', 'toText', 'toRole'
];
const NUMBER_FIELDS = ['value', 'deltaX', 'deltaY', 'ms', 'index', 'clickCount', 'delay', 'limit'];
const BOOLEAN_FIELDS = ['submit'];
const MAX_TEXT = 10000;

export class ActionError extends Error {
  constructor(message, code = 'invalid_action') {
    super(message);
    this.name = 'ActionError';
    this.code = code;
  }
}

function targetOf(action) {
  return Boolean(action.ref || action.selector || action.text);
}

/** Devuelve una copia normalizada y validada de la acción, o lanza ActionError. */
export function normalizeAction(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ActionError('La acción debe ser un objeto JSON.', 'invalid_action');
  }
  const type = String(input.type || input.action || '').trim().toLowerCase();
  if (!ACTION_TYPES.includes(type)) {
    throw new ActionError('Acción no permitida: «' + String(input.type ?? input.action ?? '').slice(0, 40) + '».', 'unknown_action');
  }
  const action = { type };
  for (const field of STRING_FIELDS) {
    if (input[field] === undefined || input[field] === null) continue;
    const value = String(input[field]);
    action[field] = value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) : value;
  }
  if (input.value !== undefined) {
    if (typeof input.value === 'object') throw new ActionError('El valor debe ser texto.', 'invalid_value');
    action.value = String(input.value).slice(0, MAX_TEXT);
  }
  for (const field of NUMBER_FIELDS) {
    if (field === 'value') continue;
    if (input[field] === undefined || input[field] === null || input[field] === '') continue;
    const number = Number(input[field]);
    if (!Number.isFinite(number)) throw new ActionError('El campo «' + field + '» debe ser numérico.', 'invalid_value');
    action[field] = number;
  }
  for (const field of BOOLEAN_FIELDS) {
    if (input[field] === undefined) continue;
    action[field] = input[field] === true || input[field] === 'true';
  }
  if (action.ref && !/^(?:f\d+)?e\d+$/.test(action.ref)) {
    throw new ActionError('Referencia inválida: «' + action.ref + '». Usa el ref de la observación actual.', 'invalid_ref');
  }
  if (action.selector && action.selector.length > 500) throw new ActionError('Selector demasiado largo.', 'invalid_selector');

  switch (type) {
    case 'goto':
    case 'navigate':
      if (!action.url) throw new ActionError('La acción «' + type + '» necesita una url.', 'missing_url');
      break;
    case 'click':
    case 'dblclick':
    case 'hover':
      if (!targetOf(action)) throw new ActionError('La acción «' + type + '» necesita ref, selector o texto.', 'missing_target');
      break;
    case 'drag':
      if (!targetOf(action)) throw new ActionError('La acción «drag» necesita un elemento de origen.', 'missing_target');
      if (!action.toRef && !action.toSelector && !action.toText) {
        throw new ActionError('La acción «drag» necesita toRef, toSelector o toText.', 'missing_destination');
      }
      if (action.toRef && !/^(?:f\d+)?e\d+$/.test(action.toRef)) {
        throw new ActionError('Referencia de destino inválida: «' + action.toRef + '».', 'invalid_ref');
      }
      break;
    case 'fill':
    case 'type':
      if (!targetOf(action)) throw new ActionError('La acción «' + type + '» necesita ref, selector o texto.', 'missing_target');
      if (action.value === undefined) throw new ActionError('La acción «' + type + '» necesita value.', 'missing_value');
      break;
    case 'select':
      if (!targetOf(action)) throw new ActionError('La acción «select» necesita ref, selector o texto.', 'missing_target');
      if (action.value === undefined && action.label === undefined && action.index === undefined) {
        throw new ActionError('La acción «select» necesita value, label o index.', 'missing_value');
      }
      break;
    case 'check':
    case 'uncheck':
      if (!targetOf(action)) throw new ActionError('La acción «' + type + '» necesita ref, selector o texto.', 'missing_target');
      break;
    case 'press':
      if (!action.key) throw new ActionError('La acción «press» necesita key.', 'missing_key');
      break;
    case 'scroll':
      if (action.to && !['top', 'bottom'].includes(action.to)) throw new ActionError('scroll.to debe ser top o bottom.', 'invalid_value');
      break;
    case 'tab':
      if (!['new', 'switch', 'close', 'list'].includes(action.op || 'list')) {
        throw new ActionError('tab.op debe ser new, switch, close o list.', 'invalid_value');
      }
      break;
    case 'upload':
      if (!targetOf(action)) throw new ActionError('La acción «upload» necesita ref o selector.', 'missing_target');
      if (!action.name) throw new ActionError('La acción «upload» necesita el nombre del archivo.', 'missing_name');
      break;
    case 'save':
      if (!action.url) throw new ActionError('La acción «save» necesita una url de imagen.', 'missing_url');
      break;
    case 'extract':
      if (!['text', 'html', 'links', 'images', 'forms', 'diagnostics', 'outline'].includes(action.what || 'text')) {
        throw new ActionError('extract.what debe ser text, html, links, images, forms, diagnostics u outline.', 'invalid_value');
      }
      break;
    case 'search':
      if (!action.query && !action.text) throw new ActionError('La acción «search» necesita una consulta.', 'missing_query');
      if (String(action.query || action.text).trim().length < 2) throw new ActionError('La consulta de búsqueda es demasiado corta.', 'invalid_value');
      break;
    default:
      break;
  }
  return action;
}

/** Valida la acción y, si se pasa una observación, comprueba que el ref exista en ella. */
export function validateAction(input, { observation } = {}) {
  const action = normalizeAction(input);
  const refs = [action.ref, action.toRef].filter(Boolean);
  if (refs.length && observation) {
    const elements = Array.isArray(observation.elements) ? observation.elements : [];
    for (const ref of refs) {
      if (!elements.some(element => element.ref === ref)) {
        throw new ActionError('La referencia «' + ref + '» no está en la observación actual. Observa de nuevo antes de actuar.', 'stale_ref');
      }
    }
  }
  return action;
}

/** Resumen legible en español de una acción, para mensajes y cronología. */
export function describeAction(action = {}) {
  const target = action.ref ? '[' + action.ref + ']' : action.text ? '«' + action.text + '»' : action.selector || '';
  switch (action.type) {
    case 'goto':
    case 'navigate':
      return 'Abrir ' + action.url;
    case 'click':
      return 'Clic en ' + target;
    case 'dblclick':
      return 'Doble clic en ' + target;
    case 'drag':
      return 'Arrastrar ' + target + ' hasta ' + (action.toRef ? '[' + action.toRef + ']' : action.toText || action.toSelector || 'el destino');
    case 'fill':
      return 'Escribir «' + String(action.value ?? '').slice(0, 40) + '» en ' + target;
    case 'type':
      return 'Teclear «' + String(action.value ?? '').slice(0, 40) + '» en ' + target;
    case 'select':
      return 'Seleccionar «' + (action.label ?? action.value ?? action.index) + '» en ' + target;
    case 'check':
      return 'Marcar ' + target;
    case 'uncheck':
      return 'Desmarcar ' + target;
    case 'press':
      return 'Pulsar ' + action.key;
    case 'hover':
      return 'Pasar el cursor por ' + target;
    case 'scroll':
      return 'Desplazar ' + (action.to || (action.deltaY ? action.deltaY + 'px' : 'la página'));
    case 'wait':
      return 'Esperar ' + (action.selector || action.url || (action.ms ? action.ms + 'ms' : ''));
    case 'back':
      return 'Volver atrás';
    case 'forward':
      return 'Avanzar';
    case 'reload':
      return 'Recargar la página';
    case 'tab':
      return 'Pestañas: ' + (action.op || 'list') + (action.id ? ' ' + action.id : '');
    case 'upload':
      return 'Adjuntar archivo ' + action.name;
    case 'save':
      return 'Descargar imagen ' + (action.name || action.url || '');
    case 'extract':
      return 'Extraer ' + (action.what || 'text');
    case 'search':
      return 'Investigar en la web: ' + String(action.query || action.text || '').slice(0, 100);
    default:
      return action.type || 'acción';
  }
}

/** Valida una URL con la política del navegador (solo HTTP/HTTPS, sin credenciales, red/demo permitidas). */
export function assertAllowedUrl(input, config) {
  return normalizeUrl(input, config, { search: false });
}
