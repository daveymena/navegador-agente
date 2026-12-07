import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startApp } from './helpers.mjs';
import { startFakeLLM } from './fixtures/fake-llm.mjs';
import { startSite } from './fixtures/site.mjs';

const DECIDE = 'Eres el Asistente de Navegador Agente';
const COMPOSE = 'Redacta la respuesta final para el usuario';

async function waitForTask(baseUrl, id, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await (await fetch(baseUrl + '/api/state')).json();
    const task = (state.tasks || []).find(item => item.id === id);
    if (task && !['queued', 'running'].includes(task.status)) return { task, state };
    await delay(250);
  }
  throw new Error('La tarea del asistente no terminó a tiempo.');
}

test('asistente: un saludo se responde conversando, sin navegar', { timeout: 120000 }, async () => {
  const llm = await startFakeLLM({
    handler: request => {
      if (String(request.system).includes(DECIDE)) {
        return { action: 'reply', message: '¡Hola! Soy tu asistente. Puedo conversar y también navegar por ti cuando lo necesites.' };
      }
      throw new Error('El asistente no debería llamar al agente de navegación para un saludo.');
    }
  });
  const app = await startApp({ env: { LLM_API_KEY: 'test-key', LLM_BASE_URL: llm.baseUrl, LLM_MODEL: 'fake-model' } });
  try {
    const response = await fetch(app.baseUrl + '/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hola', assistant: true })
    });
    assert.equal(response.status, 202);
    const created = await response.json();
    assert.equal(created.task.assistant, true);
    assert.equal(created.task.engine, 'assistant');
    const { task, state } = await waitForTask(app.baseUrl, created.task.id);
    assert.equal(task.status, 'done');
    assert.match(task.result.summary, /Hola/i);
    const assistantMessages = state.messages.filter(message => message.actor === 'Asistente');
    assert.ok(assistantMessages.some(message => /Hola/i.test(message.text)), 'debe haber una respuesta del Asistente');
    const agentSteps = state.steps.filter(step => step.taskId === task.id);
    assert.equal(agentSteps.filter(step => ['Coordinador', 'Navegador', 'Verificador'].includes(step.actor)).length, 0, 'un saludo no debe generar pasos del navegador');
    assert.ok(agentSteps.length <= 2, 'solo pasos de razonamiento/respuesta del asistente');
  } finally {
    await app.stop();
    await llm.close();
  }
});

test('asistente: una petición de navegación se delega, se ejecuta y se responde con evidencia', { timeout: 150000 }, async () => {
  const site = await startSite();
  const llm = await startFakeLLM({
    handler: request => {
      const system = String(request.system || '');
      const user = request.userJson || {};
      if (system.includes(COMPOSE)) {
        return { message: 'Abrí la página de prueba y el título es «Formulario de registro».' };
      }
      if (system.includes(DECIDE)) {
        return {
          action: 'browse',
          task: 'Abre ' + site.url + ' y dime el título de la página',
          ack: 'Voy a abrir la página y leer el título.'
        };
      }
      if (system.includes('Eres el Coordinador')) {
        return { summary: 'Abrir la página y leer el título.', steps: ['Abrir', 'Leer'], success: 'Título visible', startUrl: site.url };
      }
      if (system.includes('Eres el Navegador')) {
        return { action: 'finish', summary: 'La página se abrió. Título: Formulario de registro.', evidence: 'Formulario de registro' };
      }
      if (system.includes('Eres el Verificador')) {
        return { success: true, evidence: 'Formulario de registro', reason: 'El título aparece en la página.' };
      }
      throw new Error('Petición LLM inesperada: ' + system.slice(0, 80));
    }
  });
  const app = await startApp({ env: { LLM_API_KEY: 'test-key', LLM_BASE_URL: llm.baseUrl, LLM_MODEL: 'fake-model' } });
  try {
    const response = await fetch(app.baseUrl + '/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Abre la página de prueba y dime el título.', assistant: true })
    });
    assert.equal(response.status, 202);
    const created = await response.json();
    const { task, state } = await waitForTask(app.baseUrl, created.task.id);
    assert.equal(task.status, 'done', task.error || '');
    assert.match(task.result.summary, /Formulario de registro/i);
    assert.match(task.result.evidence, /Formulario de registro/i);
    const actors = new Set([
      ...state.messages.map(message => message.actor),
      ...state.steps.filter(step => step.taskId === task.id).map(step => step.actor)
    ]);
    for (const actor of ['Asistente', 'Coordinador', 'Navegador', 'Verificador']) {
      assert.ok(actors.has(actor), 'faltan mensajes o pasos de ' + actor);
    }
    assert.ok(llm.requests.some(request => String(request.system).includes(COMPOSE)), 'debe redactar la respuesta final');
    const finalPage = await (await fetch(app.baseUrl + '/api/state')).json();
    assert.match(finalPage.url, new RegExp(site.host + ':' + site.port));
  } finally {
    await app.stop();
    await llm.close();
    await site.close();
  }
});
