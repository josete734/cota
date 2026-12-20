# Despliegue de Cota en Cloudflare

La web estática y el acceso se sirven desde un Worker dedicado. La aplicación local de Python escucha por defecto en loopback y admite un acceso HTTPS opcional en una red privada. El Worker no se conecta a ella. La implementación de referencia requiere los dominios y el Worker de Cometa. Para otro despliegue sustituye la integración de identidad y las rutas antes de publicar.

- El Worker sirve la interfaz en entrena.cometapp.org y recibe únicamente el prefijo /cota-sso/ del host app.cometapp.org. El resto de ese host sigue atendido por Cometa.
- El enlace de servicio COMETA consulta GET /api/session con la cookie de sesión de Cometa. El flujo de identidad existente gestiona Google, GitHub y sus callbacks. La entrega a Cota va por POST con una concesión firmada de 60 segundos ligada al estado del navegador. La cookie propia de Cota es Secure y HttpOnly y dura ocho horas. No se comparte una cookie de dominio.
- El secreto COTA_SESSION_KEY es exclusivo del Worker. Genera un valor aleatorio de al menos 32 bytes codificado en hexadecimal. El CLI acepta un fichero de secretos privado fuera del repositorio con esa variable. No reutilices secretos de Cometa. Rotar la clave invalida las sesiones de Cota.
- Las rutas del catálogo requieren sesión y solo consultan orígenes permitidos. Las fotos de proyectos se guardan en IndexedDB. El Worker no tiene bindings de D1, KV ni R2.
- POST /api/qdivzero exige sesión de Cota, origen del estudio y autorización de reenvío. El destino es fijo y se reconstruye el mensaje a partir de un JPEG, las clases y el modelo. Solo se envía al proveedor la clave aportada para esa petición. No registres cabeceras, cuerpos ni respuestas del proveedor en la infraestructura. El resto de conexiones de IA son directas.

## Compilación

Desde la raíz, ejecuta `pnpm build`. En un directorio de compilación independiente con las herramientas de Cloudflare disponibles (probado con cf 1.1, Vite 8 y el plugin oficial de Cloudflare para Vite 2), copia los archivos siguientes. El CLI detecta las configuraciones con extensión .ts.

```sh
cp cloud/worker.mjs cloud/catalog.mjs cloud/qdivzero.mjs "$STAGE/"
cp cloud/cloudflare.config.mjs "$STAGE/cloudflare.config.ts"
cp cloud/vite.config.mjs "$STAGE/vite.config.ts"
mkdir "$STAGE/public"
cp -R out/. "$STAGE/public/"
cd "$STAGE"
pnpm exec cf deploy --dry-run --secrets-file "$PRIVATE_ENV"
```

Comprueba nombre, rutas, dominios y bindings. Para el primer despliegue autorizado utiliza el mismo comando sin el indicador de simulación. En despliegues posteriores conserva el secreto ya configurado. Evita directorios public reutilizados o archivos privados en el árbol de assets.

Comprueba /api/health y /api/session en ambos hosts. Sin sesión, /api/catalog debe devolver 401. Verifica los dos proveedores y el regreso al estudio. Para recuperar una versión anterior utiliza el historial del Worker cota-studio. Si se retira la aplicación, retira también su prefijo de acceso en el dominio de Cometa.
