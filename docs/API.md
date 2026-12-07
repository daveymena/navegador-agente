# API REST · Navegador Agente 1.0

Base: `http://127.0.0.1:3000/api/v1` (cambia host/puerto según tu instalación).

Autenticación: `Authorization: Bearer <AGENT_API_TOKEN>`. El token se genera en el primer arranque y se guarda en
`DATA_DIR/api-token.txt`; también se muestra en la consola, en Ajustes y en `GET /api/state` (interfaz local).
Para SSE y capturas se acepta también `?token=<token>`. Sin token válido: `401 {"error":"No autorizado."}`.

Especificación OpenAPI 3.1: `GET /api/v1/openapi.json` (requiere token).
Si defines `API_CORS_ORIGIN`, se añaden cabeceras CORS a todas las respuestas de `/api/v1` y se responde
`OPTIONS` con 204.

Errores: `{"error":"texto"}` con código HTTP `400` (solicitud/acción inválida), `401` (token), `404` (tarea o
ruta), `409` (conflicto), `413` (cuerpo grande), `500`, `503` (captura no disponible), `504` (espera agotada).

## Resumen

| Método | Ruta | Uso |
| --- | --- | --- |
| GET | `/health` | Salud y estado del navegador. |
| GET | `/state` | Estado completo (sin token de la API). |
| GET | `/events?token=` | SSE: `state`, `frame`, `step`, `message`, `task`. |
| POST | `/tasks` | Crear tarea de agente. `wait:true` espera el resultado. |
| GET | `/tasks?limit=20` | Listar tareas. |
| GET | `/tasks/{id}` | Consultar tarea. |
| POST | `/tasks/{id}/cancel` | Cancelar tarea. |
| POST | `/browser/actions` | Ejecutar una acción del navegador. |
| POST | `/browser/observe` | Observar el DOM actual. |
| GET | `/browser/screenshot` | Captura JPEG/PNG. |
| GET | `/browser/tabs` | Listar pestañas. |
| POST | `/browser/tabs` | Crear/cambiar/cerrar pestaña. |
| POST | `/control` | `agent` ↔ `manual`. |
| POST | `/settings` | Configurar proveedor de IA. |
| GET | `/openapi.json` | Especificación OpenAPI. |

## Tareas

### Crear

```http
POST /api/v1/tasks
Content-Type: application/json

{
  "task": "Abre https://es.wikipedia.org, busca «Bogotá» y dime el año de fundación.",
  "startUrl": "https://es.wikipedia.org",
  "maxSteps": 40,
  "wait": true,
  "timeoutMs": 300000
}
```

- `task` o `text` (obligatorio): instrucción en lenguaje natural. Máx. 2000 caracteres.
- `startUrl` (opcional): primera página a abrir. Se valida con la política de URLs.
- `maxSteps` (opcional): acciones máximas; default `MAX_STEPS` (60).
- `assistant` (opcional, `false` por defecto): `true` usa el asistente conversacional. Si el mensaje es charla
  (por ejemplo “hola” o “¿qué puedes hacer?”), responde en el chat sin navegar; si requiere navegación, delega en
  el agente y devuelve la respuesta final con la evidencia. Sin este flag la tarea se ejecuta como tarea de
  navegación clásica.
- `wait`: si es `true`, la respuesta espera a que termine la tarea (máx. 10 min) y devuelve `200`.
  Si es `false`, responde `202` de inmediato.
- Requiere clave de IA configurada. La demo local (`"demo": true`) no la necesita.
- No incluyas contraseñas, códigos 2FA ni datos de tarjeta en `task`; para login usa `POST /control` con
  `{"mode":"manual"}` y escribe las credenciales desde la interfaz o con `/browser/actions` si está permitido.

Ejemplo conversacional:

```json
{ "task": "hola, ¿qué puedes hacer?", "assistant": true, "wait": true }
```

La respuesta final del asistente queda en `task.result.summary`; los mensajes intermedios (Asistente, Coordinador,
Navegador, Verificador) están en `GET /state` y en el evento SSE `message`.

Respuesta (`200`):

