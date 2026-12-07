# EasyPanel: Navegador Agente
Configura un servicio App independiente desde GitHub con el Dockerfile, puerto interno 3000 y HTTPS. No expongas el puerto directamente. Usa un volumen nuevo en /app/data; nunca reutilices sesiones ni credenciales de otras aplicaciones.

- APP_PASSWORD: contraseña exclusiva de al menos 12 caracteres; no requiere símbolos. No se guarda en Git. Después de seis intentos fallidos, se limita el inicio de sesión temporalmente.
- ALLOWED_WEB_HOSTS: nombres exactos de sitios autorizados, separados por comas. Sin comodines ni redes privadas.
- La versión alojada navega en la web real en modo de solo lectura. Puedes tomar el control, tocar, desplazarte y escribir. No automatiza envíos, publicaciones, contraseñas ni cargas de archivos en sitios externos. El formulario local de prueba no sustituye la navegación real.
- LLM_API_KEY, LLM_BASE_URL, LLM_MODEL: opcionales. Configúralos solo en el entorno del servicio con una URL oficial del proveedor. La IA alojada consulta sitios autorizados; no puede ejecutar cambios. No se reutilizan claves de VentasPro.
- Confirma HTTPS, pantalla de acceso, fotogramas del navegador y apertura de un sitio autorizado. /healthz indica salud y versión; usa el registro de despliegue para identificar el commit.

Desde el celular, Chat abre primero. Las pestañas inferiores cambian entre la conversación y el navegador sin perder el texto ni interrumpir el trabajo. Sin proveedor configurado, el chat reconoce órdenes explícitas como «Abre ParqueoPro» o «¿Qué página está abierta?». No se presentan estas órdenes como una conversación general con IA.
