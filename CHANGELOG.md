# Changelog

## [1.1.0](https://github.com/josete734/cota/compare/v1.0.0...v1.1.0) · One studio on every device

### Before you update

- Cota 1.0.0 cannot close itself. Restart the computer, then open the new launcher. It keeps your projects.
- If an agent uses Cota on this computer, copy its configuration again from **Studio → Agents & MCP**.
- If you use Cota Web, start the bridge from the new version. To keep managing AI accounts from the web, run `cloud/peer.py --enable-connections` once.

### New

- The local app and Cota Web are now the same studio. The separate browser edition is retired. Download its projects from **Connection settings** and restore them on your computer.
- Connect Claude Code, Codex, OpenCode, Antigravity, T3 Code and other agents with a ready-made command, on this computer or through Cota Web. Each app connected through the web needs your approval, which lasts 90 days and can be revoked from the computer.
- Manage AI accounts, Google Colab and **AI usage** from the local app too.
- Delete images from **Review queue** and projects from **Archived**. **Versions** brings back deleted images in a copy.
- Close Cota from **Settings → Quit Cota**. A newer launcher closes the previous version, and an older one never replaces a newer one.
- Import videos, dataset ZIPs and backups of up to 4 GiB. YOLO datasets keep their polygons, and a restored backup keeps every image byte for byte.
- See only the training devices this computer has.

### Improved

- One visual style across the studio, setup and sign-in pages, on desktop and phones.
- Dialogs, menus and editor shortcuts work with the keyboard and with screen readers.
- MCP tools check their arguments against the published schema and explain what to fix. **Version** is now the only name for a saved state.

### Fixed

- The editor no longer loses edits after choosing to keep them, reopens approved images only when asked and reloads an image after a save conflict.
- A failed import or restore no longer leaves a partial project behind.
- A queued job stops as soon as you cancel it.
- Access from other devices on your network starts on Windows.
- File names with special spaces, such as macOS screenshots, import correctly.

## [1.0.0](https://github.com/josete734/cota/compare/v0.9.7...v1.0.0) · Guided projects and desktop launchers

- Launch Cota from Finder, Windows Explorer or a Linux file manager. First launch installs the core runtime. Unsigned binaries may require OS approval.
- Choose from six project paths and follow the project guide from import to evaluation.
- Manage AI accounts locally or remotely and discover model IDs from five providers. Review image support and access limits before running jobs.

## [0.9.7](https://github.com/josete734/cota/compare/v0.9.1...v0.9.7) · Google Colab accounts

- Connect the official CLI from Settings, verify access before direct training and confirm before signing out.
- Includes the optional private bridge, YOLO26x T4 training, live validation metrics and checkpoint recovery.

## [0.9.1](https://github.com/josete734/cota/compare/v0.9.0...v0.9.1) · Agent setup and model resources

- Open **Studio → Agents & MCP** on the host. Explore all 66 tools, choose permissions and generate a configuration for T3 Code or OpenCode with the current installation paths. Existing clients keep their settings.
- Compare CPU time per image and the memory used by loaded model parameters and buffers alongside validation metrics and latency. Measurements are available on new arena jobs.
- These additions run on the self-hosted service. The isolated browser edition keeps its own tools and account storage.

## [0.9.0](https://github.com/josete734/cota/compare/v0.8.0...v0.9.0) · Model arena and mapped datasets

