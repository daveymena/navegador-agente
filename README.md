# Vitrina Atlas

Aplicación independiente para vendedores de dropshipping en Colombia. Esta iteración crea el núcleo inicial funcional: cuentas por comercio, catálogo vacío al registrarse, fichas con enlaces de producto único y solicitudes de pedido con contraentrega o transferencia, municipio dependiente del departamento, deduplicación y resumen de margen de pedidos entregados. Interfaz en español de Colombia y valores en COP, adaptada a PC y Android.

> **Estado honesto de integraciones:** WhatsApp tiene un conector real Baileys (no oficial) con QR, reconexión y bandeja. Incluye un agente comercial local por reglas, apagado por defecto: solo responde automáticamente cuando el dueño lo activa y Atlas controla la bandeja; al tomar control se pausa. No usa un modelo de IA. Dropi se integrará por API de tiendas con token aislado en servidor, cuando se confirme el contrato. Meta y Facebook Marketplace están previstos para operar en Chromium en vivo; esa sesión real aún no está conectada. Facturación, guías y despacho tampoco están conectados. El worker no inventa operaciones externas.

## Requisitos

- Node.js 22 o posterior y npm.
- Para el modo productivo: Docker Compose y almacenamiento persistente para PostgreSQL y `/app/data`.
- No se necesita clave de IA ni cuenta externa para probar el núcleo.

## Desarrollo local rápido (almacenamiento local, comercio vacío)

```bash
npm ci
npm run dev
```

Abre `http://localhost:5173` (React/Vite); el API local corre en `http://localhost:3000` y Vite reenvía `/api` y `/healthz`. `npm run dev:api` inicia solo el servidor. En desarrollo sin `DATABASE_URL`, las cuentas, productos, pedidos y registros de tienda se guardan en `data/atlas-local.json` con permisos de archivo restrictivos. La primera cuenta crea un comercio vacío; no hay usuario preconfigurado. En Productos puedes importar voluntariamente el Combo 5 en 1 + cepillo alisador de muestra (COP 130.000, costo COP 58.000, margen bruto de COP 72.000); queda identificado como demo y no debe venderse ni despacharse. Se puede ajustar el precio desde su ficha.

Para usar el QR real de Baileys, genera una clave con `openssl rand -hex 32`, configura ese valor como `WHATSAPP_SESSION_KEY` en `.env` y reinicia; conserva la misma clave para que la sesión cifrada sobreviva reinicios. Este modo no se debe usar como despliegue SaaS de producción. Para reiniciar desde cero, cierra el servidor y elimina únicamente `data/atlas-local.json`.

Para compilar y correr como producción local (usando almacenamiento local), `npm run build` también compila el frontend React, que el servidor Node sirve en `/` y en las rutas SPA:

```bash
npm run build
npm start
```

Para ejecutar el agente Chromium heredado del repositorio original, de forma separada del nuevo producto: `npm run dev:browser-agent`. No es una dependencia de Vitrina Atlas ni de VentasPro IA.

## PostgreSQL y Docker Compose

```bash
cp .env.example .env
# edita .env y configura POSTGRES_PASSWORD con un secreto largo alfanumérico
# Genera WHATSAPP_SESSION_KEY con `openssl rand -hex 32`, pégala en .env y respáldala de forma segura.
# Mantén .env fuera de Git; perder la llave impide descifrar sesiones Baileys guardadas.
docker compose up --build -d
```

La interfaz queda en `http://localhost:3000`; salud en `http://localhost:3000/healthz`. Compose persiste PostgreSQL en `atlas_postgres` y archivos locales en `atlas_data`. Para HTTPS en EasyPanel, crea un servicio de aplicación desde este repositorio usando `Dockerfile.atlas`, puerto interno `3000`, dominio con HTTPS y un servicio PostgreSQL con disco persistente. Configura `DATABASE_URL` como secreto de entorno y habilita SSL (`DATABASE_SSL=1`) si tu proveedor lo exige. No expongas PostgreSQL a Internet. Define copias cifradas y fuera del contenedor; antes de abrir al público, prueba restaurar el backup en una base aislada.

El esquema idempotente se documenta en `migrations/001_atlas.sql` y la aplicación crea las tablas mínimas al iniciar. Actualmente comparte una base de servicio con filtro tenant en servidor y claves compuestas; cada consulta de catálogo/pedidos queda restringida al `tenant_id` autenticado. Para endurecimiento SaaS antes de producción: aplicar RLS de PostgreSQL, rotación de sesiones, rate limits, recuperación por correo, MFA y política de retención de auditoría.

## API funcional

