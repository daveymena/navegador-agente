# Publicar en redes y abrir el inicio de sesión

Navegador Agente publica en Instagram, TikTok y Telegram con la sesión que el dueño ya tiene abierta, y puede abrir la pantalla de acceso para que él inicie sesión en el monitor. No hay tokens ni contraseñas en estas rutas. La firma es la misma que Marketplace (`VENTASPRO_BRIDGE_SECRET`, HMAC-SHA256 del tramo base64url).

VentasPro arma el ticket con `firmarNavegadorAgente`. Este documento es la forma que tiene que coincidir con `docs/social-publish-contract.md` de VentasPro.

## `POST /api/ventaspro/social-publish`

Cuerpo: `{ "ticket": "<base64url>.<hmac-sha256-hex>" }`. Sin `Authorization` y sin cabecera `Origin` (la llama el servidor de VentasPro, no el navegador del panel).

`scope` del ticket: `social-publish`. `aud`: `navegador-ventaspro`. `exp`: 25 segundos desde que se firma (se valida al recibir; el trabajo puede seguir hasta unos 90 s). `nonce`: 32 hex, un solo uso.

`command` lleva `productId`, `network` (`telegram` | `instagram` | `tiktok`), `caption` (1–2200), `price` (número ≥ 0), `currency` (tres letras), `link` (https o `""`), `media` (0–10, `{ url, kind: "image"|"video" }`), `privacy` (`public` | `private`), `aprobacion` y `huella`.

La huella es SHA-256 hex del JSON UTF-8, claves en este orden y sin espacios:

```json
{"aprobacion":"...","caption":"...","network":"...","productId":8}
```

`productId` es número. Si la huella no cuadra, la respuesta es **400** y no hay clic ni fila en el diario.

El diario es `social-publicaciones.json` en el directorio de datos (al lado de `marketplace-publicaciones.json`; no cambia el resto del volumen). La clave es la huella. La fila `intentando` se escribe **antes** de pulsar Compartir / Publicar / Enviar. La misma huella no vuelve a pulsar: si la fila quedó en `intentando` o `incierto`, la respuesta es `incierto` con `repetido: true`.

HTTP 200:

```json
{ "result": { "estado": "publicado", "published": true, "url": "https://www.instagram.com/p/AbC123xyz/", "postId": "AbC123xyz", "evidencia": "Se compartió tu publicación", "repetido": false } }
```

`estado` es solo `publicado`, `en_revision`, `error` o `incierto`. `en_revision` lleva `published: true`. Si no hubo clic y la causa es la sesión, `reason` es `sesion_no_iniciada` y no se escribe el diario.

| Código | Cuándo |
| --- | --- |
| 401 | Firma, scope, nonce, audiencia o negocio incorrectos. |
| 400 | Falta un campo o la huella no coincide. |
| 409 | `{ "error": "...", "codigo": "ocupado" }` si el monitor está en manual o en otra tarea. No hay clic. |

Las fotos y el video se descargan de las URL https del ticket (sin usuario ni contraseña en la URL) y se entregan por el selector de archivos. No se aceptan rutas de disco. Un redirect a una IP privada o a otro origen no se sigue.

## `POST /api/ventaspro/open-login`

Abre la pantalla de acceso de una red para que **el dueño** inicie sesión en el monitor en vivo. Esta ruta no escribe en ningún campo, no pulsa Entrar / Siguiente / Log in y no envía el formulario.

Cuerpo (los dos valen; si vienen los dos, tienen que decir la misma red):

```json
{ "network": "instagram", "ticket": "<base64url>.<hmac>" }
```

`scope`: `open-login`. El comando firmado es `{ "network": "instagram" }`. `network` es `facebook`, `instagram`, `tiktok` o `telegram`. `network` en el cuerpo es opcional si ya viene en el comando; si viene y no coincide, **400**.

Páginas que se abren (en producción):

| Red | URL |
| --- | --- |
| facebook | `https://www.facebook.com/login` |
| instagram | `https://www.instagram.com/accounts/login/` |
| tiktok | `https://www.tiktok.com/login` |
| telegram | `https://web.telegram.org/a/` |

Se puede llamar con el monitor en modo manual (el dueño ya está al teclado). Si hay una publicación u otra tarea en curso, **409** `{ "codigo": "ocupado" }` y no se navega.

HTTP 200:

```json
{ "ok": true, "network": "instagram", "acceso": "inicio_requerido", "url": "https://www.instagram.com/accounts/login/", "titulo": "Iniciar sesión • Instagram" }
```

`acceso` es `sesion_detectada`, `inicio_requerido`, `verificacion_pendiente` o `sin_confirmar` (el mismo vocabulario que `accesoFacebook`). La URL de la respuesta no lleva query ni credenciales. Si la red ya tenía sesión, el sitio puede redirigir a la home y `acceso` queda en `sesion_detectada`; igual no se cierra la sesión ni se pulsa nada.

