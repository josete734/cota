# Cota Web y Google Colab

[Entrar en Cota](https://entrena.cometapp.org) · [Cuaderno de entrenamiento](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb) · [Guía del detector](ENTRENAR.md)

## Cuenta y almacenamiento

**Continuar con Cometa** comprueba la sesión de Cometa. También puedes iniciar sesión con Google o GitHub. El panel de Cometa gestiona la autenticación. Cota recibe un identificador de cuenta seudonimizado y un nombre de presentación. No accede a tus vuelos, a tu biblioteca de Cometa ni a Google Drive.

Cota Web usa IndexedDB en este origen, con un espacio por cuenta y perfil de navegador. Las preferencias y el último informe de cada proyecto se guardan en localStorage. La cuenta permite entrar desde otro equipo. Los datos permanecen en el equipo de origen. Dos perfiles de navegador distintos tampoco comparten proyectos. Usa un perfil propio en ordenadores compartidos. El almacenamiento del navegador no es una bóveda cifrada.

**Configuración** permite consultar el espacio estimado del sitio, el color, la resolución, las épocas y el tamaño de lote iniciales. **Salir de Cota** termina la sesión de Cota y conserva los datos del navegador. La sesión de Cometa tiene su propio cierre. Cierra ambas si compartes el equipo. La sesión de Cota dura como máximo ocho horas.

## Copias y traslado

1. En **Proyectos**, abre el lápiz de la tarjeta y pulsa **Descargar copia del proyecto**.
2. En el navegador de destino, entra en tu cuenta y elige **Restaurar copia**. Se crea un proyecto independiente con las fotos de trabajo, las clases, las cajas, el estado de revisión, los grupos, las particiones y los datos de procedencia disponibles.
3. Comprueba los recuentos antes de limpiar el navegador original. Conserva aparte los ZIP de Colab, las sugerencias que quieras documentar y los originales. Las copias omiten la cola de trabajos, las propuestas sin aceptar, las claves y los informes. La restauración asigna nuevos identificadores.

El navegador puede liberar espacio y los perfiles privados descartan datos al cerrarse. Haz copias frecuentes. La copia admite hasta 512 MiB y 10.000 entradas. Para intercambiar imágenes aprobadas con Cota local utiliza **Dataset → Exportar → YOLO**. Crea las mismas clases en destino y usa **Importar ZIP**. Los formatos de intercambio llegan como borradores. La web acepta el YAML que genera Cota o una lista de clases en classes.txt.

## Etiquetar

Puedes dibujar cajas, revisar propuestas y consultar los catálogos de la [biblioteca](FUENTES.md). Las búsquedas y descargas públicas pasan por Cloudflare para validar la procedencia. Las fotos personales se procesan en el navegador. Si eliges un modelo externo, la pestaña envía una copia de hasta 1.800 px y las clases directamente al proveedor elegido. Usa claves propias restringidas, controla el coste y prueba una imagen antes del lote. La compatibilidad desde el navegador depende de las políticas de cada API. Usa la versión local para conectar tus propios endpoints, ejecutar YOLO sin subir imágenes o dejar la cola en marcha al cerrar la pestaña.

## Entrenar con Colab

1. Pulsa **Crear ejemplo** o prepara un proyecto propio con cajas aprobadas en entrenamiento y validación.
2. Ve a **Dataset → Entrenar YOLO → Google Colab**. Elige YOLO26n o YOLO11n, resolución, lote y épocas. Activa la prueba reservada solo si está lista. Pulsa **Preparar ZIP para Colab**.
3. El ZIP de entrenamiento contiene JPEG aprobados con nombres numéricos, etiquetas y parámetros. No incluye credenciales, nombres de archivo originales, grupos, imágenes pendientes ni otras propuestas. El límite de preparación es 512 MiB y 10.000 entradas. Conserva la exportación completa para la trazabilidad.
4. Abre el [cuaderno](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb) y elige un entorno con GPU si está disponible. Ejecuta las celdas y selecciona el ZIP cuando Google te lo pida. Al hacerlo transfieres el conjunto a Google. Comprueba antes que tienes permiso. La [política de Colab](https://research.google.com/colaboratory/faq.html) limita el control desde otras interfaces en el nivel gratuito y la disponibilidad de GPU varía.
5. Descarga el ZIP generado por la última celda antes de cerrar. Guarda el archivo con los pesos, el CSV y el informe. En **Actividad → Importar resultados** abre el ZIP desde el proyecto original. Cota valida las clases y el identificador, muestra las curvas y conserva el último informe en ese navegador. No ejecuta el archivo de pesos. Para reutilizarlo localmente, revisa su procedencia y coloca tu propio best.pt con un nombre distintivo en data/models.

Para lanzamientos automáticos existe [Colab Enterprise](https://docs.cloud.google.com/colab/docs/schedule-notebook-run), que requiere un proyecto de Google Cloud con permisos, almacenamiento y facturación. Cota usa el flujo interactivo de Colab. No crea recursos en Google Cloud.
