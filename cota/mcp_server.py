"""MCP stdio server for a running Cota instance."""

import json
import os
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

from . import __version__, agent, mcp_extra
from .store import Invalid, require

PROTOCOL = "2025-11-25"
SUPPORTED = {"2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"}
BASE = os.environ.get("COTA_URL", "http://127.0.0.1:4918").rstrip("/")
READ_ONLY = os.environ.get("COTA_MCP_READ_ONLY", "0") == "1"
MAX_EXPORT = 600 * 1024**2
EXPORT_DIR = Path(
    os.environ.get(
        "COTA_MCP_EXPORT_DIR",
        str(Path.home() / "Library/Application Support/Cota/exports"),
    )
)


def api(path, body=None, *, raw=False):
    data = body if raw or isinstance(body,bytes) else (None if body is None else json.dumps(body).encode())
    headers = {"X-Cota": "1"}
    if not raw and body is not None and not isinstance(body,bytes):
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(f"{BASE}/api/{path}", data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=600 if path=="studio" else 120) as response:
            if not raw:
                return json.load(response)
            size = int(response.headers.get("Content-Length", 0))
            require(size <= MAX_EXPORT, "Export exceeds 600 MiB.")
            data = response.read(MAX_EXPORT + 1)
            require(len(data) <= MAX_EXPORT, "Export exceeds 600 MiB.")
            require(not size or len(data) == size, "Incomplete export.")
            return data
    except urllib.error.HTTPError as exc:
        try:
            message = json.loads(exc.read()).get("error", "Request rejected.")
        except (ValueError, AttributeError):
            message = "Request rejected."
        raise Invalid(message) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise Invalid(
            f"Cota is unavailable at {BASE}. Start the local service."
        ) from None


def confirm(arguments):
    require(not READ_ONLY, "This MCP server is read-only.")
    require(
        arguments.get("confirm") is True,
        "Set confirm:true to authorize this action.",
    )


def compact_images(arguments):
    project = int(arguments["project"])
    rows = api(f"list?project={project}")["images"]
    query = str(arguments.get("query", "")).lower()
    status = arguments.get("status", "all")
    split = arguments.get("split", "all")
    rows = [
        i
        for i in rows
        if (not query or query in f"{i['name']} {i['batch']}".lower())
        and (split == "all" or i["split"] == split)
        and (
            status == "all"
            or (status == "pending" and not i["reviewed"])
            or (status == "approved" and i["reviewed"])
        )
    ]
    offset = max(0, int(arguments.get("offset", 0)))
    limit = min(200, max(1, int(arguments.get("limit", 50))))
    return dict(
        project=project,
        total=len(rows),
        offset=offset,
        images=rows[offset : offset + limit],
    )


def export(arguments):
    project = int(arguments["project"])
    backup = arguments.get("backup") is True
    kind = arguments.get("format", "all")
    require(kind in ("all", "yolo", "coco", "voc", "csv","segment","obb","classify"), "Unsupported format.")
    data = api(
        f"backup?project={project}"
        if backup
        else f"export?project={project}&format={kind}",
        raw=True,
    )
    EXPORT_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    prefix = f"cota-{project}-{'backup' if backup else kind}-"
    target = tempfile.NamedTemporaryFile(dir=EXPORT_DIR, prefix=prefix, suffix=".zip", delete=False)
    try:
        with target:
            target.write(data)
    except OSError:
        Path(target.name).unlink(missing_ok=True)
        raise
    return dict(path=target.name, bytes=len(data), backup=backup, format=kind)


