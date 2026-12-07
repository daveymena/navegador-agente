import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startFakeLLM } from './fixtures/fake-llm.mjs';

async function chat(baseUrl, { system = 'system', user = 'user', model = 'fake-model', extra = {} } = {}) {
  const response = await fetch(baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer fake-key' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: typeof user === 'string' ? user : JSON.stringify(user) }
      ],
      ...extra
    }),
    signal: AbortSignal.timeout(5000)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: response.status, text, json, content: json?.choices?.[0]?.message?.content };
}

test('fake-llm: guion en orden, formato OpenAI y registro de peticiones', async () => {
  const llm = await startFakeLLM({
    script: [
      { action: 'goto', url: 'http://127.0.0.1:1/form', reason: 'abrir formulario' },
      { success: true, evidence: 'formulario verificado' },
      'texto libre no JSON'
    ]
  });
  try {
    const observed = { url: 'http://127.0.0.1:1/', elements: [{ ref: 'e1', name: 'Nombre' }] };
    const first = await chat(llm.url, { system: 'Coordinador', user: { task: 'rellenar', observed } });
    assert.equal(first.status, 200);
    assert.deepEqual(JSON.parse(first.content), { action: 'goto', url: 'http://127.0.0.1:1/form', reason: 'abrir formulario' });
    assert.equal(first.json.model, 'fake-model');
    assert.equal(first.json.choices[0].message.role, 'assistant');
    assert.equal(first.json.choices[0].finish_reason, 'stop');

    const second = await chat(llm.url, { system: 'Verificador', user: { proposed: 'listo' } });
    assert.deepEqual(JSON.parse(second.content), { success: true, evidence: 'formulario verificado' });

    const third = await chat(llm.url, { system: 'Navegador', user: {} });
    assert.equal(third.content, 'texto libre no JSON');
    assert.throws(() => JSON.parse(third.content));

    assert.equal(llm.requests.length, 3);
    assert.equal(llm.requests[0].system, 'Coordinador');
    assert.equal(llm.requests[0].userJson.task, 'rellenar');
    assert.deepEqual(llm.requests[0].userJson.observed.elements[0], { ref: 'e1', name: 'Nombre' });
    assert.equal(llm.requests[0].body.model, 'fake-model');
    assert.equal(llm.requests[1].userJson.proposed, 'listo');
  } finally {
    await llm.close();
  }
});

test('fake-llm: handler puede inspeccionar el prompt con la observación y decidir', async () => {
  const seen = [];
  const llm = await startFakeLLM({
    handler(request) {
      seen.push(request.userJson);
      const observed = request.userJson?.observed;
      if (!observed) return { summary: 'sin observación', steps: [] };
      const first = observed.elements?.[0];
      if (first) return { action: 'click', ref: first.ref, reason: 'clic en ' + first.name };
      return { action: 'finish', reason: 'sin elementos' };
    }
  });
  try {
    const user = {
      task: 'hacer clic',
      observed: { url: 'http://sitio/', elements: [{ ref: 'e12', name: 'Aceptar' }], text: 'Aceptar' }
    };
    const reply = await chat(llm.url, { system: 'Navegador', user });
    assert.deepEqual(JSON.parse(reply.content), { action: 'click', ref: 'e12', reason: 'clic en Aceptar' });
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0], user);
  } finally {
    await llm.close();
  }
});

test('fake-llm: simula error HTTP y JSON inválido', async () => {
  const llm = await startFakeLLM();
  try {
    llm.failNext({ status: 500, error: 'fallo simulado de proveedor' });
    const failed = await chat(llm.url);
    assert.equal(failed.status, 500);
    assert.equal(failed.json.error.type, 'fake_llm_error');
    assert.match(failed.json.error.message, /fallo simulado de proveedor/);

    llm.setScript([{ invalidJson: true }]);
    const invalid = await chat(llm.url);
    assert.equal(invalid.status, 200);
    assert.match(invalid.content, /esto no es JSON/);
    assert.throws(() => JSON.parse(invalid.content));

    // Sin guion ni handler responde 500 (configuración incompleta, no un éxito falso).
    const unconfigured = await chat(llm.url);
    assert.equal(unconfigured.status, 500);
    assert.equal(unconfigured.json.error.type, 'fake_llm_misconfigured');
  } finally {
    await llm.close();
  }
});

test('fake-llm: reset, waitForRequests y retardo de respuesta', async () => {
  const llm = await startFakeLLM({ responseDelayMs: 120, defaultReply: { success: true, evidence: 'ok' } });
  try {
    assert.equal(llm.requests.length, 0);
    const started = Date.now();
    const reply = chat(llm.url, { system: 'Verificador', user: { proposed: 'x' } });
    await llm.waitForRequests(1, { timeoutMs: 5000 });
    const result = await reply;
    assert.ok(Date.now() - started >= 100, 'la respuesta debe respetar responseDelayMs');
    assert.equal(JSON.parse(result.content).success, true);
    assert.equal(llm.requests.length, 1);
    llm.reset();
    assert.equal(llm.requests.length, 0);
  } finally {
    await llm.close();
  }
});

test('fake-llm: ruta desconocida devuelve 404 y cuerpo inválido devuelve 400', async () => {
  const llm = await startFakeLLM({ defaultReply: { success: true } });
  try {
    const missing = await fetch(llm.url + '/otra-ruta', { method: 'POST', body: '{}' });
    assert.equal(missing.status, 404);
    const badBody = await fetch(llm.url + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{roto'
    });
    assert.equal(badBody.status, 400);
  } finally {
    await llm.close();
  }
});
