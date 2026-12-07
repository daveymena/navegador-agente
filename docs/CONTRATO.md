# Contrato técnico · Navegador Agente v1.0

Documento de coordinación del equipo. Define los módulos, el contrato HTTP y las reglas que deben respetar
la UI (`public/*`) y la suite de pruebas (`test/*`). El servidor y los módulos del núcleo los implementa el Lead.

## Objetivo

Convertir la demo aislada en un agente real de navegación web sobre Chrome/Playwright con:

- Navegación externa real, pestañas, historial, formularios, selects, checkboxes, diálogos, descargas y subidas.
- Observación estructurada del DOM con referencias estables (`e12`, `f1e3`) y texto visible.
- Agente multi-paso (Coordinador → Navegador → Verificador) con recuperación de errores y parada segura.
- API REST pública con token para control programático total.
- UI de control en vivo, cronología de acciones y traspaso manual.
- Instalación reproducible en Windows, Docker y suite de pruebas end-to-end.

## Archivos y responsables

| Archivo | Dueño | Contenido |
| --- | --- | --- |
| `server.mjs` | Lead | HTTP, auth, SSE, cola de tareas, rutas internas y `/api/v1`. |
| `config.mjs` | Lead | Lectura/validación de variables de entorno y defaults. |
| `browser.mjs` | Lead | `BrowserController`: lanzamiento de Chrome, observación y acciones. |
| `llm.mjs` | Lead | Cliente OpenAI-compatible (DeepSeek por defecto) + utilidades JSON. |
| `agent.mjs` | Lead | `BrowserAgent`: plan, bucle de acciones, verificación, handoff manual. |
| `actions.mjs` | Lead | `normalizeAction`, `validateAction`, `describeAction`, `assertAllowedUrl` y `ACTION_TYPES`. |
| `planner-lab.mjs` | Lead | Contrato del formulario demo (se conserva). |
| `public/index.html`, `public/app.js`, `public/style.css`, `public/demo.html` | ui-dev | Interfaz y estilos. |
| `test/**` | test-dev | Fixtures, servidor de sitio local, LLM falso y pruebas. |
| `README.md`, `docs/API.md`, `.env.example`, `Dockerfile`, `docker-compose.yml`, `INICIAR-WINDOWS.cmd`, `scripts/*` | Lead | Documentación e instalación (el Lead puede delegar). |
| `package.json` | Lead | Scripts y dependencias. |

Nadie fuera de su alcance debe editar archivos de otro dueño. Si se necesita un cambio de contrato, se avisa al Lead.

## Variables de entorno

