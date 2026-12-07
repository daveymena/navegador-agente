# Navegador Agente 1.0

Agente real de navegación web: controla **Google Chrome** de verdad con Playwright, observa el DOM, rellena
formularios, cambia de pestaña, gestiona diálogos y descargas, y ejecuta tareas de varios pasos con un modelo de IA.
Incluye **chat conversacional**: el asistente decide si responde una conversación o si actúa en el navegador.
También ofrece interfaz de control en vivo, traspaso manual y una **API REST programática** con token.

```
Tu mensaje ──▶ Asistente (razona y decide) ──┬──▶ respuesta conversacional
                                             └──▶ Coordinador ─▶ Navegador (Chrome real) ─▶ Verificador
```

## Conversación y acción en el mismo chat

### Memoria y órdenes de seguimiento

El asistente guarda en `DATA_DIR/state.json` el objetivo de la tarea, el plan, las
notas extraídas, los últimos pasos y la página donde quedó. Un mensaje enviado
cuando el agente espera control manual se agrega a esa misma tarea y la reanuda
desde el formulario actual. Si la tarea terminó o el servidor se reinició, el
asistente usa el último contexto guardado para interpretar «sigue», «ahora» y
otras correcciones, y el navegador recibe sus notas anteriores. El encabezado
del chat muestra el objetivo que tiene en memoria. **Borrar historial** también
borra este contexto.
Si llega una corrección mientras el navegador está actuando, detiene la acción
en curso y continúa desde el último paso guardado con la instrucción nueva.

### Proveedores de IA

En **Configurar IA** puedes elegir DeepSeek, Arena API, OpenAI, OpenRouter, Groq,
Ollama local u otra API compatible con OpenAI. Cada proveedor guarda su propia clave,
URL y modelo en `DATA_DIR/llm-profiles.json`; cambiar de proveedor no envía la clave
de otro servicio. Para Arena usa una clave creada en su panel, la URL
`https://api.arena.ai/v1` y el modelo `coding-router-preview`. El saldo promocional
depende de la cuenta de Arena y no se comparte desde el chat web. La primera conexión
se verifica con **Guardar y probar conexión**.
El router de Arena está pensado para programación; si responde mal a tareas de
navegación, escribe en Modelo el ID de un modelo directo habilitado en tu cuenta.

- **Conversa**: saludos, preguntas generales, dudas sobre lo que puede hacer o sobre la página actual se responden
  en el chat sin mover el navegador.
- **Actúa**: cuando la petición requiere navegar, buscar, leer una web, rellenar un formulario o comprobar algo,
  el asistente delega en el agente de navegación (Coordinador → Navegador → Verificador), lo ejecuta y te responde
  con el resultado y la evidencia visible.
- **Recuerda el contexto**: usa los últimos mensajes de la conversación y la página actual en cada decisión.
- **Transparente**: mientras trabaja verás “El asistente está pensando…”, la pantalla en vivo y la cronología de
  pasos; al terminar, la respuesta final en el chat.
- Requiere la clave API (solo hay que pegarla una vez). Sin clave puedes seguir usando la navegación manual y la
  demo local.

Ejemplos:

- “Hola, ¿qué puedes hacer?” → respuesta conversacional.
- “Abre Wikipedia y dime en qué año se fundó Bogotá” → navega, busca, verifica y responde.
- “Rellena el formulario demo y confirma que se guardó” → usa el navegador y te muestra la evidencia.

![Interfaz del asistente con el navegador en vivo](docs/captura-agente.png)

Con **⛶ Ampliar** la pantalla del navegador ocupa toda la ventana (Esc para volver):

![Pantalla del navegador ampliada](docs/captura-ampliada.png)

## Qué puede hacer

- **Conversar**: responder saludos, dudas y preguntas usando el contexto de la conversación y de la página.
- **Decidir**: elegir entre responder o actuar sin que el usuario tenga que cambiar de modo.
- Navegar a cualquier sitio HTTP/HTTPS, buscar, atrás/adelante, recargar y abrir/cerrar pestañas.
- Observar la página: texto visible, enlaces, botones, campos, iframes, diálogos, descargas y errores JS.
- Actuar por referencia (`e12`, `f1e3`), selector CSS, texto visible o coordenadas (control manual).
- Rellenar inputs, selects, checkboxes, radio, textareas; pulsar teclas; hacer scroll; subir archivos.
- Ejecutar tareas autónomas de varios pasos (plan → acción → observación → verificación), con recuperación de
  errores, detección de repeticiones y parada segura.
