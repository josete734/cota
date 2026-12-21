# Control Cota from an AI agent

The local [Model Context Protocol](https://modelcontextprotocol.io/) server connects an agent to the same projects you see in the browser. It uses standard input and output and needs no separate database, port or MCP dependency.

## Connect a client

Start [Cota](../README.md#quick-start) first. In a separate terminal, change into the installation directory and run `pwd` to find its absolute path. Replace `/opt/cota` below with that path. The Python environment must have Cota’s requirements installed.

On the host, open a project and select **Studio → Agents & MCP**. The configurator starts with read-only access. Select additional permissions to preview the available tools, then copy the client configuration. The directory describes the installed server. It cannot inspect a client's live settings. Changing this preview has no effect on existing clients. Paired browsers can search the directory without seeing the host’s filesystem paths.

### T3 Code

Register a local stdio server named `cota` with the following fields. In T3 Code an agent can register it with `t3_mcp_server_update`.

| Field | Value |
| --- | --- |
| Command | `/opt/cota/.venv/bin/python` |
| Arguments | `["-m", "cota.mcp_server"]` |
| `PYTHONPATH` | `/opt/cota` |
| `COTA_URL` | `http://127.0.0.1:4918` |
| `COTA_MCP_READ_ONLY` | `1` for inspection or `0` to expose all tools |

### OpenCode

Run the following command from the installation directory. OpenCode writes the entry in the configuration format used by your client. If a separate tool generates your configuration, register the server in that source instead.

```sh
opencode mcp add cota --global \
  --env "PYTHONPATH=$PWD" \
  --env COTA_URL=http://127.0.0.1:4918 \
  --env COTA_MCP_READ_ONLY=1 \
  -- "$PWD/.venv/bin/python" -m cota.mcp_server
opencode mcp list
```

Look for `cota` with status `connected`. OpenCode 2.6.4 stores the entry under `mcp.servers.cota`. Set `COTA_MCP_READ_ONLY` to `0` in the server environment and reconnect when you want to enable all 66 tools.

## Remote MCP through Cota Web

When a Cota host is linked to [Cota Web](https://entrena.cometapp.org) with remote access enabled, the same 66 tools are available over Streamable HTTP at:

`https://entrena.cometapp.org/mcp`

The endpoint uses OAuth 2.1 with dynamic client registration and PKCE. Each request is authenticated, checked against the linked Cometa account and relayed to the host bridge; the Worker stores no projects.

To connect from Gemini Apps:

1. Open [gemini.google.com](https://gemini.google.com) on a computer and go to **Settings → Connected Apps → Add a custom app**.
2. Enter `https://entrena.cometapp.org/mcp` and choose **Next**. Leave the OAuth client fields empty: Gemini registers automatically.
3. Sign in with the linked Cometa account if prompted and choose **Allow** on the Cota consent page.
4. In a chat, type `@` and select the Cota app.

Remote calls use the same confirmation rules as the local server: tools that change data, spend provider credits, train or export require `confirm: true`. The linked computer, Cota, the bridge and the connector must stay online. Disabling remote access or unlinking the account on the host rejects subsequent requests; removing the app in Gemini stops new requests from that client. Access tokens last one hour and refresh tokens thirty days.

## Check the connection

From the installation directory, run the following in a terminal. Expect an initialization reply, 32 available tools in read-only mode and the live workspace counts. The server uses newline-delimited JSON-RPC and declares protocol version `2025-11-25`.

```sh
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"cota_status","arguments":{}}}' \
  | COTA_MCP_READ_ONLY=1 .venv/bin/python -m cota.mcp_server
```

Try asking the agent to list the projects, find the least represented training class and report which classes have no validation examples.

## Tool reference

| Available in read-only mode | Purpose |
| --- | --- |
| `cota_status` | Check account metadata, session and workspace totals. |
| `cota_projects` | List projects, classes, image counts and review progress. |
| `cota_images` | Filter a project by query, status and split. Pages default to 50 images and allow up to 200. |
| `cota_detail` | Read the image version, boxes, source information and predictions by image ID. |
| `cota_summary` | Check coverage, training readiness, splits and dataset quality. |
| `cota_jobs` | Inspect recent labeling and training jobs. |
| `cota_library_search` | Search a catalog with `project`, `provider`, `term` and optional `page`. If the response includes `mode: "prefix"`, pass it on subsequent pages. The search term leaves the host. |

| Requires `confirm: true` | Purpose |
| --- | --- |
| `cota_create_project` | Provide a name and a list of classes, including any aliases. |
| `cota_review` | Save the complete box list with `id`, `version`, `reviewed` and `split`. |
| `cota_auto_label` | Submit up to six model configurations for `current`, `selection`, `pending` or `all`. |
| `cota_train` | Start up to 200 epochs on CPU, MPS, CUDA device 0, Colab CPU or Colab T4. |
| `cota_export` | Write an approved dataset or project backup to a private ZIP on the host. |
| `cota_library_import` | Import a reviewed source using its exact provider, ID and revision. |

Read-only mode hides and rejects all 34 operations requiring confirmation, including requests to return image pixels. The default is full mode. The confirmation flag is an argument supplied by the client. Configure human approval in the client before enabling actions that spend money, change data or transfer images. Colab also requires `consent: true`.

## Studio tools

Use `COTA_MCP_PERMISSIONS` to allow a comma-separated subset of `read,pixels,import,review,jobs,train,export,remote`. Both discovery and execution enforce the list. Read-only mode takes precedence. The read scope includes catalog searches and file previews. For a strict offline setup avoid external catalogs and download model files ahead of time. The three prompts are `review-dataset`, `prepare-training` and `inspect-predictions`. Each takes a project ID.

Set `COTA_MCP_IMPORT_DIR` to a dedicated inbox. The default is `~/Library/Application Support/Cota/imports`. Use relative paths. Import previews hash the contents. Changes invalidate the preview. Limits are 2,000 files, 32 MiB per photo, 160 MiB per ZIP or clip, and 2 GiB per folder. Folder imports report individual failures. Keep originals until you verify the counts.

Pixels can leave your computer through the connected agent. Grant the pixels scope only to clients you trust. Polygons and keypoints are arrays of normalized coordinate pairs relative to each bounding box. Model confidence and agreement inform draft suggestions. Keep a human review step before approval.

| Tool | Scope | Operation |
| --- | --- | --- |
| `cota_audit_dataset` | `read` | All class counts by image, missing classes, split conflicts and readiness. |
| `cota_suggest_split` | `read` | Preview conservative training and validation group swaps. Test stays fixed. |
| `cota_apply_split` | `review` | Apply a suggested split using its revision and the same limit. Saves a checkpoint. Requires confirm:true. |
| `cota_preview_review` | `read` | Validate up to 200 versioned edits before committing. Omit boxes to keep them. |
| `cota_batch_review` | `review` | Atomically save edits and a checkpoint. Supplying boxes replaces all boxes. Defaults to draft. Requires confirm:true. |
| `cota_view_image` | `pixels` | Return a JPEG to the agent. Green saved boxes, orange predictions. Check permission to share pixels. Requires confirm:true. |
| `cota_contact_sheet` | `pixels` | Return a visual grid of up to 16 selected images to the agent. Check permission to share pixels. Requires confirm:true. |
| `cota_active_learning` | `read` | Prioritize pending images by uncertainty, disagreement and visual diversity. Excludes test. |
| `cota_find_duplicates` | `read` | Flag potential near duplicates, prioritizing leakage between splits. |
| `cota_find_similar` | `read` | Rank images by visual similarity to an image in this project. |
| `cota_consensus` | `read` | Fuse overlapping boxes from distinct sources using class precision on other training images. |
| `cota_evaluate_model` | `read` | Per-class precision, recall and mistakes on reviewed images with predictions at IoU 0.5. |
| `cota_versions` | `read` | List recent annotation checkpoints. |
| `cota_create_version` | `review` | Freeze annotations, splits and classes in a local checkpoint. Requires confirm:true. |
| `cota_diff_versions` | `read` | Compare a checkpoint to the current dataset or another checkpoint. |
| `cota_restore_version` | `review` | Restore a checkpoint into a new project without overwriting the original. Requires confirm:true. |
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
| `cota_segment` | `jobs` | Trace a box using GrabCut, SAM 2.1 or host-supplied SAM 3. Returns polygon vertices relative to the box. Does not save. Requires confirm:true. |
| `cota_label_by_example` | `jobs` | Use saved reference boxes as YOLOE prompts for selected images. Produces suggestions only. Requires confirm:true. |
| `cota_propagate_labels` | `jobs` | Track boxes from a reference frame across ordered IDs in the same capture group. Produces suggestions only. Requires confirm:true. |
| `cota_execute_pipeline` | `train` | Checkpoint the exact plan and train on approved images only. Reuse its goal and limit. Requires confirm:true. |
| `cota_export_model` | `export` | Queue offline conversion of trusted host weights. Use deployment_status to check the result. Requires confirm:true. |
| `cota_deployment_status` | `read` | Check a model package or CPU benchmark and retrieve its manifest. |
| `cota_download_model` | `export` | Save a completed model package in COTA_MCP_EXPORT_DIR. Requires confirm:true. |
| `cota_benchmark` | `jobs` | Warm up a model and measure median and p95 CPU latency in milliseconds on selected images. Requires confirm:true. |
| `cota_semantic_search` | `jobs` | Rank project images by a text query with local CLIP. First use downloads verified weights and builds a local index. Requires confirm:true. |
| `cota_cluster_images` | `read` | Group images around visually distinct representatives using local color and structure. |
| `cota_find_label_errors` | `read` | Inspect small objects, duplicate boxes and class conflicts on approved images. |
| `cota_repair_preview` | `read` | Propose draft edits that remove exact duplicate boxes only. Inspect before using batch_review. |
| `cota_resume_job` | `jobs` | Retry unfinished images in an interrupted local YOLO job. Returns a new job ID. Requires confirm:true. |
| `cota_start_inference` | `jobs` | Load one local detector on the current service, replacing the host's previous live model. Requires confirm:true. |
| `cota_inference_status` | `read` | Check whether a warm model is available for this project. |
| `cota_infer` | `jobs` | Return live detections on one project image without saving a prediction layer. Requires confirm:true. |
| `cota_stop_inference` | `jobs` | Unload this project's live detector. Requires confirm:true. |
| `cota_import_raster` | `import` | Tile a north-up WGS84 GeoTIFF or an ortho image with verified [west,south,east,north] bounds. Retains location metadata. Requires confirm:true. |
| `cota_export_geojson` | `export` | Save approved georeferenced objects in a local GeoJSON file. Includes precise geographic coordinates. Requires confirm:true. |
| `cota_run_arena` | `jobs` | Benchmark 2–4 detectors on identical approved validation images. First model is the baseline. Gain is absolute F1, maxP95 in ms. Requires confirm:true. |
| `cota_arena_report` | `read` | Read frozen validation scores, errors and latency for a completed arena job. |
| `cota_inspect_failures` | `pixels` | Return a JPEG of the frozen reference and each candidate side by side. Ask before sharing pixels. Requires confirm:true. |
| `cota_improvement_plan` | `read` | Rank weak classes and pending training examples resembling validation errors. Does not change splits or labels. |
| `cota_estimate_cost` | `read` | Count potential API requests before labeling. Costs use the host estimate in cents per image per remote model. No provider is contacted. |
| `cota_operation_history` | `read` | Read this project's recent MCP action requests and outcomes, excluding keys, filenames and user content. |
| `cota_get_progress` | `read` | Read the status of up to 32 jobs as a group. Includes completed and failed tasks. |

## Permissions, quotes and history

When using a scope allowlist, include `remote` alongside `jobs` to send images to non-YOLO providers or alongside `train` for Colab. Local YOLO, including the arena, does not require this scope. Model weights can still download on first use. Provider keys belong on the host.

Before starting a batch, call `cota_estimate_cost` with the same project, scope and configurations. For a selection, pass an array of image IDs as `id`. One remote model on three images counts as three planned requests. Set these optional server variables to limit each MCP labeling request.

| Host variable | Effect |
| --- | --- |
| `COTA_MCP_MAX_REMOTE_CALLS` | Maximum requests across all remote models. Zero permits local inference only. |
| `COTA_MCP_REMOTE_CENTS` | Estimated whole cents for one image on one remote model. Set a conservative value for the most expensive provider. |
| `COTA_MCP_MAX_COST_CENTS` | Maximum estimated total. If the rate is missing, remote labeling with a cost cap is blocked. |

The client can tighten the limits with `maxRemoteCalls` and `maxCostCents`. Cota checks the final selection before queuing any job. Estimates exclude Colab and may differ from actual provider charges. Limits apply to each MCP labeling request independently. For a hard spending ceiling across requests and clients, configure that at the provider.

Confirmed-action requests are logged on the MCP host in `~/Library/Application Support/Cota/agent-activity.jsonl`. Override the path with `COTA_MCP_LOG`. Keep the file private with mode 600. Entries contain the time, operation, acceptance, available numeric project and image IDs and optional planned call count. Project history omits operations without a project ID. Acceptance means the service accepted the request. Use `cota_get_progress` to check completion.

## Interactive results

Hosts supporting [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) can render the bundled `ui://cota/studio.html` resource. Open a contact sheet, choose an image and inspect its saved boxes. Approval requires the review scope, a second click and the original image revision. The widget never approves a prediction layer. The arena lets you inspect errors, and training charts include an epoch selector. The resource uses no remote scripts or assets. Clients without a renderer receive the same structured results and applicable JPEGs.

## Agent workflow

1. Call `cota_audit_dataset`, `cota_find_duplicates` and `cota_active_learning`. Ask before requesting pixels. A contact sheet supports 16 images.
2. Use `cota_preview_review` with exact image versions, inspect the changes, then use `cota_batch_review` with approval. Supplying boxes replaces the complete list.
3. Preview a plan with `{"project":3,"goal":"Quick drone test"}`. Pass the same goal, project, limit and the returned revision to `cota_execute_pipeline` after approval. Monitor `cota_job_status`.
4. Check `cota_run_metrics` and `cota_evaluate_model`. For export, call `cota_export_model`, inspect `cota_deployment_status` and download with `cota_download_model`. One warm detector is available per service. Use `cota_stop_inference` to free it.

## Example tool arguments

Use the IDs returned by your own workspace. These are tool arguments, independent of how your client names the connection.

**Inspect a queue** with `cota_images`.

```json
{"project":3,"status":"pending","split":"val","limit":25,"offset":0}
```

**Label one frame** with `cota_auto_label`. For a hosted model, use a matching [host account](PROVIDERS.md#host-accounts). Never send a key in a tool call.

```json
{"project":3,"id":27,"scope":"current","configs":[{"kind":"yolo","model":"yolo26n.pt","confidence":0.25}],"confirm":true}
```

**Save a draft** with `cota_review`. Read `cota_detail` first. Use the exact version you reviewed and include every box to keep. If a conflict occurs, reload the image and reconcile edits. Coordinates are normalized top-left x, y, width and height.

```json
{"id":27,"version":2,"boxes":[{"label":"Vehicle","x":0.2,"y":0.1,"w":0.3,"h":0.4}],"reviewed":false,"split":"val","confirm":true}
```

**Run a local training check** with `cota_train`.

```json
{"project":3,"model":"yolo26n.pt","epochs":1,"size":128,"device":"cpu","options":{"batch":2},"confirm":true}
```

**Back up the project** with `cota_export`.

```json
{"project":3,"backup":true,"confirm":true}
```

Exports default to `~/Library/Application Support/Cota/exports`. Set `COTA_MCP_EXPORT_DIR` to change this path. Each call creates a separate file. Treat returned paths and project contents as private. Read-only mode still allows access to project metadata and annotations.

[Home](../README.md) · [Setup](SETUP.md) · [Security](../SECURITY.md)
