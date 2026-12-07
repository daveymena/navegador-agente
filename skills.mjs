/** Catálogo de habilidades y guía de selección para cada tarea del agente. */

export const CAPABILITIES = Object.freeze([
  {
    id: 'reasoning',
    name: 'Análisis y planificación',
    description: 'Convierte el objetivo en pasos, dependencias y una condición de éxito comprobable.'
  },
  {
    id: 'research',
    name: 'Investigación web',
    description: 'Busca instrucciones y documentación cuando una página o flujo no se entiende.'
  },
  {
    id: 'navigation',
    name: 'Navegación completa',
    description: 'Usa pestañas, enlaces, formularios, menús, teclado, scroll y arrastre.'
  },
  {
    id: 'forms',
    name: 'Formularios y validación',
    description: 'Inspecciona campos, opciones, errores de validación y la causa de botones desactivados.'
  },
  {
    id: 'files',
    name: 'Archivos e imágenes',
    description: 'Busca, descarga y adjunta archivos solicitados y comprueba que quedaron listos.'
  },
  {
    id: 'programming',
    name: 'Lógica y programación',
    description: 'Analiza problemas, explica soluciones y escribe o corrige código en la conversación.'
  },
  {
    id: 'recovery',
    name: 'Diagnóstico y recuperación',
    description: 'Identifica la causa de un fallo, cambia de táctica y prueba una ruta alternativa.'
  },
  {
    id: 'verification',
    name: 'Verificación con evidencia',
    description: 'Comprueba el estado real de la página antes de declarar que una tarea terminó.'
  }
]);

const SKILLS = Object.freeze([
  {
    id: 'reasoning',
    triggers: [],
    instruction: 'Descompón la meta en pasos observables y define qué evidencia demostraría el éxito. Resuelve preguntas de lógica y programación con una explicación clara y código cuando corresponda.'
  },
  {
    id: 'navigation',
    triggers: [],
    instruction: 'Usa observaciones recientes para elegir controles por nombre y rol. Si un control está fuera de vista, desplázate; si es un menú, ábrelo y lee sus opciones; usa pestañas, teclado, espera o arrastre cuando ayude.'
  },
  {
    id: 'research',
    triggers: /investig|averigu|busca|documentaci|cómo se hace|como se hace|no sé cómo|no se como|bloquead|error|fall[oa]|alternativa/i,
    instruction: 'Si no conoces un flujo o una acción falla, investiga antes de rendirte: usa la búsqueda web, prioriza documentación oficial o instrucciones del sitio, extrae los pasos pertinentes y vuelve a la tarea con esa información.'
  },
  {
    id: 'forms',
    triggers: /formulario|campo|registro|registr|categor|desplegable|select|enviar|public|pedido|pago|checkout|marketplace/i,
    instruction: 'Para formularios, inspecciona sus campos y estados con extract forms o extract diagnostics. Corrige campos inválidos, descubre por qué el botón está desactivado y verifica cada valor después de escribirlo.'
  },
  {
    id: 'files',
    triggers: /archivo|imagen|foto|adjunt|subir|cargar|descarg|upload|documento/i,
    instruction: 'Para archivos e imágenes, confirma el campo correcto, revisa tipo y tamaño admitidos, selecciona el archivo pedido y verifica la vista previa o el estado adjunto.'
  },
  {
    id: 'programming',
    triggers: /program|código|codigo|javascript|typescript|python|node|bug|depur|función|funcion|algoritmo|lógica|logica|script|html|css|api|repositorio/i,
    instruction: 'En tareas de programación, razona desde el error y el contexto, consulta documentación oficial si la versión importa, identifica la causa antes de proponer cambios y valida la solución con un ejemplo reproducible. No afirmes haber editado o ejecutado archivos si no se hizo.'
  },
  {
    id: 'recovery',
    triggers: /fall[oa]|error|no funciona|no sirve|no carga|atasc|repet|bloquead|correg|arregl|alternativa/i,
    instruction: 'Ante un bloqueo, revisa la URL, el texto visible, los campos, los errores y el resultado de la última acción. Formula una causa probable, elige una táctica distinta y pruébala. No repitas la misma acción sin cambio; usa la búsqueda web cuando falte el procedimiento.'
  },
  {
    id: 'verification',
    triggers: [],
    instruction: 'Comprueba el resultado solicitado en la página actual y cita evidencia visible. Informa con precisión qué se hizo, qué quedó pendiente y qué siguiente paso concreto se recomienda.'
  }
]);

export function selectSkills(task = '') {
  const text = String(task || '');
  return SKILLS.filter(skill => !skill.triggers || skill.triggers.length === 0 || skill.triggers.test(text));
}

export function formatSkills(task = '') {
  return selectSkills(task).map(skill => '- ' + skill.instruction).join('\n');
}

export function listCapabilities() {
  return CAPABILITIES.map(({ id, name, description }) => ({ id, name, description }));
}
