/** Contexto compacto y durable de la última tarea de navegación. */
const limit = (value, size) => String(value ?? '').slice(0, size);

export function compactMemory({ taskId, objective, browserTask, checkpoint = {}, status = 'running' }) {
  const previous = checkpoint && typeof checkpoint === 'object' ? checkpoint : {};
  return {
    taskId: limit(taskId, 80),
    objective: limit(objective, 2000),
    browserTask: limit(browserTask, 2500),
    plan: previous.plan ? {
      summary: limit(previous.plan.summary, 500),
      success: limit(previous.plan.success, 500),
      steps: (previous.plan.steps || []).slice(0, 8).map(item => limit(item, 250))
    } : null,
    notes: (previous.notes || []).slice(-8).map(item => ({ url: limit(item.url, 500), dato: limit(item.dato, 1100) })),
    history: (previous.history || []).slice(-12).map(item => ({
      accion: limit(item.accion, 70), resultado: limit(item.resultado, 350), url: limit(item.url, 500)
    })),
    url: limit(previous.url, 500),
    status: limit(status, 32),
    updatedAt: Date.now()
  };
}

export function memoryForPrompt(memory) {
  if (!memory?.objective) return null;
  return {
    objetivo_original: memory.objective,
    instruccion_del_navegador: memory.browserTask,
    plan: memory.plan,
    datos_guardados: memory.notes?.slice(-6),
    pasos_recientes: memory.history?.slice(-8),
    pagina_actual: memory.url,
    estado: memory.status
  };
}

export function looksLikeFollowUp(text) {
  return /^(?:ahora|sigue|contin[uú]a|retoma|termina|corrige|cambia|agrega|a[nñ]ade|déjalo|dejalo|hazlo|usa\s+|pon\s+|vas\s+a\s+|es\s+(?:herramienta|nuevo)|publ[ií]calo|sube\s+la\s+foto|(?:¿?\s*[yi]\s+)?las?\s+(?:im[aá]genes|fotos))\b/i.test(String(text || '').trim());
}

export function recoverMemoryFromTasks(tasks = []) {
  const browserTasks = tasks.filter(task => task?.assistant && task.mode === 'browse');
  const latest = browserTasks.at(-1);
  if (!latest) return null;
  const related = browserTasks.slice(-8);
  const anchor = [...related].reverse().find(task => /https?:\/\//.test(task.text || '')) || latest;
  return compactMemory({
    taskId: latest.id,
    objective: looksLikeFollowUp(latest.text) ? anchor.text : latest.text,
    browserTask: latest.browserTask || anchor.browserTask || anchor.text,
    status: latest.status
  });
}

export function resumePausedTask(task, browserInput, instruction, previousMemory) {
  const clean = limit(instruction, 2000).trim();
  if (!task || !browserInput || !clean) return null;
  task.followUps = [...(task.followUps || []), clean].slice(-8);
  browserInput.baseText ||= browserInput.text;
  browserInput.text = [browserInput.baseText.slice(0, 2500),
    ...task.followUps.slice(-3).map(item => 'Nueva instrucción del usuario: ' + item)]
    .join('\n').slice(-5000);
  return compactMemory({
    taskId: task.id, objective: task.text, browserTask: browserInput.text,
    checkpoint: previousMemory, status: 'running'
  });
}
