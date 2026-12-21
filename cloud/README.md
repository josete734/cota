# Cota Web

[Sign in with Cometa](https://entrena.cometapp.org), then connect your computer. Start with **New project** or explore 60 labeled images with **Create sample**.

## One studio

The web app, local app and MCP work on the same projects. Open **Settings → Connections** to connect QDivZero, NaN, OpenAI, Anthropic or Gemini. Edit model IDs or replace a key with **Manage**. Leave the key blank to retain it. Disconnect removes that provider from this host for all devices and agents. It does not revoke the key at the provider or cancel in-flight jobs. Saving checks the format without making a paid inference request.

Use **Drone mode** to plan tiles and export approved objects to GeoJSON. Check backups and manifests for precise locations before sharing.

## Cometa remote access

When the operator has connected your computer, sign in with its linked Cometa account from any browser. The computer opens automatically. The connection badge opens settings. If the computer is offline, start Cota on it and retry.

The computer holds the original projects and runs the jobs. Edits from the browser, the local app and MCP reach the same database. Local jobs can continue after you close the tab. Choosing Colab or an external model can send data to that provider and use its quota. The app does not replicate projects into cloud storage or queue offline edits.

Remote traffic, including any images, settings, edits or exports you request, passes through the Cloudflare Worker and a private outbound tunnel. Cloudflare terminates TLS. Keep the computer, Cota, the bridge and the connector running. Use the direct private route below if you prefer project data to bypass the Worker.

### AI usage

Open [AI usage](https://entrena.cometapp.org/?view=usage) to search by project or model, filter by job date and export the selected activity as JSON.

- **Cota activity** counts stored image results by job and model, including failures. Boxes are model outputs. Deleting a project can change the totals. Network retries and provider charges cannot be inferred from these counts. Training lists recorded epochs and counts a shared prefix only once on resume.
- **Provider account** requests the current UTC month from NaN on demand, with a five-minute cache on the computer. Tokens, requests and credits cover every application using that account. The billing period and individual limits are shown separately when available. QDivZero usage in Cota is measured from stored results. Billing totals are unavailable with the inference key.

### Operator setup for an existing pairing

This deployment supports one computer and one linked account. First pair it privately and enable editing using the instructions below. Keep `peer.py` and `usage.py` together. Use the same private data directory for all commands.

1. Run `python3 cloud/peer.py --enable-remote` on the computer. To enable activity reporting, create a private `usage.json` in the bridge data directory with `database` set to the absolute path to the host’s `cota.sqlite`. For NaN reporting or provider management, also set `providers` to the absolute path to the existing owner-only provider file. Set `manageProviders` to `true` in that file only if you trust the linked editor to change credentials. Never put API keys in the bridge config. New keys cross the Cloudflare relay in remote mode. Use the private connection for direct transfer. Only provider names, model IDs and configuration status are returned with a file revision.
2. Connect a dedicated outbound Cloudflare Tunnel to a private [Workers VPC service](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/) targeting HTTP on `127.0.0.1:4919`. Do not publish a hostname for the bridge or the local Cota API. Keep tunnel credentials outside the checkout.
3. Before both build and deploy, export `COTA_VPC_SERVICE` (the service ID), `COTA_PEER_ID` (the peer ID from `host.json`) and `COTA_OWNER_HASH` (the lowercase SHA-256 hex digest of the bytes of `linked-account`). Keep these in a private environment file outside the static assets. Omitting all three builds a direct-only deployment.
4. Sign in with the linked account. A fresh browser should show the computer. Other accounts should see connection setup. The Worker verifies the session for every request and forwards only permitted Cota operations using short-lived, scoped tickets. The bridge checks its local permissions on every request.
5. Run `python3 cloud/peer.py --disable-remote` to revoke remote access immediately. Disabling studio access or unlinking also revokes it. Jobs already submitted keep running. Stop the connector and remove the Worker bindings to decommission the service.

## Google Colab

Use Cota 0.9.7 or later on the host. Install the official CLI with `uv tool install google-colab-cli` and unlock the system keyring. After pairing and enabling studio editing, run `python3 cloud/peer.py --enable-connections` using the same bridge data directory. This also permits managing AI provider keys. Use `--disable-connections` to withdraw that permission.

In **Settings → Connections**, choose **Connect Colab**, open Google and paste the one-time authorization code back into Cota. The CLI handles sign-in and stores credentials in the host keyring. The code passes through the Worker in remote mode. Use the private connection for direct transfer. Disconnect signs the computer's shared CLI out, including terminal use. It does not revoke Google permissions or stop VMs.

## Link a private host

Use **Link host** to connect over Tailscale. With editing enabled the studio opens automatically. A read-only connection shows training status, metrics and optional previews.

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

Open **Connection settings** to manage a direct connection. Imports, approvals, jobs and exports use the host database. Starting training or using cloud providers can incur charges.

The browser requests a separate two-minute studio ticket. The bridge checks the linked account and its local editing permission on every request. It forwards only supported Cota operations to loopback. It never forwards browser cookies, private network administration or the local MCP executable path. Use [direct mode](https://entrena.cometapp.org/?workspace=private) in a paired browser to keep images, edits and downloads on the private network. Only run the bridge with a web client you trust.

An open editor refreshes its image list every six seconds when idle. Saves use the image version. If another client updates the same image, reopen it to review the latest version before saving again. Check Activity before resubmitting a job after a network interruption.

Use `python3 cloud/peer.py --disable-studio` to revoke editing for subsequent requests. Unlinking also clears the permission. Neither action cancels a job that has already started.

## Where the data goes

- Projects live on the connected computer. Signing out clears the Cota session. Your Cometa session and project files remain in place.
- Older browser projects can be downloaded from the connection screen and restored from a backup. They are never uploaded automatically.
- Commons searches go to Openverse. If it times out, returns an error or limits requests, Cota looks up filenames starting with the search term in the Wikimedia Commons CC-Zero category. The studio indicates when this narrower search is active. Openverse’s mature-content filter is unavailable in this mode. Filename and category checks cannot guarantee suitable content. Cota checks the file revision and license on Commons before importing.
- The host sends images and labels to the inference providers you choose. Saved API keys are excluded from session responses.
- The Worker has no project database or object store. In remote mode it relays authenticated traffic to the computer. In direct mode the bridge contacts it only to validate tickets. Local inference, host credentials, private network pairing and local MCP are features of the [self-hosted edition](https://github.com/josete734/cota).

## Remote MCP

With a linked computer and remote access enabled, Cota Web exposes the host MCP server over Streamable HTTP at `https://entrena.cometapp.org/mcp`. The Worker publishes OAuth discovery at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, registers clients at `/oauth/register`, asks the linked Cometa account for consent at `/oauth/authorize` and issues short-lived bearer tokens at `/oauth/token`. The bridge runs the installed `cota.mcp_server` for each request with a short-lived peer ticket, so the same 66 tools and `confirm: true` rules apply. The Worker does not return host paths.

To connect Gemini Apps, add `https://entrena.cometapp.org/mcp` as a custom app, leave the OAuth client fields empty, sign in with the linked Cometa account and approve the consent page. Disable remote access on the host to reject outstanding tokens, or remove the app from Gemini.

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
