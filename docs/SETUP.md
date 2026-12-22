# Installation and storage

[Quick start](../README.md#quick-start) · [Build from source](../README.md#build-from-source) · [Training](TRAINING.md)

A single Python process serves the interface and API on port 4918. Jobs continue after you close the browser. Closing Cota interrupts active work and keeps the predictions that finished.

## Where Cota keeps your files

| Installation | Projects, images and weights | Program |
| --- | --- | --- |
| Launcher | `~/.cota-studio/data` | `~/.cota-studio/<version>` |
| Manual or from source | `data/` in the installation, or your `--data` folder | The folder you unpacked |

`~` is your user folder, `C:\Users\<name>` on Windows. The data folder holds `cota.sqlite`, working images, thumbnails, weights, settings and training runs. Provider accounts and agent files live in a separate [support folder](MCP.md#files-on-the-computer).

Use one running Cota per data folder. For an independent workspace, change **both** the folder and the port. In this guide, replace `.venv/bin/python` with `.venv\Scripts\python.exe` on Windows.

```sh
.venv/bin/python -m cota --data "$HOME/cota-workspace" --port 4920 --open
```

On macOS, the included [Cota.command](../Cota.command) opens the default workspace of a manual installation.

## Close Cota

Choose **Settings → Quit Cota** on the computer running it. Cota asks first if a job is still running. If you started it in a terminal, you can also press `Ctrl+C`.

**Resume** in Activity runs the unfinished images of an interrupted Local YOLO labeling job. Submit other interrupted jobs again.

## Update

Copy the [data folder](#where-cota-keeps-your-files) to a safe place first.

**With the launcher**, download and open the new version. It installs next to the previous one, closes it if no job is running and opens the same projects. Cota 1.0.0 cannot close itself, so restart the computer before opening the new version for the first time. Once everything works, you can delete the folder of the old version inside `~/.cota-studio`. Keep `data`.

**With a manual installation**, follow these steps.

1. Close the old Cota.
2. Unpack the new studio ZIP into a separate directory. Create its virtual environment and install its requirements as in the [quick start](../README.md#manual-installation).
3. Start the new version with `--data` pointing to the existing workspace. For example, run `.venv/bin/python -m cota --data "$HOME/cota-workspace" --open` if that is where the previous version stored the data.

In both cases, check the project and image counts, open a reviewed image and verify that the expected weights appear in **Auto-label**. If an agent uses the local MCP server, copy its configuration again from **Studio → Agents & MCP**, because it contains the path of the installation.

## NVIDIA GPU

The launchers for Windows and Linux install the CPU build of PyTorch. To train on an NVIDIA GPU, use a manual installation.

- On Linux, `requirements.txt` already installs PyTorch with CUDA.
- On Windows, create the environment with `py -3.12 -m venv .venv`. After installing the requirements, replace PyTorch and torchvision with the CUDA build of the same versions from [pytorch.org](https://pytorch.org/get-started/locally/).

**NVIDIA · CUDA 0** then appears in the device lists. On Apple silicon, **Apple Silicon · MPS** is available without extra steps.

## Optional packages

Text search and model conversion use additional packages. Close Cota, install them in its environment and open it again. Git is required for the pinned CLIP source. With the launcher, run this in the folder of the current version inside `~/.cota-studio`. Repeat it after an update, because every version has its own environment. On Windows, use `.venv\Scripts\python.exe`.

```sh
.venv/bin/python -m pip install -r requirements-search.txt -r requirements-export.txt
```

## Backups

| What you need | What to keep |
| --- | --- |
| One editable project | **Projects → Edit project → Download project backup** includes working images, drafts, approved boxes, groups, splits and available provenance. |
| A full installation backup | Close Cota, then copy the data folder. Keep original images, the support folder and TLS keys separately. |
| An interoperable dataset | **Dataset → Export dataset** includes approved images only. Reimported annotations start as drafts. |
| A trained detector | Download the weights or **Model and metrics** from **Activity**. Keep the matching dataset for reproducibility. |

**Restore backup** creates a separate project with new IDs. It accepts files up to 4 GiB with 40,000 entries and 8 GiB extracted, including backups from older versions. Cota checks classes, geometry, image content, duplicates and group assignments before creating the project. Verify the restored counts before deleting the original.

A project ZIP excludes unaccepted predictions, jobs, saved versions, reports, model weights and provider credentials. Avoid editing files inside the data folder directly.

## Delete images and projects

Select images in **Studio → Review queue** and choose **Delete**. Cota saves a version first, so you can bring them back from **Versions** as a new project. Their files stay on disk until you delete the project.

To delete a project, archive it, open **Archived** and choose **Delete project**. This removes its images, versions and training runs for good. Trained weights stay in your model list.

## Private network

Use LAN access only with trusted devices on a private subnet. Paired devices share all projects and can use saved provider accounts, training hardware and Colab. They cannot change those accounts or quit Cota. Keep the default mode on shared or untrusted networks. Do not forward the port through your router.

Choose a stable address. Prepare a TLS certificate that includes the computer’s IP and optional `.local` name in its subject alternative names. Keep the private key outside the repository. Close Cota, replace the sample network values with your own and start it again from the installation folder. An installation made by the launcher also needs `--data "$HOME/.cota-studio/data"`. On Windows, skip `chmod` and write the last command on one line.

```sh
chmod 600 "$HOME/.config/cota/lan-key.pem"
.venv/bin/python -m cota --lan 192.168.1.25/24 --lan-name studio.local \
  --cert "$HOME/.config/cota/lan-cert.pem" --key "$HOME/.config/cota/lan-key.pem"
```

1. On the computer running Cota, open **Settings → Local network** or the [pairing page](http://127.0.0.1:4918/lan). It lists the HTTPS addresses and certificate fingerprint.
2. Open one of those addresses on the second device. For a self-signed certificate, compare its SHA-256 fingerprint with the one on the computer before proceeding.
3. Select **Generate code** on the computer. Enter the code on the second device. A code expires after one use, five minutes, five failed attempts or generation of a new code.
4. Sessions last 12 hours and end when Cota restarts. **Revoke all access** ends every remote session. A paired device can disconnect itself.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Setup stops | Read the message and `~/.cota-studio/setup.log`, then open the launcher again. It continues with a clean installation of that version. |
| The launcher says another program uses port 4918 | Close that program. A Cota started in a terminal counts too if it does not answer. |
| Cota asks you to build the interface | Use the studio ZIP or run `pnpm build` in a source checkout. |
| A fresh install shows no projects | Each installation has its own data folder. Start Cota with `--data` and the absolute path of the previous one. |
| An official model fails to download | Place a trusted `yolo26n.pt` or `yolo11n.pt` in the `models/` folder of your data before starting offline work. |
| A paired device loses access | Check whether DHCP changed the computer’s address. Update the binding and certificate if needed, restart and pair again. |
| A run fails | Inspect **Activity** and `runs/N/train.log` in your data folder. Redact private data before sharing diagnostics. |