WRITE_TOOLS = {"create_project", "review", "auto_label", "train", "library_import", "export"}
TOOLS = [
    (
        "status",
        "Check the service, configured models and overall review progress.",
        {},
    ),
    ("projects", "List projects, classes, images, approvals and object counts.", {}),
    (
        "images",
        "List images by project with filtering and pagination.",
        dict(
            project={"type": "integer"},
            query={"type": "string"},
            status={"type": "string", "enum": ["all", "pending", "approved"]},
            split={"type": "string", "enum": ["all", "train", "val", "test"]},
            offset={"type": "integer"},
            limit={"type": "integer"},
        ),
    ),
    (
        "detail",
        "Read one image's version, boxes and suggestions.",
        {"id": {"type": "integer"}},
    ),
    (
        "summary",
        "Inspect dataset quality, class coverage and splits.",
        dict(project={"type": "integer"}, classLimit={"type": "integer"}),
    ),
    (
        "jobs",
        "List prediction and training jobs for a project.",
        dict(project={"type": "integer"}, limit={"type": "integer"}),
    ),
    (
        "create_project",
        "Create a project with classes and aliases. Requires confirm:true.",
        dict(
            name={"type": "string"},
            labels={"type": "array", "items": {"type": "string"}},
            confirm={"type": "boolean"},
        ),
    ),
    (
        "review",
        "Save a draft or approve the full box list using the version from cota_detail. Requires confirm:true.",
        dict(
            id={"type": "integer"},
            version={"type": "integer"},
            boxes={
                "type": "array",
                "description": "Complete replacement. Normalized x, y (top left), w, h and label per box. Optional ref is job.index.",
                "items": {"type": "object"},
            },
            reviewed={"type": "boolean"},
            split={"type": "string", "enum": ["train", "val", "test"]},
            confirm={"type": "boolean"},
        ),
    ),
    (
        "auto_label",
        "Request suggestions from configured models. Requires confirm:true. Never send keys.",
        dict(
            project={"type": "integer"},
            id={"oneOf":[mcp_extra.INTEGER,mcp_extra.IDS]},
            scope={"type": "string", "enum": ["current", "pending", "all","selection"]},
            **mcp_extra.BUDGET,
            configs={
                "type": "array",
                "description": "One to six objects with kind and model. YOLO accepts confidence. Use an integer id for current, an array for selection. Preview with cota_estimate_cost.",
                "items": {"type": "object"},
            },
            confirm={"type": "boolean"},
        ),
    ),
    (
        "train",
        "Start YOLO training. Requires confirm:true and, for Colab, consent:true.",
        dict(
            project={"type": "integer"},
            model={"type": "string"},
            epochs={"type": "integer"},
            size={"type": "integer"},
            device={
                "type": "string",
                "enum": ["cpu", "mps", "0", "colab-cpu", "colab-t4"],
            },
            options={"type": "object"},
            consent={"type": "boolean"},
            confirm={"type": "boolean"},
        ),
    ),
    (
        "export",
        "Save an approved dataset or project backup to a local ZIP. Requires confirm:true.",
        dict(
            project={"type": "integer"},
            format={"type": "string", "enum": ["all", "yolo", "coco", "voc", "csv","segment","obb","classify"]},
            backup={"type": "boolean"},
            confirm={"type": "boolean"},
        ),
    ),
    (
        "library_search",
        "Search Commons or The Met for CC0 images. Pass the returned mode on subsequent pages.",
        dict(
            project={"type": "integer"},
            provider={"type": "string", "enum": ["commons", "met"]},
            term={"type": "string"},
            page={"type": "integer"},
            mode={"type": "string", "enum": ["prefix"]},
        ),
    ),
    (
        "library_import",
        "Recheck the source and import one image. Requires its exact revision and confirm:true.",
        dict(
            project={"type": "integer"},
            provider={"type": "string", "enum": ["commons", "met"]},
            id={"type": "integer"},
            revision={"type": "string"},
            confirm={"type": "boolean"},
        ),
    ),
]


PERMISSIONS = {"create_project":"review", "review":"review", "auto_label":"jobs", "train":"train",
               "export":"export", "library_import":"import"}
for operation, (description, fields, _, permission) in mcp_extra.SPECS.items():
    TOOLS.append((operation,description,fields))
    PERMISSIONS[operation] = permission
    if permission != "read":
        WRITE_TOOLS.add(operation)


def enabled(name):
    if READ_ONLY and name in WRITE_TOOLS:
        return False
    allowed = os.environ.get("COTA_MCP_PERMISSIONS")
    return allowed is None or PERMISSIONS.get(name,"read") in {v.strip() for v in allowed.split(",")}


APP_URI = "ui://cota/studio.html"
APP_MIME = "text/html;profile=mcp-app"
APP_TOOLS = {"contact_sheet","view_image","inspect_failures","arena_report","run_metrics"}


