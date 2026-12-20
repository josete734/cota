# Cota 0.4.1

- Corregida la ruta de subida y descarga de la CLI de Google Colab. Comprobados el entrenamiento de YOLO en CPU, la recuperación de pesos y métricas y el cierre de una sesión real.
- Acceso opcional por HTTPS desde la misma subred privada. Vincula cada dispositivo con un código de un solo uso y revoca las sesiones desde el equipo de origen.
- Verificado el autoetiquetado simultáneo con NaN y QDivZero sobre una imagen sintética.

## 0.4.0

- Autoetiquetado con NaN y QDivZero en la web y en local. Trece opciones de visión, identificadores editables y comparación por capas.
- Entrenamiento experimental en Google Colab desde Cota local con la CLI oficial, CPU o T4, confirmación por tarea y vuelta de pesos y métricas a Actividad.
- El cuaderno de Colab sigue disponible en ambos modos. QDivZero en la web solicita permiso por lote para reenviar la imagen, las clases y la clave mediante Cloudflare. La edición local y los demás proveedores web conectan directamente.

## 0.3.0

- Cota Web en Cloudflare con inicio de sesión compartido con Cometa y almacenamiento en el navegador por cuenta. Copias de proyectos en ZIP.
- Nuevo estudio con ilustración de costa, panel de proyectos, favoritos, archivo, búsqueda, lista y preferencias de aspecto y entrenamiento.
- Google Colab desde ambos modos, con un cuaderno público, un paquete de entrenamiento y vuelta de métricas por clase a Actividad.
- La edición local sigue funcionando sin cuenta con Python y YOLO. Los proyectos existentes conservan sus identificadores y sus imágenes.

## 0.2.0

- Biblioteca de imágenes CC0 con Openverse, Wikimedia Commons y The Met. Guarda las fuentes y revalida la ficha al importar.
- Panel de calidad con cobertura por clase, particiones, tamaños, posición y revisión de posibles errores.
- Importación de ZIP YOLO y COCO como borradores. Exportación a YOLO, COCO, Pascal VOC y CSV.
- Entrenamiento de detección con semilla, lote, paciencia, aumentos, curvas por época y evaluación opcional de prueba.
- Descarga del modelo junto a sus parámetros y métricas. Ejemplo local de 60 imágenes generadas con anotaciones.

Consulta la [guía para entrenar](docs/ENTRENAR.md) y las [fuentes admitidas](docs/FUENTES.md).

## 0.1.0

Primera versión local del editor, la cola de trabajo, los conectores de visión y el entrenamiento YOLO.
