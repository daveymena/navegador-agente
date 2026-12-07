// Este contrato solo describe el formulario local de prueba; no acepta URL, selectores ni comandos del modelo.
export const demoValues = Object.freeze({
  customer: 'Cliente de prueba',
  email: 'demo@example.com',
  service: 'Demostración',
  notes: 'Prueba del navegador con agente.'
});
export const demoControls = Object.freeze({
  customer: 'Nombre del cliente',
  email: 'Correo electrónico',
  service: 'Servicio',
  notes: 'Notas'
});
export const demoFields = Object.freeze(Object.keys(demoValues));
export const demoEvidence = 'Solicitud guardada para Cliente de prueba. Servicio: Demostración.';

export function validatePlan(response) {
  const order = response?.order;
  if (!response || Object.keys(response).some(key => key !== 'order') || !Array.isArray(order) || order.length !== demoFields.length ||
      new Set(order).size !== demoFields.length || order.some(field => !demoFields.includes(field))) {
    throw new Error('El plan no coincide con los campos permitidos. No se aplicó.');
  }
  // El planificador no decide valores, destinos, selectores ni acciones de envío.
  return [...order];
}

export function simulatedPlan() {
  return { order: ['email', 'customer', 'notes', 'service'] };
}
