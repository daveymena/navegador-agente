# Desplegar Navegador Agente en EasyPanel

La app ya incluye `Dockerfile`, `docker-compose.yml` y healthcheck (`/healthz`). EasyPanel puede construirla
directamente desde el repositorio de GitHub.

## 1. Repositorio

El proyecto se sube a GitHub como `daveymena/navegador-agente` (rama `main`). En EasyPanel:

1. **Create Project** → **App**.
2. Origen: **GitHub**.
3. Repositorio: `daveymena/navegador-agente`, rama `main`.
4. Build: **Dockerfile** (ruta `/Dockerfile`).
5. Puerto interno: `3000`.

## 2. Variables de entorno

| Variable | Valor | Nota |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Dentro del contenedor. |
| `PORT` | `3000` | Igual al puerto del servicio. |
| `APP_PASSWORD` | una contraseña larga | **Obligatoria** fuera de localhost; protege la UI. |
| `PUBLIC_ACCESS` | `0` / `1` | `1` desactiva el login (público). Solo si asumes el riesgo. |
| `DATA_DIR` | `/app/data` | Debe ser un volumen persistente. |
| `CHROME_CHANNEL` | `chromium` | Imagen incluye Chromium de Playwright. |
| `HEADLESS` | `1` | Contenedor sin pantalla; la UI transmite la pantalla en vivo. |
| `AUTO_START_BROWSER` | `1` | Abre Chrome al arrancar. |
| `ALLOW_EXTERNAL_BROWSING` | `1` | Navegación real. |
| `ALLOW_PRIVATE_NETWORK` | `0` | Bloquea 127.0.0.1/red privada desde el agente en producción. |
| `LLM_API_KEY` | opcional | Alternativa a pegarla en Ajustes; también se puede guardar desde la UI. |
| `LLM_BASE_URL` / `LLM_MODEL` | opcional | Preconfigurados para DeepSeek. |
| `AGENT_API_TOKEN` | opcional | Si no se define se genera y se guarda en el volumen. |
| `PERSIST_LLM_KEY` | `1` | Guarda la clave de IA en el volumen para no pedirla otra vez. |
| `MANUAL_WAIT_MS` | `900000` | Tiempo máximo de pausa por control manual. |
| `TASK_TIMEOUT_MS` | `900000` | Tiempo máximo por tarea. |

## 3. Volumen persistente

Monta un volumen en `/app/data` (EasyPanel: **Mounts → Volume**, nombre `navegador-data`, destino `/app/data`).
Ahí viven el perfil de Chrome (cookies/sesiones), la clave de IA persistida, descargas, uploads y el historial.
**No borres ni compartas ese volumen**: contiene sesiones iniciadas.

## 4. Dominio y HTTPS

Añade un dominio en EasyPanel y activa **HTTPS** (Let's Encrypt). La app escucha HTTP en `3000` detrás del proxy.
Las cookies de sesión se marcan `Secure` automáticamente cuando el proxy envía `X-Forwarded-Proto: https`.

## 5. Primer arranque

1. Abre la URL del dominio.
2. Introduce `APP_PASSWORD`.
3. Chrome se abre automáticamente en la página de inicio y la pantalla en vivo se transmite por SSE.
4. **Ajustes → Clave API** (o `LLM_API_KEY`): pega la clave, pulsa **Guardar y probar conexión**. Queda persistida en
   el volumen.
5. Prueba **Probar formulario demo** antes de usar tareas reales.

## 6. Recursos y límites

- Un contenedor = una sesión de Chrome y una cola de tareas (una tarea activa). Para más concurrencia, despliega
  varias instancias con volúmenes separados y un balanceador.
- Asigna **al menos 1 GB de RAM** (recomendado 2 GB) y 1 vCPU; Chrome + Playwright consumen memoria.
- Healthcheck: `GET /healthz`.
- Si el contenedor se reinicia, `RUNNING` pasa a `interrupted`; las tareas no se reanudan solas.
- CAPTCHA/2FA se resuelven desde la UI con **Tomar control** (la pantalla en vivo funciona a través del proxy).
- No expongas el panel sin `APP_PASSWORD`; EasyPanel ya queda detrás de HTTPS.

## 7. Verificación rápida

```bash
curl -fsS https://TU-DOMINIO/healthz
```

Debe responder `{"ok":true,"version":"1.0.0"}`. El token de `/api/v1` se muestra en Ajustes y en el log del
contenedor; también queda en `/app/data/api-token.txt`.