Si la página no carga: `{ "ok": false, "acceso": "sin_confirmar", "error": "..." }`.

## Sesión en el estado del monitor

`POST /api/ventaspro/native-panel` con `accion: "estado"` sigue devolviendo `accesoFacebook` y `conectado`. Además:

```json
{ "accesoFacebook": "sesion_detectada", "accesoInstagram": "sin_confirmar", "accesoTikTok": "inicio_requerido", "accesoTelegram": "sin_confirmar" }
```

No se exporta el valor de ninguna cookie. Instagram usa `sessionid`, TikTok `sessionid` o `sid_tt`, Telegram `stel_ssid` o `stel_token`, Facebook `c_user` como hasta ahora. Si la pestaña actual es el login o un checkpoint de esa red, eso gana sobre la cookie.

El control genérico de Atlas sigue en 403, sin aprobación, al pulsar Publicar, Compartir, Post, Enviar o Share. En la pantalla de login también bloquea Entrar, Log in y Siguiente. El panel manual del dueño no usa esa barrera.

## Qué hace cada red

- **Instagram.** Feed: 1 a 10 fotos y el pie de foto. Se usa «Seleccionar del ordenador» / «Select from computer», Siguiente (recorte y filtros) y una sola vez «Compartir» / «Share». Un video no se publica por aquí (no son reels).
- **TikTok.** Un video o fotos, no las dos. Pie en el cuadro de descripción. `private` elige «Solo yo» / «Only me»; `public` elige «Público» / «Everyone». Una sola vez «Publicar» / «Post». Si no se puede confirmar la visibilidad, no se pulsa.
- **Telegram.** El ticket no trae el id del canal (el `link` de VentasPro es el del producto). Se publica en el chat ya abierto. Si `link` es `https://t.me/<usuario>` (o `destination` / `chat` opcionales, que VentasPro hoy no envía), se busca ese usuario y solo se envía si el título coincide. Si no hay chat ni canal, `error` con `reason` `destino_no_indicado` y sin clic. El texto se pega tal cual; no se le añade el precio ni el enlace otra vez (ya van dentro de `caption`).

## Desviaciones respecto del contrato de VentasPro

- El precio y la moneda se validan y viajan en el ticket, pero no se vuelven a escribir: el compositor solo tiene el texto.
- El enlace del producto no se concatena al texto. Solo sirve como destino de Telegram cuando es una URL `t.me` / `telegram.me` / `web.telegram.org`.
- Instagram rechaza video y exige al menos una foto. TikTok rechaza foto y video en el mismo pedido. Esas respuestas son HTTP 200 con `estado: "error"` (no 400) para que VentasPro las guarde como fallidas y no como inciertas.
- Una query en la URL del archivo se permite (enlaces firmados de un CDN) y no se guarda en el diario ni en la evidencia. Usuario y contraseña en la URL se rechazan.
- `open-login` no está en el contrato de publicación. La forma de arriba es la que VentasPro puede copiar a su documento.

## Selectores y riesgos

Los botones se buscan por nombre accesible, en español e inglés, y solo se pulsan si hay **uno** visible y habilitado. Si el sitio cambia el texto («Share» → «Done», «Post» → un icono sin nombre), el flujo se detiene sin pulsar y la respuesta es `error`, no `publicado`.

| Paso | Nombres que se buscan |
| --- | --- |
| Instagram, elegir fotos | Seleccionar del ordenador, Select from computer |
| Instagram, avanzar | Siguiente, Next |
| Instagram, pie | cuadro «pie de foto» o «caption» |
| Instagram, final | Compartir, Share |
| TikTok, modo | Video, Fotos / Photos |
| TikTok, archivo | Seleccionar video, Seleccionar fotos |
| TikTok, visibilidad | Público / Everyone / Public, Solo yo / Only me |
| TikTok, final | Publicar, Post |
| Telegram, destino | Buscar, y un botón con el @ exacto |
| Telegram, archivo | Adjuntar, Attach |
| Telegram, texto | Añade un comentario, o Mensaje |
| Telegram, final | Enviar, Send |

Riesgos conocidos:

- Instagram, TikTok y Telegram cambian el DOM y a veces muestran un checkpoint o un captcha. Eso queda en `verificacion_pendiente` o `sesion_no_iniciada`. No se intenta resolver solo.
- TikTok y Telegram pueden tardar en confirmar. Si se pulsó y a los 20 s no hay una frase clara ni una URL de publicación, el estado es `incierto` y no se reintenta.
- La sesión de Telegram Web a menudo vive en el almacenamiento del sitio, no en una cookie. Si la pestaña no muestra el compositor ni una cookie conocida, no se da por iniciada.
- Un clic genérico de Atlas **con** aprobación firmada (`confirmado`) todavía puede pulsar un botón final: el diario solo cubre `social-publish`, igual que Marketplace con su propio endpoint.
- Las pruebas usan páginas locales. No se publicó en ninguna cuenta real.
