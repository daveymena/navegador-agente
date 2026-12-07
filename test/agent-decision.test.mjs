import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeDecision, explicitImageUrl, explicitProductUrl } from '../agent.mjs';
import { normalizeAction } from '../actions.mjs';

test('el navegador conserva las acciones de guardar, subir e inspeccionar formularios', () => {
  for (const raw of [
    { action: 'save', url: 'https://example.com/foto.jpg', name: 'foto.jpg' },
    { action: 'upload', ref: 'e8', name: 'foto.jpg' },
    { action: 'extract', what: 'forms' },
    { action: 'search', query: 'cómo llenar formulario' },
    { action: 'drag', ref: 'e2', toRef: 'e3' }
  ]) {
    const decision = normalizeDecision(raw);
    assert.equal(decision.type, raw.action);
    for (const [key, value] of Object.entries(raw)) {
      if (key !== 'action') assert.equal(decision[key], value);
    }
    assert.equal(normalizeAction(decision).type, raw.action);
  }
});

test('identifica la URL explícita de la imagen solicitada antes de subirla', () => {
  const task = 'Ficha https://ventasproia.com/tienda/sofia-premium/producto/423. Imagen https://ventasproia.com/images/products/423.jpg .';
  assert.equal(explicitImageUrl(task, '423.jpg'), 'https://ventasproia.com/images/products/423.jpg');
  assert.equal(explicitImageUrl(task, 'otro.jpg'), null);
  assert.equal(explicitProductUrl(task), 'https://ventasproia.com/tienda/sofia-premium/producto/423');
});