- Compare up to four local detectors on one frozen validation set. Inspect errors side by side and find similar training images for the next round.
- Preview a tile grid, read north-up WGS84 GeoTIFFs and export approved annotations as GeoJSON. Geographic exports, backups and manifests can include precise locations.
- Skip similar video samples using a configurable change threshold.
- Use 66 MCP tools, including per-batch quotes, remote request limits, group progress, private operation history and interactive results in compatible clients.
- When using an explicit MCP scope allowlist, add `remote` to permit hosted labeling or Colab. See the [agent guide](https://github.com/josete734/cota/blob/v0.9.0/docs/MCP.md) for the new settings. Back up your data directory before upgrading.

## [0.8.0](https://github.com/josete734/cota/compare/v0.7.1...v0.8.0) · Studio and visual agents

- Explore a new workspace with local Geist fonts, an interactive terrain illustration and project review indicators.
- Preview validation coverage, review similar images, save checkpoints and restore changes as a new project.
- Sample video, track saved boxes, label by example with YOLOE and trace objects with GrabCut or SAM. Export polygons, quadrilaterals and single-class image folders.
- Run a local training plan or a matrix of recipes, inspect prediction errors, benchmark CPU latency and export models.
- Connect agents through 57 MCP tools and three workflow prompts. Pixel access, import and training permissions can be restricted independently.
- Install optional dependencies for CLIP and conversion as described in the [Studio guide](https://github.com/josete734/cota/blob/v0.8.0/docs/STUDIO.md). Keep your existing data directory and back it up before upgrading.

## [0.7.1](https://github.com/josete734/cota/compare/v0.7.0...v0.7.1) · Commons search

- When Openverse is unavailable or rate-limited, Cota finds CC0 files directly on Wikimedia Commons by matching the start of filenames. The studio tells you when it uses this search and keeps the same mode as you turn pages.
- The local service and MCP still verify the license and file revision before importing.
- The image filter reset button now reads **Show all images** in English.

## [0.7.0](https://github.com/josete734/cota/compare/v0.6.0...v0.7.0) · English studio and agent tools

- The studio, local network pairing screens, API messages, notebook and guides now use English. Existing annotations, project names and labels keep their original text.
- A searchable sidebar and workspace progress panel make it easier to find projects and see what still needs review.
- Configure provider accounts on the host with a per-account model allowlist. The browser remembers selections without storing API keys.
- Connect T3 Code, OpenCode or another MCP client over stdio. Seven inspection tools work in read-only mode. Six more tools require confirmation, including exports. Reviews check the image version to protect concurrent edits.
- The release ZIP includes the static frontend, Python service, source, tests and documentation. Verify it against `SHA256SUMS`.

## [0.6.0](https://github.com/josete734/cota/releases/tag/v0.6.0) · Self-hosting

- The Python service hosts both the interface and the API. Projects, images, jobs and models use local storage.
- Removed the hosted distribution and its sign-in requirement. Private network access remains optional.
- Kept Google Colab available as an external training option.

## 0.5.0 · Review and dataset tools

Included in the 0.6.0 distribution.

- Added command search, keyboard help, image filters and precise box controls.
- Added confidence and agreement filters, batch review and duplicate suppression.
- Added class search, scarcity checks and a split preview that keeps groups together.
- Introduced training presets and side-by-side validation and test comparisons.
- Added portable project backups with checks for image content, classes, geometry, duplicates and split consistency.

## [0.4.1](https://github.com/josete734/cota/releases/tag/v0.4.1) · Private networks

- Added optional HTTPS pairing with expiring codes and revocable sessions.
- Fixed direct Colab upload and download paths. Verified CPU training, results retrieval and session shutdown.

## [0.4.0](https://github.com/josete734/cota/releases/tag/v0.4.0) · More model choices

- Added NaN and QDivZero vision presets, custom IDs and prediction layers.
- Introduced experimental direct Google Colab training alongside the notebook workflow.

## [0.3.0](https://github.com/josete734/cota/releases/tag/v0.3.0) · Project management

- Added favorites, archival, project search, appearance settings and training defaults.
- Introduced notebook training, result imports and a browser-storage edition later retired in 0.6.0.

## [0.2.0](https://github.com/josete734/cota/releases/tag/v0.2.0) · Datasets and evaluation

- Added a source-checked image library, a generated sample and dataset quality checks.
- Added YOLO and COCO import, four export formats, training curves and optional test evaluation.

## 0.1.0 · First local release

Introduced the box editor, background queue, vision connectors and local YOLO training.
