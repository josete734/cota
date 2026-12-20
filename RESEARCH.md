# Autoetiquetado de imágenes y entrenamiento local

Investigación del 20 de diciembre de 2026. Se han contrastado documentación pública, ejemplos de integración y licencias de los proyectos. El análisis compara funcionalidades. No se ha medido la precisión de unas herramientas frente a otras.

## Qué merece la pena adoptar

| Referencia | Patrón útil | Decisión para Cota |
| --- | --- | --- |
| [CVAT](https://docs.cvat.ai/docs/annotation/auto-annotation/automatic-annotation/) · [núcleo MIT](https://github.com/cvat-ai/cvat/blob/develop/LICENSE) | Relacionar las categorías de un detector con las del proyecto, ajustar el umbral y cancelar el lote. | Alias por clase, confianza mínima de YOLO y cancelación. Se mantienen las revisiones anteriores. |
| [Label Studio](https://labelstud.io/guide/ml) · [Apache 2.0](https://github.com/HumanSignal/label-studio/blob/develop/LICENSE) | Solicitar predicciones a varios servicios y distinguirlas de las anotaciones. | Una capa por ejecución, procedencia de las cajas aceptadas y edición humana independiente. |
| [Roboflow](https://docs.roboflow.com/datasets/annotate/annotate/ai-labeling/model-assisted-labeling) · [versiones](https://docs.roboflow.com/agents/mcp-server) | Usar el modelo anterior como asistente y congelar una versión antes de entrenar. | Guardar el dataset de cada entrenamiento y ofrecer sus pesos en el selector. Referencia de producto. |
| [X-AnyLabeling](https://github.com/CVHub520/X-AnyLabeling/blob/main/docs/en/custom_model.md) · [GPLv3](https://github.com/CVHub520/X-AnyLabeling/blob/main/LICENSE) | Selección de modelos locales y servicios de inferencia remotos. | Un contrato HTTP para detectores propios. Se evita instalar una biblioteca por cada arquitectura. |
| [AnyLabeling](https://github.com/vietanhdev/anylabeling) | Edición directa de formas y asistencia con YOLO o SAM. | Selección, esquinas, atajos y deshacer. Los polígonos y las máscaras quedan para otra versión. |
| [FiftyOne](https://docs.voxel51.com/brain.html) · [Apache 2.0](https://github.com/voxel51/fiftyone/blob/main/LICENSE) | Localizar posibles errores y fotogramas casi idénticos. | Deduplicación exacta y separación por grupo de origen. Queda pendiente detectar similitud visual. |
| [Autodistill](https://github.com/autodistill/autodistill) · [Apache 2.0](https://github.com/autodistill/autodistill/blob/main/LICENSE) | Separar el modelo que etiqueta, la taxonomía y el modelo objetivo. | La fuente de las propuestas puede ser distinta del detector final. Una persona aprueba las imágenes antes de entrenar. |
| [Ultralytics](https://docs.ultralytics.com/modes/train) · [licencia](https://www.ultralytics.com/license) | Entrenar desde pesos previos con [datos normalizados](https://docs.ultralytics.com/datasets/detect) y recuperar el mejor checkpoint. | Primera integración de entrenamiento, validación y reutilización de pesos. |

La comparación de modelos ya existe. Para un usuario individual, el ahorro está en hacer todo el recorrido con un servicio local, sin desplegar un servidor por proveedor ni mover manualmente versiones entre el editor y el entrenador.

## Decisiones de integración

- [Gemini](https://ai.google.dev/gemini-api/docs/image-understanding) documenta cajas en el orden vertical y horizontal normalizado a 1000. Cota admite esta representación para los modelos conversacionales y usa un formato interno común. La prueba de conversión usa cajas asimétricas para detectar intercambios de ejes.
- [OpenAI](https://developers.openai.com/api/docs/guides/images-vision) advierte de limitaciones de localización precisa. [Claude](https://platform.claude.com/docs/en/build-with-claude/vision) acepta imágenes en base64. [Ollama](https://docs.ollama.com/openai) expone una interfaz compatible para modelos de visión. Conviene comprobar cada modelo con un conjunto revisado antes de lanzar un lote de pago.
- Para un detector entrenado sin las clases deseadas, bajar el umbral no amplía su vocabulario. [Grounding DINO](https://github.com/IDEA-Research/GroundingDINO) y su [adaptador de Autodistill](https://github.com/autodistill/autodistill-grounding-dino) son candidatos para proponer objetos por descripción. [SAM 2](https://github.com/facebookresearch/sam2) permitiría convertir cajas o puntos en máscaras cuando se incorpore segmentación.
- El código de Cota es original. Se ha incluido el texto de AGPLv3. Ultralytics describe el alcance de su licencia sobre el código de entrenamiento y los modelos resultantes en su [página de licencias](https://www.ultralytics.com/license). Cada conjunto de datos, peso externo y API conserva sus propias condiciones. El repositorio no empaqueta fotos, pesos ni claves.

## Cómo decidir si compensa otro modelo

1. Reserva vuelos o escenas completos, distintos de los de entrenamiento. Incluye escenas vacías, objetos pequeños, oclusiones y condiciones de luz diferentes.
2. Etiqueta una muestra sin mirar las predicciones. Conserva una versión fija y documenta qué cuenta como objeto.
3. Ejecuta cada proveedor por separado y luego en combinación. Empareja cada predicción con un único objeto de la misma clase. Mide precisión, exhaustividad y omisiones por escena con umbrales de IoU de 0,50 y 0,75.
4. Registra el tiempo de corrección por imagen, coste por cien fotos y cajas añadidas a mano. Revisa una muestra aleatoria de las fotos donde todos los modelos coinciden o devuelven cero.
5. Compara los detectores entrenados con el mismo conjunto de prueba reservado. Elige la combinación con menor esfuerzo de revisión que mantenga la calidad exigida en las clases importantes.

## Actualización 0.2

Se han incorporado las comprobaciones del dataset, la comparación de métricas por clase, la evaluación opcional de prueba y una biblioteca con verificación de fuentes. La [comparativa de licencias](docs/FUENTES.md) explica los filtros y exclusiones. La [guía de entrenamiento](docs/ENTRENAR.md) incluye un procedimiento reproducible y criterios para recopilar ejemplos.

## Prioridades posteriores

Primero, ordenar las fotos por discrepancia y detectar casi duplicados entre particiones. Después, integrar un detector de vocabulario abierto y medir cuántas omisiones corrige. Para segmentación habría que conservar máscaras, ofrecer corrección de contornos y exportar anotaciones compatibles antes de habilitar el entrenamiento.
