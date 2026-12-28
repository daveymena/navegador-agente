# Piloto opcional QR privado (deshabilitado por defecto)

La prueba de dos orígenes sintéticos reprodujo el fallo del monitor asignado:
el navegador activa una ventana emergente nueva y la identidad de la pestaña
original deja de coincidir. El estado asignado correctamente devuelve 409 y el
estado genérico todavía lista las URLs de las pestañas registradas.
No debe ampliarse ese permiso para permitir credenciales de Google.

Esta alternativa permite exclusivamente abrir la opción de QR de TikTok si
se identifica una única opción oficial visible. Utiliza el perfil persistente
del propietario explícito, pero crea un target de fondo que nunca se registra
en el monitor general. Durante el acceso se bloquean APIs generales y nuevas
capturas/SSE, tareas y publicaciones. Solo salud y la ruta firmada del QR siguen
disponibles. No se captura la página entera, no se admite teclado, texto,
credenciales, navegación arbitraria, ni ventanas emergentes. Se devuelve solo
la región visual de un código candidato (no se decodifica su contenido). Un
rectángulo vacío, ambiguo, con campos editables o sin contraste queda sin
imagen. La detección real de la interfaz de TikTok aún no está probada.

Para un despliegue futuro y explícitamente autorizado, ambos servicios deben
tener VENTASPRO_PRIVATE_TIKTOK_QR=1 en la instalación exclusiva del propietario;
por defecto no aparece ni se acepta el piloto. El usuario escanea el código
desde TikTok, cierra la vista y verifica su cuenta en el flujo existente.
No se afirma que salir del login equivalga a una sesión confirmada. El acceso
caduca a los tres minutos. Se cierran únicamente los targets identificados
como propios; ante cierre incierto continúa el bloqueo.

Google debe usar un flujo de autorización directo del proveedor y una
superficie segura de control exclusivamente del usuario: identidad del
opener, navegación permitida, no exportar URLs de autenticación, capturas
ni registro de credenciales al agente, y revisión independiente. No se
implementa ni se simula esa autenticación aquí. No se debe evitar una
restricción del proveedor ni mover cookies/credenciales entre perfiles.
