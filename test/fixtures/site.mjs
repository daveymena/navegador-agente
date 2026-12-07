/**
 * Servidor HTTP local multi-página para las pruebas E2E del Navegador Agente.
 *
 * No usa dependencias externas. Cada instancia escucha en un puerto aleatorio
 * (port: 0) y expone `{ url, host, port, close }`.
 *
 * Páginas:
 *   /              inicio con enlaces de navegación
 *   /form          formulario de registro (nombre, email, select, checkbox, textarea)
 *   /dynamic       contenido dinámico que aparece a los 400 ms
 *   /popup         botón que abre una ventana emergente con window.open
 *   /download      enlace de descarga de un archivo de texto
 *   /iframe        iframe same-origin con un botón interactuable
 *   /dialog        botón que dispara window.confirm()
 */

import http from 'node:http';
import { once } from 'node:events';

export const SERVICE_LABELS = Object.freeze({
  basico: 'Básico',
  premium: 'Premium',
  empresarial: 'Empresarial'
});

/** Valores por defecto que usan las pruebas para completar el formulario. */
export const FORM_DEFAULTS = Object.freeze({
  name: 'Cliente de prueba',
  email: 'cliente@example.com',
  service: 'premium',
  terms: true,
  notes: 'Solicitud de prueba.'
});

/** Confirmación exacta que muestra /form al enviarse correctamente. */
export function formConfirmation(values = {}) {
  const merged = { ...FORM_DEFAULTS, ...values };
  const label = SERVICE_LABELS[merged.service] || String(merged.service);
  const terms = merged.terms === true || merged.terms === 'on' ? 'sí' : 'no';
  return 'Registro guardado para ' + merged.name + '. Servicio: ' + label +
    '. Correo: ' + merged.email + '. Términos aceptados: ' + terms +
    '. Notas: ' + merged.notes;
}

export const DYNAMIC_RESULT = 'Resultado dinámico listo.';
export const POPUP_TITLE = 'Ventana emergente de prueba';
export const POPUP_TEXT = 'Contenido de la ventana emergente.';
export const DOWNLOAD_FILENAME = 'informe.txt';
export const DOWNLOAD_CONTENT = 'Informe de prueba del Navegador Agente.\nSegunda línea del informe.\n';
export const PIXEL_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
export const IFRAME_RESULT = 'Iframe interactuado.';
export const DIALOG_MESSAGE = '¿Confirmas la acción de prueba?';
export const DIALOG_ACCEPTED = 'Diálogo aceptado.';
export const DIALOG_DISMISSED = 'Diálogo cancelado.';

const STYLE = `
  body { font-family: system-ui, sans-serif; margin: 2rem; max-width: 52rem; line-height: 1.5; }
  nav ul { padding-left: 1.2rem; }
  label { display: block; margin-top: .75rem; font-weight: 600; }
  input, select, textarea { display: block; margin-top: .25rem; min-width: 18rem; padding: .35rem; }
  input[type=checkbox] { display: inline; min-width: auto; margin-left: .4rem; }
  button { margin-top: 1rem; padding: .5rem 1rem; }
  #status, #resultado, #resultado-dialogo { margin-top: 1rem; padding: .75rem; background: #e8f5e9; border: 1px solid #2e7d32; }
  iframe { border: 1px solid #666; margin-top: 1rem; }
  [hidden] { display: none !important; }
  .combo { border: 1px solid #666; padding: .4rem; width: 18rem; cursor: pointer; }
  .listbox { border: 1px solid #666; width: 18rem; margin-top: .2rem; background: #fff; }
  .listbox [role=option] { padding: .35rem .5rem; cursor: pointer; }
  .listbox [role=option]:hover { background: #eee; }
  .switch { display: inline-block; border: 1px solid #666; padding: .3rem .8rem; cursor: pointer; }
  .editable { border: 1px solid #666; min-height: 3rem; padding: .4rem; width: 18rem; }
`;

