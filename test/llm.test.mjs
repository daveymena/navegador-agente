// Pruebas unitarias de llm.mjs: parseo tolerante, cliente OpenAI-compatible y errores.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startFakeLLM } from './fixtures/fake-llm.mjs';
import {
  LLMError,
  normalizeBaseUrl,
  parseJsonLoose,
  createLLM,
  createScriptedLLM
} from '../llm.mjs';

test('llm: parseJsonLoose acepta JSON plano, con markdown y rodeado de texto', () => {
  assert.deepEqual(parseJsonLoose('{"action":"click","ref":"e1"}'), { action: 'click', ref: 'e1' });
  assert.deepEqual(parseJsonLoose('```json\n{"ok":true}\n```'), { ok: true });
  assert.deepEqual(parseJsonLoose('```\n{"ok":true}\n```'), { ok: true });
  assert.deepEqual(parseJsonLoose('Aquí está: {"ok":true} fin'), { ok: true });
  assert.deepEqual(parseJsonLoose('texto antes {"a":{"b":[1,2]}} después'), { a: { b: [1, 2] } });
  assert.deepEqual(parseJsonLoose('  [1,2,3]  '), [1, 2, 3]);

  assert.throws(() => parseJsonLoose(''), error => error instanceof LLMError && error.code === 'empty');
  assert.throws(() => parseJsonLoose('nada de json'), error => error instanceof LLMError && error.code === 'invalid_json');
  assert.throws(() => parseJsonLoose('{roto'), error => error instanceof LLMError && error.code === 'invalid_json');
});

test('llm: normalizeBaseUrl quita espacios, barras finales y /chat/completions', () => {
  assert.equal(normalizeBaseUrl('https://api.deepseek.com/'), 'https://api.deepseek.com');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:3000/v1/'), 'http://127.0.0.1:3000/v1');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:3000/v1/chat/completions'), 'http://127.0.0.1:3000/v1');
  assert.equal(normalizeBaseUrl(''), 'https://api.deepseek.com');
});

test('llm: createLLM habla con un proveedor OpenAI-compatible y devuelve datos parseados', async () => {
  const fake = await startFakeLLM({ script: [{ action: 'click', ref: 'e7', reason: 'marcar' }] });
  try {
    const client = createLLM({
      apiKey: 'fake-key',
      baseUrl: fake.url + '/v1',
      model: 'modelo-falso',
      maxRetries: 0
    });
    const result = await client.complete({ system: 'Eres Navegador.', user: { task: 'marcar', observed: { ref: 'e7' } } });
    assert.deepEqual(result.data, { action: 'click', ref: 'e7', reason: 'marcar' });
    assert.equal(result.text, JSON.stringify({ action: 'click', ref: 'e7', reason: 'marcar' }));
    assert.equal(result.usage.total_tokens, 20);

    assert.equal(fake.requests.length, 1);
    const request = fake.requests[0];
    assert.equal(request.path, '/v1/chat/completions');
    assert.equal(request.headers.authorization, 'Bearer fake-key');
    assert.equal(request.body.model, 'modelo-falso');
    assert.equal(request.body.stream, false);
    assert.deepEqual(request.body.response_format, { type: 'json_object' });
    assert.equal(typeof request.body.temperature, 'number');
    assert.equal(typeof request.body.max_tokens, 'number');
    assert.equal(request.system, 'Eres Navegador.');
    assert.equal(request.userJson.task, 'marcar');
    assert.equal(client.configured, true);
    assert.equal(client.model, 'modelo-falso');
    assert.equal(client.baseUrl, fake.url + '/v1');
    assert.ok(['openai-compatible', 'deepseek'].includes(client.provider));
  } finally {
    await fake.close();
  }
});

test('llm: json:false devuelve texto sin parsear y sin clave falla con not_configured', async () => {
  const fake = await startFakeLLM({ script: ['respuesta en texto libre'] });
  try {
    const client = createLLM({ apiKey: 'fake-key', baseUrl: fake.url, maxRetries: 0 });
    const result = await client.complete({ system: 's', user: 'u', json: false });
    assert.equal(result.data, null);
    assert.equal(result.text, 'respuesta en texto libre');
  } finally {
    await fake.close();
  }
  const noKey = createLLM({ apiKey: '', maxRetries: 0 });
  await assert.rejects(noKey.complete({ system: 's', user: 'u' }), error => error instanceof LLMError && error.code === 'not_configured');
});

test('llm: propaga errores del proveedor con status y retryable', async () => {
  const fake = await startFakeLLM();
  try {
    fake.failNext({ status: 401, error: 'clave inválida' });
    const client = createLLM({ apiKey: 'mala', baseUrl: fake.url, maxRetries: 0 });
    await assert.rejects(client.complete({ system: 's', user: 'u' }), error =>
      error instanceof LLMError && error.status === 401 && error.retryable === false);

    fake.failNext({ status: 503, error: 'proveedor caído' });
    const retryable = createLLM({ apiKey: 'k', baseUrl: fake.url, maxRetries: 0 });
    await assert.rejects(retryable.complete({ system: 's', user: 'u' }), error =>
      error instanceof LLMError && error.status === 503 && error.retryable === true);

    fake.failNext({ status: 500, error: 'fallo transitorio' });
    fake.setScript([{ success: true, evidence: 'reintento correcto' }]);
    const retrying = createLLM({ apiKey: 'k', baseUrl: fake.url, maxRetries: 1 });
    const before = fake.requests.length;
    const result = await retrying.complete({ system: 's', user: 'u' });
    assert.deepEqual(result.data, { success: true, evidence: 'reintento correcto' });
    assert.equal(fake.requests.length, before + 2);
  } finally {
    await fake.close();
  }
});

test('llm: JSON inválido del proveedor produce LLMError invalid_json', async () => {
  const fake = await startFakeLLM({ script: [{ invalidJson: true }] });
  try {
    const client = createLLM({ apiKey: 'k', baseUrl: fake.url, maxRetries: 0 });
    await assert.rejects(client.complete({ system: 's', user: 'u' }), error =>
      error instanceof LLMError && error.code === 'invalid_json');
  } finally {
    await fake.close();
  }
});

test('llm: createScriptedLLM es determinista y cuenta llamadas', async () => {
  const seen = [];
  const client = createScriptedLLM((input, call) => {
    seen.push({ input, call });
    if (call === 1) return { action: 'goto', url: 'http://x/' };
    return { success: true, evidence: 'listo' };
  });
  assert.equal(client.configured, true);
  assert.equal(client.calls(), 0);
  const first = await client.complete({ system: 'Navegador', user: { a: 1 } });
  assert.deepEqual(first.data, { action: 'goto', url: 'http://x/' });
  assert.equal(first.text, JSON.stringify({ action: 'goto', url: 'http://x/' }));
  const second = await client.complete({ system: 'Verificador', user: { b: 2 } });
  assert.deepEqual(second.data, { success: true, evidence: 'listo' });
  assert.equal(client.calls(), 2);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].call, 1);
  assert.equal(seen[0].input.system, 'Navegador');
  assert.deepEqual(seen[1].input.user, { b: 2 });

  const failing = createScriptedLLM(() => new LLMError('fallo guionado', { code: 'scripted' }));
  await assert.rejects(failing.complete({}), /fallo guionado/);
});
