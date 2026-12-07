import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startApp } from './helpers.mjs';
import { startFakeLLM } from './fixtures/fake-llm.mjs';
import { startSite } from './fixtures/site.mjs';

async function waitForTask(baseUrl, id, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await (await fetch(baseUrl + '/api/state')).json();
    const task = (state.tasks || []).find(item => item.id === id);
    if (task && !['queued', 'running'].includes(task.status)) return { task, state };
    await delay(200);
  }
  throw new Error('La tarea no terminó a tiempo.');
}

test('bucle: el agente detecta acciones alternas A,B,A,B y se detiene', { timeout: 120000 }, async () => {  const site = await startSite();
  const llm = await startFakeLLM({
    handler: request => {
      const system = String(request.system || '');
      if (system.includes('Eres el Coordinador')) {
        return { summary: 'Probar detección de bucle.', steps: ['Abrir', 'Alternar clics'], success: 'No aplica', startUrl: site.url };
      }
      if (system.includes('Eres el Navegador')) {
        const step = (llm.requests.filter(item => String(item.system).includes('Eres el Navegador')).length) % 2;
        return { action: 'click', ref: step === 0 ? 'e0' : 'e1', reason: 'bucle de prueba' };
      }
      if (system.includes('Eres el Verificador')) {
        return { success: false, evidence: '', reason: 'sin evidencia' };
      }
      throw new Error('Petición inesperada: ' + system.slice(0, 60));
    }
  });
  const app = await startApp({ env: { LLM_API_KEY: 'test-key', LLM_BASE_URL: llm.baseUrl, LLM_MODEL: 'fake-model' } });
  try {
    const response = await fetch(app.baseUrl + '/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Haz clics alternos para probar el detector de bucles.' })
    });
    assert.equal(response.status, 202);
    const created = await response.json();
    const { task, state } = await waitForTask(app.baseUrl, created.task.id);
    assert.equal(task.status, 'failed');
    assert.match(task.error, /ciclo|no está avanzando|no cambió/i);
    const navigatorSteps = (state.steps || []).filter(step => step.taskId === task.id && step.actor === 'Navegador');
    assert.ok(navigatorSteps.length < 10, 'debe detenerse en pocos pasos, no en el máximo');
  } finally {
    await app.stop();
    await llm.close();
    await site.close();
  }
});

test('bucle: el agente detecta la misma navegación repetida aunque cambie la query', { timeout: 120000 }, async () => {
  const site = await startSite();
  let navigations = 0;
  const llm = await startFakeLLM({
    handler: request => {
      const system = String(request.system || '');
      if (system.includes('Eres el Coordinador')) {
        return { summary: 'Probar bucle de navegación.', steps: ['Abrir'], success: 'No aplica', startUrl: site.url };
      }
      if (system.includes('Eres el Navegador')) {
        navigations++;
        return { action: 'goto', url: site.url + '/?intento=' + navigations, reason: 'bucle de navegación' };
      }
      if (system.includes('Eres el Verificador')) {
        return { success: false, evidence: '', reason: 'sin evidencia' };
      }
      throw new Error('Petición inesperada: ' + system.slice(0, 60));
    }
  });
  const app = await startApp({ env: { LLM_API_KEY: 'test-key', LLM_BASE_URL: llm.baseUrl, LLM_MODEL: 'fake-model' } });
  try {
    const response = await fetch(app.baseUrl + '/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Navega en bucle para probar el detector.', maxSteps: 20 })
    });
    assert.equal(response.status, 202);
    const created = await response.json();
    const { task, state } = await waitForTask(app.baseUrl, created.task.id);
    assert.equal(task.status, 'failed');
    assert.match(task.error, /loop|misma acción|misma pagina|misma página|no avanzar/i);
    const navigatorSteps = (state.steps || []).filter(step => step.taskId === task.id && step.actor === 'Navegador');
    assert.ok(navigatorSteps.length < 10, 'debe detenerse en pocos pasos, no en el máximo');
  } finally {
    await app.stop();
    await llm.close();
    await site.close();
  }
});
