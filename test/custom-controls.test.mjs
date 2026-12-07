import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startApp, API_TOKEN } from './helpers.mjs';
import { startSite } from './fixtures/site.mjs';
import { valuesMatch } from '../browser.mjs';

async function runAction(baseUrl, action, observe = true) {
  const response = await fetch(baseUrl + '/api/v1/browser/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_TOKEN },
    body: JSON.stringify({ action, observe })
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body;
}
function find(observation, predicate) {
  return (observation.elements || []).find(predicate);
}

test('formato de valores: moneda, teléfono y texto', () => {
  assert.equal(valuesMatch('200000', '$ 200 000'), true);
  assert.equal(valuesMatch('200000', '200.000 COP'), true);
  assert.equal(valuesMatch('3001234567', '+57 300 123 4567'), true);
  assert.equal(valuesMatch('Kit Taladro', 'Kit Taladro '), true);
  assert.equal(valuesMatch('200000', '300000'), false);
  assert.equal(valuesMatch('Producto A', 'Producto B'), false);
});

test('controles personalizados: combobox, switch, contenteditable y archivo oculto', { timeout: 150000 }, async () => {
  const site = await startSite();
  const app = await startApp({ label: 'custom-controls' });
  try {
    let result = await runAction(app.baseUrl, { type: 'goto', url: site.url + '/custom' });
    let observation = result.observation;
    const combo = find(observation, element => element.role === 'combobox' && /categor/i.test(element.name));
    const accept = find(observation, element => element.role === 'checkbox' && /aceptar/i.test(element.name));
    const description = find(observation, element => element.role === 'textbox' && /descrip/i.test(element.name));
    const fileInput = find(observation, element => element.type === 'file');
    const addPhotos = find(observation, element => element.role === 'button' && /a[nñ]adir fotos/i.test(element.name));
    assert.ok(combo, 'debe observar el combobox personalizado');
    assert.ok(accept, 'debe observar el switch/checkbox personalizado');
    assert.ok(description, 'debe observar el contenteditable');
    assert.ok(fileInput, 'debe observar el input de archivo oculto');
    assert.equal(fileInput.hidden, true);
    assert.match(fileInput.accept || '', /image/);
    assert.ok(addPhotos, 'debe observar el botón de añadir fotos');

    // Seleccionar en combobox personalizado
    result = await runAction(app.baseUrl, { type: 'select', ref: combo.ref, label: 'Muebles' });
    observation = result.observation;
    assert.match(observation.text, /Combo Categoría: Muebles/);

    // Combobox cuyas opciones son role="button" (patrón de Facebook)
    const statusCombo = find(observation, element => element.role === 'combobox' && /estado/i.test(element.name));
    assert.ok(statusCombo, 'debe observar el combobox Estado');
    result = await runAction(app.baseUrl, { type: 'select', ref: statusCombo.ref, label: 'Usado' });
    observation = result.observation;
    assert.match(observation.text, /Combo Estado: Usado/);

    // Marcar switch/checkbox personalizado
    result = await runAction(app.baseUrl, { type: 'check', ref: accept.ref });
    observation = result.observation;
    const acceptAfter = find(observation, element => element.role === 'checkbox' && /aceptar/i.test(element.name));
    assert.equal(acceptAfter.checked, true);
    assert.match(observation.text, /Aceptar condiciones: true/);

    // Rellenar contenteditable
    await runAction(app.baseUrl, { type: 'fill', ref: description.ref, value: 'Producto de prueba desde el agente' });
    result = await runAction(app.baseUrl, { type: 'extract', what: 'text', selector: '#descripcion' });
    assert.match(result.result.extract.value, /Producto de prueba desde el agente/);

    // Subir archivo en input oculto
    await mkdir(join(app.dataDir, 'uploads'), { recursive: true });
    await writeFile(join(app.dataDir, 'uploads', 'foto.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]));
    result = await runAction(app.baseUrl, { type: 'upload', ref: fileInput.ref, name: 'foto.png' });
    observation = result.observation;
    assert.match(observation.text, /Archivos: 1/);
    assert.match(observation.text, /foto\.png/);

    // Subir mediante el botón que abre el selector de archivos
    result = await runAction(app.baseUrl, { type: 'upload', ref: addPhotos.ref, name: 'foto.png' });
    assert.equal(result.ok, true);
    observation = result.observation;
    assert.match(observation.text, /foto\.png/);

    // Descargar una imagen de la página y subirla al formulario
    await runAction(app.baseUrl, { type: 'goto', url: site.url + '/images' });
    const imagesResult = await runAction(app.baseUrl, { type: 'extract', what: 'images' }, false);
    const images = imagesResult.result.extract.value;
    assert.ok(Array.isArray(images) && images.length > 0, 'debe extraer imágenes');
    const productImage = images.find(image => /\/files\/image\.png/.test(image.src));
    assert.ok(productImage, 'debe encontrar la imagen de producto');
    const saved = await runAction(app.baseUrl, { type: 'save', url: productImage.src, name: 'producto.png' });
    assert.ok(saved.result.saved && /\.png$/.test(saved.result.saved.name), JSON.stringify(saved.result));
    await runAction(app.baseUrl, { type: 'goto', url: site.url + '/custom' });
    // Volver a observar para obtener el ref del input de archivo actual
    const finalObservation = (await runAction(app.baseUrl, { type: 'goto', url: site.url + '/custom' })).observation;
    const finalFile = find(finalObservation, element => element.type === 'file');
    assert.ok(finalFile);
    result = await runAction(app.baseUrl, { type: 'upload', ref: finalFile.ref, name: saved.result.saved.name });
    observation = result.observation;
    assert.match(observation.text, /producto\.png/);
  } finally {
    await app.stop();
    await site.close();
  }
});
