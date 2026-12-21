# Cota Web

[Open the studio](https://entrena.cometapp.org) and sign in with Cometa, Google or GitHub. Start with **Create sample** to inspect 60 labeled images. Use **Dataset** to check class coverage, change the split or download the annotations. **Train YOLO** prepares a ZIP for the [Colab notebook](../notebooks/Cota.ipynb). Run the notebook yourself and import its results in **Activity**.

## Studio in the browser

Open Studio to count validation coverage, review saved boxes in batches, extract frames from a compatible video or create a checkpoint. Restore a checkpoint to a separate project. The editor supports polygons, freehand outlines and keypoints. The web edition never contacts a self-hosted Cota service. Local inference, model-assisted contours, semantic search and model conversion are available in the [self-hosted release](https://github.com/josete734/cota/releases/tag/v0.9.0).

Use **Drone mode** for north-up JPEG, PNG and WebP orthophotos. Enter verified WGS84 bounds, preview tile boundaries and export approved objects to GeoJSON. Tiles and coordinates stay in your browser until you share or export them. Check for precise locations in backups and manifests. The GeoTIFF reader and model arena require self-hosting. The video importer can skip samples with little visual change.

## Where the data goes

- The studio stores images and annotations in IndexedDB for the current browser profile and account. Signing out clears the Cota session. It leaves local projects and your Cometa session in place. Use a private browser profile on shared devices.
- Download a project backup before switching browsers or clearing site data. A backup includes images and saved annotations. It excludes model suggestions and API keys. Cota uses the same project backup format for browser and host. Check the target file size limit before importing.
- Commons searches go to Openverse. If it times out, returns an error or limits requests, Cota looks up filenames starting with the search term in the Wikimedia Commons CC-Zero category. The studio indicates when this narrower search is active. Openverse’s mature-content filter is unavailable in this mode. Filename and category checks cannot guarantee suitable content. Cota checks the file revision and license on Commons before importing.
- Auto-labeling runs while the tab is open. Enter your own inference keys. Reloading clears the keys. OpenAI, Gemini, Anthropic and NaN receive requests directly from the browser. QDivZero uses a dedicated relay after confirmation for that batch. The relay forwards the key, image, model and classes to a fixed endpoint. Do not log request or response bodies or authorization headers.
- The Worker has no project database, object store or connection to a self-hosted Cota server. Local inference, host credentials, private network pairing and MCP are features of the [self-hosted edition](https://github.com/josete734/cota).

## Deployment

This branch builds the same Next.js studio for a dedicated Cloudflare Worker. The example configuration is specific to Cometa. For another installation, replace both origins, the service binding and the identity integration before deploying.

The Worker serves `entrena.cometapp.org`. On `app.cometapp.org` it handles only `/cota-sso/*`. It checks the existing Cometa session through a service binding. A signed, one-minute grant is posted back to the studio and checked against a host-only state cookie. The studio issues its own secure, HTTP-only cookie for eight hours. Signing out of Cota does not sign you out of Cometa.

Run `pnpm build`, `pnpm check` and `pnpm test` from the repository root. Use a clean staging directory with an independent toolchain containing cf 1.1, Vite 8 and the Cloudflare Vite plugin 2.2. Set `STAGE` to that directory. Only the files under `out/` belong in the static asset directory.

```sh
cp cloud/worker.mjs cloud/catalog.mjs cloud/qdivzero.mjs "$STAGE/"
cp cloud/cloudflare.config.mjs "$STAGE/cloudflare.config.ts"
cp cloud/vite.config.mjs "$STAGE/vite.config.ts"
mkdir "$STAGE/public"
cp -R out/. "$STAGE/public/"
cd "$STAGE"
pnpm exec cf build
pnpm exec cf deploy --prebuilt --dry-run
```

Check the target Worker, domains, routes and bindings. An initial deployment needs a private `COTA_SESSION_KEY` with at least 32 random bytes, hex encoded. Supply it with `--secrets-file` from outside the staging directory. Never reuse a Cometa secret. For an existing installation, `pnpm exec cf deploy --prebuilt` preserves the deployed secret. Record the previous Worker version for rollback.

Verify `/api/health`, the guest response from `/api/session`, a 401 from `/api/catalog` without cookies and both sign-in routes. Check that the signed-in workspace survives a reload and is isolated from other accounts.
