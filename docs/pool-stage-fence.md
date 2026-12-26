# Fase 7 de pool multi-tenant: navegador de laboratorio
Base #60. El modo normal no cambia. `VENTASPRO_POOL_MODE=staging` sólo funciona
con NODE_ENV=staging, host 127.0.0.1, perfil fixture, propietario explícito,
volume/slot/allocationFence configurados y dos llaves independientes.
Si se selecciona pool pero falta un requisito o se intenta en producción,
la instancia bloquea rutas de navegador; **no** vuelve a legacy. No activar
en EasyPanel. No login, Meta/TikTok, panel manual, tareas, rutas genéricas ni
arranque automático en modo pool. Salud no inicia Chromium.

Las rutas firmadas existentes de borrador y publicación son las únicas
admitidas. Además del ticket legado con digest/cmd completo, requieren
X-VentasPro-Pool-Grant v1 HMAC-SHA256, ligado al tenant, worker, volumen,
allocationFence, jobFence, payloadRef `mp-<sha256(action + NUL + JSON.stringify(body))>`,
acción y plazo máximo 15 s. Validación de identidad explícita y vencimiento.
Una concesión incorrecta no alcanza el navegador.

Autoridad privada laboratorio POST /internal/browser-pool/stage del app:
bearer independiente por worker y cuerpo exacto {token,stage}; CAS durable
initial (possibleMutation) y final (possibleSend). Antes de abrir pestaña/
formulario, llenar cada campo, elegir opciones, adjuntar archivo, cambiar
ciudad, buscar recibo propio, Siguiente y Publicar, la implementación
existente vuelve a validar su etapa/lease. El ledger legado sigue escribiendo
reserva antes del único clic. Si ACK final se pierde, no se pulsa Publicar
aunque la autoridad haya consumido el marker; se conserva incertidumbre. Una
etapa denegada, vencida o desconectada cierra el permiso de esta petición.
Tras marker final solo se permite observación/recibo bajo autoridad; una
reconciliación real sigue pendiente, no reiterar.

Pruebas `test/pool-stage-fence.test.mjs` con autoridad fixture y dos servicios
Chromium locales, un clic sintético confirmado y caso de ACK perdido sin
clic, cliente/TTL/digest incorrectos, rutas legacy bloqueadas. El helper
`test/pool-stage-fixture.mjs` es HTML/JPEG sintético compartible con la
prueba cruzada del app para conectar estos dos servicios reales a autoridad
PostgreSQL real. Nunca navega a Facebook.

Límite: no hay transporte privado TLS/mTLS inter-contenedores ni proveedor
real, renovación segura de permiso para tareas largas (TTL 15s),
migración de checkpoint legado y lease compartido con el pool, soporte
manual/monitor, login/perfil real, filtro de salida de red productivo ni
benchmark. El modo laboratorio bloquea fallback en el navegador, pero
la aplicación aún debe hacer una **transferencia excluyente de propiedad**
del checkpoint/volumen antes de una ejecución real. No habilitar producción.
