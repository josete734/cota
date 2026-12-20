# Imágenes para entrenamiento y trazabilidad

Revisión de fuentes públicas del 20 de diciembre de 2026. Las condiciones cambian. Comprueba los enlaces para cada uso.

## Fuentes conectadas sin clave

| Catálogo | Qué verifica Cota | Qué revisar personalmente |
| --- | --- | --- |
| [Wikimedia Commons](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia) mediante [Openverse](https://docs.openverse.org/api/reference/made_with_ov.html) | Consulta limitada a CC0 y Wikimedia. Revalida el archivo en la API de Commons, su licencia explícita, restricciones declaradas, formato y versión. Descarga desde Wikimedia y contrasta la suma de comprobación publicada. | Abre la ficha, comprueba el origen de la obra y evita imágenes con elementos de terceros dudosos. Un resultado del buscador es una pista. |
| [The Met Open Access](https://www.metmuseum.org/hubs/open-access) | Consulta la [API oficial](https://metmuseum.github.io/) y exige que el objeto esté marcado como de dominio público y tenga una imagen en el servidor del museo. Revalida la ficha al importar. | Comprueba el distintivo Open Access, el título y la idoneidad de la obra. El acceso a los metadatos por sí solo no autoriza a reutilizar cualquier imagen. |

**Biblioteca** envía la consulta al proveedor elegido y carga miniaturas a través del servicio local. Permite elegir varias obras y exige confirmar la revisión antes de importar. El buscador puede devolver menos resultados de los solicitados si la verificación descarta archivos. Respeta las [condiciones de Openverse](https://docs.openverse.org/terms_of_service.html). Este flujo está pensado para selección manual de fotos.

La [dedicación CC0](https://creativecommons.org/publicdomain/zero/1.0/deed.es) permite una reutilización amplia en materia de derechos de autor dentro de los límites de la ley. La persona que publica un archivo puede equivocarse sobre su titularidad. CC0 tampoco resuelve por sí sola intimidad, protección de datos, marcas, derechos de imagen ni condiciones específicas de acceso. Para un proyecto comercial con personas reconocibles o material sensible, revisa esas cuestiones antes de entrenar o enviar imágenes a otra API.

## Por qué no se importan automáticamente otras fuentes

| Fuente | Motivo |
| --- | --- |
| [iNaturalist](https://www.inaturalist.org/pages/terms) | Sus condiciones prohíben el entrenamiento comercial de IA con sus datos. Los permisos de cada fotografía y las condiciones del servicio son comprobaciones distintas. |
| [Unsplash](https://unsplash.com/terms) | Las condiciones generales restringen el uso de imágenes en datasets y entrenamiento de IA. |
| [Open Images](https://storage.googleapis.com/openimages/web/download_v7.html) | Las imágenes, sus metadatos y las anotaciones tienen condiciones diferenciadas. Comprueba la licencia y atribución por imagen antes de importar un subconjunto. |
| [Smithsonian Open Access](https://www.si.edu/openaccess/devtools) | Alternativa institucional para ampliar el catálogo. Su API requiere registro y hay registros abiertos sin medios reutilizables asociados. |
| [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es) | Puede aceptar usos comerciales bajo condiciones de atribución, enlace y declaración de modificaciones. Cota limita su buscador a CC0 para mantener un criterio de importación sencillo. |

## Qué queda registrado

En cada obra del catálogo se conservan el identificador, proveedor, enlace de ficha, URL de imagen, autor disponible, título, licencia, fecha de consulta y huella del original descargado. Cota reorienta la imagen, elimina metadatos y genera una copia JPEG. El manifiesto y `sources.csv` incluyen la huella de esa copia para relacionarla con las anotaciones.

Para fotos locales o ZIP aportados por el usuario, conserva una copia de los permisos y de los créditos originales. La importación de anotaciones YOLO y COCO no valida derechos ni restaura las declaraciones del manifiesto de un ZIP. Las imágenes locales sin registro de catálogo figuran sin licencia declarada. Un ZIP de anotaciones puede contener nombres de archivos o de grupos que debas retirar antes de distribuirlo.

La [licencia del código de Cota](../LICENSE) y las [condiciones de Ultralytics](https://www.ultralytics.com/license) son cuestiones distintas de la licencia de las imágenes y los términos del proveedor de IA. Confirma los usos permitidos por cada servicio y por los pesos originales.
