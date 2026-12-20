# Cota

Estudio local de detección de objetos. Importa imágenes, pide propuestas a varios modelos, edita las cajas en el navegador y entrena YOLO con las revisiones aprobadas. El proyecto está bajo [AGPL-3.0-only](LICENSE).

## Instalación

Se ha probado con macOS Apple Silicon, Python 3.12, Node 24 y pnpm 12. Desde la raíz del repositorio, con los runtimes instalados mediante mise, ejecuta lo siguiente.

```sh
mise exec python@3.12 -- python -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Abre [127.0.0.1:4918](http://127.0.0.1:4918). En macOS también puedes abrir [Cota.command](Cota.command) con doble clic después de la instalación. Usa Ctrl+C en la terminal para detener el servicio. Solo se necesita Node para compilar la interfaz.

Puedes cerrar la pestaña mientras se procesan las imágenes. El proceso de Python tiene que seguir activo. Los trabajos interrumpidos conservan sus resultados parciales y requieren un nuevo envío explícito. Para separar varios espacios utiliza directorios y puertos diferentes, por ejemplo `.venv/bin/python -m cota --data ./data/experimento --port 4919`. Ejecuta solo una instancia por directorio.

## Primera prueba

1. Pulsa **Probar con dos fotos**. Cota toma dos fotos de ejemplo del paquete Ultralytics y usa YOLO26n. Los pesos oficiales pequeños se descargan en el primer uso si faltan. Para trabajar sin red, deja los pesos de confianza en `data/models/` antes de empezar.
2. En **Etiquetar**, selecciona las propuestas correctas. Pulsa **Aceptar sin duplicados** para incorporar las restantes de la vista, omitiendo las de la misma clase que se solapen al menos un 65 % según IoU. Revisa los falsos positivos y los objetos que faltan.
3. Pulsa **B** y arrastra para dibujar. Mueve las cajas desde el interior o cambia su tamaño desde las esquinas. **Esc** vuelve a selección, **H** oculta las propuestas, **Supr** quita la caja seleccionada y **⌘/Ctrl+Z** deshace. Las flechas cambian de foto. Con zoom puedes recorrer la foto con las barras del visor.
4. Guarda el borrador o pulsa **Aprobar y seguir**. Solo las imágenes aprobadas entran en la exportación y el entrenamiento. Confirma sin objetos únicamente si has revisado que no aparece ninguna clase del proyecto. Descartar una sugerencia la oculta en la vista actual. Las propuestas originales siguen disponibles para contrastar decisiones.
5. En **Dataset**, descarga el ZIP o inicia un entrenamiento. Para probar el circuito bastan una época, 128 px y CPU. Las fotos de ejemplo sirven para validar la instalación. Entrenar un detector útil exige datos representativos y una evaluación con imágenes independientes.
6. Abre **Actividad** para consultar errores, cancelar trabajos o descargar los mejores pesos. El nuevo modelo aparece en **Autoetiquetar** como `cota-N.pt` y se puede seleccionar junto con otros.

## Datos propios

- Define clases separadas por líneas, por ejemplo `Persona=person`, `Coche=car` o `Barco=boat`. El primer nombre es el que se exporta. Los demás son alias de las categorías del modelo. Puedes editar los alias y añadir clases al final sin cambiar los índices de las existentes.
- El YOLO general solo propone categorías que conoce. Para una clase nueva como «copa de árbol» empieza con anotaciones manuales, un detector de vocabulario abierto conectado por HTTP o un modelo de visión. Un archivo `.pt` puede ejecutar código durante la carga. Usa únicamente pesos de detección compatibles con Ultralytics y de procedencia fiable.
- Se aceptan JPEG, PNG y WebP fijos de hasta 32 MB y 36 megapíxeles. La copia de trabajo se orienta según EXIF y se convierte a JPEG RGB sin metadatos. Los originales permanecen intactos. Se deduplica por el contenido normalizado dentro de cada proyecto.
- Usa el mismo grupo para todos los fotogramas de un vuelo, vídeo o escena. Cada diez grupos nuevos se asignan siete a entrenamiento, dos a validación y uno a prueba. La primera unidad va a entrenamiento y la segunda a validación. Cada foto sin grupo es una unidad independiente. Cambiar la partición de una imagen mueve todo su grupo. Comprueba el reparto por clases y por origen antes de entrenar.
- Se exige al menos una imagen positiva aprobada en entrenamiento y otra en validación. Las imágenes de prueba se reservan. El servicio muestra métricas de validación, sin evaluar automáticamente la partición de prueba.
- El ZIP contiene imágenes y etiquetas YOLO por partición, `data.yaml`, anotaciones COCO de detección en `instances_*.json` y un manifiesto con la procedencia. Para entrenar fuera de Cota comprueba que las carpetas de entrenamiento y validación tienen ejemplos suficientes. El ZIP incluye los nombres de archivo y de grupo.

## Conectar varios modelos

**Autoetiquetar → Añadir modelo** permite preparar hasta seis conexiones por envío. Hay cuatro tareas de predicción simultáneas y un entrenamiento a la vez. Puedes procesar la imagen actual, las pendientes o todo el proyecto. El servidor aplica un límite de espera de 60 segundos en las operaciones de red. Una petición ya enviada puede terminar y conllevar un coste aunque canceles la tarea.

- **YOLO local** permite elegir pesos y confianza mínima.
- **OpenAI, Anthropic y Gemini** requieren clave y un identificador de modelo de visión accesible en tu cuenta. Los nombres iniciales son ejemplos editables. Prueba primero una imagen y comprueba la localización.
- **Compatible con OpenAI** acepta la URL completa de Chat Completions, por ejemplo `http://127.0.0.1:11434/v1/chat/completions` para un modelo de Ollama que entienda imágenes.
- **Detector HTTP** permite conectar otra arquitectura sin modificar la interfaz. Cota envía un POST JSON con `model`, `labels` e `image` en JPEG base64 sin prefijo. Si indicas una clave, se usa un encabezado Bearer. El detector debe responder con el siguiente esquema.