function page(title, body) {
  return '<!doctype html>\n<html lang="es"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title + '</title><style>' + STYLE + '</style></head><body>' +
    body + '</body></html>';
}

function homePage() {
  return page('Sitio de pruebas · Inicio', `
    <h1>Inicio del sitio de pruebas</h1>
    <p id="inicio">Página principal del fixture local del Navegador Agente.</p>
    <nav aria-label="Páginas del fixture">
      <ul>
        <li><a href="/form">Formulario de registro</a></li>
        <li><a href="/dynamic">Contenido dinámico</a></li>
        <li><a href="/popup">Abrir ventana emergente</a></li>
        <li><a href="/download">Descargar informe</a></li>
        <li><a href="/iframe">Página con iframe</a></li>
        <li><a href="/dialog">Mostrar diálogo</a></li>
        <li><a href="/custom">Controles personalizados (estilo Facebook)</a></li>
      </ul>
    </nav>
  `);
}

function formPage() {
  return page('Formulario de registro', `
    <h1>Formulario de registro</h1>
    <p><a href="/">Inicio</a></p>
    <form id="form-registro" novalidate>
      <label for="nombre">Nombre</label>
      <input id="nombre" name="nombre" type="text" autocomplete="off" required>
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="off" required>
      <label for="servicio">Servicio</label>
      <select id="servicio" name="servicio" required>
        <option value="">Selecciona un servicio</option>
        <option value="basico">Básico</option>
        <option value="premium">Premium</option>
        <option value="empresarial">Empresarial</option>
      </select>
      <label for="terminos">
        <input id="terminos" name="terminos" type="checkbox"> Acepto los términos
      </label>
      <label for="notas">Notas</label>
      <textarea id="notas" name="notas" rows="3"></textarea>
      <button id="enviar" type="submit">Enviar registro</button>
    </form>
    <div id="status" role="status" aria-live="polite" hidden></div>
    <script>
      (function () {
        var form = document.getElementById('form-registro');
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          var nombre = document.getElementById('nombre').value.trim();
          var email = document.getElementById('email').value.trim();
          var servicio = document.getElementById('servicio').value;
          var terminos = document.getElementById('terminos').checked;
          var notas = document.getElementById('notas').value.trim();
          if (!nombre || !email || !servicio) return;
          var label = { basico: 'Básico', premium: 'Premium', empresarial: 'Empresarial' }[servicio] || servicio;
          var status = document.getElementById('status');
          status.textContent = 'Registro guardado para ' + nombre + '. Servicio: ' + label +
            '. Correo: ' + email + '. Términos aceptados: ' + (terminos ? 'sí' : 'no') +
            '. Notas: ' + notas;
          status.hidden = false;
        });
      })();
    </script>
  `);
}

function dynamicPage() {
  const result = JSON.stringify(DYNAMIC_RESULT);
  return page('Contenido dinámico', `
    <h1>Contenido dinámico</h1>
    <p><a href="/">Inicio</a></p>
    <p id="estado">Cargando contenido…</p>
    <div id="resultado" role="status" hidden></div>
    <script>
      setTimeout(function () {
        var estado = document.getElementById('estado');
        if (estado) estado.remove();
        var resultado = document.getElementById('resultado');
        resultado.textContent = ${result};
        resultado.hidden = false;
        document.body.dataset.dynamic = 'ready';
      }, 400);
    </script>
  `);
}

function popupPage() {
  return page('Ventana emergente', `
    <h1>Ventana emergente</h1>
    <p><a href="/">Inicio</a></p>
    <button id="abrir-popup" type="button"
      onclick="window.open('/popup-target', 'ventana-prueba', 'width=520,height=420')">Abrir ventana emergente</button>
  `);
}

