/** Cliente mínimo para proveedores compatibles con la API de OpenAI (DeepSeek por defecto). */

export class LLMError extends Error {
  constructor(message, { status = 0, retryable = false, code = 'llm_error' } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.retryable = retryable;
    this.code = code;
  }
}

export function normalizeBaseUrl(input) {
  let base = String(input || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
  base = base.replace(/\/chat\/completions$/i, '');
  return base;
}

/** Extrae el primer objeto/array JSON de una respuesta que pueda venir con texto o bloques markdown. */
export function parseJsonLoose(text) {
  if (typeof text !== 'string') throw new LLMError('El modelo no devolvió texto.', { code: 'empty' });
  let value = text.trim();
  if (!value) throw new LLMError('El modelo devolvió una respuesta vacía.', { code: 'empty' });
  const fenced = value.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) value = fenced[1].trim();
  try {
    return JSON.parse(value);
  } catch {}
  const start = value.indexOf('{');
  if (start >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < value.length; i++) {
      const char = value[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === '{') depth++;
      else if (char === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(value.slice(start, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  throw new LLMError('La respuesta del modelo no es JSON válido: ' + value.slice(0, 160), { code: 'invalid_json' });
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new LLMError('Operación cancelada.', { code: 'cancelled' }));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new LLMError('Operación cancelada.', { code: 'cancelled' }));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Crea un cliente LLM. Los ajustes pueden cambiarse en caliente (`setConfig`).
 * @param {{ apiKey?: string, baseUrl?: string, model?: string, timeoutMs?: number,
 *           maxRetries?: number, temperature?: number, maxTokens?: number, fetchImpl?: Function }} options
 */
export function createLLM(options = {}) {
  const state = {
    apiKey: options.apiKey || '',
    baseUrl: normalizeBaseUrl(options.baseUrl || 'https://api.deepseek.com'),
    model: options.model || 'deepseek-chat',
    timeoutMs: options.timeoutMs || 120000,
    maxRetries: options.maxRetries ?? 2,
    temperature: options.temperature ?? 0.2,
    maxTokens: options.maxTokens ?? 1400,
    fetchImpl: options.fetchImpl || globalThis.fetch
  };

  function endpoint(base) {
    return normalizeBaseUrl(base) + '/chat/completions';
  }

  const client = {
    get configured() {
      return Boolean(state.apiKey);
    },
    get model() {
      return state.model;
    },
    get baseUrl() {
      return state.baseUrl;
    },
    get provider() {
      return /deepseek/i.test(state.baseUrl) ? 'deepseek' : 'openai-compatible';
    },
    setConfig(patch = {}) {
      if (typeof patch.apiKey === 'string') state.apiKey = patch.apiKey.trim();
      if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim()) state.baseUrl = normalizeBaseUrl(patch.baseUrl);
      if (typeof patch.model === 'string' && patch.model.trim()) state.model = patch.model.trim();
      if (Number.isFinite(patch.temperature)) state.temperature = Math.max(0, Math.min(1.5, patch.temperature));
      if (Number.isFinite(patch.maxTokens)) state.maxTokens = Math.max(64, Math.min(8000, patch.maxTokens));
    },

    /**
     * Envía una conversación y devuelve `{ data, text, usage }`.
     * Con `json: true`, `data` es el objeto JSON parseado.
     */
    async complete({ system, user, json = true, temperature, maxTokens, signal, retries = state.maxRetries } = {}) {
      if (!state.apiKey) {
        throw new LLMError('No hay clave API configurada. Añádela en Ajustes o con LLM_API_KEY.', { code: 'not_configured' });
      }
      if (!state.fetchImpl) throw new LLMError('fetch no está disponible en este entorno.', { code: 'no_fetch' });
      const messages = [];
      if (system) messages.push({ role: 'system', content: String(system) });
      messages.push({ role: 'user', content: typeof user === 'string' ? user : JSON.stringify(user) });
      let lastError;

      for (let attempt = 0; attempt <= retries; attempt++) {
        if (signal?.aborted) throw new LLMError('Operación cancelada.', { code: 'cancelled' });
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        const timeout = setTimeout(() => controller.abort(), state.timeoutMs);
        try {
          const payload = {
            model: state.model,
            messages,
            temperature: temperature ?? state.temperature,
            max_tokens: maxTokens ?? state.maxTokens,
            stream: false
          };
          if (json) payload.response_format = { type: 'json_object' };
          const response = await state.fetchImpl(endpoint(state.baseUrl), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + state.apiKey
            },
            body: JSON.stringify(payload),
            signal: controller.signal
          });
          const raw = await response.text();
          if (!response.ok) {
            const retryable = response.status === 429 || response.status >= 500;
            const detail = raw.slice(0, 300);
            if (json && response.status === 400 && /response_format|json/i.test(detail)) {
              // Algunos proveedores no soportan el modo JSON: reintentamos sin él.
              delete payload.response_format;
              const retry = await state.fetchImpl(endpoint(state.baseUrl), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.apiKey },
                body: JSON.stringify(payload),
                signal: controller.signal
              });
              const retryRaw = await retry.text();
              if (!retry.ok) {
                throw new LLMError('El proveedor respondió ' + retry.status + ': ' + retryRaw.slice(0, 300), {
                  status: retry.status,
                  retryable: retry.status === 429 || retry.status >= 500
                });
              }
              return parseResponse(retryRaw, json);
            }
            throw new LLMError('El proveedor respondió ' + response.status + ': ' + detail, { status: response.status, retryable });
          }
          return parseResponse(raw, json);
        } catch (error) {
          lastError = error instanceof LLMError ? error : new LLMError(
            controller.signal.aborted ? 'El proveedor no respondió a tiempo.' : 'Error de red con el proveedor: ' + error.message,
            { retryable: true, code: 'network' }
          );
          if (!lastError.retryable || attempt === retries || signal?.aborted) break;
          await sleep(600 * (attempt + 1), signal);
        } finally {
          clearTimeout(timeout);
          signal?.removeEventListener('abort', onAbort);
        }
      }
      throw lastError;
    }
  };

  function parseResponse(raw, wantJson) {
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new LLMError('El proveedor devolvió una respuesta ilegible.', { code: 'bad_provider_json' });
    }
    if (payload.error) {
      throw new LLMError('El proveedor devolvió un error: ' + (payload.error.message || JSON.stringify(payload.error).slice(0, 200)), { code: 'provider_error' });
    }
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new LLMError('El modelo devolvió una respuesta vacía.', { code: 'empty' });
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    let data = null;
    if (wantJson) data = parseJsonLoose(text);
    return { data, text, usage: payload.usage || null };
  }

  return client;
}

/** Cliente determinista para pruebas y modo sin IA (no llama a ningún proveedor). */
export function createScriptedLLM(handler) {
  let calls = 0;
  return {
    configured: true,
    model: 'scripted',
    baseUrl: 'script://local',
    provider: 'scripted',
    setConfig() {},
    calls: () => calls,
    async complete(input) {
      calls++;
      const value = await handler(input, calls);
      if (value instanceof Error) throw value;
      return { data: value, text: JSON.stringify(value), usage: null };
    }
  };
}
