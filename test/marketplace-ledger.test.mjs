import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMarketplaceLedger } from '../marketplace-ledger.mjs';
import { publishMarketplaceDraft } from '../marketplace-draft.mjs';

test('guarda la reserva y el resultado entre reinicios', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-ledger-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'registro.json');
  const ledger = createMarketplaceLedger(file);
  ledger.set('aprobacion-a:1', { estado: 'intentando' });
  assert.equal(createMarketplaceLedger(file).get('aprobacion-a:1').estado, 'intentando');
  ledger.set('aprobacion-a:1', { estado: 'publicada' });
  assert.equal(createMarketplaceLedger(file).get('aprobacion-a:1').estado, 'publicada');
  assert.deepEqual(fs.readdirSync(dir), ['registro.json']);
});

test('no traga fallas de escritura ni toma un archivo dañado como vacío', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-ledger-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fails = createMarketplaceLedger(path.join(dir, 'no-existe', 'registro.json'));
  assert.throws(() => fails.set('aprobacion-a:1', { estado: 'intentando' }));
  assert.throws(() => fails.get('aprobacion-a:1'));
  const file = path.join(dir, 'registro.json');
  fs.writeFileSync(file, '{');
  const result = await publishMarketplaceDraft({}, { productId: 1, aprobacion: 'aprobacion-a' },
    { ledger: createMarketplaceLedger(file) });
  assert.equal(result.step, 'registro_no_disponible');
  assert.equal(result.published, false);
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
});