- `GET /healthz` — estado del servicio y tipo de almacén, sin secretos.
- `POST /api/register` — crea cuenta de dueño y comercio nuevo; correo, nombre y contraseña mínima de 10 caracteres.
- `POST /api/login`, `POST /api/logout`, `GET /api/session` — sesión HttpOnly, SameSite Strict.
- `GET /api/products`, `POST /api/products`, `GET/PATCH /api/products/:id` — catálogo del comercio autenticado; la muestra se importa con `POST /api/demo/import` solo fuera de `NODE_ENV=production`.
- `GET/POST /api/records`, `PATCH /api/records/:id` — registros de tiendas/landings, borradores y tareas con aislamiento por comercio.
- `GET /api/public/stores/:slug` — muestra únicamente landings publicadas por su dueño; `GET /api/public/products/:slug` — sólo datos públicos de una ficha activa.
- `POST /api/public/orders/:slug` — pedido público de una sola ficha, valida variante, inventario, teléfono, dirección, departamento/municipio, forma de pago y confirmación. Los pedidos quedan **Pendiente de confirmación**.
- `GET /api/orders`, `GET /api/summary`, `GET /api/locations`, `GET /api/capabilities` (estado confirmado por servidor y requisitos pendientes por integración).
- `GET /api/whatsapp/status`, `POST /api/whatsapp/connect`, `POST /api/whatsapp/disconnect`, `POST /api/whatsapp/logout`, `GET /api/whatsapp/conversations`, `GET /api/whatsapp/messages?jid=…`, `POST /api/whatsapp/messages` (envío real). `GET/PATCH /api/whatsapp/sales-agent` controla al agente autónomo; solo el dueño puede activarlo. Tomar control pausa respuestas y el servidor bloquea envíos manuales hasta hacerlo.
- `POST /api/orders/:id/delivered` — dueño autenticado registra entrega con una referencia manual de guía o comprobante; solo opera sobre pedidos pendientes del mismo comercio y deja auditoría. No consulta transportadora ni confirma una guía externamente.

El identificador de idempotencia se guarda por comercio en PostgreSQL. La página evita crear un segundo envío mientras el primer envío está en curso y el servidor deduplica repeticiones de una misma solicitud. Las listas municipales de esta versión cubren las ciudades incluidas en el catálogo inicial del código; si el destino no aparece en la lista, no se registra el pedido. Completar la cobertura municipal antes de habilitar logística nacional.

Los productos admiten valores enteros COP. El resumen de utilidad resta costo de producto únicamente para pedidos marcados como entregados. En esta versión no hay operación que marque pedidos entregados, por lo que la utilidad comienza en cero; flete, comisiones, pauta, devoluciones y monto cobrado se presentan como pendientes de integración y no se estiman.

## Trabajador de tareas

`atlas-worker` es un proceso separado en Compose. En la primera versión no se encolan sincronizaciones externas. Si recibe una tarea futura, deja la tarea como `blocked`, registra auditoría sin token ni contraseñas y no intenta una acción externa hasta que haya un handler probado y autorizado. Se ejecuta con `npm run worker` después de `npm run build` y requiere `DATABASE_URL`.

## Pruebas

```bash
npm run build
npm test
```

`npm test` ejecuta pruebas API de Atlas (cuenta vacía, dos comercios aislados, ficha pública única, municipio dependiente, pedido idempotente, margen y cierre de sesión) pruebas del agente comercial (catálogo, datos no verificados y derivación a humano), aislamiento de configuración, bloqueo de envíos en modo Atlas, y pruebas Baileys para cifrado por comercio/estados QR sin declarar conexión antes del escaneo. No se abre una sesión de WhatsApp real en pruebas. La suite histórica del agente se conserva con `npm run test:browser-agent`; requiere un Chromium/Chrome instalado. La vista requiere revisión manual adicional en Chromium móvil/PC antes de una salida de producción; no se hizo una publicación real ni se usaron cuentas externas.

## Límites de seguridad y siguientes fases

- Dropi: arquitectura prevista de API de tiendas con token aislado por comercio. No se solicita ni almacena token hasta recibir el contrato/documentación; validar capacidades (lectura, imágenes, variantes, costo/stock, pedido y guía) antes de habilitar cada acción.
- WhatsApp: conector Baileys funcional para QR, reconexión, mensajes de texto y respuesta manual. No es oficial: puede desconectarse, romperse por cambios de protocolo o exponer el número a restricciones. Configura `WHATSAPP_SESSION_KEY` como secreto del servicio y escanea el QR real desde WhatsApp → Dispositivos vinculados. Las sesiones se cifran AES-256-GCM por comercio y viven en `/app/data/whatsapp-sessions/<tenantId>`; haz copia de seguridad cifrada de ese volumen y de la llave. El agente comercial funciona por reglas locales y está apagado por defecto. Puede responder saludos, productos y precios registrados; no inventa flete, descuentos ni crea pedidos. Solicitar un humano o un dato no verificable lo pausa. El envío autónomo requiere activación confirmada por el dueño y se bloquea durante el control manual; no usa LLM. Sin adjuntos ni soporte de grupos; el dueño debe revisar cada mensaje antes de enviarlo.
- Meta y Facebook Marketplace: el canal principal solicitado es Chromium en vivo, con sesión visible y aislada por comercio. No hay navegador real conectado todavía; cualquier publicación/gasto debe tener aprobación específica. Marketplace, Meta orgánico y pauta permanecen separados.
- Atlas/Chromium en vivo: falta integrar un navegador aislado por comercio, streaming de pantalla en vivo, cesión de mouse/teclado y pausas/cancelación seguras; no confundir la tarjeta de estado actual con un monitor real.
- SaaS: dueño inicial; operador, consola de administración global, suspensión manual, límites de plan, recuperación de contraseña por correo y facturación por pago confirmado están pendientes. No se ha activado proveedor ni precios.
- Datos sensibles: nunca pegues credenciales de un proveedor en la descripción de producto. No se reciben secretos de integraciones en esta versión.
