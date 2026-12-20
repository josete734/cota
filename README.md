<p align="center">
  <img src="docs/cota.svg" alt="Cota · Estudio de visión" width="100%">
</p>

<p align="center">
  <a href="https://github.com/josete734/cota/actions/workflows/checks.yml"><img alt="Pruebas" src="https://github.com/josete734/cota/actions/workflows/checks.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="AGPL 3.0" src="https://img.shields.io/badge/license-AGPL_3.0-1b6149"></a>
  <a href="https://github.com/josete734/cota/releases"><img alt="Versión" src="https://img.shields.io/github/v/release/josete734/cota?color=f76b39"></a>
</p>

<p align="center"><b>Compara detecciones, corrige cajas y entrena tu propio YOLO en el navegador.</b></p>
<p align="center"><a href="#instalación">Instalación</a> · <a href="docs/ENTRENAR.md">Primer entrenamiento</a> · <a href="docs/FUENTES.md">Imágenes y licencias</a> · <a href="RESEARCH.md">Investigación</a></p>

<p align="center"><a href="https://entrena.cometapp.org"><b>Abrir Cota Web</b></a> · <a href="https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb">Entrenar en Colab</a></p>

Cota organiza tus proyectos de detección de objetos. Puedes revisar las propuestas de varios modelos, preparar el dataset y entrenar un detector en tu equipo o en Google Colab.