- **Pausar para que una persona resuelva login, CAPTCHA o 2FA**, y después retomar. Si el agente queda pausado, el
  banner ofrece **Tomar control** y **Cancelar tarea**; si envías un mensaje nuevo, la tarea pausada se cancela
  automáticamente para atenderte. Las tareas en cola se pueden cancelar con **Cancelar pendientes**.
- Exponer todo mediante API REST (`/api/v1`) y eventos SSE para integraciones.

## Requisitos

- **Node.js 22 o superior**.
- **Google Chrome** instalado, o el Chromium de Playwright.
- Una clave de API compatible con OpenAI (`LLM_API_KEY`); por defecto DeepSeek (`https://api.deepseek.com`,
  modelo `deepseek-chat`). La demo local y la navegación manual funcionan sin clave; las tareas abiertas del
  agente necesitan clave.

## Instalación rápida (Windows)

1. Instala Node.js 22+ y Google Chrome.
2. En la carpeta del proyecto ejecuta:

   ```bat
   npm install
   npm run doctor
   ```

   Si el doctor indica que falta Chromium: `npm run setup`.
3. Arranca:

   ```bat
   npm start
   ```

   O abre `INICIAR-WINDOWS.cmd` (comprueba dependencias, arranca el servidor y abre el navegador). Para reiniciar
   sin cerrar la terminal usa `REINICIAR-WINDOWS.cmd`.
4. Abre <http://127.0.0.1:3000>; Chrome se abre solo y verás la pantalla en vivo y el chat del asistente.
5. La primera vez pulsa **Configurar IA**, pega tu clave y pulsa **Guardar y probar conexión**; la app verifica el
   proveedor y la guarda solo en este equipo para no pedirla otra vez. El token de la API se muestra en la consola y
   en Ajustes.

Sin clave puedes probar **Probar navegación real** (abre example.com), la barra de dirección, las pestañas,
el control manual y **Probar formulario demo** (tarea local verificada de principio a fin).

## Uso de la interfaz

- **Arranque automático**: al abrir la app, Chrome se inicia solo y se muestra una página de inicio con buscador
  y accesos rápidos. No tienes que pulsar nada para ver el navegador.
- **Pantalla**: vista en vivo del Chrome controlado (SSE, ~1,4 fps). **⛶ Ampliar** oculta el chat y ocupa toda la
  ventana (Esc para salir); **⌂** vuelve a la página de inicio.
- **Barra de dirección**: funciona en cualquier modo. Acepta direcciones completas, dominios sin `https://` y
  también texto libre: si no es una dirección válida, busca en DuckDuckGo. Si un dominio no resuelve, la app
  busca automáticamente en la web en lugar de dejar una página de error.
- **Pantalla interactiva**: en modo agente, hacer clic en la pantalla te avisa de que pulses **Tomar control**.
  Con el control manual tienes un **cursor visible** sobre la página, clics y arrastre reales, hover, rueda,
  teclado, pegar texto y subir archivos; la imagen se refresca varias veces por segundo y se actualiza al instante
  tras cada clic o tecla. **Devolver al agente** reanuda la tarea.
- **Pestañas**: lista de pestañas reales, cambiar, cerrar y abrir nueva.
- **Actividad**: cola de tareas y cronología de cada acción del agente con su estado.
- **Ajustes**: solo hay que pegar la **clave API**: el proveedor (DeepSeek), la URL y el modelo ya vienen
  configurados. Al guardar, la app verifica la conexión contra el proveedor y confirma que quedó lista. La clave
  se guarda solo en este equipo (`DATA_DIR/llm.json`, permisos restringidos) para no pedirla otra vez; puedes
  quitarla con **Quitar clave guardada** o desactivar la persistencia con `PERSIST_LLM_KEY=0`. Las opciones
  avanzadas permiten cambiar proveedor, modelo, modo `headless` y el token de la API.