def schemas():
    result = []
    for name, description, properties in TOOLS:
        if not enabled(name):
            continue
        required = (
            ["project"]
            if name in {"images", "summary", "jobs", "auto_label", "train", "export"}
            else []
        )
        if name in {"detail", "review"}:
            required = ["id"]
        if name == "create_project":
            required = ["name", "labels", "confirm"]
        if name in WRITE_TOOLS:
            required = sorted(set(required + ["confirm"]))
        if name == "library_search":
            required = ["project", "provider", "term"]
        if name == "library_import":
            required = ["project", "provider", "id", "revision", "confirm"]
        if name == "train":
            required = ["project", "model", "epochs", "size", "device", "confirm"]
        if name == "review":
            required = ["id", "version", "boxes", "reviewed", "split", "confirm"]
        if name == "auto_label":
            required = ["project", "configs", "scope", "confirm"]
        if name in mcp_extra.SPECS:
            required = mcp_extra.SPECS[name][2]
        result.append(
            dict(
                name=f"cota_{name}",
                **({"_meta":{"ui":{"resourceUri":APP_URI}}} if name in APP_TOOLS else {}),
                annotations=dict(readOnlyHint=name not in WRITE_TOOLS, destructiveHint=name in
                                 ("review","batch_review","apply_split","cancel_job")),
                description=description,
                inputSchema={
                    "type": "object",
                    "properties": properties,
                    "required": required,
                    "additionalProperties": False,
                },
            )
        )
    return result


def call(name, arguments):
    action = name.removeprefix("cota_")
    if action not in {tool[0] for tool in TOOLS} or not enabled(action):
        raise Invalid("Unknown tool or unavailable in read-only mode.")
    require(isinstance(arguments, dict), "Invalid arguments.")
    if action in WRITE_TOOLS:
        confirm(arguments)
    if action in ("auto_label","estimate_cost"):
        configs=arguments["configs"]
        require(isinstance(configs,list) and 1<=len(configs)<=6,"Choose 1 to 6 models.")
        require(all(isinstance(c,dict) and set(c)<={"kind","model","confidence","tile","url"} for c in configs),
                "MCP does not accept keys. Configure providers.json on the host.")
        if action=="auto_label" and any(c.get("kind")!="yolo" for c in configs):
            require(agent.remote_allowed(),"The remote scope is required for external labeling.")
    if action in mcp_extra.SPECS:
        _, fields, required, _ = mcp_extra.SPECS[action]
        require(set(arguments) <= fields.keys() and set(required) <= arguments.keys(), "Check required arguments.")
        if action=="operation_history":
            return agent.history(arguments)
        if action=="estimate_cost":
            return api("studio", {**arguments, "action":action,"budget":agent.limits(arguments)})
        if action=="export_geojson":
            project=int(arguments["project"])
            data=api(f"geojson?project={project}",raw=True)
            EXPORT_DIR.mkdir(mode=0o700,parents=True,exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=EXPORT_DIR,prefix=f"cota-{project}-",suffix=".geojson",delete=False) as target:
                target.write(data)
            return dict(path=target.name,bytes=len(data),objects=len(json.loads(data)["features"]))
        if action=="download_model":
            job=int(arguments["job"])
            project=int(arguments["project"])
            data=api(f"deployment?project={project}&job={job}",raw=True)
            EXPORT_DIR.mkdir(mode=0o700,parents=True,exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=EXPORT_DIR,prefix=f"cota-model-{job}-",suffix=".zip",delete=False) as target:
                target.write(data)
            return dict(path=target.name,bytes=len(data))
        if action.startswith("import_"):
            return mcp_extra.ingest(api,action,arguments)
        return api("studio", {**arguments, "action":action})
    if action == "status":
        session = api("session")
        projects = api("projects")
        return dict(
            session=session,
            projects=len(projects),
            images=sum(p["total"] for p in projects),
            approved=sum(p["approved"] for p in projects),
        )
    if action == "projects":
        return dict(projects=api("projects"))
    if action == "images":
        return compact_images(arguments)
    if action == "detail":
        return api(f"detail?id={int(arguments['id'])}")
    if action == "summary":
        data = api(f"summary?project={int(arguments['project'])}")
        limit = min(500, max(1, int(arguments.get("classLimit", 500))))
        data["classTotal"] = len(data["classes"])
        data["classes"] = sorted(
            data["classes"],
            key=lambda c: c["train"] + c["val"] + c["test"],
            reverse=True,
        )[:limit]
        return data
    if action == "jobs":
        rows = api(f"list?project={int(arguments['project'])}")["jobs"]
        return dict(jobs=rows[: min(50, max(1, int(arguments.get("limit", 20))))])
    if action == "create_project":
        return api(
            "project", {"name": arguments["name"], "labels": arguments["labels"]}
        )
    if action == "review":
        require(type(arguments.get("version")) is int, "Use the image version from cota_detail.")
        return api(
            "review",
            dict(
                id=int(arguments["id"]),
                version=arguments["version"],
                boxes=arguments["boxes"],
                reviewed=arguments["reviewed"],
                split=arguments["split"],
            ),
        )
    if action == "auto_label":
        return api(
            "predict",
            dict(
                project=int(arguments["project"]),
                id=arguments.get("id"),
                scope=arguments["scope"],
                configs=configs,
                budget=agent.limits(arguments),
            ),
        )
    if action == "train":
        if arguments["device"] in ("colab-cpu","colab-t4"):
            require(agent.remote_allowed(),"The remote scope is required for Colab.")
        require(
            int(arguments["epochs"]) <= 200,
            "MCP limits each training run to 200 epochs.",
        )
        require(
            arguments["device"] not in ("colab-cpu", "colab-t4")
            or arguments.get("consent") is True,
            "Colab also requires consent:true.",
        )
        return api(
            "train",
            dict(
                project=int(arguments["project"]),
                model=arguments["model"],
                epochs=int(arguments["epochs"]),
                size=int(arguments["size"]),
                device=arguments["device"],
                options=arguments.get("options"),
                consent=arguments.get("consent") is True,
            ),
        )
    if action == "export":
        return export(arguments)
    if action == "library_search":
        return api(
            "library",
            {
                "project": int(arguments["project"]),
                "provider": arguments["provider"],
                "term": arguments["term"],
                "page": int(arguments.get("page", 1)),
                **({"mode": arguments["mode"]} if "mode" in arguments else {}),
            },
        )
    if action == "library_import":
        return api(
            "library-import",
            dict(
                project=int(arguments["project"]),
                provider=arguments["provider"],
                id=int(arguments["id"]),
                revision=arguments["revision"],
                confirmed=True,
            ),
        )
    raise Invalid("Unknown tool.")