```json
{
  "task": {
    "id": "fca2d55d-061e-4d57-b4ea-cd6afa7baa4d",
    "text": "Abre https://es.wikipedia.org...",
    "startUrl": "https://es.wikipedia.org",
    "demo": false,
    "engine": "agent",
    "status": "done",
    "createdAt": 1796593504845,
    "startedAt": 1796593504851,
    "finishedAt": 1796593512221,
    "steps": 4,
    "result": {
      "success": true,
      "summary": "Bogotá fue fundada en 1538.",
      "evidence": "1538"
    },
    "error": null
  }
}
```

Estados: `queued`, `running`, `done`, `failed`, `cancelled`, `interrupted` (si el servidor se reinició a mitad).

### Consultar / listar / cancelar

```bash
curl -s http://127.0.0.1:3000/api/v1/tasks/$ID -H "Authorization: Bearer $TOKEN"
curl -s "http://127.0.0.1:3000/api/v1/tasks?limit=10" -H "Authorization: Bearer $TOKEN"
curl -s -X POST http://127.0.0.1:3000/api/v1/tasks/$ID/cancel -H "Authorization: Bearer $TOKEN"
```

La cancelación se aplica en el siguiente punto seguro (tras la acción en curso). La respuesta de cancelar es
`{"ok":true,"task":{...}}`.

Para cancelar de una vez la tarea activa y toda la cola:

```bash
curl -s -X POST http://127.0.0.1:3000/api/v1/tasks/cancel-all -H "Authorization: Bearer $TOKEN"
# {"ok":true,"cancelled":3}
```

## Control directo del navegador

### Acciones

```http
POST /api/v1/browser/actions
{ "action": { ... }, "observe": true }
```

Devuelve `{"ok":true,"action":{...},"summary":"...","result":{...},"observation":{...}}` (la observación solo si
`observe:true`). Acciones posibles:

| Acción | Campos | Ejemplo |
| --- | --- | --- |
| `goto` | `url` | `{"type":"goto","url":"https://example.com"}` |
| `click` / `dblclick` | `ref` o `selector` o `text` (+`role`), `button`, `clickCount` | `{"type":"click","ref":"e12"}` |
| `fill` | `ref`/`selector`/`text` + `value`, `submit` opcional | `{"type":"fill","ref":"e3","value":"Duvier"}` |
| `type` | igual que fill + `delay` | `{"type":"type","ref":"e3","value":"Hola"}` |
| `select` | `ref` + `value`/`label`/`index` | `{"type":"select","ref":"e5","label":"Soporte"}` (soporta `<select>` y combobox personalizados) |
| `check` / `uncheck` | `ref` | `{"type":"check","ref":"e7"}` (soporta inputs y `role=checkbox/switch/radio`) |
| `press` | `key` (+ target opcional) | `{"type":"press","key":"Enter"}` |
| `hover` | target | `{"type":"hover","ref":"e2"}` |
| `scroll` | `ref`/`selector`, o `deltaY`, o `to:"top"|"bottom"` | `{"type":"scroll","deltaY":700}` |
| `wait` | `ms`, `selector`+`state`, o `url` | `{"type":"wait","selector":"#result","state":"visible"}` |
| `back` / `forward` / `reload` | — | `{"type":"back"}` |
| `tab` | `op:"new"|"switch"|"close"|"list"`, `id`, `url` | `{"type":"tab","op":"new","url":"https://..."}` |
| `upload` | `ref`/`selector` + `name` (fichero en `UPLOAD_DIR`) | `{"type":"upload","ref":"e8","name":"cv.pdf"}` (también inputs ocultos y botones que abren selector de archivos) |
| `save` | `url` de imagen + `name` opcional | `{"type":"save","url":"https://…/foto.jpg","name":"producto.jpg"}` (la guarda en `UPLOAD_DIR` para subirla después) |
| `extract` | `what:"text"|"html"|"links"|"images"`, `selector`, `limit` | `{"type":"extract","what":"links"}` |

Reglas: una acción por petición; usa refs de la observación actual; `goto` solo HTTP/HTTPS; los refs se renuevan
en cada observación o acción relevante. Los diálogos se resuelven según `DIALOG_POLICY` y se listan en la
observación; un popup pasa a ser la pestaña activa y se informa en `result.newTab`.

### Observación

```http
POST /api/v1/browser/observe
{ "maxElements": 150, "maxText": 8000 }
```

