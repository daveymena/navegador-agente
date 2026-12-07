import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BrowserAgent } from '../agent.mjs';
import { Assistant } from '../assistant.mjs';
import { compactMemory, memoryForPrompt, looksLikeFollowUp, resumePausedTask, recoverMemoryFromTasks } from '../memory.mjs';

test('la memoria conserva objetivo, datos y pasos de la tarea al serializarse', () => {
  const memory = compactMemory({
    taskId: 'task-1', objective: 'Publica el taladro 423', browserTask: 'Rellena el formulario',
    checkpoint: {
      url: 'https://facebook.com/marketplace/create/item',
      plan: { summary: 'Completar anuncio', steps: ['Título', 'Foto'], success: 'Anuncio visible' },
      notes: [{ url: 'https://ventasproia.com/p/423', dato: 'Precio: 200000 COP' }],
      history: [{ accion: 'fill', resultado: 'Título guardado', url: 'https://facebook.com/marketplace/create/item' }]
    }, status: 'paused'
  });
  const restored = JSON.parse(JSON.stringify(memory));
  assert.equal(memoryForPrompt(restored).objetivo_original, 'Publica el taladro 423');
  assert.equal(restored.notes[0].dato, 'Precio: 200000 COP');
  assert.equal(restored.history[0].resultado, 'Título guardado');
  assert.equal(restored.status, 'paused');
  assert.equal(looksLikeFollowUp('ahora pon la imagen'), true);
  assert.equal(looksLikeFollowUp('vas a publicar con otro copy'), true);
  assert.equal(looksLikeFollowUp('¿y las imágenes?'), true);
  assert.equal(looksLikeFollowUp('i las imagenes?'), true);
  assert.equal(looksLikeFollowUp('Abre otro sitio para una tarea nueva'), false);
});

test('recupera la ficha original si tras reiniciar la última orden fue una pregunta corta', () => {
  const tasks = [
    { id: 'original', assistant: true, mode: 'browse', text: 'Publica el producto. Imagen: https://ventasproia.com/images/products/423.jpg', status: 'failed' },
    { id: 'follow-up', assistant: true, mode: 'browse', text: '¿y las imágenes?', browserTask: 'Adjunta 423.jpg', status: 'interrupted' }
  ];
  const memory = recoverMemoryFromTasks(tasks);
  assert.equal(memory.taskId, 'follow-up');
  assert.match(memory.objective, /423[.]jpg/);
  assert.equal(memory.browserTask, 'Adjunta 423.jpg');
});

test('el mensaje de seguimiento actualiza la tarea activa sin cancelarla', () => {
  const task = { id: 'task-2', text: 'Publica el taladro', status: 'running' };
  const input = { text: 'Rellena título y precio' };
  const previous = compactMemory({ taskId: task.id, objective: task.text, browserTask: input.text,
    checkpoint: { notes: [{ dato: 'Precio 200000' }], url: 'https://facebook.com/marketplace/create/item' }, status: 'paused' });
  const memory = resumePausedTask(task, input, 'es Herramientas, sigue con la foto', previous);
  assert.equal(task.status, 'running');
  assert.deepEqual(task.followUps, ['es Herramientas, sigue con la foto']);
  assert.match(input.text, /Nueva instrucción del usuario: es Herramientas/);
  assert.equal(memory.notes[0].dato, 'Precio 200000');
  assert.equal(memory.url, 'https://facebook.com/marketplace/create/item');
  resumePausedTask(task, input, 'ahora adjunta la foto', memory);
  assert.match(input.text, /Publica|Rellena título y precio/);
  assert.match(input.text, /ahora adjunta la foto/);
});

test('el asistente recibe la memoria durable y marca la continuación', async () => {
  let payload;
  const assistant = new Assistant({ llm: { async complete({ user }) {
    payload = JSON.parse(user);
    return { data: { action: 'browse', task: 'Completa la foto del anuncio actual', continue: true } };
  } } });
  const memory = compactMemory({ taskId: 'task-3', objective: 'Publica el taladro', browserTask: 'Crear anuncio',
    checkpoint: { notes: [{ dato: 'Título y precio ya rellenados' }] }, status: 'interrupted' });
  const decision = await assistant.decide({ text: 'continúa con la foto', memory: memoryForPrompt(memory) });
  assert.equal(decision.continue, true);
  assert.equal(payload.memoria_tarea.objetivo_original, 'Publica el taladro');
  assert.equal(payload.memoria_tarea.datos_guardados[0].dato, 'Título y precio ya rellenados');
});

test('una instrucción nueva reanuda el navegador pausado sin perder el plan ni abrir de nuevo la página', async () => {
  let mode = 'agent';
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  let resume;
  const resumed = new Promise(resolve => { resume = resolve; });
  const seen = [];
  const checkpoints = [];
  let navigationCount = 0;
  let decisions = 0;
  const observation = { url: 'https://example.com/form', title: 'Formulario', text: 'Formulario abierto', elements: [] };
  const browser = {
    async start() {},
    async navigate() { navigationCount++; },
    async observe() { return observation; }
  };
  const llm = {
    configured: true,
    async complete({ system, user }) {
      const input = JSON.parse(user);
      if (system.includes('Eres el Coordinador')) return { data: { summary: 'Llenar el formulario', steps: ['Completar'], success: 'Listo', startUrl: null } };
      if (system.includes('Eres el Navegador')) {
        seen.push(input.tarea);
        return { data: ++decisions === 1
          ? { action: 'request_manual', reason: 'Falta un dato' }
          : { action: 'finish', summary: 'Listo', evidence: 'Formulario abierto' } };
      }
      if (system.includes('Eres el Verificador')) return { data: { success: true, evidence: 'Formulario abierto' } };
      throw new Error('Modelo inesperado');
    }
  };
  const task = { text: 'Completa el formulario', maxSteps: 5 };
  const agent = new BrowserAgent({
    browser, llm, config: { limits: { maxSteps: 5, taskTimeoutMs: 5000 } },
    control: { getMode: () => mode, setMode(value) { mode = value; if (value === 'manual') release(); }, waitForAgent: () => resumed },
    onCheckpoint: checkpoint => checkpoints.push(checkpoint)
  });
  const running = agent.run(task);
  await paused;
  task.text += '\nNueva instrucción del usuario: usa el dato corregido y sigue';
  mode = 'agent';
  resume();
  const result = await running;
  assert.equal(result.success, true);
  assert.equal(navigationCount, 0);
  assert.equal(decisions, 2);
  assert.match(seen[1], /dato corregido/);
  assert.deepEqual(checkpoints.map(item => item.status), ['running', 'paused', 'running', 'running', 'done']);
  assert.match(checkpoints.at(-1).plan.success, /dato corregido/);
});
