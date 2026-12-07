/**
 * Servidor OpenAI-compatible falso (`POST /chat/completions`) para pruebas del
 * Navegador Agente sin clave real.
 *
 * Formas de responder:
 *  - `handler(request, control)`: recibe la petición ya parseada y devuelve un
 *    spec de respuesta (ver `normalizeReply`). Puede ser async.
 *  - `script`: cola de specs consumida una por petición.
 *  - `defaultReply`: spec usado cuando no hay handler, ni script, ni petición
 *    forzada. Sin nada de lo anterior responde 500 para evidenciar la mala
 *    configuración de la prueba.
 *
 * Specs admitidos:
 *  - string: contenido literal (puede ser JSON o texto inválido).
 *  - object sin claves de control: se serializa a JSON (para devolver decisiones).
 *  - `{content}`: contenido literal.
 *  - `{invalidJson: true}`: contenido que NO es JSON válido.
 *  - `{status: 500, error: '...'}`: respuesta de error HTTP.
 *  - `{delayMs: 250}`: retrasa la respuesta.
 *
 * Todas las peticiones recibidas se guardan en `requests` para aserciones:
 * `{ method, path, headers, body, system, user, userJson, rawUserContent, at }`.
 */

import http from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const CONTROL_KEYS = new Set(['status', 'delayMs', 'invalidJson', 'content', 'error', 'headers']);

function parseUserContent(content) {
  if (typeof content !== 'string') return { userJson: null, rawUserContent: content };
  try {
    return { userJson: JSON.parse(content), rawUserContent: content };
  } catch {
    return { userJson: null, rawUserContent: content };
  }
}

function omitControlKeys(value) {
  const clean = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!CONTROL_KEYS.has(key)) clean[key] = entry;
  }
  return clean;
}

async function normalizeReply(spec) {
  if (spec === undefined || spec === null) return undefined;
  if (typeof spec === 'function') return normalizeReply(await spec());
  if (typeof spec === 'string') return { content: spec };
  if (typeof spec !== 'object') return { content: JSON.stringify(spec) };
  let content;
  if (spec.invalidJson) content = 'esto no es JSON válido { "accion": ';
  else if (spec.content !== undefined) content = String(spec.content);
  else content = JSON.stringify(omitControlKeys(spec));
  return { ...spec, content };
}

function openAiPayload(content, model) {
  return {
    id: 'chatcmpl-fake-' + Math.random().toString(36).slice(2, 10),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: model || 'fake-model',
    choices: [{
      index: 0,
      message: { role: 'assistant', content },
      finish_reason: 'stop'
    }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
  };
}

function sendJson(res, status, body, extraHeaders = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(text);
}

/**
 * Inicia el LLM falso.
 * @param {{
 *   port?: number,
 *   host?: string,
 *   handler?: (request: object, control: object) => any,
 *   script?: any[],
 *   defaultReply?: any,
 *   responseDelayMs?: number
 * }} [options]
 * @returns {Promise<{
 *   url: string, baseUrl: string, host: string, port: number,
 *   requests: object[],
 *   reset: () => void,
 *   setScript: (items: any[]) => void,
 *   enqueue: (...items: any[]) => void,
 *   failNext: (spec: any, count?: number) => void,
 *   waitForRequests: (count: number, options?: {timeoutMs?: number}) => Promise<object[]>,
 *   close: () => Promise<void>
 * }>}
 */
export async function startFakeLLM({
  port = 0,
  host = '127.0.0.1',
  handler,
  script = [],
  defaultReply,
  responseDelayMs = 0
} = {}) {
  const requests = [];
  const failures = [];
  let scripted = [...script];
  let counter = 0;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://' + host);
      if (req.method !== 'POST' || !url.pathname.endsWith('/chat/completions')) {
        return sendJson(res, 404, { error: { message: 'Ruta no encontrada: ' + url.pathname, type: 'not_found' } });
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body;
      try {
        body = JSON.parse(rawBody || '{}');
      } catch {
        return sendJson(res, 400, { error: { message: 'JSON de petición inválido.', type: 'invalid_request_error' } });
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const systemMessage = messages.find(message => message?.role === 'system');
      const userMessage = [...messages].reverse().find(message => message?.role === 'user');
      const { userJson, rawUserContent } = parseUserContent(userMessage?.content);
      const request = {
        method: req.method,
        path: url.pathname,
        headers: { ...req.headers },
        body,
        system: typeof systemMessage?.content === 'string' ? systemMessage.content : '',
        user: typeof userMessage?.content === 'string' ? userMessage.content : '',
        userJson,
        rawUserContent,
        at: Date.now(),
        seq: ++counter
      };
      requests.push(request);

      let spec;
      if (failures.length) spec = failures.shift();
      else if (typeof handler === 'function') spec = await handler(request, { requests, reply: normalizeReply });
      else if (scripted.length) spec = scripted.shift();
      else if (defaultReply !== undefined) spec = defaultReply;
      else {
        return sendJson(res, 500, {
          error: {
            message: 'fake-llm: la petición #' + request.seq + ' no tiene guion, handler ni defaultReply.',
            type: 'fake_llm_misconfigured'
          }
        });
      }

      const reply = await normalizeReply(spec);
      if (!reply) {
        return sendJson(res, 500, {
          error: { message: 'fake-llm: el guion devolvió una respuesta vacía.', type: 'fake_llm_empty' }
        });
      }
      const wait = Number(reply.delayMs ?? responseDelayMs) || 0;
      if (wait > 0) await delay(wait);
      if (reply.status && reply.status >= 400) {
        return sendJson(res, reply.status, {
          error: {
            message: String(reply.error || 'Error simulado por fake-llm.'),
            type: 'fake_llm_error'
          }
        }, reply.headers);
      }
      return sendJson(res, 200, openAiPayload(reply.content, body.model), reply.headers);
    } catch (error) {
      try {
        sendJson(res, 500, { error: { message: 'fake-llm: ' + error.message, type: 'fake_llm_error' } });
      } catch {}
    }
  });

  server.on('clientError', (error, socket) => {
    try {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    } catch {}
  });

  server.listen(port, host);
  await once(server, 'listening');
  const address = server.address();
  const actualPort = address.port;
  const url = 'http://' + host + ':' + actualPort;
  let closed = false;

  return {
    url,
    baseUrl: url,
    host,
    port: actualPort,
    requests,
    reset() {
      requests.length = 0;
      scripted = [];
      failures.length = 0;
    },
    setScript(items = []) {
      scripted = [...items];
    },
    enqueue(...items) {
      scripted.push(...items);
    },
    failNext(spec, count = 1) {
      for (let index = 0; index < count; index++) failures.push(spec);
    },
    async waitForRequests(count, { timeoutMs = 10000 } = {}) {
      const deadline = Date.now() + timeoutMs;
      while (requests.length < count) {
        if (Date.now() > deadline) {
          throw new Error('fake-llm: se esperaban ' + count + ' peticiones y llegaron ' + requests.length + '.');
        }
        await delay(20);
      }
      return requests;
    },
    async close() {
      if (closed) return;
      closed = true;
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
  };
}
