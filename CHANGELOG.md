# Cota 0.6.0 · Selfhosted

- Cota es ahora 100 % selfhosted: se eliminan la edición alojada, el Worker de Cloudflare, el acceso con Cometa y los enlaces a `entrena.cometapp.org`.
- La interfaz, la API, los proyectos y los modelos funcionan sin cuenta ni servicios gestionados, en loopback o en una red privada HTTPS con vinculación por código.
- Google Colab queda como opción externa de cómputo, nunca como requisito de la aplicación.
- Documentación, instalación y pruebas actualizadas para el único modo de distribución selfhosted.

## 0.5.0

- Centro de trabajo con paleta de comandos (`⌘/Ctrl+K`), guía de atajos (`?`) y menús unificados para importar, revisar, repartir, entrenar y configurar.
- Cola de imágenes con búsqueda por nombre o grupo, filtros de estado, propuestas y partición, contador y limpieza rápida.
- Editor con filtros de confianza y acuerdo entre modelos, ordenación, acciones por lote, duplicado y centrado de cajas, cambio rápido de clase y movimiento preciso con flechas.
- Dataset con clases ordenables y buscables, acceso directo a las imágenes por clase, porcentajes de particiones, aviso de clases escasas y reparto guiado 70/20/10 editable con vista previa.
- Actividad filtrable y comparación de dos entrenamientos con métricas de validación y prueba, diferencias y configuración.
- Presets de entrenamiento para prueba rápida, configuración equilibrada y objetos pequeños, junto al resumen de imágenes y cajas por partición. GPU T4 de Colab verificada.
- Copias completas `cota-web-1` bidireccionales entre Cota local y web: fotos, clases, grupos, cajas, borradores, particiones y procedencia. Restauración validada antes de crear el proyecto.
- Ampliadas las pruebas de geometría, reparto, comparación, métricas por clase y copias de seguridad. Actualizadas las capturas de la aplicación.

## 0.4.1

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
