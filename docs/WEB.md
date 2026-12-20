# Selfhosted, copias y Google Colab

[Cuaderno de entrenamiento](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb) · [Guía del detector](ENTRENAR.md)

Cota funciona completamente en tu equipo. La interfaz y la API se sirven desde Python y los proyectos se guardan en el directorio local `data/`. No hay una edición alojada, una cuenta Cometa ni un Worker de Cloudflare. Google Colab es solo una opción de cómputo externo.

## Copias y traslado

1. En **Proyectos**, abre el lápiz de la tarjeta y pulsa **Descargar copia del proyecto**.
2. En el equipo de destino, abre Cota selfhosted y elige **Restaurar copia**. Se crea un proyecto independiente con las fotos de trabajo, las clases, las cajas, el estado de revisión, los grupos, las particiones y los datos de procedencia disponibles.
3. Comprueba los recuentos antes de borrar el proyecto original. Conserva aparte los ZIP de Colab, las propuestas que quieras documentar y los originales. Las copias omiten la cola de trabajos, las propuestas sin aceptar, las claves y los informes. La restauración asigna nuevos identificadores.

El formato `cota-web-1` es compatible con las copias creadas por versiones anteriores de Cota. El límite local es 160 MB por envío, 5.000 imágenes y 512 MiB descomprimidos. La restauración valida todas las imágenes, cajas, clases y metadatos antes de crear el proyecto. También puedes intercambiar solo imágenes aprobadas mediante **Dataset → Exportar → YOLO** e **Importar ZIP**; esos formatos llegan como borradores.

## Etiquetar

Puedes dibujar cajas, revisar propuestas y consultar los catálogos de la [biblioteca](FUENTES.md). Las búsquedas y descargas públicas salen del equipo que ejecuta Cota para validar la procedencia. **Autoetiquetar** prepara una copia JPEG de hasta 1.800 px por imagen y envía los nombres de las clases. Prueba una imagen antes de lanzar un lote de pago.

- **YOLO** se ejecuta localmente, sin enviar las fotos a una API.
- **NaN, QDivZero, OpenAI, Gemini y Anthropic** reciben las solicitudes directamente desde el equipo que ejecuta Cota. NaN requiere una clave de inferencia.
- **Compatible con OpenAI y Detector HTTP** permiten conectar tus propios servicios por HTTPS o loopback.

Las claves se mantienen en memoria y se olvidan al recargar la página. No se guardan en SQLite ni en las copias de proyecto.

## Entrenar con el cuaderno de Colab

1. Pulsa **Crear ejemplo** o prepara un proyecto propio con cajas aprobadas en entrenamiento y validación.
2. Ve a **Dataset → Entrenar YOLO → Google Colab**. Elige YOLO26n o YOLO11n, resolución, lote y épocas. Activa la prueba reservada solo si está lista. Pulsa **Preparar ZIP para Colab**.
3. El ZIP de entrenamiento contiene JPEG aprobados con nombres numéricos, etiquetas y parámetros. No incluye credenciales, nombres de archivo originales, grupos, imágenes pendientes ni otras propuestas. El límite de preparación es 512 MiB y 10.000 entradas. Conserva la exportación completa para la trazabilidad.
4. Abre el [cuaderno](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb) y elige un entorno con GPU si está disponible. Ejecuta las celdas y selecciona el ZIP cuando Google te lo pida. Al hacerlo transfieres el conjunto a Google. Comprueba antes que tienes permiso. La [política de Colab](https://research.google.com/colaboratory/faq.html) limita el control desde otras interfaces en el nivel gratuito y la disponibilidad de GPU varía.
5. Descarga el ZIP generado por la última celda antes de cerrar. Guarda el archivo con los pesos, el CSV y el informe. En **Actividad → Importar resultados** abre el ZIP desde el proyecto original. Cota valida las clases y el identificador, muestra las curvas y conserva el último informe en ese navegador. No ejecuta el archivo de pesos. Para reutilizarlo localmente, revisa su procedencia y coloca tu propio best.pt con un nombre distintivo en data/models.

## Colab desde Cota local

La [CLI oficial de Google Colab](https://github.com/googlecolab/google-colab-cli) permite controlar una sesión desde macOS o Linux. Se ha verificado el ciclo completo en sesiones reales de CPU y GPU T4, incluida la recuperación de pesos, métricas y evaluación de prueba y el cierre del entorno. Las pruebas iniciales usaron ocho imágenes sintéticas y una época. Con GPU T4 (Tesla T4, 15 GB) se entrenó YOLO26n a 640 px sobre 126 fotos reales de COCO128 (89 train / 25 val / 12 test, 80 clases) y sobre 231 imágenes sintéticas de cuatro clases (164 train / 43 val / 24 test), con recuperación de pesos, métricas de test y detección correcta en el conjunto reservado.

1. Comprueba que tienes la CLI oficial en tu equipo (interfaz de referencia 0.8.0). Cota la busca en el PATH y en `~/.local/bin`. Es opcional. Si falta, sigue disponible el cuaderno.
2. Ejecuta `colab usage` en la terminal y autoriza a Google si lo solicita. Comprueba el saldo, las condiciones de tu cuenta y la disponibilidad de cómputo. La CLI gestiona las credenciales de Google. Cota no monta Drive.
3. Abre Cota local y ve a **Dataset → Entrenar YOLO → Google Colab**. En **Método de conexión**, elige CPU o GPU T4. Para la primera prueba usa una época, 128 px y lote 2. Confirma la transferencia y pulsa **Entrenar en Google Colab**. Si prefieres subir el archivo tú mismo, conserva la opción del cuaderno.
4. Mantén activo el proceso local. **Actividad** indica el nombre de la sesión, la fase y las épocas que comunica el entorno. Al terminar, podrás descargar los pesos, ver las métricas y probar `cota-N.pt` desde **Autoetiquetar**.

La CLI recibe un ZIP de hasta 160 MiB con imágenes aprobadas de todas las particiones, etiquetas, parámetros y el script de entrenamiento de Cota. Se omiten el manifiesto privado, los nombres originales, las credenciales y los pesos de tu equipo. El entorno de Google instala la versión de Ultralytics de Cota y carga YOLO26n o YOLO11n oficiales. Cota recupera únicamente los resultados previstos y solicita el cierre de su propia sesión al terminar, al fallar o al cancelar. No se monta Drive.

**Si el proceso se interrumpe**, comprueba las sesiones activas con `colab sessions`. Si sigue abierta la sesión que figura en Actividad, ejecuta `colab stop -s NOMBRE` con su nombre exacto. Los recursos dependen de la cuenta y pueden consumir unidades. Una cancelación durante la asignación puede tardar hasta tres minutos.