| | [Cota Web](https://entrena.cometapp.org) | [Aplicación local](https://github.com/josete734/cota/releases/latest) |
| --- | --- | --- |
| Acceso | Cuenta Cometa con GitHub o Google | Sin cuenta |
| Datos | En el navegador por cuenta y equipo | En una carpeta local con SQLite |
| Autoetiquetado | NaN, OpenAI, Gemini y Claude directos. QDivZero con reenvío opcional | Conexiones directas, YOLO y servicios propios en segundo plano |
| Entrenamiento | Cuaderno interactivo de Colab | CPU, MPS, CUDA, cuaderno o [Colab desde Cota](docs/WEB.md#colab-desde-cota-local) |
| Copia | Editar proyecto → Descargar copia | La misma copia `cota-web-1`, intercambiable con la web |

En [Proyectos](docs/WEB.md) puedes buscar por clase, fijar favoritos, modificar la descripción y archivar proyectos. Personaliza la apariencia y los parámetros iniciales desde Configuración.

![Proyectos con una muestra generada en el navegador](docs/proyectos.png)

## En el navegador

[Entra con Cometa](https://entrena.cometapp.org) y pulsa **Crear ejemplo → Dataset → Entrenar YOLO → Google Colab**. Elige tus parámetros y abre el [cuaderno público](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb). Ejecuta las celdas, selecciona el ZIP y recupera el informe en **Actividad**. Google asigna el cómputo según disponibilidad. Los proyectos web permanecen en el dispositivo. [Cómo hacer una copia y entrenar](docs/WEB.md).

![Acceso a Cota Web](docs/acceso.png)

| Quiero… | En Cota |
| --- | --- |
| Entrenar sin preparar archivos | Genera 60 imágenes sintéticas con cuatro clases, anotaciones y tres particiones en un clic. |
| Trabajar con fotografías | Importa lotes, abre datasets anotados o consulta dos catálogos con filtro CC0 y verificación en origen. |
| Comparar modelos | Selecciona YOLO, QDivZero, NaN, OpenAI, Gemini, Claude o un detector propio. Inspecciona coincidencias, errores y omisiones. |
| Revisar la calidad | Consulta cobertura, tamaño, posición, negativas y cajas repetidas. Filtra las imágenes por clase y reparte las particiones con vista previa. |
| Trabajar más rápido | Abre herramientas con `⌘/Ctrl+K`, filtra la cola y usa los atajos de edición precisa y revisión por lotes. |
| Evaluar el detector | Examina las curvas por época, métricas por clase y prueba opcional. Compara dos entrenamientos lado a lado. |
| Llevarme el trabajo | Descarga anotaciones, pesos, parámetros, métricas y fuentes de las imágenes. |

## Instalación

La edición local funciona sin cuenta y ejecuta la cola de trabajo mientras el servicio de Python siga activo. Las instrucciones siguientes corresponden a esta edición.

Se ha probado localmente en macOS Apple Silicon con Python 3.12, Node 24 y pnpm 12. Con estos runtimes instalados mediante mise, ejecuta lo siguiente.

```sh
git clone https://github.com/josete734/cota.git
cd cota
mise exec python@3.12 -- python -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Abre [127.0.0.1:4918](http://127.0.0.1:4918). En macOS también puedes abrir [Cota.command](Cota.command) con doble clic después de la instalación. Usa Ctrl+C en la terminal para detener el servicio. Solo se necesita Node para compilar la interfaz.

Puedes cerrar la pestaña mientras se procesan las imágenes. El proceso de Python tiene que seguir activo. Los trabajos interrumpidos conservan sus resultados parciales y requieren un nuevo envío explícito. Para separar varios espacios utiliza directorios y puertos diferentes, por ejemplo `.venv/bin/python -m cota --data ./data/experimento --port 4919`. Ejecuta solo una instancia por directorio.

## Dos formas de empezar

### Entrenar en local con datos sintéticos

Pulsa **Crear ejemplo**. Desde un proyecto existente usa **Ejemplo de entrenamiento** en el selector superior. Se generan 195 cajas y seis escenas negativas. Abre **Dataset → Entrenar YOLO**. La [guía de entrenamiento](docs/ENTRENAR.md) explica cómo reproducir la prueba en CPU, interpretar las curvas y pasar a tus propias fotos.

![Distribución de clases, control previo y mapa de posiciones del ejemplo generado](docs/dataset.png)

### Probar el etiquetado automático

![Revisión de una escena sintética en el estudio](docs/estudio.png)

1. Pulsa **Probar con dos fotos**. Cota toma dos fotos de ejemplo del paquete Ultralytics y usa YOLO26n. Los pesos oficiales pequeños se descargan en el primer uso si faltan. Para trabajar sin red, deja los pesos de confianza en `data/models/` antes de empezar.
2. En **Etiquetar**, selecciona las propuestas correctas. Filtra por confianza o acuerdo entre modelos y pulsa **Aceptar sin duplicados** para incorporar las propuestas visibles, omitiendo las de la misma clase que se solapen al menos un 65 % según IoU. Revisa los falsos positivos y los objetos que faltan.
3. Pulsa **B** y arrastra para dibujar. Mueve las cajas desde el interior o cambia su tamaño desde las esquinas. **Esc** vuelve a selección, **H** oculta las propuestas, **Supr** quita la caja seleccionada y **⌘/Ctrl+Z** deshace. Las flechas cambian de foto o, con una caja seleccionada, la mueven 1 px (10 px con Mayús). **⌘/Ctrl+D** la duplica y los números cambian su clase. Pulsa `?` para ver todos los atajos.
4. Guarda el borrador o pulsa **Aprobar y seguir**. Solo las imágenes aprobadas entran en la exportación y el entrenamiento. Confirma sin objetos únicamente si has revisado que no aparece ninguna clase del proyecto. Descartar una sugerencia la oculta en la vista actual. Las propuestas originales siguen disponibles para contrastar decisiones.
5. En **Dataset**, descarga el ZIP o inicia un entrenamiento. Para probar el circuito bastan una época, 128 px y CPU. Las fotos de ejemplo sirven para validar la instalación. Entrenar un detector útil exige datos representativos y una evaluación con imágenes independientes.
6. Abre **Actividad** para consultar errores, cancelar trabajos o descargar los mejores pesos. Con dos entrenamientos terminados, selecciónalos en **Comparar entrenamientos** para ver sus diferencias de validación y prueba. El nuevo modelo aparece en **Autoetiquetar** como `cota-N.pt`.

## Datos propios

- Define clases separadas por líneas, por ejemplo `Persona=person`, `Coche=car` o `Barco=boat`. El primer nombre es el que se exporta. Los demás son alias de las categorías del modelo. Puedes editar los alias y añadir clases al final sin cambiar los índices de las existentes.
- El YOLO general solo propone categorías que conoce. Para una clase nueva como «copa de árbol» empieza con anotaciones manuales, un detector de vocabulario abierto conectado por HTTP o un modelo de visión. Un archivo `.pt` puede ejecutar código durante la carga. Usa únicamente pesos de detección compatibles con Ultralytics y de procedencia fiable.
- Se aceptan JPEG, PNG y WebP fijos de hasta 32 MB y 36 megapíxeles. La copia de trabajo se orienta según EXIF y se convierte a JPEG RGB sin metadatos. Los originales permanecen intactos. Se deduplica por el contenido normalizado dentro de cada proyecto.
- Usa el mismo grupo para todos los fotogramas de un vuelo, vídeo o escena. Cada diez grupos nuevos se asignan siete a entrenamiento, dos a validación y uno a prueba. La primera unidad va a entrenamiento y la segunda a validación. Cada foto sin grupo es una unidad independiente. Cambiar la partición de una imagen mueve todo su grupo. En **Dataset → Repartir** puedes ajustar los porcentajes con vista previa, siempre sin separar grupos ni cambiar anotaciones. Comprueba el reparto por clases y por origen antes de entrenar.
- Se exige al menos una imagen positiva aprobada en entrenamiento y otra en validación. Las imágenes de prueba se reservan. Activa la evaluación final solo si quieres medir los mejores pesos sobre la partición de prueba congelada.
- Abre **Biblioteca** para buscar en Wikimedia Commons mediante Openverse o en The Met. Se comprueba la licencia en la fuente antes de descargar la imagen. Revisa los [derechos aplicables y los límites del catálogo](docs/FUENTES.md).

## Formatos

| Formato de detección | Importar ZIP | Exportar ZIP | Coordenadas |
| --- | --- | --- | --- |
| YOLO | Sí | Sí | Centro, ancho y alto normalizados |
| COCO | Sí | Sí | Origen superior izquierdo, ancho y alto en píxeles |
| Pascal VOC | — | Sí | Esquinas inclusivas en píxeles desde 1 |
| CSV | — | Sí | Esquinas en píxeles desde 0 y referencia de la propuesta |

En **Dataset → Importar ZIP**, las anotaciones entran como borradores. El archivo admite hasta 160 MB comprimidos, 512 MB descomprimidos y 5.000 entradas. Usa imágenes fijas con orientación ya aplicada.

- Para YOLO organiza `images/train`, `images/val`, `labels/train` y `labels/val` con los mismos nombres base. Incluye `classes.txt` o un `data.yaml` con una lista sencilla de nombres o un índice por línea. Sin lista, se usa el orden de las clases del proyecto.
- Para COCO incluye las imágenes y JSON con `images`, `categories` y `annotations`. Comprueba los nombres, dimensiones y rutas. Se leen las cajas de detección.
- Para exportar elige un formato o todos juntos. Cada ZIP incorpora imágenes aprobadas, `manifest.json` y `sources.csv`. Conserva también el archivo original para no perder permisos, créditos o agrupaciones ajenas al formato.

## Entrenamiento y resultados

Ajusta pesos, tamaño de lote, resolución, dispositivo, épocas, paciencia, semilla, mosaico y volteo. Descarga el CSV por época o **Modelo y métricas**. La captura muestra una ejecución real sobre el ejemplo sintético. No mide la calidad del detector en fotografías reales.

![Curvas de entrenamiento y métricas sobre validación y prueba](docs/training.png)

## Conectar varios modelos

**Autoetiquetar → Añadir modelo** permite preparar hasta seis conexiones por envío. Hay cuatro tareas de predicción simultáneas y un entrenamiento a la vez. Puedes procesar la imagen actual, las pendientes o todo el proyecto. El servidor aplica un límite de espera de 60 segundos en las operaciones de red. Una petición ya enviada puede terminar y conllevar un coste aunque canceles la tarea.

- **YOLO local** permite elegir pesos y confianza mínima.
- **[QDivZero](https://qdiv0.com/en/docs/unlimited)** ofrece seis identificadores de visión, incluido `unlimited:qwen/qwen-3.8-27b`. Revisa tu plan antes de elegir un identificador `subscription:`, que puede consumir créditos. La edición local conecta directamente. En la web, la API rechazó la comprobación de origen del navegador (HTTP 403). Puedes [autorizar el reenvío por Cloudflare](docs/WEB.md#etiquetar) para cada lote. El Worker de Cota recibe temporalmente la imagen, las clases y la clave y los reenvía a QDivZero sin guardarlos.
- **[NaN](https://nan.builders/docs/api)** en web y local ofrece siete modelos de visión, empezando por `qwen3.8-flash`. Introduce una clave de inferencia. Cota rechaza los tokens de plataforma y señala si NaN informa de una sustitución de modelo. Para ambos proveedores, **Otro identificador** permite escribir un modelo de imagen compatible con tu cuenta.
- **OpenAI, Anthropic y Gemini** requieren clave y un identificador de modelo de visión accesible en tu cuenta. Los nombres iniciales son ejemplos editables. Prueba primero una imagen y comprueba la localización.
- **Compatible con OpenAI** acepta la URL completa de Chat Completions, por ejemplo `http://127.0.0.1:11434/v1/chat/completions` para un modelo de Ollama que entienda imágenes.
- **Detector HTTP** permite conectar otra arquitectura sin modificar la interfaz. Cota envía un POST JSON con `model`, `labels` e `image` en JPEG base64 sin prefijo. Si indicas una clave, se usa un encabezado Bearer. El detector debe responder con el siguiente esquema.

```json
{"boxes":[{"label":"Persona","x":0.1,"y":0.2,"w":0.3,"h":0.5,"score":0.91}]}
```

Las coordenadas se normalizan entre 0 y 1 con origen en la esquina superior izquierda. El campo `score` es opcional. Para indicar que no hay objetos devuelve `{"boxes":[]}`. En los modelos conversacionales se pide el orden `[ymin,xmin,ymax,xmax]` de 0 a 1000 y se convierte internamente. Las respuestas inválidas quedan como errores, nunca como aprobaciones.

Con varios resultados, el selector de propuestas permite alternar pasadas o **Comparar últimos resultados**. La comparación toma la última pasada por combinación de tipo y nombre de modelo. El indicador ×2, ×3… cuenta fuentes que coinciden en la clase y alcanzan IoU ≥ 0,50. Esto indica coincidencia geométrica. Dos modelos pueden omitir el mismo objeto o cometer el mismo error. Los porcentajes de confianza de modelos diferentes no están calibrados entre sí.

## Privacidad y almacenamiento local

De forma predeterminada el servicio escucha solo en la interfaz de bucle local, sin contraseña. Úsalo en un equipo de confianza. Las conexiones externas requieren HTTPS, salvo los servidores de la propia máquina. Elige únicamente URL de confianza.

Las claves viven en la pestaña y en la memoria del trabajo. Al recargar debes volver a introducirlas. Las conexiones de IA reciben las clases y una copia de la imagen de hasta 1800 px de lado mayor. Con YOLO local no se envían las fotos a una API. Comprueba los permisos sobre imágenes, modelos y resultados antes de compartir datos o entrenar con un proveedor.

SQLite, imágenes, pesos y versiones se guardan bajo `data/`, excluido de Git. Detén Cota antes de hacer una copia de esa carpeta. Cada entrenamiento guarda la versión del dataset, el registro y las métricas en `data/runs/N/`. Las imágenes de cada versión pueden usar enlaces físicos. Evita modificar esos archivos en el sitio.

## Compartir en una red privada

El acceso por LAN es opcional. Todos los dispositivos vinculados comparten los proyectos, datos, modelos y permisos del equipo de origen, incluida la posibilidad de iniciar tareas de Colab con la cuenta del equipo. Úsalo solo en una red de confianza. Evita abrir puertos en el router, publicar el servicio en Internet o situarlo detrás de un proxy.

Prepara un certificado TLS con la IP del equipo en el campo SAN. Si utilizas un nombre local, inclúyelo también en el certificado. Mantén la clave privada fuera del repositorio y limita sus permisos al propietario. Este ejemplo usa una IP de muestra y un certificado existente.

```sh
chmod 600 "$HOME/.config/cota/lan-key.pem"
.venv/bin/python -m cota --lan 192.168.1.25/24 --lan-name equipo.local \
  --cert "$HOME/.config/cota/lan-cert.pem" --key "$HOME/.config/cota/lan-key.pem"
```

1. En el equipo que ejecuta Cota, abre **Configuración → Red local** o [el panel de vinculación](http://127.0.0.1:4918/lan). El panel muestra las direcciones HTTPS y la huella SHA-256 del certificado.
2. Visita una de las direcciones desde otro dispositivo de la misma red. Si el certificado es autofirmado, verifica su huella desde un canal de confianza antes de aceptarlo.
3. En el equipo de origen pulsa **Generar código**. Introdúcelo en el otro dispositivo. Cada código admite un uso y caduca a los cinco minutos, tras cinco intentos o al generar otro.
4. La sesión dura doce horas y termina al reiniciar Cota. Para cerrar todas las sesiones, pulsa **Revocar todos los accesos** en el equipo de origen. En otro dispositivo, **Red local** solo permite desconectar ese dispositivo.

Elige una dirección estable o una reserva DHCP. Si cambia, actualiza el parámetro de red y el certificado antes de arrancar de nuevo.

## Desarrollo

El [Worker de Cloudflare](cloud/README.md) sirve la edición web. El almacenamiento de navegador se implementa en [browser.ts](app/browser.ts). El [cuaderno](notebooks/Cota.ipynb) es autocontenido.

Next.js 16 exporta la interfaz estática en `out/`. Python sirve esos archivos y la API desde el mismo puerto. El núcleo usa SQLite, una cola de hilos y un proceso independiente por entrenamiento. Al modificar la web vuelve a compilar con `pnpm build`. Los conectores están en [providers.py](cota/providers.py), el formato de datos en [dataset.py](cota/dataset.py) y la ejecución en [jobs.py](cota/jobs.py).

```sh
pnpm check
pnpm test
pnpm smoke
```

La prueba de integración requiere el build y los pesos locales `data/models/yolo26n.pt`. Crea un directorio temporal, ejecuta una época real en CPU y comprueba dos detectores concurrentes. Las pruebas de APIs comerciales usan respuestas simuladas. El entrenamiento integrado cubre detección YOLO. Otras tareas como segmentación, clasificación y pose precisan su propio editor, formato y entrenador.

La integración continua compila la interfaz y ejecuta las pruebas sin descargar pesos. Consulta la [guía de contribución](CONTRIBUTING.md) y la [investigación de alternativas](RESEARCH.md).

## Licencia

[GNU AGPL-3.0-only](LICENSE). Las imágenes, modelos y servicios conectados mantienen sus propias condiciones. El repositorio no incluye claves, fotografías de terceros ni pesos de modelos.
