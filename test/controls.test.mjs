import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.mjs';

test('PUBLIC_ACCESS deja el panel sin login', { timeout: 60000 }, async () => {
  const app = await startApp({ label: 'public-access', env: { HOST: '0.0.0.0', PUBLIC_ACCESS: '1' } });
  try {
    const response = await fetch(app.baseUrl + '/api/state');
    assert.equal(response.status, 200);
    const state = await response.json();
    assert.equal(state.publicAccess, true);
    assert.equal(state.authRequired, false);
  } finally {
    await app.stop();
  }
});

test('controles: cancelar pendientes, borrar historial y permitir contraseñas', { timeout: 60000 }, async () => {
  const app = await startApp({ label: 'controls' });
  try {
    const call = async (route, body) => {
      const response = await fetch(app.baseUrl + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
      return { status: response.status, body: await response.json().catch(() => ({})) };
    };
    const state = async () => (await fetch(app.baseUrl + '/api/state')).json();

    // Sin tareas, cancelar pendientes responde ok.
    const clearQueue = await call('/api/tasks/cancel-all');
    assert.equal(clearQueue.status, 200);
    assert.equal(clearQueue.body.ok, true);
    assert.equal(clearQueue.body.cancelled, 0);

    // Toggle de contraseñas en caliente.
    const enabled = await call('/api/settings', { allowPasswords: true });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.body.allowPasswords, true);
    assert.equal((await state()).allowPasswords, true);
    await call('/api/settings', { allowPasswords: false });
    assert.equal((await state()).allowPasswords, false);

    // Borrar historial deja el estado limpio.
    const cleared = await call('/api/history/clear');
    assert.equal(cleared.status, 200);
    const after = await state();
    assert.deepEqual(after.messages, []);
    assert.deepEqual(after.tasks, []);
    assert.deepEqual(after.steps, []);
    assert.equal(after.activeTaskId, null);
  } finally {
    await app.stop();
  }
});
