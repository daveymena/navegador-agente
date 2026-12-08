# Desplegar Vitrina Atlas en EasyPanel

## Rama y build que debe usar el servicio

El repositorio predeterminado es `daveymena/navegador-agente` y la rama de despliegue prevista es `main`. Para desplegar **Vitrina Atlas**, la aplicación EasyPanel debe quedar configurada así:

- Fuente: GitHub → `daveymena/navegador-agente` → `main`.
- Build pack: Dockerfile.
- Ruta del Dockerfile: `/Dockerfile.atlas` (no `/Dockerfile`, que conserva el servicio anterior del navegador agente).
- Contexto de build: raíz del repositorio.
- Puerto interno: `3000`.
- Health check: `GET /healthz`.

Si EasyPanel escucha `main` y tiene auto-deploy habilitado, los cambios que se integren a `main` dispararán un nuevo build. Este repositorio no puede confirmar desde Git si el auto-deploy de tu instancia está activado ni si el último build terminó bien. Después del despliegue revisa el log de build y verifica `/healthz`.

> El código heredado del Navegador Agente sigue en el repositorio y conserva su `Dockerfile` propio, incluido Chromium. No cambies el Dockerfile de Atlas por el anterior sin decidirlo: son imágenes/servicios distintos. El puente seguro multi-comercio entre ese navegador y Atlas sigue pendiente; no compartas un perfil único de Chromium entre comercios.

## Variables y servicios

Configura en EasyPanel, como variables secretas cuando corresponda:

| Variable | Valor / uso |
| --- | --- |
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` |
| `PORT` | `3000` |
| `DATABASE_URL` | URL privada de PostgreSQL; no exponer la base a Internet |
| `DATABASE_SSL` | `1` si el proveedor de PostgreSQL requiere TLS; si no, `0` |
| `DATA_DIR` | `/app/data`; monta almacenamiento persistente |
| `WHATSAPP_SESSION_KEY` | Clave de 64 caracteres hexadecimales, generada con `openssl rand -hex 32` |

Conserva `WHATSAPP_SESSION_KEY` junto con el volumen cifrado de sesiones. Si se pierde, no se podrán descifrar las sesiones Baileys existentes. No copies esa clave en el frontend, Git ni el chat. La pantalla de WhatsApp solo permitirá generar un QR real cuando la clave esté configurada y el servicio pueda conectarse a WhatsApp.

Crea PostgreSQL como servicio privado de EasyPanel y persiste su volumen. Atlas inicializa el esquema de forma idempotente al arrancar. Configura copias de seguridad cifradas y prueba una restauración antes de habilitar comercios reales.

## Despliegue manual con Compose

En un servidor con Docker Compose disponible:

```bash
cp .env.example .env
# Completa POSTGRES_PASSWORD y WHATSAPP_SESSION_KEY en .env, fuera de Git.
docker compose up --build -d
```

Compose construye Atlas usando `Dockerfile.atlas`, levanta PostgreSQL y el worker. El API y la web quedan disponibles detrás del dominio HTTPS configurado en EasyPanel o el proxy del servidor. No publiques el puerto de PostgreSQL.

## Comprobación posterior al deploy

```bash
curl -fsS https://TU-DOMINIO/healthz
```

Debe responder JSON con `ok: true` y el estado del almacén. Después registra un comercio de prueba, inicia sesión, comprueba el catálogo aislado y revisa los estados de integraciones antes de conectar cuentas reales. No publiques en Meta/Marketplace ni actives gasto, cobros o despachos durante esa verificación.