```json
{"boxes":[{"label":"Persona","x":0.1,"y":0.2,"w":0.3,"h":0.5,"score":0.91}]}
```

Las coordenadas se normalizan entre 0 y 1 con origen en la esquina superior izquierda. El campo `score` es opcional. Para indicar que no hay objetos devuelve `{"boxes":[]}`. En los modelos conversacionales se pide el orden `[ymin,xmin,ymax,xmax]` de 0 a 1000 y se convierte internamente. Las respuestas inválidas quedan como errores, nunca como aprobaciones.

Con varios resultados, el selector de propuestas permite alternar pasadas o **Comparar últimos resultados**. La comparación toma la última pasada por combinación de tipo y nombre de modelo. El indicador ×2, ×3… cuenta fuentes que coinciden en la clase y alcanzan IoU ≥ 0,50. Esto indica coincidencia geométrica. Dos modelos pueden omitir el mismo objeto o cometer el mismo error. Los porcentajes de confianza de modelos diferentes no están calibrados entre sí.

## Privacidad y almacenamiento

El servicio escucha únicamente en la interfaz local y carece de cuentas. Úsalo en un equipo de confianza. Evita publicarlo en una red o detrás de un proxy. Las conexiones externas requieren HTTPS, salvo los servidores de la propia máquina. Elige únicamente URL de confianza.

Las claves viven en la pestaña y en la memoria del trabajo. Al recargar debes volver a introducirlas. Las conexiones de IA reciben las clases y una copia de la imagen de hasta 1800 px de lado mayor. Con YOLO local no se envían las fotos a una API. Comprueba los permisos sobre imágenes, modelos y resultados antes de compartir datos o entrenar con un proveedor.

SQLite, imágenes, pesos y versiones se guardan bajo `data/`, excluido de Git. Detén Cota antes de hacer una copia de esa carpeta. Cada entrenamiento guarda la versión del dataset, el registro y las métricas en `data/runs/N/`. Las imágenes de cada versión pueden usar enlaces físicos. Evita modificar esos archivos en el sitio.

## Desarrollo

Next.js 16 exporta la interfaz estática en `out/`. Python sirve esos archivos y la API desde el mismo puerto. El núcleo usa SQLite, una cola de hilos y un proceso independiente por entrenamiento. Al modificar la web vuelve a compilar con `pnpm build`. Los conectores están en [providers.py](cota/providers.py), el formato de datos en [dataset.py](cota/dataset.py) y la ejecución en [jobs.py](cota/jobs.py).

```sh
pnpm check
pnpm test
pnpm smoke
```

La prueba de integración requiere el build y los pesos locales `data/models/yolo26n.pt`. Crea un directorio temporal, ejecuta una época real en CPU y comprueba dos detectores concurrentes. Las pruebas de APIs comerciales usan respuestas simuladas. El entrenamiento integrado cubre detección YOLO. Otras tareas como segmentación, clasificación y pose precisan su propio editor, formato y entrenador.

Ver [investigación y referencias](RESEARCH.md).
