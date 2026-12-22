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
  <a href="https://github.com/josete734/cota/releases/latest"><img src="https://img.shields.io/github/v/release/josete734/cota?color=203ce1&amp;label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-101013" alt="AGPL-3.0-only"></a>
</p>

**Cota lets you compare model predictions, correct bounding boxes and train a YOLO detector in your browser.** A Python process serves the interface and keeps your projects, images and weights on your computer. You can run the full workflow without a Cota account, API key or GPU.

![Cota’s annotation editor showing a generated scene, the image queue and editable boxes](docs/studio.png)

## Quick start

Download [Cota 1.1.0](https://github.com/josete734/cota/releases/tag/v1.1.0), extract it and open it. You don’t need a terminal or Python. The first launch opens setup in your browser and installs Python 3.12, PyTorch, YOLO and the Google Colab CLI in your user folder. Keep the launcher to open Cota again later.

| Platform | Download | Open |
| --- | --- | --- |
| macOS 14 or later · Apple silicon | [Mac](https://github.com/josete734/cota/releases/download/v1.1.0/Cota-1.1.0-macOS-arm64.zip) | Cota.app |
| Windows · x64 | [Windows](https://github.com/josete734/cota/releases/download/v1.1.0/Cota-1.1.0-windows-amd64.zip) | Cota.exe |
| Linux desktop | [x64](https://github.com/josete734/cota/releases/download/v1.1.0/Cota-1.1.0-linux-amd64.zip) · [ARM64](https://github.com/josete734/cota/releases/download/v1.1.0/Cota-1.1.0-linux-arm64.zip) | Cota, with execution allowed in file properties |

The first launch needs internet access, several GB of free space and a desktop browser. Linux also needs `xdg-open`. The Mac app is signed with Developer ID and notarized by Apple. The Windows and Linux launchers are unsigned, so your system may ask for approval or block them. Compare your download with `SHA256SUMS` before opening it.

Choose **New project** to start blank or from a template. Set the classes, pick an import source and follow **Guide** through review, splitting, training and evaluation.

Closing the browser leaves Cota running so jobs can finish. Choose **Settings → Quit Cota** to close it. To update, open a newer launcher. It keeps your projects. [Installation and storage](docs/SETUP.md) explains where files live, how to back them up and how to use an NVIDIA GPU.

### Manual installation

Choose this on macOS or Linux to manage the Python environment yourself. Download **`cota-studio-1.1.0.zip`** and `SHA256SUMS` from the [release page](https://github.com/josete734/cota/releases/tag/v1.1.0). The studio ZIP includes the built interface. GitHub’s automatic source archives require a [separate build](#build-from-source).

With Python 3.12, run these commands from the download directory.

```sh
shasum -a 256 --ignore-missing -c SHA256SUMS
unzip cota-studio-1.1.0.zip
cd cota-studio-1.1.0
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m cota --open
```

Open [127.0.0.1:4918](http://127.0.0.1:4918). Keep the terminal running while jobs finish. Press `Ctrl+C` to stop the service. Projects stay in the installation’s own `data` folder. [Upgrading an existing installation?](docs/SETUP.md#update)

### Try it with no data of your own

1. **Create sample** generates 60 labeled images across four classes, including six empty scenes. Open **Dataset** to inspect class coverage and the training, validation and test splits.
2. Select **Train YOLO**, choose **Quick test** and start training. Cota downloads the official starting weights on first use. Follow the run in **Activity**.
3. Open **Auto-label** on a sample image. Choose the new `cota-N.pt` weights to see what the detector learned. Compare the suggestions with the original boxes.

## Studio

Open a project and select **Studio** for the tools around the editor.

![Dataset doctor showing class coverage on the sample project](docs/doctor.png)

- **Dataset doctor** counts approved images by class, flags classes missing from validation and previews swaps between complete groups. Test images stay fixed.
- **Review queue** prioritizes uncertain and diverse images. Select up to 200 to approve saved boxes, reopen drafts or delete images. Search by meaning with local CLIP.
- **Video & examples** samples up to 300 frames per clip. Save reference boxes, then use YOLOE or tracking to create suggestions.
- **Versions** saves classes, annotations and splits. Compare a version with the current dataset or restore it as a new project.
- **Experiments** previews a local recipe, estimates image passes and trains on the approved snapshot. Compare detectors, then inspect missed objects and false positives.
- **Model delivery** runs tiled detection, measures CPU latency and packages trusted weights for ONNX, TorchScript, Core ML or TensorRT.
- **Drone mode** divides a north-up orthophoto into tiles and exports approved objects as GeoJSON.
- **Agents & MCP** writes the connection for Claude Code, Codex and other agents.

The editor also supports manual outlines, keypoints, GrabCut, SAM 2.1 and optional SAM 3. Text search and model conversion need [optional packages](docs/SETUP.md#optional-packages).

[Studio guide](docs/STUDIO.md) · [66 agent tools](docs/MCP.md)

## From images to a detector

| Step | What you can do |
| --- | --- |
| Collect | Import JPEG, PNG or WebP files, video frames, YOLO or COCO annotations, or CC0 photos from Wikimedia Commons and The Met. |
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

Save provider accounts in **Settings → Connections**. Keys stay on the computer running Cota and never return to the browser. [Model connections](docs/PROVIDERS.md) explains how to limit the models each account can use. Only use remote services when you can share the selected images and class names with them.

Cota also ships an [MCP server](docs/MCP.md) for Claude Code, Codex, OpenCode, Antigravity, T3 Code and other agents. Choose what an agent can do in **Studio → Agents & MCP**, then copy the configuration. It starts with read-only access.

## Google Colab

Train on a Google Colab CPU or T4 GPU and receive the weights in **Activity**. In **Settings → Connections**, choose **Connect** next to Google Colab, sign in with Google and paste the one-time code into Cota. Then select **Train YOLO → On Google Colab**. The [notebook](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb) works without connecting an account.

Colab training sends approved images, boxes and settings to Google. Cota asks before every direct run. The [Colab guide](docs/TRAINING.md#google-colab) covers limits, charges and interrupted sessions.

## Use Cota from other devices

- **On your network.** Pair a phone, tablet or computer with a one-time code over [HTTPS](docs/SETUP.md#private-network).
- **From anywhere.** [Cota Web](https://entrena.cometapp.org) links a Cometa account to your computer over Tailscale. You work on the same projects, and they stay on your computer. [Cota Web guide](cloud/README.md)

By default Cota listens only on the computer it runs on, without a password. Keep its port off the public internet.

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

## Documentation

| Guide | Contents |
| --- | --- |
| [Installation and storage](docs/SETUP.md) | Updates, backups, NVIDIA GPUs, private networks and troubleshooting |
| [Datasets and review](docs/DATASETS.md) | Keyboard shortcuts, file formats, splits and image sources |
| [Model connections](docs/PROVIDERS.md) | Provider accounts, model comparison and the HTTP detector contract |
| [Studio](docs/STUDIO.md) | Dataset checks, video, masks, orthophotos, experiments and model delivery |
| [Training and evaluation](docs/TRAINING.md) | Local runs, Colab, metrics and inference with the best weights |
| [MCP tools](docs/MCP.md) | Agent setup, permissions and examples for all 66 tools |
| [Cota Web](cloud/README.md) | Linking a computer, remote access, connected apps and deployment |
| [Design notes](RESEARCH.md) | Engineering decisions and a protocol for comparing labelers |

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [AGPL-3.0-only](LICENSE)

Cota does not bundle model weights or provider credentials. Check the terms for your images, models and connected services separately.