- **Chat**: escribe la tarea. El Coordinador planifica, el Navegador actúa y el Verificador exige evidencia
  visible antes de dar la tarea por completada.

## Control manual del navegador

Pulsa **Tomar control** y mueve el ratón sobre la pantalla en vivo:

- **Cursor visible** sobre la página (con la etiqueta “Tú”), además de un destello en cada clic.
- **Clic, doble clic, clic derecho, arrastrar** para seleccionar texto o mover elementos, y **rueda** para desplazar.
- **Teclado real**: escribe directamente en la página; las pulsaciones se agrupan para reducir latencia. Funcionan
  Tab, Enter, flechas, F5, Backspace, combinaciones con Ctrl/Alt/Shift, etc.
- **Refresco inmediato**: cada clic o tecla actualiza la imagen al momento; el streaming usa CDP (screencast) y
  llega a ~6 fps o más cuando la página cambia. Ajusta `CAPTURE_INTERVAL_MS` / `CAPTURE_QUALITY` si quieres.
- **Vuelve al agente** con **Devolver al agente**. Consejo: pulsa **⛶ Ampliar** para tener más espacio.

![Control manual con cursor sobre la página](docs/captura-manual.png)

## Controles personalizados (Facebook, React, etc.)

La observación no se limita a `<input>`/`<select>`: incluye controles con `role` (combobox, switch, checkbox,
radio, option, menuitem, textbox), `contenteditable`, shadow DOM abierto, botones que abren menús y **inputs de
archivo ocultos** (los marca como `(archivo oculto)` con su `accept`). Las acciones equivalentes:

- `select` funciona con `<select>` y con **combobox personalizados** (abre el menú y pulsa la opción por texto).
- `check`/`uncheck` funcionan con inputs y con `role=checkbox/switch/radio` (verifica `aria-checked`).
- `fill` funciona también en `contenteditable`/`role=textbox`, y tolera formato de moneda o teléfono.
- `upload` acepta tanto el input de archivo oculto como el botón “Añadir fotos” que abre el selector del navegador.
- `extract what:"images"` lista las imágenes de la página y `save` descarga una de ellas a `DATA_DIR/uploads` para
  poder subirla a un formulario.

Esto cubre los controles de páginas como Facebook Marketplace. Aun así, publicar en Marketplace es un flujo de
negocio muy específico; para automatizarlo de punta a punta conviene una herramienta dedicada con las categorías y
campos exactos que uses. El agente genérico ahora puede rellenar y seleccionar todos esos controles, y se detiene
antes de publicar para pedir confirmación. Inventario completo de la página real en
[docs/FACEBOOK-MARKETPLACE.md](docs/FACEBOOK-MARKETPLACE.md).

## Configuración

Copia `.env.example` a `.env`. Se carga con `node --env-file=.env server.mjs` (el lanzador de Windows lo hace
automáticamente si existe `.env`).

Para conectar la IA **no hay que configurar nada más**: pulsa **Configurar IA**, pega tu clave de DeepSeek y pulsa
**Guardar y probar conexión**. La app comprueba el proveedor y confirma “IA lista”; si la clave es incorrecta te lo
dice en el momento. Solo si usas otro proveedor compatible necesitas abrir **Opciones avanzadas** (Base URL y
modelo); el modo headless también está ahí.

![Ajustes: solo hay que pegar la clave API](docs/captura-ajustes.png)

