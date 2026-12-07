# Facebook Marketplace · inventario de controles y cómo controlarlos

Inventario real obtenido con el navegador controlado (cuenta ya iniciada) en
`https://www.facebook.com/marketplace/create/item`. Facebook cambia el DOM a menudo, pero todos estos controles
pertenecen a los patrones que la app ya soporta: `role=combobox`, `role=button`, `role=switch`, `contenteditable`,
`input[type=file]` oculto y botones que abren menús. **Vuelve a observar tras cada acción**: los refs y opciones
se renuevan.

## Pantalla inicial · "Artículo en venta"

| Control observado | Rol | Cómo se controla |
| --- | --- | --- |
| `Archivo de imagen` (input file oculto, `accept=image/*`) | file | `upload` con `name` de un archivo de `DATA_DIR/uploads` |
| `Archivo de vídeo` (input file oculto, `accept=video/*`) | file | `upload` |
| `Añadir fotos o arrastrar y soltar` | button | `upload` (abre el selector de archivos) |
| `Título` | textbox, obligatorio | `fill` |
| `Precio` | textbox, obligatorio | `fill` |
| `Categoría` | combobox (elemento `<label>`) | `select` con el texto de la opción; abre un menú con opciones `role=button` |
| `Estado` | combobox, obligatorio | `select` con `Nuevo`/`Usado` (opciones `role=button`) |
| `Más detalles…` | button, se despliega | `click`; revela descripción, ubicación y entrega |
| `Promocionar el anuncio…` | switch | `check`/`uncheck` |
| `Añadir etiqueta de IA` | switch | `check`/`uncheck` |
| `Ocultar a amigos` | switch | `check`/`uncheck` |
| `Guardar borrador` | button | `click` |
| `Probar` | button | `click` |
| `Siguiente` | button, deshabilitado hasta completar obligatorios | `click` cuando esté habilitado |
| `Stellenbosch` (ubicación de la cuenta) | button | `click` si hay que cambiarla |
| Navegación superior (Inicio, Marketplace, cuenta, etc.) | links/buttons | `click` si hace falta, normalmente no |

## Tras pulsar "Más detalles"

| Control observado | Rol | Cómo se controla |
| --- | --- | --- |
| `Descripción` | textbox (contenteditable) | `fill` |
| `Disponibilidad` | combobox | `select` |
| `Etiquetas de producto` | textbox | `fill` |
| `SKU` | textbox | `fill` |
| `Ubicación` | combobox | `select`; puede abrir un diálogo de búsqueda |
| `Encuentro en un lugar público` | checkbox | `check`/`uncheck` |
| `Recogida en la puerta` | checkbox | `check`/`uncheck` |
| `Entrega en la puerta` | checkbox | `check`/`uncheck` |

También aparecen textos de ayuda, "Vista previa de la publicación" y el botón **Siguiente** (se habilita cuando
están completos los obligatorios).

## Flujo recomendado para publicar desde el agente

1. Subir fotos: `upload` contra el input oculto de imagen o el botón "Añadir fotos".
2. Rellenar `Título`, `Precio` y elegir `Categoría` y `Estado` con `select`.
3. Pulsar `Más detalles…` y completar `Descripción`, `Ubicación` y las opciones de entrega que correspondan.
4. Observar de nuevo y comprobar que `Siguiente` se habilitó.
5. `click` en `Siguiente` y repetir observación/relleno en los pasos siguientes.
6. **Detenerse antes de publicar** y pedir confirmación con el resumen.

Ejemplo de acciones mediante la API (`/api/v1/browser/actions`):

```json
{"action":{"type":"upload","ref":"e11","name":"producto-1.jpg"}}
{"action":{"type":"fill","ref":"e16","value":"Sofá de dos plazas"}}
{"action":{"type":"fill","ref":"e17","value":"350000"}}
{"action":{"type":"select","ref":"e18","label":"Muebles"}}
{"action":{"type":"select","ref":"e19","label":"Usado"}}
{"action":{"type":"click","ref":"e20"}}
{"action":{"type":"fill","ref":"e21","value":"Sofá en buen estado, color gris."}}
{"action":{"type":"select","ref":"e25","label":"Stellenbosch"}}
{"action":{"type":"check","ref":"e29"}}
```

Los refs cambian tras cada observación; usa los de la observación actual. Si una opción no aparece, la acción
`select` devuelve un error claro y conviene abrir el menú y observar las opciones antes de reintentar.

## Campos y datos del producto

Para automatizar desde VentasPro, prepara un archivo o JSON con: título, precio, descripción, condición,
categoría, ubicación y nombres de las fotos subidas a `DATA_DIR/uploads`. Con eso el agente puede rellenar el
formulario de forma determinista; sin esos datos el modelo tendrá que inferirlos y puede necesitar confirmación.
