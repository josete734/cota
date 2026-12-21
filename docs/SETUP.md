# Installation and storage

[Quick start](../README.md#quick-start) · [Build from source](../README.md#build-from-source) · [Training](TRAINING.md)

A single Python process serves the static frontend and API on port 4918. Jobs continue after you close the browser. Stopping the service interrupts active work. Completed predictions are retained. The MCP tool `cota_resume_job` can resubmit unfinished images from local YOLO jobs created in 0.8.0 or later. Resubmit other interrupted jobs manually.

## Choose a workspace

By default, Cota creates `data/` in the installation directory. It holds `cota.sqlite`, working images, thumbnails, weights, settings and training runs. Use an absolute path outside the installation if you plan to upgrade frequently.

```sh
.venv/bin/python -m cota --data "$HOME/cota-workspace" --port 4918 --open
```

Use one service per data directory. For an independent workspace, change **both** the directory and port. On macOS, the included [Cota.command](../Cota.command) opens the default workspace after you have installed the Python dependencies.

## Upgrade

1. Stop the old service with `Ctrl+C` or its service manager. Copy the entire data directory to a safe location before continuing.
2. Unpack the new studio ZIP into a separate directory. Create its virtual environment and install its requirements using the [quick start](../README.md#quick-start).
3. Start the new version with `--data` pointing to the existing workspace. For example, run `.venv/bin/python -m cota --data "$HOME/cota-workspace" --open` if that is where the previous version stored the data.
4. Check the project and image counts, open a reviewed image and verify that the expected weights appear in **Auto-label**. If your MCP client uses absolute paths, update both its Python command and `PYTHONPATH`.

The English interface leaves existing project names, class labels, aliases, file names and historical job messages unchanged.

## Backups

| What you need | What to keep |
| --- | --- |
| One editable project | **Projects → Edit project → Download project backup** includes working images, drafts, approved boxes, groups, splits and available provenance. |
| A full installation backup | Stop Cota, then copy the data directory. Keep original images, external account files and TLS keys separately. |
| An interoperable dataset | **Dataset → Export dataset** includes approved images only. Reimported annotations start as drafts. |
| A trained detector | Download the weights or **Model and metrics** from **Activity**. Keep the matching dataset for reproducibility. |

**Restore backup** creates a separate project with new IDs. Cota reads the `cota-web-1` format, including older backups. Limits are 160 MiB per upload, 5,000 images and 512 MiB extracted. Cota checks classes, geometry, image content, duplicates and group assignments before creating the project. Verify the restored counts before retiring the original.

A project ZIP excludes unaccepted predictions, jobs, reports, model weights and provider credentials. Run snapshots can share image files through hard links. Avoid editing files inside `data/` directly.

## Private network

Use LAN access only with trusted devices on a private subnet. Paired devices share all projects and can use configured provider accounts, training hardware and Colab access. Keep the default loopback mode on shared or untrusted networks. Do not forward the port through your router.

Choose a stable address. Prepare a TLS certificate that includes the host IP and optional `.local` name in its subject alternative names. Keep the private key outside the repository. Replace the sample network values with your own.

```sh
chmod 600 "$HOME/.config/cota/lan-key.pem"
.venv/bin/python -m cota --lan 192.168.1.25/24 --lan-name studio.local \
  --cert "$HOME/.config/cota/lan-cert.pem" --key "$HOME/.config/cota/lan-key.pem"
```

1. On the host, open **Settings → Local network** or the [pairing page](http://127.0.0.1:4918/lan). It lists the HTTPS addresses and certificate fingerprint.
2. Open one of those addresses on the second device. For a self-signed certificate, verify its SHA-256 fingerprint against the host display over a trusted channel before proceeding.
3. Select **Generate code** on the host. Enter the code on the second device. A code expires after one use, five minutes, five failed attempts or generation of a new code.
4. Sessions last 12 hours and end on restart. **Revoke all access** ends every remote session. A paired device can disconnect itself.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Cota asks you to build the interface | Use the studio ZIP or run `pnpm build` in a source checkout. |
| A fresh install shows no projects | Confirm the absolute `--data` path. Each installation defaults to its own data directory. |
| An official model fails to download | Place a trusted `yolo26n.pt` or `yolo11n.pt` in the workspace’s `models/` directory before starting offline work. |
| A paired device loses access | Check whether DHCP changed the host address. Update the binding and certificate if needed, restart and pair again. |
| A run fails | Inspect **Activity** and the local `runs/N/train.log` for the job. Redact private data before sharing diagnostics. |
