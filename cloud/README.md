# Cota Web

[Cota Web](https://entrena.cometapp.org) opens the studio that runs on your computer from any browser. Sign in with Cometa, link the computer once and work on the same projects as the local app and your agents. Cota Web does not store projects.

[Link your computer](#link-your-computer) · [Permissions](#permissions) · [Connect an agent](#connect-an-agent) · [Where your data goes](#where-your-data-goes) · [Operate a relay](#operate-a-relay) · [Deployment](#deployment)

## Two routes

| | Tailscale | Cota Web relay |
| --- | --- | --- |
| Who can use it | Anyone with Cota and Tailscale | The account whose computer the site operator has [connected](#operate-a-relay) |
| Path | From the browser straight to the computer over your private network | Through a Cloudflare Worker and a private outbound tunnel |
| Largest file | 4 GiB | 100 MB, the [Cloudflare limit](https://developers.cloudflare.com/workers/platform/limits/) on Free and Pro plans |
| Running on the computer | Cota, the bridge and Tailscale | Cota, the bridge and the tunnel connector |

The profile button shows the route in use. With both available, Cota Web opens the relay. Choose **Open privately** in **Connection settings** to use Tailscale.

## Link your computer

The bridge is `cloud/peer.py`, included in every installation. These steps have been tested on macOS. Both devices need Tailscale with the same user, and your tailnet needs [HTTPS certificates](https://tailscale.com/kb/1153/enabling-https).

1. Open Cota, then open a terminal in the installation folder. With the launcher, it is the folder of the current version inside `~/.cota-studio`.
2. Create the link, publish the bridge inside your tailnet and leave it running.

   ```sh
   .venv/bin/python cloud/peer.py --init
   tailscale serve --bg --https=4919 http://127.0.0.1:4919
   .venv/bin/python cloud/peer.py
   ```

3. Open the address printed by the first command in a browser signed in to Cota Web. Check the computer’s name and choose **Link computer**. Only link a computer you control. The browser may ask for access to your local network.
4. The link starts read-only, with projects, training status, metrics and optional previews. To edit, run this in a second terminal. The studio opens by itself.

   ```sh
   .venv/bin/python cloud/peer.py --enable-studio
   ```

The first link ties the computer to one Cometa account. To add another browser, open the same address with that account. Keep the computer awake. After a Cota update, start the bridge from the new version. Never publish port 4919 through Funnel or a public reverse proxy.

## Permissions

The computer decides what the linked account can do. Changes apply to the next request, without a restart. If the bridge uses its own `--data` folder instead of `~/.cota-peer`, add it to every command.

| Command | Effect |
| --- | --- |
| `--enable-studio` | Edit projects, run jobs and export files. |
| `--disable-studio` | Return to read-only. Removes the other permissions and revokes connected apps. |
| `--enable-connections` | Manage provider keys and the Google Colab account in **Settings → Connections**. |
| `--disable-connections` | Manage those accounts only on the computer. |
| `--enable-remote` | Allow the Cota Web relay and [connected apps](#connect-an-agent). |
| `--disable-remote` | Turn the relay off and revoke every connected app. |

None of them cancels a job that has already started. To disconnect from the browser, open **Settings → Connection settings** and choose **Disconnect**. **Forget here** removes the address from that browser. **Unlink account** ends access on every device and removes every permission. To stop sharing altogether, close the bridge and run `tailscale serve --https=4919 off`. Other Serve ports are unaffected.

## Work from the web

Edits from the browser, the local app and agents reach the same database. Jobs continue after you close the tab. Each save checks the image version. If someone else changed the image, reopen it before saving again. After a network interruption, check **Activity** before submitting a job again.

**Settings → Connections** manages QDivZero, NaN, OpenAI, Anthropic, Gemini and Google Colab on the computer. A new key or Google code passes through Cota Web over HTTPS when you use the relay, and goes straight to the computer over Tailscale. [Model connections](../docs/PROVIDERS.md) and [Google Colab](../docs/TRAINING.md#google-colab) explain what each provider receives and charges.

### AI usage

[AI usage](https://entrena.cometapp.org/#section=usage) is also part of the local app. Search by project or model, filter by date and export the selected activity as JSON.

- **Cota activity** counts stored image results by job and model, including failures. Deleting a project changes the totals. Network retries and provider charges cannot be inferred from these counts. Training lists recorded epochs and counts a shared prefix only once on resume.
- **Provider account** requests the current UTC month from NaN on demand, with a five-minute cache on the computer. Tokens, requests and credits cover every application using that account. Other providers do not report totals with an inference key.

## Connect an agent

Agents can use the 66 tools of a computer with a [relay](#operate-a-relay) at `https://entrena.cometapp.org/mcp` over Streamable HTTP. The computer must allow it. [Remote MCP](../docs/MCP.md#remote-mcp-through-cota-web) has the steps for each client.

The Worker publishes OAuth 2.1 discovery at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, registers clients at `/oauth/register` and requires PKCE. The linked account approves each app on a page that shows where access is sent. Access tokens last one hour. The approval ends after 90 days, or as soon as you run `--disable-remote`, `--disable-studio` or unlink the account. Turning access on again does not revive old approvals.

For each request the bridge starts the installed `cota.mcp_server` with a short-lived ticket, so local and remote agents follow the same `confirm: true` rules. Files created by export tools stay on the computer, and the tool returns their path.

## Where your data goes

- Projects, weights, provider keys and the Colab account stay on the computer. Cota Web has no project database or file storage. Signing out ends the Cota session and leaves your Cometa session open.
- Over Tailscale, projects and images travel directly to the browser. The Worker only issues and checks two-minute tickets for a random computer ID. The bridge also checks the Tailscale user.
- Over the relay, everything you open or send passes through the Cloudflare Worker, which terminates TLS. The Worker checks the session on every request, forwards only permitted Cota operations and never stores their content.
- Remote models and Colab receive images only when you choose them. Commons searches go to [Openverse or Wikimedia Commons](../docs/DATASETS.md#image-library-and-provenance).
- Projects saved by the retired browser edition stay in that browser. Download them from **Connection settings** and use **Restore backup** on your computer. They are never uploaded automatically.

## Operate a relay

A deployment supports one computer and one linked account. Link the computer and enable editing first.

1. Run `.venv/bin/python cloud/peer.py --enable-remote` on the computer.
2. Connect a dedicated outbound Cloudflare Tunnel to a private [Workers VPC service](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/) targeting HTTP on `127.0.0.1:4919`. Do not publish a hostname for the bridge or the local Cota API. Keep tunnel credentials outside the checkout.
3. Before both build and deploy, export these four variables from a private file outside the static assets. Omitting all four builds a deployment without the relay.

   | Variable | Value |
   | --- | --- |
   | `COTA_VPC_SERVICE` | ID of the Workers VPC service |
   | `COTA_PEER_ID` | `peer` from `host.json` in the bridge folder |
   | `COTA_OWNER_HASH` | Lowercase SHA-256 hex digest of the bytes of `linked-account` |
   | `COTA_COMPUTER_NAME` | Name shown in the studio, for example `Workshop` |

4. Sign in with the linked account. A new browser should open the studio. Other accounts should see the connection screen.

To retire the relay, run `--disable-remote`, stop the connector and deploy without the variables.

## Deployment

The Worker serves the same static studio as the local app. The example configuration is specific to Cometa. For another installation, replace both origins, the service binding and the identity integration before deploying.

The Worker answers at `entrena.cometapp.org`. On `app.cometapp.org` it handles only `/cota-sso/*`. It checks the existing Cometa session through a service binding. A signed, one-minute grant is posted back to the studio and checked against a host-only state cookie. The studio issues its own secure, HTTP-only cookie for eight hours.

Run `pnpm build`, `pnpm check` and `pnpm test` from the repository root. Use a clean staging directory with an independent toolchain containing cf 1.1, Vite 8 and the Cloudflare Vite plugin 2.2. Set `STAGE` to that directory. Only the files under `out/` belong in the static asset directory.

```sh
cp cloud/worker.mjs "$STAGE/"
cp cloud/cloudflare.config.mjs "$STAGE/cloudflare.config.ts"
cp cloud/vite.config.mjs "$STAGE/vite.config.ts"
mkdir "$STAGE/public"
cp -R out/. "$STAGE/public/"
cd "$STAGE"
pnpm exec cf build
pnpm exec cf deploy --prebuilt --dry-run
```

Check the target Worker, domains, routes and bindings. An initial deployment needs a private `COTA_SESSION_KEY` with at least 32 random bytes, hex encoded. Supply it with `--secrets-file` from outside the staging directory. Never reuse a Cometa secret. For an existing installation, `pnpm exec cf deploy --prebuilt` preserves the deployed secret. Record the previous Worker version for rollback.

After deploying, check these answers without cookies.

| Request | Expected |
| --- | --- |
| `GET /api/health` | The new version |
| `GET /api/session` | `authenticated` is `false` |
| `GET /api/host/projects` with `X-Cota-Workspace: host` | 401 |
| `POST /mcp` | 401 with a `WWW-Authenticate` header, or 503 without a relay |

Then sign in with both providers, reload the studio and confirm that another account cannot see the computer.