PROMPTS={
    "review-dataset":"Inspect cota_audit_dataset, cota_find_label_errors, cota_find_duplicates and cota_suggest_split. Summarize evidence by image ID. Do not edit.",
    "prepare-training":"Use cota_active_learning and cota_plan_pipeline to propose an experiment. Show coverage, missing reviews and compute. Ask before running anything.",
    "inspect-predictions":"Compare approved validation images with cota_evaluate_model. Identify missed objects and false positives by class. Ask before sharing pixels.",
}


def setup_profile():
    """Describe the connector shipped here, independently of any client's active settings."""
    return dict(version=__version__,protocol=PROTOCOL,prompts=list(PROMPTS),
                tools=[dict(name="cota_"+name,scope=PERMISSIONS.get(name,"read"),
                            description=description,interactive=name in APP_TOOLS)
                       for name,description,_ in TOOLS])


def handle(message):
    method = message.get("method")
    if method == "initialize":
        params = message.get("params")
        requested = params.get("protocolVersion") if isinstance(params, dict) else None
        return dict(
            protocolVersion=requested if requested in SUPPORTED else PROTOCOL,
            capabilities={"tools": {"listChanged": False},"prompts":{"listChanged":False},"resources":{"listChanged":False}},
            serverInfo={"name": "cota", "version": __version__},
            instructions="Self-hosted Cota. Get approval before using confirm:true for changes, exports, labeling or training. Never send keys via MCP.",
        )
    if method=="resources/list":
        return dict(resources=[dict(uri=APP_URI,name="Cota Studio",mimeType=APP_MIME)]
                    if any(enabled(n) for n in APP_TOOLS) else [])
    if method=="resources/templates/list":
        return dict(resourceTemplates=[])
    if method=="resources/read":
        params=message.get("params")
        require(isinstance(params,dict) and params.get("uri")==APP_URI and any(enabled(n) for n in APP_TOOLS),
                "Unknown resource.")
        html=Path(__file__).with_name("studio.html").read_text(encoding="utf-8").replace("__VERSION__",__version__)
        meta={"ui":{"csp":{"connectDomains":[],"resourceDomains":[]}}}
        return dict(contents=[dict(uri=APP_URI,mimeType=APP_MIME,text=html,_meta=meta)])
    if method=="prompts/list":
        return dict(prompts=[dict(name=k,description=v,arguments=[dict(name="project",required=True)])
                             for k,v in PROMPTS.items()] if enabled("projects") else [])
    if method=="prompts/get":
        params=message.get("params")
        require(enabled("projects") and isinstance(params,dict) and isinstance(params.get("name"),str)
                and params["name"] in PROMPTS and isinstance(params.get("arguments"),dict),"Unknown prompt.")
        pid=str(params["arguments"].get("project",""))
        require(pid.isdecimal() and len(pid)<=16,"Provide a project ID.")
        return dict(messages=[dict(role="user",content=dict(type="text",
                    text=f'For Cota project {pid}, '+PROMPTS[params["name"]]))])
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": schemas()}
    if method == "tools/call":
        action=""
        arguments={}
        data={}
        accepted=False
        try:
            params = message.get("params", {})
            require(isinstance(params, dict) and isinstance(params.get("name"), str), "Invalid tool call.")
            action=params["name"].removeprefix("cota_")
            arguments=params.get("arguments",{})
            data = call(params["name"], arguments)
            accepted=True
            if action in ("view_image","contact_sheet"):
                data["canReview"]=enabled("batch_review")
            if action=="arena_report":
                data["canInspect"]=enabled("inspect_failures")
            image = data.pop("jpeg",None) if params["name"] in ("cota_view_image","cota_contact_sheet","cota_inspect_failures") else None
            content = [{"type":"text","text":json.dumps(data,ensure_ascii=False)}]
            if image:
                content.append({"type":"image","mimeType":"image/jpeg","data":image})
            return {"content":content,"structuredContent":data}
        except (Invalid, KeyError, TypeError, ValueError, OSError, OverflowError) as exc:
            text = str(exc) if isinstance(exc, Invalid) else "Invalid parameters."
            return {"content": [{"type": "text", "text": text}], "isError": True}
        finally:
            if action in WRITE_TOOLS and isinstance(arguments,dict):
                try:
                    agent.record(action,arguments,accepted,data)
                except (OSError,ValueError):
                    print("Cota could not write the private agent history.",file=sys.stderr)
    if method and method.startswith("notifications/"):
        return None
    raise Invalid("Unsupported method.")


def main():
    for raw in sys.stdin.buffer:
        if len(raw) > 8_000_000:
            return
        if not raw.strip():
            continue
        message = None
        try:
            message = json.loads(raw)
            require(
                isinstance(message, dict)
                and message.get("jsonrpc") == "2.0"
                and isinstance(message.get("method"), str),
                "Invalid message.",
            )
            result = handle(message)
            if result is not None and "id" in message:
                response = {"jsonrpc": "2.0", "id": message["id"], "result": result}
            elif result is not None:
                continue
            else:
                continue
        except (Invalid, json.JSONDecodeError, TypeError, ValueError) as exc:
            parse_error = isinstance(exc, (json.JSONDecodeError, UnicodeDecodeError))
            has_id = isinstance(message, dict) and "id" in message
            response = {
                "jsonrpc": "2.0",
                "id": message["id"] if has_id else None,
                "error": {
                    "code": -32700 if parse_error else -32601 if has_id else -32600,
                    "message": "Parse error." if parse_error else str(exc),
                },
            }
        sys.stdout.write(
            json.dumps(response, ensure_ascii=False, separators=(",", ":")) + "\n"
        )
        sys.stdout.flush()


if __name__ == "__main__":
    main()
