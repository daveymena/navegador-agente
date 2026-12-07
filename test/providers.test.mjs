import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig, providerInfo } from '../config.mjs';
import { createLLM } from '../llm.mjs';

test('Arena usa su propia clave y no expone claves en el estado público', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'navegador-providers-'));
  try {
    await writeFile(path.join(dir, 'llm.json'), JSON.stringify({ apiKey: 'deepseek-secret', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' }));
    await writeFile(path.join(dir, 'llm-profiles.json'), JSON.stringify({
      active: 'arena',
      providers: {
        deepseek: { apiKey: 'deepseek-secret', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
        arena: { apiKey: 'arena-secret', baseUrl: 'https://api.arena.ai/v1', model: 'coding-router-preview' }
      }
    }));
    const config = loadConfig({ DATA_DIR: dir });
    assert.equal(config.llm.apiKey, 'arena-secret');
    assert.equal(config.llm.id, 'arena');
    assert.equal(config.llm.baseUrl, 'https://api.arena.ai/v1');
    const publicInfo = providerInfo(config);
    assert.equal(publicInfo.profiles.deepseek.configured, true);
    assert.equal(publicInfo.profiles.arena.configured, true);
    assert.doesNotMatch(JSON.stringify(publicInfo), /secret/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Arena usa el endpoint OpenAI compatible con su propia clave y modelo', async () => {
  let request;
  const llm = createLLM({
    apiKey: 'arena-test-key',
    baseUrl: 'https://api.arena.ai/v1',
    model: 'coding-router-preview',
    maxRetries: 0,
    fetchImpl: async (url, options) => {
      request = { url, headers: options.headers, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"action":"finish","summary":"ok"}' } }] }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
  });
  const result = await llm.complete({ user: 'Prueba' });
  assert.equal(request.url, 'https://api.arena.ai/v1/chat/completions');
  assert.equal(request.headers.Authorization, 'Bearer arena-test-key');
  assert.equal(request.body.model, 'coding-router-preview');
  assert.equal(result.data.action, 'finish');
});