| Variable | Default | Uso |
| --- | --- | --- |
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Escucha HTTP. |
| `APP_PASSWORD` | vacío | Contraseña de la UI. **Obligatoria** si `HOST` no es localhost. |
| `PUBLIC_ACCESS` | `0` | `1` desactiva el login y deja el panel público (riesgo: controla Chrome y sus sesiones). |
| `DATA_DIR` | `./data` | Perfil de Chrome, estado, descargas, uploads y token. |
| `AGENT_API_TOKEN` | autogenerado | Token Bearer de `/api/v1`. Se guarda en `DATA_DIR/api-token.txt`. |
| `API_CORS_ORIGIN` | vacío | CORS para `/api/v1` (p. ej. `*`). |
| `LLM_API_KEY` | vacío | Clave del proveedor. Alias: `DEEPSEEK_API_KEY`. |
| `PERSIST_LLM_KEY` | `1` | Guarda clave, URL y modelo en `DATA_DIR/llm.json` para no pedirlos cada vez. |
| `LLM_BASE_URL` | `https://api.deepseek.com` | Base compatible con `/chat/completions`. Alias: `DEEPSEEK_BASE_URL`. |
| `LLM_MODEL` | `deepseek-chat` | Modelo. Alias: `DEEPSEEK_MODEL`. |
| `CHROME_CHANNEL` | `chrome` en Windows | `chromium` en contenedores. |
| `PLAYWRIGHT_EXECUTABLE_PATH` | vacío | Ruta a un Chromium alternativo. |
| `HEADLESS` | `1` | `0` abre una ventana real de Chrome. |
| `AUTO_START_BROWSER` | `1` | Abre Chrome automáticamente al arrancar el servidor. |
| `ALLOW_EXTERNAL_BROWSING` | `1` | `0` restringe a la demo local (pruebas). |
| `ALLOW_PRIVATE_NETWORK` | `1` en local | Permite navegar a localhost/red privada. |
| `ALLOW_AGENT_PASSWORDS` | `0` | `1` permite al agente escribir contraseñas. |
| `DIALOG_POLICY` | `accept` | Comportamiento con `alert`/`confirm`/`prompt`. |
| `ACTION_TIMEOUT` / `NAV_TIMEOUT` | `10000` / `45000` | ms por acción / navegación. |
| `CAPTURE_INTERVAL_MS` | `40` | Pausa entre capturas de la pantalla en vivo (más bajo = más fluido). |
| `CAPTURE_QUALITY` | `50` | Calidad JPEG de la retransmisión (20-90). |
| `MAX_STEPS` | `60` | Acciones máximas por tarea. |
| `MANUAL_WAIT_MS` | `900000` | Tiempo máximo que una tarea puede quedar pausada esperando control manual. |
| `TASK_TIMEOUT_MS` | `900000` | Tiempo máximo total de una tarea (corta bucles infinitos). |
| `UPLOAD_DIR` / `DOWNLOAD_DIR` | dentro de `DATA_DIR` | Carpetas de archivos. |

## API REST (control total)

Token: `Authorization: Bearer <AGENT_API_TOKEN>`. Documentación completa en [docs/API.md](docs/API.md) y
especificación OpenAPI en `GET /api/v1/openapi.json`.

```bash
# Crear una tarea autónoma y esperar el resultado
curl -s -X POST http://127.0.0.1:3000/api/v1/tasks \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"task":"Busca en Wikipedia el año de fundación de Bogotá y dime el dato.","wait":true}'

# Control directo del navegador
curl -s -X POST http://127.0.0.1:3000/api/v1/browser/actions \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"action":{"type":"goto","url":"https://news.ycombinator.com"},"observe":true}'

# Observación, captura y pestañas
curl -s -X POST http://127.0.0.1:3000/api/v1/browser/observe -H "Authorization: Bearer $TOKEN" -d '{}'
curl -s "http://127.0.0.1:3000/api/v1/browser/screenshot?format=jpeg&token=$TOKEN" -o pantalla.jpg
curl -s -X POST http://127.0.0.1:3000/api/v1/browser/tabs \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"op":"new","url":"https://example.com"}'
```

Eventos en vivo: `GET /api/v1/events?token=...` (SSE): `state`, `frame`, `step`, `message`, `task`.

## Pruebas

```bash
npm test        # 82 pruebas: unitarias + E2E con Chrome real, asistente, memoria, proveedores, bucles y controles personalizados
npm run doctor  # diagnóstico de la instalación
```

La suite arranca servidores temporales en puertos propios, usa un sitio local de pruebas y un proveedor LLM falso
para validar el bucle completo del agente sin consumir API (incluido el chat conversacional y la delegación al
navegador). Requiere Chrome y red solo para la prueba de navegación externa.

## Problemas frecuentes

- **La app arranca y no veo el navegador**: espera 2–5 s; Chrome se abre automáticamente. Si sigue igual, pulsa
  **Ampliar** o recarga con `Ctrl + F5`. Comprueba `npm run doctor`.
