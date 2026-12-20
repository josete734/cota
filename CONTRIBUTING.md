# Contribuir a Cota

Para empezar usa las instrucciones de instalación del [README](README.md). Crea una rama para un cambio concreto y explica en la propuesta qué problema resuelve, cómo se reproduce y qué pruebas lo cubren.

- Mantén los conectores independientes del editor. Valida categorías y geometría al entrar y conserva el origen de cada propuesta.
- Si añades un formato, describe unidades, origen de coordenadas, orden de clases y cómo representa una imagen sin objetos. Incluye una prueba de ida y vuelta siempre que se admitan ambas direcciones.
- Para una fuente externa, documenta permisos y restricciones. Prueba respuestas simuladas, errores, licencias ausentes y cambios de versión.
- Usa imágenes sintéticas o material que tengas permiso para distribuir. Evita adjuntar rutas privadas, claves, bases de datos o pesos a un informe.

Antes de abrir una propuesta ejecuta `pnpm build`, `pnpm check` y `pnpm test`. Para cambios del motor ejecuta también `pnpm smoke` con los pesos locales. Las capturas de la interfaz deben usar el ejemplo sintético.

Las contribuciones se distribuyen bajo la [licencia del proyecto](LICENSE).
