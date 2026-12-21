# Cota Web

[Open the studio](https://entrena.cometapp.org) and sign in with Cometa, Google or GitHub. Start with **Create sample** to inspect 60 labeled images. Use **Dataset** to check class coverage, change the split or download the annotations. **Train YOLO** prepares a ZIP for the [Colab notebook](../notebooks/Cota.ipynb). Run the notebook yourself and import its results in **Activity**.

## Studio in the browser

Open Studio to count validation coverage, review saved boxes in batches, extract frames from a compatible video or create a checkpoint. Restore a checkpoint to a separate project. The editor supports polygons, freehand outlines and keypoints. The web edition stays separate from self-hosted projects unless you choose **Link host**. Local inference, model-assisted contours, semantic search and model conversion are available in the [self-hosted release](https://github.com/josete734/cota/releases/tag/v0.9.1).

Use **Drone mode** for north-up JPEG, PNG and WebP orthophotos. Enter verified WGS84 bounds, preview tile boundaries and export approved objects to GeoJSON. Tiles and coordinates stay in your browser until you share or export them. Check for precise locations in backups and manifests. The GeoTIFF reader and model arena require self-hosting. The video importer can skip samples with little visual change.

## Link a private host

Use **Link host** to view your self-hosted projects, training status, metrics and curves. The selected project refreshes every 12 seconds while the tab is visible. **Show previews** requests up to 12 thumbnails at a time. This overview is read-only. The optional studio edits the original workspace on the host. Browser projects stay separate.

On the computer running Cota at `127.0.0.1:4918`, use Python 3.12 or later and the Tailscale CLI. Both devices must use the same Tailscale user identity. Enable HTTPS for your tailnet. From the web branch, initialize the reader, set up private Tailscale Serve, then keep the reader running.

```sh
python3 cloud/peer.py --init
tailscale serve --bg --https=4919 http://127.0.0.1:4919
python3 cloud/peer.py
```

Open the link printed by the first command in a signed-in browser, check the device name and choose **Link host**. Only use a host you control. The first connection binds one Cometa account to the reader. To connect another browser, open the same link with that account. The browser may ask for local network access. Keep the computer online and Tailscale connected.

The browser remembers the address for this account. The Worker issues a two-minute ticket for a random host ID. The reader checks the ticket with the Worker and checks the Tailscale user header set by Serve. Project names, counts, metrics and requested thumbnails go over the private connection to the browser. The Worker receives no project data. The reader stores a host-specific account alias in its private data directory (default `~/.cota-peer`). Never publish this port via Funnel or a public reverse proxy.

Under **Disconnect**, choose **Forget here** to remove the address from one browser, or **Unlink account** to end access across devices. To stop sharing entirely, stop the reader and run `tailscale serve --https=4919 off`. Other Serve ports are unaffected.

### Edit directly on the host

After linking, the owner can enable full studio access on the host. Run the following in a second terminal with the same data directory as the running bridge. No service restart is needed.

```sh
python3 cloud/peer.py --enable-studio
```

Choose **Open studio** to manage all host projects, or **Edit project** to jump into a project. Imports, approvals, jobs and exports use the host database. You can start local or Colab training, use configured providers and download models. These actions can use real compute or paid services. **Web overview** returns to the original browser workspace.

The browser requests a separate two-minute studio ticket. The bridge checks the linked account and its local editing permission on every request. It forwards only supported Cota operations to loopback. It never forwards browser cookies, private network administration or the local MCP executable path. The Worker does not receive images, edits, project IDs or downloads. Only run the bridge with a web client you trust.

An open editor refreshes its image list every six seconds when idle. Saves use the image version. If another client updates the same image, reopen it to review the latest version before saving again. Check Activity before resubmitting a job after a network interruption.

Use `python3 cloud/peer.py --disable-studio` to revoke editing for subsequent requests. Unlinking also clears the permission. Neither action cancels a job that has already started.

## Where the data goes

- The studio stores images and annotations in IndexedDB for the current browser profile and account. Signing out clears the Cota session. It leaves local projects and your Cometa session in place. Use a private browser profile on shared devices.
- Download a project backup before switching browsers or clearing site data. A backup includes images and saved annotations. It excludes model suggestions and API keys. Cota uses the same project backup format for browser and host. Check the target file size limit before importing.
- Commons searches go to Openverse. If it times out, returns an error or limits requests, Cota looks up filenames starting with the search term in the Wikimedia Commons CC-Zero category. The studio indicates when this narrower search is active. Openverse’s mature-content filter is unavailable in this mode. Filename and category checks cannot guarantee suitable content. Cota checks the file revision and license on Commons before importing.
- Auto-labeling runs while the tab is open. Enter your own inference keys. Reloading clears the keys. OpenAI, Gemini, Anthropic and NaN receive requests directly from the browser. QDivZero uses a dedicated relay after confirmation for that batch. The relay forwards the key, image, model and classes to a fixed endpoint. Do not log request or response bodies or authorization headers.
- The Worker has no project database or object store. The private bridge contacts it only to validate tickets. Local inference, host credentials, private network pairing and MCP are features of the [self-hosted edition](https://github.com/josete734/cota).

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
