import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  startSite,
  formConfirmation,
  FORM_DEFAULTS,
  DYNAMIC_RESULT,
  POPUP_TITLE,
  POPUP_TEXT,
  DOWNLOAD_FILENAME,
  DOWNLOAD_CONTENT,
  IFRAME_RESULT,
  DIALOG_MESSAGE,
  DIALOG_ACCEPTED,
  DIALOG_DISMISSED
} from './fixtures/site.mjs';

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  return { response, text: await response.text() };
}

test('site: inicio con enlaces a todas las páginas del fixture', async () => {
  const site = await startSite();
  try {
    const { response, text } = await get(site.url + '/');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /text\/html/);
    assert.match(text, /Inicio del sitio de pruebas/);
    for (const [href, label] of [
      ['/form', 'Formulario de registro'],
      ['/dynamic', 'Contenido dinámico'],
      ['/popup', 'Abrir ventana emergente'],
      ['/download', 'Descargar informe'],
      ['/iframe', 'Página con iframe'],
      ['/dialog', 'Mostrar diálogo']
    ]) {
      assert.match(text, new RegExp('href="' + href.replace('/', '\\/') + '"'), 'falta el enlace ' + href);
      assert.ok(text.includes(label), 'falta el texto del enlace ' + label);
    }
  } finally {
    await site.close();
  }
});

test('site: formulario de registro con nombre, email, select, checkbox y textarea', async () => {
  const site = await startSite();
  try {
    const { response, text } = await get(site.url + '/form');
    assert.equal(response.status, 200);
    assert.match(text, /<form id="form-registro"/);
    assert.match(text, /id="nombre"[^>]*type="text"/);
    assert.match(text, /id="email"[^>]*type="email"/);
    assert.match(text, /<select id="servicio"/);
    for (const value of ['basico', 'premium', 'empresarial']) {
      assert.match(text, new RegExp('<option value="' + value + '"'));
    }
    assert.match(text, /id="terminos"[^>]*type="checkbox"/);
    assert.match(text, /<textarea id="notas"/);
    assert.match(text, /<button id="enviar" type="submit">Enviar registro<\/button>/);
    assert.match(text, /role="status"/);
    // La confirmación exacta que verifica la prueba E2E también se construye aquí.
    assert.equal(
      formConfirmation(),
      'Registro guardado para ' + FORM_DEFAULTS.name + '. Servicio: Premium. Correo: ' +
        FORM_DEFAULTS.email + '. Términos aceptados: sí. Notas: ' + FORM_DEFAULTS.notes
    );
    assert.equal(
      formConfirmation({ name: 'Ana', service: 'basico', terms: false, email: 'ana@example.com', notes: 'x' }),
      'Registro guardado para Ana. Servicio: Básico. Correo: ana@example.com. Términos aceptados: no. Notas: x'
    );
  } finally {
    await site.close();
  }
});

test('site: contenido dinámico aparece a los 400 ms', async () => {
  const site = await startSite();
  try {
    const { response, text } = await get(site.url + '/dynamic');
    assert.equal(response.status, 200);
    assert.match(text, /Cargando contenido/);
    assert.ok(text.includes('id="resultado"'));
    assert.match(text, /setTimeout\(function \(\) \{[\s\S]*\}, 400\)/);
    assert.ok(text.includes(DYNAMIC_RESULT), 'la página debe mostrar el resultado dinámico exacto');
  } finally {
    await site.close();
  }
});

test('site: popup con window.open y su ventana destino', async () => {
  const site = await startSite();
  try {
    const page = await get(site.url + '/popup');
    assert.match(page.text, /window\.open\('\/popup-target'/);
    assert.ok(page.text.includes('id="abrir-popup"'));
    const target = await get(site.url + '/popup-target');
    assert.equal(target.response.status, 200);
    assert.match(target.text, new RegExp('<title>' + POPUP_TITLE + '</title>'));
    assert.ok(target.text.includes(POPUP_TEXT));
    assert.match(target.text, /id="boton-popup"/);
  } finally {
    await site.close();
  }
});

test('site: enlace de descarga de un archivo de texto con Content-Disposition', async () => {
  const site = await startSite();
  try {
    const page = await get(site.url + '/download');
    assert.match(page.text, /href="\/files\/informe\.txt" download="informe\.txt"/);
    const file = await get(site.url + '/files/informe.txt');
    assert.equal(file.response.status, 200);
    assert.match(file.response.headers.get('content-type') || '', /text\/plain/);
    assert.equal(
      file.response.headers.get('content-disposition'),
      'attachment; filename="' + DOWNLOAD_FILENAME + '"'
    );
    assert.equal(file.text, DOWNLOAD_CONTENT);
  } finally {
    await site.close();
  }
});

test('site: iframe same-origin con botón que actualiza el resultado', async () => {
  const site = await startSite();
  try {
    const page = await get(site.url + '/iframe');
    assert.match(page.text, /<iframe id="marco" src="\/iframe-inner"/);
    const inner = await get(site.url + '/iframe-inner');
    assert.equal(inner.response.status, 200);
    assert.match(inner.text, /<button id="boton-iframe" type="button">Botón en iframe<\/button>/);
    assert.ok(inner.text.includes(IFRAME_RESULT));
    // Same-origin: el iframe puede leerse desde la página padre.
    assert.equal(new URL('/iframe-inner', site.url).origin, new URL(site.url).origin);
  } finally {
    await site.close();
  }
});

test('site: diálogo confirm con mensaje y resultado aceptado/cancelado', async () => {
  const site = await startSite();
  try {
    const { response, text } = await get(site.url + '/dialog');
    assert.equal(response.status, 200);
    assert.match(text, /window\.confirm\(/);
    assert.ok(text.includes(JSON.stringify(DIALOG_MESSAGE)));
    assert.ok(text.includes(JSON.stringify(DIALOG_ACCEPTED)));
    assert.ok(text.includes(JSON.stringify(DIALOG_DISMISSED)));
    assert.match(text, /id="resultado-dialogo"/);
  } finally {
    await site.close();
  }
});

test('site: puerto aleatorio con port 0, healthz y 404', async () => {
  const first = await startSite();
  const second = await startSite();
  try {
    assert.notEqual(first.port, second.port);
    assert.ok(first.port >= 1024);
    assert.equal(first.url.startsWith('http://127.0.0.1:'), true);
    const health = await get(first.url + '/healthz');
    assert.deepEqual(JSON.parse(health.text), { ok: true, fixture: 'site' });
    const missing = await get(first.url + '/no-existe');
    assert.equal(missing.response.status, 404);
    assert.match(missing.text, /Ruta no encontrada/);
  } finally {
    await first.close();
    await second.close();
  }
});
