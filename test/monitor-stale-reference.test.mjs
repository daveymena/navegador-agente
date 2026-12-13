import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { BrowserController } from '../browser.mjs';
import { motivoDeRiesgo } from '../atlas-control.mjs';

const shell = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
test('el control visible conserva su referencia y no pasa al botón que aparece después', { skip: !shell }, async t => {
  const browser = await chromium.launch({ executablePath: shell, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<button id="next">Ver opciones</button><button>Publicar</button><output id="result"></output>');
  await page.locator('#next').evaluate(el => { el.onclick = () => { document.querySelector('#result').textContent = 'Opciones abiertas'; }; });
  const harness = { prepare: () => page, run: fn => fn(), config: { limits: {maxElements: 60, maxText: 500} }, titles: new Map(),
    tabList: () => [], dialogs: [], downloads: [], consoleErrors: [], syncPage: () => {} };
  const view = options => BrowserController.prototype.observe.call(harness, options);
  const first = await view();
  const ref = first.elements.find(e => e.name === 'Ver opciones').ref;
  await page.locator('#next').evaluate(el => el.insertAdjacentHTML('beforebegin', '<button>Enviar</button>'));
  const preserved = await view({ preserveRefs: true });
  assert.equal(preserved.elements.find(e => e.ref === ref).name, 'Ver opciones');
  assert.equal(preserved.elements.some(e => e.name === 'Enviar'), false);
  assert.equal(motivoDeRiesgo({type:'click', ref}, preserved), null);
  await page.locator('[data-agent-ref="' + ref + '"]').click();
  assert.equal(await page.locator('#result').innerText(), 'Opciones abiertas');
  await page.locator('#next').evaluate(el => el.remove());
  const removed = await view({ preserveRefs: true });
  assert.equal(removed.elements.find(e => e.ref === ref), undefined);
  const refreshed = await view();
  assert.match(motivoDeRiesgo({type:'click', ref}, refreshed), /Enviar/);
});