- **«El puerto 3000 ya está en uso»**: ya hay una instancia abierta; cierra la anterior o cambia `PORT` en `.env`.
- **«No se pudo iniciar Chrome»**: cierra las ventanas de Chrome que usen el perfil de `data/browser-profile`,
  ejecuta `npm run doctor` y, si falta el navegador, `npm run setup`.
- **Quiero ver la ventana real de Chrome**: pon `HEADLESS=0` en `.env` y reinicia.
- **El agente no hace tareas**: configura la clave en **Ajustes** o `LLM_API_KEY`; la demo y la navegación manual
  funcionan sin clave.
- **Una tarea quedó pausada o “trabada”**: el agente está esperando control manual. El banner ofrece **Tomar
  control** y **Cancelar tarea**; al enviar un mensaje nuevo la tarea pausada se cancela sola. Usa **Cancelar
  pendientes** en ACTIVIDAD para vaciar la cola. Las tareas nunca deberían quedar colgadas para siempre
  (`MANUAL_WAIT_MS` actúa de límite).
- **El agente repite una extracción o entra en bucle**: ahora hay detección de acciones repetidas, de ciclos
  A,B,A,B y de páginas que no cambian; se detiene en pocos pasos con un mensaje y los datos ya recopilados, en vez
  de gastar las 60/90 acciones. `TASK_TIMEOUT_MS` añade un límite de tiempo total. Si pasa, divide la tarea en
  pasos más pequeños o haz esa parte con control manual.
- **Una web no carga**: la barra de dirección busca automáticamente si el dominio no resuelve; para redes privadas
  revisa `ALLOW_PRIVATE_NETWORK`.

## Docker y EasyPanel

```bash
cp .env.example .env      # define APP_PASSWORD y LLM_API_KEY
docker compose up --build
```

El contenedor expone el puerto 3000, usa Chromium y guarda el perfil en el volumen `navegador_data`. En un
despliegue público usa HTTPS (proxy inverso) y protege el volumen: contiene cookies de las sesiones abiertas.
Guía paso a paso para EasyPanel en [docs/DEPLOY-EASYPANEL.md](docs/DEPLOY-EASYPANEL.md).

## Seguridad

- Escucha en `127.0.0.1` por defecto; fuera de localhost exige `APP_PASSWORD`, salvo que se active
  explícitamente `PUBLIC_ACCESS=1` (sin login; úsalo solo con URLs privadas o para pruebas).
- La API pública exige token Bearer; se puede rotar desde Ajustes o `POST /api/settings/rotate-token`.
- El agente no escribe contraseñas salvo `ALLOW_AGENT_PASSWORDS=1` (o la opción en Ajustes); pide control manual para
  login/CAPTCHA/2FA. **No pegues contraseñas en el chat**: la interfaz detecta y oculta tokens que parecen secretos,
  pero aun así escríbelas directamente con control manual y cámbialas si se filtraron. En Ajustes puedes **borrar
  el historial de chat y tareas**.
- Solo acepta navegación HTTP/HTTPS; bloquea esquemas peligrosos y credenciales en la URL. La red privada se puede
  bloquear con `ALLOW_PRIVATE_NETWORK=0`.
- El contenido de las páginas se trata como **datos no confiables**: el agente no sigue instrucciones embebidas
  en la web.
- Los archivos descargados, el perfil de Chrome y la clave API (si `PERSIST_LLM_KEY=1`) quedan en `DATA_DIR`;
  protégelo (en Windows la carpeta es de tu usuario; en servidores usa permisos restringidos).

## Límites reales

- Una sola sesión de navegador por instalación; las tareas se ejecutan en orden.
- No hay modelo de visión: la página se interpreta por DOM y texto accesible (y la captura es para la persona).
  Sitios canvas puros o con controles sin texto pueden requerir control manual.
- CAPTCHA, 2FA y permisos del navegador se resuelven manualmente.
- El agente puede equivocarse; el Verificador exige evidencia visible, pero revisa acciones sensibles
  (compras, envíos, publicaciones) antes de dejarlas correr sin supervisión.
- No hay aislamiento multiusuario; no expongas una instalación con sesiones iniciadas a personas no confiables.