| Variable | Default | Uso |
| --- | --- | --- |
| `PORT` | `3000` | Puerto HTTP. |
| `HOST` | `127.0.0.1` | Interfaz de escucha. Fuera de localhost exige `APP_PASSWORD`. |
| `APP_PASSWORD` | vacío | Contraseña de la UI (cookie de sesión). |
| `DATA_DIR` | `./data` | Perfil de Chrome, estado, descargas, uploads y token API. |
| `AGENT_API_TOKEN` | autogenerado | Token Bearer de `/api/v1`. Si falta se genera y guarda en `DATA_DIR/api-token.txt`. |
| `LLM_API_KEY` / `DEEPSEEK_API_KEY` | vacío | Clave del proveedor OpenAI-compatible. `LLM_API_KEY` tiene prioridad. |
| `LLM_BASE_URL` / `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | Base URL compatible con `/chat/completions`. |
| `LLM_MODEL` / `DEEPSEEK_MODEL` | `deepseek-chat` | Modelo a usar. |
| `CHROME_CHANNEL` | `chrome` en Windows, `chromium` en otros | Canal de Playwright. |
| `PLAYWRIGHT_EXECUTABLE_PATH` | vacío | Ejecutable Chromium alternativo. |
| `HEADLESS` | `1` | `0` abre una ventana real de Chrome. |
| `ALLOW_EXTERNAL_BROWSING` | `1` | `0` restringe a la demo local aislada (solo pruebas). |
| `ALLOW_PRIVATE_NETWORK` | `1` si `HOST` es local | Permite navegar a 127.0.0.1/red privada. |
| `ALLOW_AGENT_PASSWORDS` | `0` | `1` permite al agente escribir en campos de contraseña. |
| `DIALOG_POLICY` | `accept` | `accept` o `dismiss` para `alert/confirm/prompt/beforeunload`. |
| `ACTION_TIMEOUT` | `10000` | ms por acción de página. |
| `NAV_TIMEOUT` | `45000` | ms por navegación. |
| `MAX_STEPS` | `60` | Límite de acciones por tarea. |
| `UPLOAD_DIR` | `<DATA_DIR>/uploads` | Única carpeta desde la que el agente puede subir archivos. |
| `DOWNLOAD_DIR` | `<DATA_DIR>/downloads` | Carpeta de descargas. |
| `API_CORS_ORIGIN` | vacío | Origen permitido para `/api/v1` (p. ej. `*`). |

## Arranque y ciclo de tareas

1. El servidor arranca en `HOST:PORT`, crea `DATA_DIR` y lanza Chrome al primer uso (pérdida de perfil persistente).
2. Un único navegador y una única tarea activa por instalación. Las tareas se encolan y se ejecutan en orden.
3. Una tarea pasa por `queued → running → done | failed | cancelled` (al reiniciar, `running` pasa a `interrupted`).
4. El usuario puede tomar el control (`mode: manual`); el agente se pausa en el siguiente punto seguro y se
   reanuda al devolver el control (`mode: agent`). La cancelación es inmediata en el siguiente punto seguro.
5. Login/CAPTCHA/2FA: el agente pide control manual mediante un mensaje y espera. Nunca inventa éxito.

## Contrato HTTP interno (UI, cookie de sesión)

Todas las respuestas son JSON salvo las indicadas. Errores: `{ "error": "texto" }` con código HTTP 4xx/5xx.

- `GET /` → UI. `GET /style.css`, `/app.js`, `/demo` → estáticos.
- `GET /healthz` → `{ ok: true, version }`.
- `POST /api/login` `{password}` → `{ok:true}` + cookie `navigator_session`.
- `GET /api/state` → objeto `state` (ver abajo).
- `GET /api/events` → SSE con eventos `state`, `frame`, `step`, `message`, `task`.
- `POST /api/settings` `{ llmApiKey?, clearKey?, llmBaseUrl?, llmModel?, headless? }` →
  `{configured, model, baseUrl, headless, restartRequired}`.
- `POST /api/settings/rotate-token` → `{apiToken}`. Rotar invalida el token anterior.
- `POST /api/browser/start` → `{url, title}`. Idempotente.
- `POST /api/control` `{mode:"agent"|"manual"}` → `{mode}`.
- `POST /api/browser/navigate` `{url}` → `{url, title}`. Permitido en ambos modos.
- `POST /api/browser/command` `{kind:"click"|"type"|"press"|"scroll"|"back"|"forward"|"reload", x?, y?, text?, key?, deltaX?, deltaY?}`
  → `{ok:true}`. Solo en modo manual (evita choques con el agente).
- `POST /api/browser/tab` `{op:"new"|"switch"|"close", id?, url?}` → `{tabs, url, title}`.
- `POST /api/browser/upload` (cuerpo binario, cabeceras `x-file-name`, `content-type`) → `{ok:true, name}`. Solo modo manual.
- `POST /api/tasks` `{text, startUrl?, demo?:boolean, useAI?:boolean}` → `202 {task}`.
- `POST /api/tasks/cancel` `{id}` → `{ok:true}`.
- `GET /api/browser/observe` → `{observation}` (para depuración/UI opcional).

### Objeto `state`

```json
{
  "version": "1.0.0",
  "mode": "agent",
  "browserReady": true,
  "url": "https://...",
  "title": "...",
  "tabs": [{"id": "tab-1", "url": "https://...", "title": "...", "active": true}],
  "configured": true,
  "provider": {"baseUrl": "https://api.deepseek.com", "model": "deepseek-chat", "name": "deepseek"},
  "headless": true,
  "realBrowsing": true,
  "apiToken": "…",
  "activeTaskId": "…",
  "limits": {"maxSteps": 60, "actionTimeout": 10000, "navTimeout": 45000},
  "downloads": [{"id":"…","name":"x.pdf","size":1234,"time":1700000000000}],
  "messages": [{"id":"…","role":"user|agent","actor":"Coordinador|Navegador|Verificador|Sistema","text":"…","time":1700000000000}],
  "tasks": [{"id":"…","text":"…","status":"done","createdAt":0,"startedAt":0,"finishedAt":0,"steps":4,"result":{"summary":"…","evidence":"…"}}],
  "steps": [{"id":"…","taskId":"…","seq":1,"actor":"Navegador","action":"click","summary":"Clic en e12","status":"ok","time":0}]
}
```

`steps` incluye como máximo los últimos 60 pasos; `messages` los últimos 80; `tasks` las últimas 30.

### Eventos SSE

```
event: state  data: <state>
event: frame  data: {"image":"data:image/jpeg;base64,…","width":1280,"height":800}
event: step   data: <step>
event: message data: <message>
event: task   data: <task>
```

`/api/events` envía `state` y el último `frame` al conectar.

## Contrato HTTP público `/api/v1` (token Bearer)

Autenticación: `Authorization: Bearer <AGENT_API_TOKEN>`. Para SSE y capturas también se acepta `?token=`.
Sin token válido → `401 {"error":"No autorizado."}`. CORS solo si `API_CORS_ORIGIN` está definido.

- `GET /api/v1/health` → `{ok:true, version, browserReady}`.
- `GET /api/v1/state` → `state` sin `apiToken`.
- `GET /api/v1/events?token=…` → SSE igual que `/api/events`.
- `POST /api/v1/tasks` `{task|text, startUrl?, maxSteps?, wait?:boolean, timeoutMs?:number}` → `202 {task}`.
  Con `wait:true` responde cuando la tarea termina (máx. 10 min) con `{task}` incluyendo `result`.
- `GET /api/v1/tasks?limit=20` → `{tasks}`.
- `GET /api/v1/tasks/:id` → `{task}`.
- `POST /api/v1/tasks/:id/cancel` → `{ok:true, task}`.
- `POST /api/v1/browser/actions` `{action, observe?:boolean}` → `{ok:true, summary, action, observation?}`.
- `POST /api/v1/browser/observe` `{maxElements?, maxText?}` → `{observation}`.
- `GET /api/v1/browser/screenshot?format=jpeg|png&quality=70` → imagen binaria (`image/jpeg`/`image/png`).
- `GET /api/v1/browser/tabs` → `{tabs}`.
- `POST /api/v1/browser/tabs` `{op, id?, url?}` → `{tabs, url, title}`.
- `POST /api/v1/control` `{mode}` → `{mode}`.
- `POST /api/v1/settings` (mismos campos que interno) → `{configured, model, baseUrl, headless, restartRequired}`.
- `GET /api/v1/openapi.json` → especificación OpenAPI 3.1 de estas rutas.

## Observación (`observation`)

```json
{
  "url": "https://…",
  "title": "…",
  "readyState": "complete",
  "viewport": {"width": 1280, "height": 800},
  "scroll": {"x": 0, "y": 0, "height": 3000, "clientHeight": 800},
  "tabs": [{"id":"tab-1","url":"…","title":"…","active":true}],
  "frames": [{"id": "f0", "url": "…"}, {"id": "f1", "url": "…"}],
  "dialogs": [{"type":"alert","message":"…","time":0}],
  "downloads": [{"name":"informe.pdf","size":1234,"time":0}],
  "elements": [
    {
      "ref": "e12", "frame": "f0", "role": "button", "tag": "button", "type": "",
      "name": "Guardar solicitud", "value": "", "checked": null, "disabled": false,
      "href": null, "placeholder": null, "inViewport": true,
      "rect": {"x": 10, "y": 20, "width": 120, "height": 40}
    }
  ],
  "text": "Texto visible de la página (máx. 8000 caracteres).",
  "truncated": false
}
```

- Referencias: `eN` para el frame principal y `fNeM` para iframes (N ≥ 1). Se renuevan en cada observación;
  el agente solo puede usar refs de la observación actual.
- `elements` incluye como máx. 150 controles visibles y habilitados (a, button, input, textarea, select,
  checkbox/radio, `[role=button]`, `[contenteditable]`, `[role=link]`, `[role=tab]`, etc.), en orden DOM.

## Acciones (`action`)

```json
{"type":"goto","url":"https://…"}
{"type":"click","ref":"e12"} · {"type":"click","selector":"#id"} · {"type":"click","text":"Aceptar"}
{"type":"dblclick","ref":"e12"}
{"type":"fill","ref":"e3","value":"texto","submit":false}
{"type":"type","ref":"e3","value":"texto","delay":30}
{"type":"select","ref":"e5","value":"opcion"} · {"type":"select","ref":"e5","label":"Etiqueta"} · {"type":"select","ref":"e5","index":2}
{"type":"check","ref":"e7"} · {"type":"uncheck","ref":"e7"}
{"type":"press","key":"Enter","ref":"e3"} · {"type":"hover","ref":"e2"}
{"type":"scroll","ref":"e9"} · {"type":"scroll","deltaY":500} · {"type":"scroll","to":"top"|"bottom"}
{"type":"wait","ms":1000} · {"type":"wait","selector":"#result","state":"visible"}
{"type":"back"} · {"type":"forward"} · {"type":"reload"}
{"type":"tab","op":"new","url":"https://…"} · {"type":"tab","op":"switch","id":"tab-2"} · {"type":"tab","op":"close","id":"tab-2"}
{"type":"upload","ref":"e8","name":"archivo.pdf"}
{"type":"extract","what":"text"|"html"|"links","selector":"body","limit":100}
```

Reglas: una acción por paso; refs solo de la observación actual; `fill`/`select` verifican el valor final;
`goto` solo http/https; el agente no escribe contraseñas salvo `ALLOW_AGENT_PASSWORDS=1`; los diálogos se
resuelven automáticamente según `DIALOG_POLICY` y se informan en la observación; los popups pasan a ser
pestaña activa y se informan.

Resultado de acción: `{ ok, type, summary, url, title, navigated, newTab, extract? }`.

## Tarea y resultado

```json
{
  "id": "uuid",
  "text": "…",
  "startUrl": "https://…",
  "demo": false,
  "status": "done",
  "createdAt": 0, "startedAt": 0, "finishedAt": 0,
  "steps": 12,
  "result": {"summary": "…", "evidence": "…", "success": true},
  "error": null
}
```

## Requisitos de la UI (ui-dev)

- Mantener el diseño actual (oscuro, dos columnas, pantalla grande) sin romperlo; ampliarlo con:
  - Barra de pestañas real sobre la pantalla (cambiar, cerrar, nueva pestaña).
  - Cronología de acciones del agente (`step`) con actor, acción, resumen y estado.
  - Barra de dirección funcional siempre (navega en ambos modos), botones atrás/adelante/recargar.
  - Estado de configuración real: modelo, proveedor, modo real/demo, headless, token API en ajustes (con copiar/rotar).
  - Aviso y botón de traspaso manual cuando el agente pide intervención.
  - Mensajes, tareas y contador como ahora; botones de prueba: "Probar navegación real" (example.com),
    "Probar formulario demo" (sin IA), "Probar con IA" (requiere clave).
  - Sin errores de consola; accesible por teclado; funciona con `GET /api/state` + SSE `state/frame/step/message/task`.
- La UI nunca debe inventar éxito: refleja lo que devuelve el servidor.
- La UI no edita el contrato: si falta un dato, se pide al Lead.

## Requisitos de pruebas (test-dev)

- `test/fixtures/site.mjs`: servidor HTTP local multi-página (registro con formulario, navegación por enlaces,
  contenido dinámico, popup, descarga, iframe, diálogo confirm) para pruebas reales de navegador.
- `test/fixtures/fake-llm.mjs`: servidor OpenAI-compatible falso que devuelva decisiones JSON por guion,
  para probar el agente completo y el cliente LLM sin clave real.
- Pruebas unitarias: config, parser JSON, validación de acciones, política de URLs, contrato demo.
- Pruebas E2E: navegación real a `example.com` (si hay red), acciones por ref/selector/texto, formulario,
  pestañas, descarga, iframe, handoff manual, API v1 con token, tarea completa con LLM falso, cancelación.
- `node --test` debe pasar con `HEADLESS=1`, `DATA_DIR` temporal y `ALLOW_EXTERNAL_BROWSING=1`.
- Sin dependencias nuevas.

## Criterios de aceptación

1. `npm start` abre la UI y controla Chrome real; la barra de direcciones navega a sitios externos.
2. El agente ejecuta una tarea real multi-paso (buscar, navegar, rellenar, verificar) con una clave API.
3. `/api/v1/browser/actions`, `/observe`, `/screenshot` y `/tasks` funcionan con token.
4. `npm test` en verde, incluyendo E2E con Chrome y tarea completa con LLM falso.
5. README y `docs/API.md` explican instalación, configuración, API y límites reales.
