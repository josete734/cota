# Cota Web

[Open the studio](https://entrena.cometapp.org) and sign in with Cometa, Google or GitHub. Start with **Create sample** to inspect 60 labeled images. Use **Dataset** to check class coverage, change the split or download the annotations. **Train YOLO** prepares a ZIP for the [Colab notebook](../notebooks/Cota.ipynb). Run the notebook yourself and import its results in **Activity**.

## Studio in the browser

Open Studio to count validation coverage, review saved boxes in batches, extract frames from a compatible video or create a checkpoint. Restore a checkpoint to a separate project. The editor supports polygons, freehand outlines and keypoints. Browser projects stay separate from projects on a linked computer. Local inference, model-assisted contours, semantic search and model conversion are available in the [self-hosted release](https://github.com/josete734/cota/releases/tag/v0.9.1).

Use **Drone mode** for north-up JPEG, PNG and WebP orthophotos. Enter verified WGS84 bounds, preview tile boundaries and export approved objects to GeoJSON. Tiles and coordinates stay in your browser until you share or export them. Check for precise locations in backups and manifests. The GeoTIFF reader and model arena require self-hosting. The video importer can skip samples with little visual change.

## Cometa remote access

When the operator has connected your computer, [sign in](https://entrena.cometapp.org/) from any browser with its linked Cometa account. The computer opens automatically, including on a new device without a VPN. The badge shows the workspace you are using. Click it to switch between the computer and [this browser](https://entrena.cometapp.org/?workspace=browser). If the computer is offline, you can retry or open the independent browser workspace.

The computer holds the original projects and runs the jobs. Edits from the browser, the local app and MCP reach the same database. Local jobs can continue after you close the tab. Choosing Colab or an external model can send data to that provider and use its quota. The app does not replicate projects into cloud storage or queue offline edits.

Remote traffic, including any images, settings, edits or exports you request, passes through the Cloudflare Worker and a private outbound tunnel. Cloudflare terminates TLS. Keep the computer, Cota, the bridge and the connector running. Use the direct private route below if you prefer project data to bypass the Worker.

### AI usage

Open [AI usage](https://entrena.cometapp.org/?workspace=host&view=usage) to search by project or model, filter by job date and export the selected activity as JSON.

- **Cota activity** counts stored image results by job and model, including failures. Boxes are model outputs. Deleting a project can change the totals. Network retries and provider charges cannot be inferred from these counts. Training lists recorded epochs and counts a shared prefix only once on resume.
- **Provider account** requests the current UTC month from NaN on demand, with a five-minute cache on the computer. Tokens, requests and credits cover every application using that account. The billing period and individual limits are shown separately when available. QDivZero usage in Cota is measured from stored results. Billing totals are unavailable with the inference key.

### Operator setup for an existing pairing

This deployment supports one computer and one linked account. First pair it privately and enable editing using the instructions below. Keep `peer.py` and `usage.py` together. Use the same private data directory for all commands.

1. Run `python3 cloud/peer.py --enable-remote` on the computer. To enable activity reporting, create a private `usage.json` in the bridge data directory with `database` set to the absolute path to the host’s `cota.sqlite`. For NaN reporting, also set `providers` to the absolute path to the existing owner-only provider file. Never put API keys in the bridge config.
2. Connect a dedicated outbound Cloudflare Tunnel to a private [Workers VPC service](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/) targeting HTTP on `127.0.0.1:4919`. Do not publish a hostname for the bridge or the local Cota API. Keep tunnel credentials outside the checkout.
3. Before both build and deploy, export `COTA_VPC_SERVICE` (the service ID), `COTA_PEER_ID` (the peer ID from `host.json`) and `COTA_OWNER_HASH` (the lowercase SHA-256 hex digest of the bytes of `linked-account`). Keep these in a private environment file outside the static assets. Omitting all three builds a browser and direct-only deployment.
4. Sign in with the linked account. A fresh browser should show the computer. Other accounts should open their own browser workspace. The Worker verifies the session for every request and forwards only permitted Cota operations using short-lived, scoped tickets. The bridge checks its local permissions on every request.
5. Run `python3 cloud/peer.py --disable-remote` to revoke remote access immediately. Disabling studio access or unlinking also revokes it. Jobs already submitted keep running. Stop the connector and remove the Worker bindings to decommission the service.

## Link a private host

Use **Link host** to view your self-hosted projects, training status, metrics and curves. The selected project refreshes every 12 seconds while the tab is visible. **Show previews** requests up to 12 thumbnails at a time. This overview is read-only. The optional studio edits the original workspace on the host. Browser projects stay separate.

On the computer running Cota at `127.0.0.1:4918`, use Python 3.12 or later and the Tailscale CLI. Both devices must use the same Tailscale user identity. Enable HTTPS for your tailnet. From the web branch, initialize the reader, set up private Tailscale Serve, then keep the reader running.

```sh
python3 cloud/peer.py --init
tailscale serve --bg --https=4919 http://127.0.0.1:4919
python3 cloud/peer.py
```

Open the link printed by the first command in a signed-in browser, check the device name and choose **Link host**. Only use a host you control. The first connection binds one Cometa account to the reader. To connect another browser, open the same link with that account. The browser may ask for local network access. Keep the computer online and Tailscale connected.

The browser remembers the address for this account. The Worker issues a two-minute ticket for a random host ID. The reader checks the ticket with the Worker and checks the Tailscale user header set by Serve. Project names, counts, metrics and requested thumbnails go over the private connection to the browser. In this direct mode the Worker receives no project data. The reader stores a host-specific account alias in its private data directory (default `~/.cota-peer`). Never publish this port via Funnel or a public reverse proxy.

Under **Disconnect**, choose **Forget here** to remove the address from one browser, or **Unlink account** to end access across devices. To stop sharing entirely, stop the reader and run `tailscale serve --https=4919 off`. Other Serve ports are unaffected.

### Edit directly on the host

After linking, the owner can enable full studio access on the host. Run the following in a second terminal with the same data directory as the running bridge. No service restart is needed.

```sh
python3 cloud/peer.py --enable-studio
```

Choose **Open studio** to manage all host projects, or **Edit project** to jump into a project. Imports, approvals, jobs and exports use the host database. You can start local or Colab training, use configured providers and download models. These actions can use real compute or paid services. The workspace badge returns to the browser workspace.

The browser requests a separate two-minute studio ticket. The bridge checks the linked account and its local editing permission on every request. It forwards only supported Cota operations to loopback. It never forwards browser cookies, private network administration or the local MCP executable path. Use [direct mode](https://entrena.cometapp.org/?workspace=private) in a paired browser to keep images, edits and downloads on the private network. Only run the bridge with a web client you trust.

An open editor refreshes its image list every six seconds when idle. Saves use the image version. If another client updates the same image, reopen it to review the latest version before saving again. Check Activity before resubmitting a job after a network interruption.

Use `python3 cloud/peer.py --disable-studio` to revoke editing for subsequent requests. Unlinking also clears the permission. Neither action cancels a job that has already started.

## Where the data goes

- The browser workspace stores images and annotations in IndexedDB for the current browser profile and account. Signing out clears the Cota session. It leaves local projects and your Cometa session in place. Use a private browser profile on shared devices.
- Download a project backup before switching browsers or clearing site data. A backup includes images and saved annotations. It excludes model suggestions and API keys. Cota uses the same project backup format for browser and host. Check the target file size limit before importing.
- Commons searches go to Openverse. If it times out, returns an error or limits requests, Cota looks up filenames starting with the search term in the Wikimedia Commons CC-Zero category. The studio indicates when this narrower search is active. Openverse’s mature-content filter is unavailable in this mode. Filename and category checks cannot guarantee suitable content. Cota checks the file revision and license on Commons before importing.
- In browser mode, auto-labeling runs while the tab is open. Enter your own inference keys. Reloading clears the keys. OpenAI, Gemini, Anthropic and NaN receive requests directly from the browser. QDivZero uses a dedicated relay after confirmation for that batch. The relay forwards the key, image, model and classes to a fixed endpoint. Do not log request or response bodies or authorization headers.
- The Worker has no project database or object store. In remote mode it relays authenticated traffic to the computer. In direct mode the bridge contacts it only to validate tickets. Local inference, host credentials, private network pairing and MCP are features of the [self-hosted edition](https://github.com/josete734/cota).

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
