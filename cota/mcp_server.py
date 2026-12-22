"""MCP stdio server for a running Cota instance."""

import json
import math
import os
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

from . import __version__, agent, mcp_extra, support
from .store import Invalid, require

PROTOCOL = "2025-11-25"
SUPPORTED = {"2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"}
BASE = os.environ.get("COTA_URL", "http://127.0.0.1:4918").rstrip("/")
READ_ONLY = os.environ.get("COTA_MCP_READ_ONLY", "0") == "1"
MAX_EXPORT = 600 * 1024**2
MAX_IDS = 200
EXPORT_DIR = Path(os.environ.get("COTA_MCP_EXPORT_DIR") or support() / "exports")


def api(path, body=None, *, raw=False):
    """Call the local service. `body` can be JSON, bytes or an open file, which is sent without loading it."""
    headers = {"X-Cota": "1"}
    if hasattr(body, "read"):
        headers["Content-Length"] = str(os.fstat(body.fileno()).st_size)
    if isinstance(body, bytes) or hasattr(body, "read"):
        headers["Content-Type"] = "application/octet-stream"
    elif body is not None:
        body = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(f"{BASE}/api/{path}", data=body, headers=headers)
    try:
        # Reads are quick. Exports, imports and analysis can take minutes.
        slow = raw or body is not None
        with urllib.request.urlopen(request, timeout=3600 if slow else 120) as response:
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
    except OSError as exc:
        if isinstance(exc, TimeoutError) or isinstance(getattr(exc, "reason", None), TimeoutError):
            raise Invalid(
                "Cota did not answer in time and may still be working. Check the project before retrying."
            ) from None
        raise Invalid(
            f"Cota is unavailable at {BASE}. Start the local service."
        ) from None


class Unsupported(Invalid):
    pass


TYPES = dict(string=str, integer=int, number=(int, float), boolean=bool, array=list, object=dict)


def check(schema, value, name="arguments"):
    """Enforce the published schema. A wrong type must fail instead of changing the result."""
    if "oneOf" in schema:
        for option in schema["oneOf"]:
            try:
                return check(option, value, name)
            except Invalid:
                continue
        raise Invalid(f"Check {name}.")
    kind = schema.get("type")
    # Python counts booleans as integers.
    require(kind is None or isinstance(value, TYPES[kind]) and isinstance(value, bool) == (kind == "boolean"),
            f"{name} must be of type {kind}.")
    if "enum" in schema:
        require(value in schema["enum"], f"{name} must be one of: {', '.join(schema['enum'])}.")
    if kind in ("integer", "number"):
        low, high = schema.get("minimum", -math.inf), schema.get("maximum", math.inf)
        require(low <= value <= high, f"{name} is out of range.")
    if kind == "array":
        low, high = schema.get("minItems", 0), schema.get("maxItems", math.inf)
        require(low <= len(value) <= high, f"{name} has {len(value)} items. Use {low} to {high}."
                if high < math.inf else f"{name} needs at least {low} items.")
        for item in value:
            check(schema.get("items", {}), item, name)
        require(not schema.get("uniqueItems") or len({json.dumps(v) for v in value}) == len(value),
                f"{name} has repeated items.")
    if kind == "object":
        fields = schema.get("properties", {})
        missing = [key for key in schema.get("required", ()) if key not in value]
        require(not missing, f"Missing in {name}: {', '.join(missing)}.")
        unknown = sorted(value.keys() - fields.keys())
        require(not unknown or schema.get("additionalProperties", True), f"Unknown in {name}: {', '.join(unknown)}.")
        for key in fields.keys() & value.keys():
            check(fields[key], value[key], key)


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
    ("projects", "List projects with their classes, image counts, approvals and box counts.", {}),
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
        "Inspect dataset quality, class coverage and splits. Each group lists up to 200 image IDs next to its total.",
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
        "Save a draft or approve the full box list using the version from cota_detail. A new split also applies to the other images in the same capture group and raises their versions. Requires confirm:true.",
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
    schema = next((t["inputSchema"] for t in schemas() if t["name"] == "cota_" + action), None)
    require(schema, "Unknown tool or unavailable in read-only mode.")
    require(isinstance(arguments, dict), "Invalid arguments.")
    # Some clients send null for the options they leave out.
    arguments = {key: value for key, value in arguments.items() if value is not None}
    if action in WRITE_TOOLS:
        confirm(arguments)
    check(schema, arguments)
    if action in ("auto_label","estimate_cost"):
        configs=arguments["configs"]
        require(1<=len(configs)<=6,"Choose 1 to 6 models.")
        require(all(set(c)<={"kind","model","confidence","tile","url"} for c in configs),
                "MCP does not accept keys. Connect accounts in Cota under Settings.")
        if action=="auto_label" and any(c.get("kind")!="yolo" for c in configs):
            require(agent.remote_allowed(),"The remote scope is required for external labeling.")
    if action in mcp_extra.SPECS:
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
        kept = {c["name"] for c in data["classes"]}
        data["classImages"] = {k: v[:MAX_IDS] for k, v in data["classImages"].items() if k in kept}
        for key in ("negative", "tiny", "duplicates"):
            data[key + "Total"] = len(data[key])
            data[key] = data[key][:MAX_IDS]
        return data
    if action == "jobs":
        rows = api(f"list?project={int(arguments['project'])}")["jobs"]
        return dict(jobs=rows[: min(50, max(1, int(arguments.get("limit", 20))))])
    if action == "create_project":
        return api(
            "project", {"name": arguments["name"], "labels": arguments["labels"]}
        )
    if action == "review":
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
            int(arguments["epochs"]) <= 200 or "resume" in arguments.get("options", {}),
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


def owner(action, arguments, data):
    """The history is read by project, but these two calls do not name it."""
    try:
        if action=="create_project":
            return dict(project=data["id"])
        if action=="review":
            return dict(project=api(f"detail?id={int(arguments['id'])}")["image"]["project"])
    except (Invalid,KeyError,TypeError,ValueError,OSError):
        pass
    return {}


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
                    agent.record(action,{**arguments,**owner(action,arguments,data)},accepted,data)
                except (OSError,ValueError):
                    print("Cota could not write the private agent history.",file=sys.stderr)
    if method.startswith("notifications/"):
        return None
    raise Unsupported("Unsupported method.")


def main():
    for raw in sys.stdin.buffer:
        if len(raw) > 8_000_000:
            return
        if not raw.strip():
            continue
        message, code = None, -32700
        try:
            try:
                message = json.loads(raw)
            except ValueError:
                raise Invalid("Parse error.") from None
            code = -32600
            require(
                isinstance(message, dict)
                and message.get("jsonrpc") == "2.0"
                and isinstance(message.get("method"), str),
                "Invalid message.",
            )
            code = -32602
            response = {"result": handle(message)}
        except (Invalid, TypeError, ValueError) as exc:
            response = {
                "error": {
                    "code": -32601 if isinstance(exc, Unsupported) else code,
                    "message": str(exc) if isinstance(exc, Invalid) else "Invalid parameters.",
                }
            }
        # A valid message without an ID is a notification and never gets an answer.
        if code == -32602 and "id" not in message:
            continue
        response = {"jsonrpc": "2.0", "id": message.get("id") if isinstance(message, dict) else None, **response}
        # Bytes, because the text layer of Windows neither writes UTF-8 nor keeps the line ending.
        sys.stdout.buffer.write(json.dumps(response, ensure_ascii=False, separators=(",", ":")).encode() + b"\n")
        sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
