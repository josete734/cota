# Changelog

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
