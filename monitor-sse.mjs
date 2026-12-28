/**
 * En una red móvil lenta, mantener los frames viejos en la cola de Node
 * aumenta memoria y latencia al mismo tiempo. El cliente SSE recibe el frame
 * nuevo más reciente cuando drena. Los eventos funcionales no se descartan
 * en silencio: si superan el presupuesto, se cierra solo la conexión lectora;
 * EventSource vuelve a conectar y recibe el estado completo.
 */
export const SSE_BUFFER_MAX = 2 * 1024 * 1024;
export function sseChunk(name, value) {
  return 'event: ' + name + '\ndata: ' + JSON.stringify(value) + '\n\n';
}
export function writeSseChunk(response, chunk, { frame = false, maxBytes = SSE_BUFFER_MAX } = {}) {
  if (response.destroyed || response.writableEnded) return 'closed';
  if (frame && response.writableNeedDrain) return 'dropped';
  const bytes = Buffer.byteLength(chunk);
  const queued = response.writableLength || 0;
  if (queued + bytes > maxBytes) {
    if (frame) return 'dropped';
    // El estado/los pasos siguen siendo del servidor. La reconexión del
    // lector es preferible a acumular mensajes indefinidamente.
    try { response.destroy(); } catch {}
    return 'closed';
  }
  try {
    response.write(chunk);
    return 'sent';
  } catch {
    try { response.destroy(); } catch {}
    return 'closed';
  }
}