function popupTargetPage() {
  return page(POPUP_TITLE, `
    <h1>${POPUP_TITLE}</h1>
    <p id="popup-texto">${POPUP_TEXT}</p>
    <button id="boton-popup" type="button">Botón de la ventana emergente</button>
  `);
}

function downloadPage() {
  return page('Descarga de informe', `
    <h1>Descarga de informe</h1>
    <p><a href="/">Inicio</a></p>
    <a id="descargar" href="/files/informe.txt" download="${DOWNLOAD_FILENAME}">Descargar informe</a>
  `);
}

function iframePage() {
  return page('Página con iframe', `
    <h1>Página con iframe</h1>
    <p><a href="/">Inicio</a></p>
    <iframe id="marco" src="/iframe-inner" title="Marco interno de pruebas" width="480" height="220"></iframe>
  `);
}

function iframeInnerPage() {
  const result = JSON.stringify(IFRAME_RESULT);
  return page('Iframe interno', `
    <h1>Contenido del iframe</h1>
    <button id="boton-iframe" type="button">Botón en iframe</button>
    <div id="iframe-resultado" role="status" hidden></div>
    <script>
      document.getElementById('boton-iframe').addEventListener('click', function () {
        var resultado = document.getElementById('iframe-resultado');
        resultado.textContent = ${result};
        resultado.hidden = false;
      });
    </script>
  `);
}

function dialogPage() {
  const message = JSON.stringify(DIALOG_MESSAGE);
  const accepted = JSON.stringify(DIALOG_ACCEPTED);
  const dismissed = JSON.stringify(DIALOG_DISMISSED);
  return page('Diálogo de confirmación', `
    <h1>Diálogo de confirmación</h1>
    <p><a href="/">Inicio</a></p>
    <button id="abrir-dialogo" type="button"
      onclick="aceptarDialogo()">Mostrar confirmación</button>
    <p id="resultado-dialogo" role="status" hidden></p>
    <script>
      function aceptarDialogo() {
        var aceptado = window.confirm(${message});
        var resultado = document.getElementById('resultado-dialogo');
        resultado.textContent = aceptado ? ${accepted} : ${dismissed};
        resultado.hidden = false;
      }
    </script>
  `);
}

function notFoundPage(pathname) {
  return page('No encontrado', '<h1>404</h1><p>Ruta no encontrada: ' + pathname + '</p>');
}

