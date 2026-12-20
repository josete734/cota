# Cómo preparar tu primer detector

Para entrenar en Google usa la [guía de Cota Web y Colab](WEB.md). Los pasos de CPU que siguen corresponden a la instalación local.

## Probarlo sin recopilar datos

Pulsa **Crear ejemplo** en la portada o **Ejemplo de entrenamiento** en el selector de proyectos. Cota genera cuatro clases geométricas y conoce sus cajas exactas. El conjunto tiene 42 imágenes de entrenamiento, 12 de validación y 6 de prueba. Seis de las 60 no contienen objetos.

En **Dataset → Entrenar YOLO**, elige YOLO26n, 36 épocas, 128 px, CPU y lote 8. Para este ejemplo puedes activar la evaluación final. La primera descarga del modelo necesita Internet. La generación de las imágenes y el entrenamiento se ejecutan en tu máquina. En **Actividad** podrás consultar métricas, descargar el modelo o seleccionarlo desde **Autoetiquetar**.

![Métricas reales del ejemplo geométrico](training.png)

El ejemplo solo demuestra el recorrido. Repetir pruebas sobre seis imágenes sintéticas aporta poca información sobre el rendimiento en otro dominio.

## Diseñar un dataset propio

1. **Fija la decisión que debe tomar el modelo.** Para detectar copas desde un dron, concreta si incluyes árboles secos, copas cortadas por el borde y arbustos. Guarda ejemplos ambiguos y resuélvelos antes de anotar a gran escala.
2. **Recoge la variedad que esperas encontrar.** Combina cámaras, alturas, estaciones, fondos, orientación y luz. Incluye escenas sin objetos y confusores habituales. Una biblioteca de primeros planos rara vez cubre lo que ve un dron.
3. **Separa los orígenes antes de ajustar.** Da el mismo grupo a fotogramas del mismo vuelo o ráfaga. Reserva ubicaciones o fechas enteras para prueba. Evita repartir recortes solapados entre particiones. La detección de duplicados exactos no identifica todos los fotogramas casi iguales.
4. **Crea clases y alias.** Por ejemplo, si la clase es Coche y el detector devuelve car, usa `Coche=car`. Si el detector inicial desconoce la clase, prueba un modelo visual o dibuja las primeras cajas. Procesa unas pocas fotos para estimar calidad, tiempo y coste antes de lanzar el lote completo.
5. **Revisa objetos omitidos.** Oculta las propuestas con H. Recorre la imagen, dibuja lo que falte y ajusta cada caja al contorno. Inspecciona también una muestra de los resultados con coincidencia total. Una imagen negativa indica que has verificado la ausencia de objetos.
6. **Comprueba la distribución.** El panel muestra cuántas cajas y fotos hay por clase, dónde se concentran los objetos y qué tamaños ocupan. Si una clase falta en validación, no podrás valorar bien su rendimiento. Si aparece sobre todo en un fondo concreto, incorpora ejemplos de otros entornos.

### ¿Cuánto material hace falta?

Cota deja iniciar el proceso con un ejemplo positivo en entrenamiento y otro en validación. Es un mínimo para probar la conexión. La [guía de Ultralytics](https://docs.ultralytics.com/guides/data-collection-and-annotation) plantea unos cientos de objetos por clase para experimentar y da como referencia más ambiciosa 1.500 imágenes y 10.000 instancias por clase. Son orientaciones, no una garantía. Un piloto medido sobre escenas independientes indica mejor qué recoger a continuación.

## Configurar y medir

| Parámetro | Punto de partida | Qué observar |
| --- | --- | --- |
| Pesos | YOLO26n o tu mejor modelo compatible | Si el objeto es nuevo, añade ejemplos del dominio. |
| Resolución | 640 px para un primer ensayo con fotos | Si los objetos pequeños desaparecen, compara con 960 px en la misma validación. |
| Lote | 2 con memoria limitada | Si cabe holgadamente, aumenta el lote y registra el cambio. |
| Dispositivo | CPU para comprobar, MPS en Apple Silicon o CUDA 0 en NVIDIA con soporte | Una opción visible no acredita que el controlador esté instalado. |
| Épocas y paciencia | 30 y 20 para un piloto | La parada temprana puede finalizar antes. Busca una mejora sostenida en validación. |
| Mosaico y volteo | Entre 0 y 1 | Desactiva los aumentos que creen escenas imposibles, por ejemplo señales invertidas. |
| Semilla | Mantén el mismo número entre ensayos | Reduce una fuente de variación. No garantiza igualdad entre dispositivos. |

La **precisión** refleja cuántas detecciones son correctas. La **sensibilidad** refleja qué parte de los objetos reales se detecta. Un mAP50 alto con mAP50–95 inferior puede señalar problemas de ajuste de las cajas. Observa los resultados por clase, la pérdida de localización y los falsos positivos relevantes para tu uso.

Compara experimentos con idéntica versión de datos y el mismo protocolo de evaluación. Ajusta con validación y reserva prueba para el final. El control de versión se calcula sobre categorías, contenido de las imágenes, cajas y particiones. El fichero de configuración guarda también la huella de los pesos iniciales.

## Sacar el modelo

En **Actividad**, descarga `best.pt` o **Modelo y métricas**. El ZIP de modelo incluye clases, parámetros, CSV y métricas disponibles. Descarga el dataset por separado si necesitas reproducir el entrenamiento. Revisa los metadatos de un checkpoint antes de compartirlo.

Ejemplo de inferencia en el entorno Python de Cota con pesos de confianza, tras colocar el modelo y una imagen en el directorio actual.

```python
from ultralytics import YOLO

model = YOLO("best.pt")
result = model.predict("example.jpg", conf=0.25, save=False)[0]
for box in result.boxes:
    print(result.names[int(box.cls.item())], float(box.conf.item()), box.xyxy[0].tolist())
```

Referencias técnicas de Ultralytics sobre [entrenamiento](https://docs.ultralytics.com/modes/train), [validación](https://docs.ultralytics.com/modes/val) y [detección](https://docs.ultralytics.com/datasets/detect).
