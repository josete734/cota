# Connect an agent to Cota

Cota includes a [Model Context Protocol](https://modelcontextprotocol.io/) server with 66 tools. An agent can audit a dataset, find label errors, prepare a split or run a training plan on the same projects you see in the browser. Reading is open. Anything that changes data, runs a model, writes a file or shows image pixels needs your permission.

[On this computer](#connect-on-this-computer) · [Through Cota Web](#remote-mcp-through-cota-web) · [Permissions](#permissions) · [Tools](#tools) · [Files](#files-on-the-computer) · [Examples](#examples)

## Connect on this computer

1. Start [Cota](../README.md#quick-start), open a project and choose **Studio → Agents & MCP**.
2. Choose what the agent can do. The first connection is read-only.
3. Select **Claude Code**, **Codex**, **OpenCode**, **Antigravity**, **T3 Code** or **Other** and copy the result. It already contains the paths of your installation.
4. Run the command in a terminal. In T3 Code, ask an agent to add the server with `t3_mcp_server_update`. For another client, merge the JSON into its MCP configuration.
5. Ask the agent to call `cota_status`.

The page prepares a new connection. It cannot read or change one that a client already has. To change permissions later, copy a new command and replace the `cota` entry in the client. After an update with the launcher, do the same, because each version has its own folder. Browsers paired over your network can search the tools but not see the paths of the computer.

The client starts the server with Cota’s own Python and talks to it over standard input and output. It opens no port and needs no other package. These variables configure it.

| Variable | Effect |
| --- | --- |
| `PYTHONPATH` | The installation folder. |
| `COTA_URL` | Address of the running Cota. Defaults to `http://127.0.0.1:4918`. |
| `COTA_MCP_READ_ONLY` | `1` hides every tool that needs confirmation. |
| `COTA_MCP_PERMISSIONS` | Comma-separated [permissions](#permissions). Without it, every tool is available. |
| `COTA_MCP_MAX_REMOTE_CALLS`, `COTA_MCP_REMOTE_CENTS`, `COTA_MCP_MAX_COST_CENTS` | [Limits for remote models](#limits-for-remote-models). |
| `COTA_MCP_IMPORT_DIR`, `COTA_MCP_EXPORT_DIR`, `COTA_MCP_LOG` | [Files on the computer](#files-on-the-computer). |

### Check the connection

Run this in the installation folder on macOS or Linux. Expect an initialization reply, the 32 read-only tools and the totals of your workspace. The server reads one JSON-RPC message per line and speaks protocol version `2025-11-25`.

```sh
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"cota_status","arguments":{}}}' \
  | COTA_MCP_READ_ONLY=1 .venv/bin/python -m cota.mcp_server
```

## Remote MCP through Cota Web

The same 66 tools are available from any device at `https://entrena.cometapp.org/mcp`. The computer needs a [Cota Web relay](../cloud/README.md#operate-a-relay), which the operator of the site sets up, and has to allow it.

| Client | Add the connection |
| --- | --- |
| Claude Code | `claude mcp add cota --scope user --transport http https://entrena.cometapp.org/mcp` |
| Codex | `codex mcp add cota --url https://entrena.cometapp.org/mcp` |
| OpenCode | `opencode mcp add cota --global --url https://entrena.cometapp.org/mcp` |
| Antigravity | `agy mcp add cota https://entrena.cometapp.org/mcp` |
| T3 Code | Add a server named `cota` with that address as `url`. |

The client opens a page where you sign in with the linked Cometa account and approve access. If it does not open, start the sign-in from the client, for example with `claude mcp login cota`, `codex mcp login cota` or `opencode mcp auth cota`. In Gemini Apps:

1. Open [gemini.google.com](https://gemini.google.com) on a computer and go to **Settings → Connected Apps → Add a custom app**.
2. Enter the address and choose **Next**. Leave the OAuth fields empty.
3. Sign in and choose **Allow** on the Cota page.
4. In a chat, type `@` and select Cota.

An approved app gets every tool, and calls that change something still need `confirm: true`. The computer, Cota, the bridge and the tunnel connector must be running. An approval ends after 90 days. To end all of them now, run `.venv/bin/python cloud/peer.py --disable-remote` on the computer or [unlink the account](../cloud/README.md#permissions).

## Permissions

| Permission | In the configurator | Allows |
| --- | --- | --- |
| `read` | Always on | Project data, annotations, metrics, checks, plans, catalog searches and import previews. 32 tools. |
| `pixels` | Share pixels | Send images to the agent. 3 tools. |
| `review` | Edit labels | Create projects, save boxes, approve, split and save versions. 6 tools. |
| `import` | Import files | Add images from the import folder or a catalog. 5 tools. |
| `jobs` | Run models | Auto-label, segment, search, benchmark and compare models. 13 tools. |
| `train` | Train | Start training. 3 tools. |
| `export` | Export files | Write datasets, backups, models and GeoJSON to the export folder. 4 tools. |
| `remote` | Remote providers & Colab | Adds remote models to `jobs` and Colab to `train`. |

Permissions apply when tools are listed and when they run. Read-only mode wins over the list. Local YOLO never needs `remote`, although weights may download on first use. Catalog searches send the search term to the catalog.

Every tool outside `read` requires `confirm: true`. The client sends that value, so set it to ask you before each call that spends money, changes data or shares images. Colab also requires `consent: true`. Pixels leave the computer through the connected agent. Allow them only for clients you trust. Never send a provider key in a tool call. Keys belong in **Settings → Connections**.

### Limits for remote models

Before a batch, call `cota_estimate_cost` with the project, scope and models. One remote model on three images counts as three requests. These variables limit each labeling request.

| Variable | Effect |
| --- | --- |
| `COTA_MCP_MAX_REMOTE_CALLS` | Maximum requests across all remote models. Zero allows only local models. |
| `COTA_MCP_REMOTE_CENTS` | Estimated cost of one image on one remote model, in whole cents. Use the rate of the most expensive provider. |
| `COTA_MCP_MAX_COST_CENTS` | Maximum estimated cost. Without a rate, Cota blocks remote labeling. |

An agent can lower these limits with `maxRemoteCalls` and `maxCostCents`, never raise them. Cota checks the final selection before queuing a job. Estimates exclude Colab and can differ from the provider’s charges. For a ceiling across requests and clients, set one with the provider.

## Tools

| Tool | Permission | What it does |
| --- | --- | --- |
| `cota_status` | `read` | Check the service, configured models and overall review progress. |
| `cota_projects` | `read` | List projects with their classes, image counts, approvals and box counts. |
| `cota_images` | `read` | List images by project with filtering and pagination. |
| `cota_detail` | `read` | Read one image's version, boxes and suggestions. |
| `cota_summary` | `read` | Inspect dataset quality, class coverage and splits. Each group lists up to 200 image IDs next to its total. |
| `cota_jobs` | `read` | List prediction and training jobs for a project. |
| `cota_create_project` | `review` | Create a project with classes and aliases. Requires confirm:true. |
| `cota_review` | `review` | Save a draft or approve the full box list using the version from cota_detail. A new split also applies to the other images in the same capture group and raises their versions. Requires confirm:true. |
| `cota_auto_label` | `jobs` | Request suggestions from configured models. Requires confirm:true. Never send keys. |
| `cota_train` | `train` | Start YOLO training. Requires confirm:true and, for Colab, consent:true. |
| `cota_export` | `export` | Save an approved dataset or project backup to a local ZIP. Requires confirm:true. |
| `cota_library_search` | `read` | Search Commons or The Met for CC0 images. Pass the returned mode on subsequent pages. |
| `cota_library_import` | `import` | Recheck the source and import one image. Requires its exact revision and confirm:true. |
| `cota_audit_dataset` | `read` | All class counts by image, missing classes, split conflicts and readiness. |
| `cota_suggest_split` | `read` | Preview conservative training and validation group swaps. Test stays fixed. |
| `cota_apply_split` | `review` | Apply a suggested split using its revision and the same limit. Saves a version first. Requires confirm:true. |
| `cota_preview_review` | `read` | Validate up to 200 versioned edits before committing. Omit boxes to keep them. |
| `cota_batch_review` | `review` | Save all edits together, after saving a version. Supplying boxes replaces all boxes. Defaults to draft. Requires confirm:true. |
| `cota_view_image` | `pixels` | Return a JPEG to the agent. Green saved boxes, orange predictions. Check permission to share pixels. Requires confirm:true. |
| `cota_contact_sheet` | `pixels` | Return a visual grid of up to 16 selected images to the agent. Check permission to share pixels. Requires confirm:true. |
| `cota_active_learning` | `read` | Prioritize pending images by uncertainty, disagreement and visual diversity. Excludes test. |
| `cota_find_duplicates` | `read` | Flag potential near duplicates, prioritizing leakage between splits. |
| `cota_find_similar` | `read` | Rank images by visual similarity to an image in this project. |
| `cota_consensus` | `read` | Fuse overlapping boxes from distinct sources using class precision on other training images. |
| `cota_evaluate_model` | `read` | Per-class precision, recall and mistakes on reviewed images with predictions at IoU 0.5. |
| `cota_versions` | `read` | List the 100 most recent saved versions of a project. |
| `cota_create_version` | `review` | Save annotations, splits and classes as a version. Requires confirm:true. |
| `cota_diff_versions` | `read` | Compare a version to the current dataset or another version. |
| `cota_restore_version` | `review` | Restore a version into a new project without overwriting the original. Requires confirm:true. |
| `cota_run_metrics` | `read` | Read a training run, validation, optional test metrics and curves. |
| `cota_compare_runs` | `read` | Compare validation results for two to eight runs. Returns a winner only for the same dataset. |
| `cota_job_status` | `read` | Retrieve durable job progress, state and error count by ID. |
| `cota_cancel_job` | `jobs` | Request cancellation of an active job. Requires confirm:true. |
| `cota_predict` | `jobs` | Run local YOLO on selected image IDs. Optional tile is a window size in pixels. Requires confirm:true. |
| `cota_train_matrix` | `train` | Train up to four local recipes on one frozen dataset. Requires confirm:true. |
| `cota_plan_pipeline` | `read` | Create a local training plan from a short objective and current dataset. Does not run it. |
| `cota_import_preview` | `read` | Inspect a relative folder or ZIP under COTA_MCP_IMPORT_DIR. Returns a file revision. |
| `cota_import_folder` | `import` | Import JPEG, PNG or WebP files from the exact preview. Relative paths under COTA_MCP_IMPORT_DIR. Requires confirm:true. |
| `cota_import_zip` | `import` | Import the previewed YOLO or COCO ZIP under COTA_MCP_IMPORT_DIR. Requires confirm:true. |
| `cota_import_video` | `import` | Sample video as a single capture group. Preview the source first. Interval is in seconds. Requires confirm:true. |
| `cota_segment` | `jobs` | Trace a box using GrabCut, SAM 2.1 or your own SAM 3 weights. Returns polygon vertices relative to the box. Does not save. Requires confirm:true. |
| `cota_label_by_example` | `jobs` | Use saved reference boxes as YOLOE prompts for selected images. Produces suggestions only. Requires confirm:true. |
| `cota_propagate_labels` | `jobs` | Track boxes from a reference frame across ordered IDs in the same capture group. Produces suggestions only. Requires confirm:true. |
| `cota_execute_pipeline` | `train` | Save a version and train the exact plan on approved images only. Reuse its goal and limit. Requires confirm:true. |
| `cota_export_model` | `export` | Queue offline conversion of trusted weights saved in Cota. Check the result with cota_deployment_status. Requires confirm:true. |
| `cota_deployment_status` | `read` | Check a model package or CPU benchmark and retrieve its manifest. |
| `cota_download_model` | `export` | Save a completed model package in COTA_MCP_EXPORT_DIR. Requires confirm:true. |
| `cota_benchmark` | `jobs` | Warm up a model and measure median and p95 CPU latency in milliseconds on selected images. Requires confirm:true. |
| `cota_semantic_search` | `jobs` | Rank project images by a text query with local CLIP. First use downloads verified weights and builds a local index. Requires confirm:true. |
| `cota_cluster_images` | `read` | Group images around visually distinct representatives using local color and structure. |
| `cota_find_label_errors` | `read` | Inspect small objects, duplicate boxes and class conflicts on approved images. |
| `cota_repair_preview` | `read` | Propose draft edits that remove exact duplicate boxes only. Inspect them before using cota_batch_review. |
| `cota_resume_job` | `jobs` | Retry unfinished images in an interrupted local YOLO job. Returns a new job ID. Requires confirm:true. |
| `cota_start_inference` | `jobs` | Load one local detector on the current service, replacing the previous live model. Requires confirm:true. |
| `cota_inference_status` | `read` | Check whether a warm model is available for this project. |
| `cota_infer` | `jobs` | Return live detections on one project image without saving a prediction layer. Requires confirm:true. |
| `cota_stop_inference` | `jobs` | Unload this project's live detector. Requires confirm:true. |
| `cota_import_raster` | `import` | Tile a north-up WGS84 GeoTIFF or an ortho image with verified [west,south,east,north] bounds. Retains location metadata. Requires confirm:true. |
| `cota_export_geojson` | `export` | Save approved boxes with map coordinates in a local GeoJSON file. Includes precise geographic locations. Requires confirm:true. |
| `cota_run_arena` | `jobs` | Benchmark 2–4 detectors on identical approved validation images. First model is the baseline. Gain is absolute F1, maxP95 in ms. Requires confirm:true. |
| `cota_arena_report` | `read` | Read frozen validation scores, errors and latency for a completed arena job. |
| `cota_inspect_failures` | `pixels` | Return a JPEG of the frozen reference and each candidate side by side. Ask before sharing pixels. Requires confirm:true. |
| `cota_improvement_plan` | `read` | Rank weak classes and pending training examples resembling validation errors. Does not change splits or labels. |
| `cota_estimate_cost` | `read` | Count potential API requests before labeling. Costs use the rate set in the connector, in cents per image and remote model. No provider is contacted. |
| `cota_operation_history` | `read` | Read this project's recent MCP action requests and outcomes, excluding keys, filenames and user content. |
| `cota_get_progress` | `read` | Read the status of up to 32 jobs as a group. Includes completed and failed tasks. |

`cota_contact_sheet`, `cota_view_image`, `cota_inspect_failures`, `cota_arena_report` and `cota_run_metrics` also return an interactive view in clients that support [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview). It opens images from a contact sheet, steps through epochs and can approve saved boxes after a second click. It never approves suggestions and loads nothing from the internet. Other clients receive the same data and images.

The server also offers three prompts, `review-dataset`, `prepare-training` and `inspect-predictions`. Each takes a project ID.

## Files on the computer

The MCP server keeps its files in Cota’s support folder. It is `~/Library/Application Support/Cota` on macOS and `.cota-studio` in your user folder on Windows and Linux. Cota 1.0 used the macOS path everywhere, so an existing folder there stays in use.

| File or folder | Contents | Override |
| --- | --- | --- |
| `imports` | Photos, videos and ZIP files agents may import. | `COTA_MCP_IMPORT_DIR` |
| `exports` | Files created by export tools. | `COTA_MCP_EXPORT_DIR` |
| `agent-activity.jsonl` | Log of the calls that need confirmation. | `COTA_MCP_LOG` |
| `providers.json` | Saved AI accounts, managed in **Settings → Connections**. | — |

**Imports.** Put the files in the import folder and pass relative paths. `cota_import_preview` returns a revision. If the files change afterwards, preview them again. A folder can hold up to 2,000 images of 32 MiB each and 4 GiB in total. A ZIP or video can reach 4 GiB and an orthophoto 160 MiB. Folder imports list the files that failed. Keep the originals until you check the counts.

**Exports.** Each call creates a new file of up to 600 MiB and returns its path. Download larger datasets and backups from the browser. Files may contain your images, annotations and precise locations.

**Log.** Each entry has the time, the tool, whether Cota accepted the call, the project and image IDs and the number of remote requests. It never contains keys, filenames or labels. Only you can read the file. `cota_operation_history` returns the entries of one project. Accepted means that Cota took the request. Use `cota_get_progress` to see whether the job finished.

## Suggested workflow

1. Call `cota_audit_dataset`, `cota_find_duplicates` and `cota_active_learning`. Ask before requesting pixels.
2. Check changes with `cota_preview_review`, using the exact image versions. After approval, save them with `cota_batch_review`.
3. Create a plan with `cota_plan_pipeline` and a goal such as `Quick drone test`. After approval, pass the same project, goal and limit with the returned revision to `cota_execute_pipeline`. Follow it with `cota_job_status`.
4. Read `cota_run_metrics` and `cota_evaluate_model`. To deliver the weights, call `cota_export_model`, check `cota_deployment_status` and save the package with `cota_download_model`.
5. `cota_start_inference` keeps one detector loaded for quick checks. Free the memory with `cota_stop_inference`.

## Examples

Use the IDs of your own workspace. Coordinates go from 0 to 1. Boxes use the top-left corner, width and height. Polygons and keypoints are relative to their box.

**List pending validation images** with `cota_images`. A page has 50 images by default and up to 200.

```json
{"project":3,"status":"pending","split":"val","limit":25,"offset":0}
```

**Label one image** with `cota_auto_label`. It accepts up to six models and the scopes `current`, `selection`, `pending` and `all`. A remote model uses its [saved account](PROVIDERS.md#saved-accounts).

```json
{"project":3,"id":27,"scope":"current","configs":[{"kind":"yolo","model":"yolo26n.pt","confidence":0.25}],"confirm":true}
```

**Save a draft** with `cota_review`. Read `cota_detail` first, use the version it returned and include every box you want to keep. If someone changed the image in the meantime, read it again. A new split also moves the rest of its capture group.

```json
{"id":27,"version":2,"boxes":[{"label":"Vehicle","x":0.2,"y":0.1,"w":0.3,"h":0.4}],"reviewed":false,"split":"val","confirm":true}
```

**Run a short local training** with `cota_train`.

```json
{"project":3,"model":"yolo26n.pt","epochs":1,"size":128,"device":"cpu","options":{"batch":2},"confirm":true}
```

**Back up the project** with `cota_export`.

```json
{"project":3,"backup":true,"confirm":true}
```

[Home](../README.md) · [Installation and storage](SETUP.md) · [Cota Web](../cloud/README.md) · [Security](../SECURITY.md)
