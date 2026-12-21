# Control Cota from an AI agent

The local [Model Context Protocol](https://modelcontextprotocol.io/) server connects an agent to the same projects you see in the browser. It uses standard input and output and needs no separate database, port or MCP dependency.

## Connect a client

Start [Cota](../README.md#quick-start) first. In a separate terminal, change into the installation directory and run `pwd` to find its absolute path. Replace `/opt/cota` below with that path. The Python environment must have Cota’s requirements installed.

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

Look for `cota` with status `connected`. OpenCode 2.6.4 stores the entry under `mcp.servers.cota`. Set `COTA_MCP_READ_ONLY` to `0` in the server environment and reconnect when you want to enable all 13 tools.

## Check the connection

From the installation directory, run the following in a terminal. Expect an initialization reply, seven available tools in read-only mode and the live workspace counts. The server uses newline-delimited JSON-RPC and declares protocol version `2025-11-25`.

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
| `cota_auto_label` | Submit up to six model configurations for `current`, `pending` or `all`. |
| `cota_train` | Start up to 200 epochs on CPU, MPS, CUDA device 0, Colab CPU or Colab T4. |
| `cota_export` | Write an approved dataset or project backup to a private ZIP on the host. |
| `cota_library_import` | Import a reviewed source using its exact provider, ID and revision. |

Read-only mode hides and rejects the six actions in the second table. The default is full mode. The confirmation flag is an argument supplied by the client. Configure human approval in the client before enabling actions that spend money, change data or transfer images. Colab also requires `consent: true`.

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