function html(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function imagesPage() {
  return page('Imágenes', `
    <h1>Imágenes de producto</h1>
    <p><a href="/">Inicio</a></p>
    <img src="/files/image.png" alt="Producto de prueba" width="240" height="240">
  `);
}

function customPage() {  return page('Controles personalizados', `
    <h1>Controles personalizados (estilo Facebook)</h1>
    <p><a href="/">Inicio</a></p>
    <label>Categoría</label>
    <div id="categoria" role="combobox" aria-label="Categoría" aria-expanded="false" aria-controls="categoria-lista" class="combo" tabindex="0">Elige una categoría</div>
    <div id="categoria-lista" role="listbox" aria-label="Opciones de categoría" class="listbox" hidden>
      <div role="option" data-value="muebles" tabindex="-1">Muebles</div>
      <div role="option" data-value="electronica" tabindex="-1">Electrónica</div>
      <div role="option" data-value="ropa" tabindex="-1">Ropa</div>
    </div>

    <label>Estado</label>
    <div id="estado" role="combobox" aria-label="Estado" aria-expanded="false" aria-controls="estado-lista" class="combo" tabindex="0">Elige estado</div>
    <div id="estado-lista" role="listbox" aria-label="Opciones de estado" class="listbox" hidden>
      <div role="button" tabindex="-1">Nuevo</div>
      <div role="button" tabindex="-1">Usado</div>
    </div>

    <label>Aceptar condiciones</label>
    <div id="aceptar" role="checkbox" aria-checked="false" aria-label="Aceptar condiciones" class="switch" tabindex="0">No</div>

    <label>Descripción</label>
    <div id="descripcion" role="textbox" aria-label="Descripción" contenteditable="true" class="editable"></div>

    <label>Fotos</label>
    <input id="fotos" type="file" accept="image/*" multiple aria-label="Fotos" style="display:none">
    <button id="add-fotos" type="button">Añadir fotos</button>

    <div id="resultado" role="status"></div>
    <script>
      function setupCombo(id, listId) {
        const combo = document.getElementById(id);
        const list = document.getElementById(listId);
        combo.addEventListener('click', () => {
          const open = list.hidden;
          list.hidden = !open;
          combo.setAttribute('aria-expanded', String(open));
        });
        for (const option of list.querySelectorAll('[role="option"], [role="button"]')) {
          option.addEventListener('click', () => {
            combo.textContent = option.textContent;
            combo.dataset.value = option.dataset.value || option.textContent;
            combo.setAttribute('aria-expanded', 'false');
            list.hidden = true;
            document.getElementById('resultado').textContent = 'Combo ' + combo.getAttribute('aria-label') + ': ' + option.textContent;
          });
        }
      }
      setupCombo('categoria', 'categoria-lista');
      setupCombo('estado', 'estado-lista');
      const aceptar = document.getElementById('aceptar');
      aceptar.addEventListener('click', () => {
        const next = aceptar.getAttribute('aria-checked') !== 'true';
        aceptar.setAttribute('aria-checked', String(next));
        aceptar.textContent = next ? 'Sí' : 'No';
        document.getElementById('resultado').textContent = 'Aceptar condiciones: ' + next;
      });
      document.getElementById('fotos').addEventListener('change', event => {
        document.getElementById('resultado').textContent = 'Archivos: ' + event.target.files.length + ' · ' + [...event.target.files].map(f => f.name).join(', ');
      });
      document.getElementById('add-fotos').addEventListener('click', () => document.getElementById('fotos').click());
    </script>
  `);
}

function handle(req, res) {
  let pathname = '/';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    pathname = '/';
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    return res.end('Método no permitido.');
  }
  switch (pathname) {
    case '/':
      return html(res, 200, homePage());
    case '/form':
      return html(res, 200, formPage());
    case '/dynamic':
      return html(res, 200, dynamicPage());
    case '/popup':
      return html(res, 200, popupPage());
    case '/popup-target':
      return html(res, 200, popupTargetPage());
    case '/download':
      return html(res, 200, downloadPage());
    case '/iframe':
      return html(res, 200, iframePage());
    case '/iframe-inner':
      return html(res, 200, iframeInnerPage());
    case '/dialog':
      return html(res, 200, dialogPage());
    case '/custom':
      return html(res, 200, customPage());
    case '/images':
      return html(res, 200, imagesPage());
    case '/files/image.png':
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': PIXEL_PNG.length,
        'Cache-Control': 'no-store'
      });
      return res.end(PIXEL_PNG);
    case '/files/informe.txt':
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="' + DOWNLOAD_FILENAME + '"',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(DOWNLOAD_CONTENT)
      });
      return res.end(DOWNLOAD_CONTENT);
    case '/favicon.ico':
      res.writeHead(204);
      return res.end();
    case '/healthz':
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, fixture: 'site' }));
    default:
      return html(res, 404, notFoundPage(pathname));
  }
}

/**
 * Inicia el sitio de pruebas.
 * @param {{port?: number, host?: string}} [options]
 * @returns {Promise<{url: string, host: string, port: number, close: () => Promise<void>}>}
 */
export async function startSite({ port = 0, host = '127.0.0.1' } = {}) {
  const server = http.createServer(handle);
  server.listen(port, host);
  await once(server, 'listening');
  const address = server.address();
  const actualPort = address.port;
  let closed = false;
  return {
    url: 'http://' + host + ':' + actualPort,
    host,
    port: actualPort,
    async close() {
      if (closed) return;
      closed = true;
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
  };
}
