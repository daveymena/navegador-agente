// Pruebas del contrato del formulario demo (`planner-lab.mjs`), que se conserva.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  demoFields,
  demoValues,
  demoControls,
  demoEvidence,
  validatePlan,
  simulatedPlan
} from '../planner-lab.mjs';

test('planner: campos, valores, controles y evidencia del contrato demo', () => {
  assert.deepEqual(demoFields, ['customer', 'email', 'service', 'notes']);
  assert.deepEqual(demoControls, {
    customer: 'Nombre del cliente',
    email: 'Correo electrónico',
    service: 'Servicio',
    notes: 'Notas'
  });
  assert.deepEqual(demoValues, {
    customer: 'Cliente de prueba',
    email: 'demo@example.com',
    service: 'Demostración',
    notes: 'Prueba del navegador con agente.'
  });
  assert.equal(demoEvidence, 'Solicitud guardada para Cliente de prueba. Servicio: Demostración.');
  assert(Object.isFrozen(demoValues));
  assert(Object.isFrozen(demoControls));
  assert(Object.isFrozen(demoFields));
});

test('planner: el plan simulado es válido y copia el orden sin mutar la fuente', () => {
  const plan = simulatedPlan();
  assert.deepEqual(validatePlan(plan), ['email', 'customer', 'notes', 'service']);
  const copy = validatePlan(plan);
  copy.reverse();
  assert.deepEqual(plan.order, ['email', 'customer', 'notes', 'service']);
});

test('planner: rechaza instrucciones ajenas, campos inválidos, repetidos o incompletos', () => {
  for (const value of [
    { order: ['email', 'email', 'notes', 'service'] },
    { order: ['email', 'customer', 'notes', 'publicar'] },
    { order: ['email', 'customer', 'notes'] },
    { order: ['email', 'customer', 'notes', 'service', 'extra'] },
    { order: ['email', 'customer', 'notes', 'service'], action: 'goto' },
    { order: ['email', 'customer', 'notes', 'service'], url: 'https://evil.example' },
    { order: [] },
    { order: 'email' },
    null,
    undefined
  ]) {
    assert.throws(() => validatePlan(value), /no coincide/, JSON.stringify(value));
  }
});