```json
{
  "observation": {
    "url": "https://example.com/",
    "title": "Example Domain",
    "readyState": "complete",
    "viewport": { "width": 1280, "height": 800 },
    "scroll": { "x": 0, "y": 0, "height": 800, "clientHeight": 800 },
    "tabs": [{ "id": "tab-1", "url": "https://example.com/", "title": "Example Domain", "active": true }],
    "frames": [{ "id": "f0", "url": "https://example.com/" }],
    "dialogs": [],
    "downloads": [],
    "consoleErrors": [],
    "elements": [
      { "ref": "e0", "frame": "f0", "role": "link", "tag": "a", "type": "",
        "name": "Learn more", "value": "", "checked": null, "disabled": false,
        "href": "https://iana.org/domains/example", "placeholder": null,
        "inViewport": true, "rect": { "x": 592, "y": 780, "width": 100, "height": 30 } }
    ],
    "text": "Este dominio está destinado al uso en ejemplos...",
    "truncated": false
  }
}
```

Refs: `eN` en el frame principal, `fNeM` en iframes (por ejemplo `f1e4`). Los elementos se limitan (150 por
defecto) y se ordenan por DOM.

### Captura de pantalla

```bash
curl -s "http://127.0.0.1:3000/api/v1/browser/screenshot?format=jpeg&quality=70&token=$TOKEN" -o pantalla.jpg
```

Devuelve `image/jpeg` o `image/png`. Si el navegador no está listo: `503`.

### Pestañas

```bash
curl -s http://127.0.0.1:3000/api/v1/browser/tabs -H "Authorization: Bearer $TOKEN"
curl -s -X POST http://127.0.0.1:3000/api/v1/browser/tabs \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"op":"switch","id":"tab-2"}'
```

Respuesta: `{"tabs":[{"id":"tab-1","url":"...","title":"...","active":true}],"url":"...","title":"..."}`.
`op` es `new` (con `url` opcional), `switch` (con `id`), `close` (con `id` opcional) o `list`.

## Control manual y configuración

```bash
# Pausar al agente y tomar el control
curl -s -X POST http://127.0.0.1:3000/api/v1/control -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"mode":"manual"}'
# Devolver el control al agente (reanuda la tarea pausada)
curl -s -X POST http://127.0.0.1:3000/api/v1/control -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"mode":"agent"}'

# Configurar proveedor (la clave queda en memoria)
curl -s -X POST http://127.0.0.1:3000/api/v1/settings -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"llmApiKey":"sk-...","llmBaseUrl":"https://api.deepseek.com","llmModel":"deepseek-chat"}'
```

`/settings` admite `llmApiKey`, `clearKey`, `llmBaseUrl`, `llmModel`, `headless` y `allowPasswords`. Un cambio de
`headless` devuelve `restartRequired: true` y se aplica al reiniciar el servidor.

## Eventos SSE

```bash
curl -N "http://127.0.0.1:3000/api/v1/events?token=$TOKEN"
```

```
event: state    data: {...estado completo...}
event: frame    data: {"image":"data:image/jpeg;base64,...","width":1280,"height":800}
event: step     data: {"id":"...","taskId":"...","seq":3,"actor":"Navegador","action":"fill","summary":"...","status":"ok","time":...}
event: message  data: {"id":"...","role":"agent","actor":"Verificador","text":"...","time":...}
event: task     data: {...tarea actualizada...}
```

Al conectar se envía el `state` actual y el último `frame` disponible. Hay un `: ping` cada 20 s.

## Flujo recomendado para integraciones

1. `POST /api/v1/tasks` con `wait:true` para tareas puntuales; guarda el `id` como referencia.
2. Para tareas largas, usa `wait:false` y sigue el progreso con `GET /tasks/{id}` o SSE.
3. Para control fino (login manual, selects complejos), combina `/browser/observe` + `/browser/actions`.
4. Usa `POST /control {"mode":"manual"}` si necesitas intervenir y vuelve a `agent` al terminar.
5. Revisa `result.evidence`: el Verificador solo acepta evidencia visible en la página.

## Límites

- Una tarea activa y un navegador por instalación; el resto se encola.
- `wait:true` tiene un máximo de 10 minutos por petición.
- La API no permite elegir ejecutable de Chrome ni rutas de archivos arbitrarias (solo `UPLOAD_DIR`).
- El perfil de Chrome persiste cookies/sesiones en `DATA_DIR`; protégelo.
