<p align="center">
  <img src="docs/cota.svg" width="100%" alt="Cota · Self-hosted object detection studio">
</p>

<p align="center">
  <a href="https://github.com/josete734/cota/releases/latest"><strong>Download Cota</strong></a>
  &nbsp; · &nbsp; <a href="#quick-start">Quick start</a>
  &nbsp; · &nbsp; <a href="docs/TRAINING.md">Train a detector</a>
  &nbsp; · &nbsp; <a href="docs/MCP.md">Connect an agent</a>
</p>

<p align="center">
  <a href="https://github.com/josete734/cota/actions/workflows/checks.yml"><img src="https://github.com/josete734/cota/actions/workflows/checks.yml/badge.svg" alt="Checks"></a>
  <a href="https://github.com/josete734/cota/releases/latest"><img src="https://img.shields.io/github/v/release/josete734/cota?color=087c79&amp;label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-164646" alt="AGPL-3.0-only"></a>
</p>

**Cota lets you compare model predictions, correct bounding boxes and train a YOLO detector in your browser.** A Python process serves the interface and keeps your projects, images and weights on your machine. You can run the full workflow without a Cota account, API key or GPU.

![Cota’s annotation editor showing a generated scene, the image queue and editable boxes](docs/studio.png)

## Quick start

Download a [1.0 launcher](https://github.com/josete734/cota/releases/tag/v1.0.0), extract it and open Cota. No terminal or existing Python environment is required. The launcher opens setup in your browser and installs Python 3.12, PyTorch, YOLO and the optional Colab CLI under your user profile. Keep the launcher for future starts.

| Platform | Download | Open |
| --- | --- | --- |
| macOS · Apple silicon | [Mac](https://github.com/josete734/cota/releases/download/v1.0.0/Cota-1.0.0-macOS-arm64.zip) | Cota.app |
| Windows · x64 | [Windows](https://github.com/josete734/cota/releases/download/v1.0.0/Cota-1.0.0-windows-amd64.zip) | Cota.exe |
| Linux desktop | [x64](https://github.com/josete734/cota/releases/download/v1.0.0/Cota-1.0.0-linux-amd64.zip) · [ARM64](https://github.com/josete734/cota/releases/download/v1.0.0/Cota-1.0.0-linux-arm64.zip) | Cota, with execution allowed in file properties |

The 1.0.0 Mac download is signed with Developer ID and notarized by Apple. The Windows and Linux launchers are unsigned and were cross-compiled. Your OS may require approval or block execution. Check SHA256SUMS before opening. First launch requires internet, several GB of free space and a desktop browser. Linux requires xdg-open. Data lives in `~/.cota-studio/data`. Existing manual installations keep their own data folder. Close a running installation before switching versions. Setup failures are logged in `~/.cota-studio/setup.log`.

Choose **New project** to start blank or follow a template. Set the classes, choose an import source and use **Guide** for review, splitting, training and evaluation. Under **Settings → Connections**, save a provider to fetch its catalog. Not every listed model supports images. Disable discovery to manage a restricted list manually. Google authorization, connecting external accounts and optional private network pairing require your consent.

### Manual installation

Download **`cota-studio-1.0.0.zip`** and `SHA256SUMS` from the [release page](https://github.com/josete734/cota/releases/tag/v1.0.0). The studio ZIP includes the built interface. GitHub’s automatic source archives require a [separate build](#build-from-source).

With Python 3.12 on macOS or Linux, run these commands from the download directory.

```sh
shasum -a 256 -c SHA256SUMS
unzip cota-studio-1.0.0.zip
cd cota-studio-1.0.0
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m cota --open
```

Open [127.0.0.1:4918](http://127.0.0.1:4918). Keep the terminal running while jobs finish. Press `Ctrl+C` to stop the service. [Upgrading an existing installation?](docs/SETUP.md#upgrade)

### Try it with no data of your own

1. **Create sample** generates 60 labeled images across four classes, including six empty scenes. Open **Dataset** to inspect class coverage and the training, validation and test splits.
2. Select **Train YOLO → Quick test**, choose CPU and start training. Cota downloads the official starting weights on first use. Follow the run in **Activity**.
3. Open **Auto-label** on a sample image. Choose the new `cota-N.pt` weights to see what the detector learned. Compare the suggestions with the original boxes.

For a faster look at annotation, choose **Try two photos** on the home screen. Cota runs YOLO on two images from the installed Ultralytics package.

## Studio

Open a project and select **Studio**. Dataset doctor counts distinct approved images, flags classes missing from validation and previews swaps between complete groups. Test images stay fixed. Review the proposal before applying it. **Versions** keeps the previous annotations and restores a checkpoint into a new project.

![Dataset doctor showing class coverage on the sample project](docs/doctor.png)

- **Review queue** prioritizes uncertain and diverse images. Select up to 200 images to approve saved boxes or reopen drafts. Search by meaning with local CLIP.
- **Video & examples** samples up to 300 frames per clip. Save reference boxes, then use YOLOE or tracking to create suggestions. The editor supports manual outlines, keypoints, GrabCut, SAM 2.1 and optional SAM 3.
- **Experiments** previews a local recipe, estimates image passes and trains on the approved snapshot. Compare validation results, then inspect missed objects and false positives.
- **Model delivery** runs tiled detection, measures CPU latency and packages trusted weights for ONNX, TorchScript, Core ML or TensorRT.

To enable text search and model conversion, install the optional dependencies in the same environment. Git is required for the pinned CLIP source.

```sh
.venv/bin/python -m pip install -r requirements-search.txt -r requirements-export.txt
```

[Studio guide](docs/STUDIO.md) · [66 agent tools](docs/MCP.md)

## From images to a detector

| Step | What you can do |
| --- | --- |
| Collect | Upload JPEG, PNG or WebP files, import YOLO or COCO annotations, or search Wikimedia Commons and The Met. |
| Map | Divide a north-up orthophoto into tiles, keep them in the same split and export approved objects as GeoJSON. |
| Label | Run up to six models in one batch. Filter suggestions by confidence or agreement, then edit, accept or dismiss them. |
| Review | Save drafts, approve negative examples and check for tiny or repeated boxes. Only approved images enter training and dataset exports. |
| Split | Keep related images together by source group. Preview the split and inspect class coverage before training. |
| Train | Use CPU, Apple Silicon MPS, CUDA or optional Google Colab. Compare validation metrics and evaluate the final model on held-out data. |
| Compare | Test detectors on identical validation images. Inspect misses side by side and find related examples to review. |
| Export | Download detection, segmentation, OBB and classification datasets, project backups or model packages. |

<details>
<summary><strong>See the project dashboard, dataset checks and training results</strong></summary>

### Projects

![Project search, review progress and sample project](docs/projects.png)

### Dataset

![Class distribution, preflight checks and object locations](docs/dataset.png)

### Activity

![Training history and metrics from a real run on generated data](docs/training.png)

</details>

## Models and agents

Start with local YOLO or connect **QDivZero, NaN, OpenAI, Gemini, Anthropic**, an OpenAI-compatible vision endpoint or a custom HTTP detector. These models suggest boxes. The built-in trainer supports **YOLO object detection**. Segmentation, pose estimation and image classification are outside its scope.

[Provider setup](docs/PROVIDERS.md) explains how to keep keys on the host and allow specific models. Only use remote services when you can share the selected images and class names with them. [Google Colab](docs/TRAINING.md#google-colab) is optional.

Cota also ships a [local MCP server](docs/MCP.md) for T3 Code, OpenCode and other agents. Try it in read-only mode while Cota is running.

```sh
COTA_MCP_READ_ONLY=1 .venv/bin/python -m cota.mcp_server
```

The server waits for JSON-RPC messages on standard input. See the [client configuration and test request](docs/MCP.md#check-the-connection) for a working example.

## Connect Google Colab

For direct training, install the [official Google Colab CLI](https://github.com/googlecolab/google-colab-cli) with `uv tool install google-colab-cli` on macOS or Linux. Use a desktop session with an unlocked system keyring. Open **Settings → Connections → Connect Colab**, continue with Google and paste the code back into Cota within five minutes. Choose **Train YOLO → Google Colab → Connection method**. The manual notebook works without the CLI.

**Disconnect Colab** signs out the shared CLI on this computer, including terminal use. Finish training first. It does not revoke access in Google or terminate existing VMs. The web relay carries the authorization code over HTTPS. For direct transfer, use the local app or private connection. Never send codes in chat.

The ZIP includes the private bridge. Follow the [private connection guide](https://github.com/josete734/cota/blob/web/cloud/README.md#link-a-private-host) to link Cometa over Tailscale. After enabling studio access, run `python3 cloud/peer.py --enable-connections` on the host. Run `--disable-connections` to remove web account management. Internet access without a private network requires operator configuration.

## Build from source

Use Python 3.12, Node.js 24 and pnpm 12. Node.js is only needed to build and check the frontend.

```sh
git clone https://github.com/josete734/cota.git
cd cota
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

The default server listens on loopback without a password. For another device on a trusted network, use [HTTPS pairing](docs/SETUP.md#private-network). Keep the service off the public internet.

## Documentation

| Guide | Contents |
| --- | --- |
| [Installation and storage](docs/SETUP.md) | Upgrades, backups, private networks and troubleshooting |
| [Datasets and review](docs/DATASETS.md) | Keyboard shortcuts, file formats, splits and image sources |
| [Model connections](docs/PROVIDERS.md) | Provider accounts, model comparison and the HTTP detector contract |
| [Training and evaluation](docs/TRAINING.md) | Local runs, Colab, metrics and inference with the best checkpoint |
| [MCP tools](docs/MCP.md) | Agent setup, permissions and examples for all 66 tools |
| [Design notes](RESEARCH.md) | Engineering decisions and a protocol for comparing labelers |

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [AGPL-3.0-only](LICENSE)

Cota does not bundle model weights or provider credentials. Check the terms for your images, models and connected services separately.
