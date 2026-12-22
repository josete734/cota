"""Agent operations. Files can only be read from an explicit import inbox."""

import hashlib
import json
import os
from pathlib import Path
from urllib.parse import urlencode

from . import support
from .store import Invalid, require


ROOT = Path(os.environ.get("COTA_MCP_IMPORT_DIR") or support() / "imports")
INTEGER = {"type": "integer", "minimum": 1}
TEXT = {"type": "string"}
IDS = {"type": "array", "items": INTEGER, "minItems": 1, "uniqueItems": True}
LAYERS = {"type": "string", "enum": ["none", "review", "predictions", "both"]}
EDITS = {
    "type": "array",
    "minItems": 1,
    "maxItems": 200,
    "items": {
        "type": "object",
        "required": ["id", "version"],
        "additionalProperties": False,
        "properties": {
            "id": INTEGER,
            "version": {"type": "integer", "minimum": 0},
            "reviewed": {"type": "boolean"},
            "boxes": {"type": "array", "items": {"type": "object"}},
        },
    },
}
SPECS = {}


def tool(operation, description, required="", permission="read", **fields):
    names = ["project", *required.split()]
    props = dict(project=INTEGER, **fields)
    if permission != "read":
        props["confirm"] = {"type": "boolean"}
        names.append("confirm")
        description += " Requires confirm:true."
    SPECS[operation] = (description, props, names, permission)


tool("audit_dataset", "All class counts by image, missing classes, split conflicts and readiness.")
tool(
    "suggest_split",
    "Preview conservative training and validation group swaps. Test stays fixed.",
    limit=INTEGER,
)
tool(
    "apply_split",
    "Apply a suggested split using its revision and the same limit. Saves a version first.",
    "revision",
    "review",
    revision=TEXT,
    limit=INTEGER,
)
tool(
    "preview_review",
    "Validate up to 200 versioned edits before committing. Omit boxes to keep them.",
    "edits",
    edits=EDITS,
)
tool(
    "batch_review",
    "Save all edits together, after saving a version. Supplying boxes replaces all boxes. Defaults to draft.",
    "edits",
    "review",
    edits=EDITS,
)
tool(
    "view_image",
    "Return a JPEG to the agent. Green saved boxes, orange predictions. Check permission to share pixels.",
    "id",
    "pixels",
    id=INTEGER,
    overlay=LAYERS,
    jobs=IDS,
)
tool(
    "contact_sheet",
    "Return a visual grid of up to 16 selected images to the agent. Check permission to share pixels.",
    "ids",
    "pixels",
    ids={**IDS, "maxItems": 16},
    overlay=LAYERS,
    jobs=IDS,
)
tool(
    "active_learning",
    "Prioritize pending images by uncertainty, disagreement and visual diversity. Excludes test.",
    limit=INTEGER,
    jobs=IDS,
)
tool("find_duplicates", "Flag potential near duplicates, prioritizing leakage between splits.", limit=INTEGER)
tool(
    "find_similar",
    "Rank images by visual similarity to an image in this project.",
    "id",
    id=INTEGER,
    limit=INTEGER,
)
tool(
    "consensus",
    "Fuse overlapping boxes from distinct sources using class precision on other training images.",
    "id",
    id=INTEGER,
    jobs=IDS,
    votes=INTEGER,
)
tool(
    "evaluate_model",
    "Per-class precision, recall and mistakes on reviewed images with predictions at IoU 0.5.",
    split={"type": "string", "enum": ["val", "test", "train"]},
    jobs=IDS,
)
tool("versions", "List the 100 most recent saved versions of a project.")
tool(
    "create_version",
    "Save annotations, splits and classes as a version.",
    "name",
    "review",
    name=TEXT,
)
tool(
    "diff_versions",
    "Compare a version to the current dataset or another version.",
    "version",
    version=INTEGER,
    other=INTEGER,
)
tool(
    "restore_version",
    "Restore a version into a new project without overwriting the original.",
    "version name",
    "review",
    version=INTEGER,
    name=TEXT,
)
tool("run_metrics", "Read a training run, validation, optional test metrics and curves.", "job", job=INTEGER)
tool(
    "compare_runs",
    "Compare validation results for two to eight runs. Returns a winner only for the same dataset.",
    "jobs",
    jobs=IDS,
)
tool("job_status", "Retrieve durable job progress, state and error count by ID.", "job", job=INTEGER)
tool("cancel_job", "Request cancellation of an active job.", "job", "jobs", job=INTEGER)
tool(
    "predict",
    "Run local YOLO on selected image IDs. Optional tile is a window size in pixels.",
    "ids model",
    "jobs",
    ids=IDS,
    model=TEXT,
    confidence={"type": "number"},
    tile=INTEGER,
)
tool(
    "train_matrix",
    "Train up to four local recipes on one frozen dataset.",
    "recipes",
    "train",
    recipes={
        "type": "array",
        "maxItems": 4,
        "items": {
            "type": "object",
            "required": ["model", "epochs", "device", "size"],
            "properties": {
                "model": TEXT,
                "epochs": INTEGER,
                "device": {"enum": ["cpu", "mps", "0"]},
                "size": INTEGER,
                "options": {"type": "object"},
            },
        },
    },
)
tool(
    "plan_pipeline",
    "Create a local training plan from a short objective and current dataset. Does not run it.",
    goal=TEXT,
    limit=INTEGER,
)
tool(
    "import_preview",
    "Inspect a relative folder or ZIP under COTA_MCP_IMPORT_DIR. Returns a file revision.",
    "path",
    path=TEXT,
)
tool(
    "import_folder",
    "Import JPEG, PNG or WebP files from the exact preview. Relative paths under COTA_MCP_IMPORT_DIR.",
    "path revision",
    "import",
    path=TEXT,
    revision=TEXT,
    batch=TEXT,
)
tool(
    "import_zip",
    "Import the previewed YOLO or COCO ZIP under COTA_MCP_IMPORT_DIR.",
    "path revision format",
    "import",
    path=TEXT,
    revision=TEXT,
    format={"enum": ["yolo", "coco"]},
)


tool(
    "import_video",
    "Sample video as a single capture group. Preview the source first. Interval is in seconds.",
    "path revision",
    "import",
    path=TEXT,
    revision=TEXT,
    interval={"type": "number"},
    change={"type": "number", "minimum": 0, "maximum": 1},
    limit=INTEGER,
)
tool(
    "segment",
    "Trace a box using GrabCut, SAM 2.1 or your own SAM 3 weights. Returns polygon vertices relative to the box. Does not save.",
    "id box",
    "jobs",
    id=INTEGER,
    box={"type": "object"},
    method={"enum": ["grabcut", "sam2", "sam3"]},
)
for mode, description in [
    ("label_by_example", "Use saved reference boxes as YOLOE prompts for selected images."),
    ("propagate_labels", "Track boxes from a reference frame across ordered IDs in the same capture group."),
]:
    tool(
        mode,
        description + " Produces suggestions only.",
        "id version ids",
        "jobs",
        id=INTEGER,
        version={"type": "integer", "minimum": 0},
        ids=IDS,
        confidence={"type": "number"},
    )


tool(
    "execute_pipeline",
    "Save a version and train the exact plan on approved images only. Reuse its goal and limit.",
    "revision",
    "train",
    revision=TEXT,
    goal=TEXT,
    limit=INTEGER,
)
tool(
    "export_model",
    "Queue offline conversion of trusted weights saved in Cota. Check the result with cota_deployment_status.",
    "model format",
    "export",
    model=TEXT,
    format={"enum": ["onnx", "coreml", "torchscript", "engine"]},
    size=INTEGER,
)
tool(
    "deployment_status",
    "Check a model package or CPU benchmark and retrieve its manifest.",
    "job",
    job=INTEGER,
)
tool("download_model", "Save a completed model package in COTA_MCP_EXPORT_DIR.", "job", "export", job=INTEGER)
tool(
    "benchmark",
    "Warm up a model and measure median and p95 CPU latency in milliseconds on selected images.",
    "model ids",
    "jobs",
    model=TEXT,
    ids=IDS,
    size=INTEGER,
)


tool(
    "semantic_search",
    "Rank project images by a text query with local CLIP. First use downloads verified weights and builds a local index.",
    "query",
    "jobs",
    query=TEXT,
    limit=INTEGER,
)
tool(
    "cluster_images",
    "Group images around visually distinct representatives using local color and structure.",
    groups=INTEGER,
)
tool("find_label_errors", "Inspect small objects, duplicate boxes and class conflicts on approved images.")
tool(
    "repair_preview",
    "Propose draft edits that remove exact duplicate boxes only. Inspect them before using cota_batch_review.",
    ids=IDS,
)


tool(
    "resume_job",
    "Retry unfinished images in an interrupted local YOLO job. Returns a new job ID.",
    "job",
    "jobs",
    job=INTEGER,
)
tool(
    "start_inference",
    "Load one local detector on the current service, replacing the previous live model.",
    "model",
    "jobs",
    model=TEXT,
    confidence={"type": "number"},
)
tool("inference_status", "Check whether a warm model is available for this project.")
tool(
    "infer",
    "Return live detections on one project image without saving a prediction layer.",
    "id",
    "jobs",
    id=INTEGER,
)
tool("stop_inference", "Unload this project's live detector.", permission="jobs")


tool(
    "import_raster",
    "Tile a north-up WGS84 GeoTIFF or an ortho image with verified [west,south,east,north] bounds. Retains location metadata.",
    "path revision",
    "import",
    path=TEXT,
    revision=TEXT,
    size=INTEGER,
    bounds={"type": "array", "minItems": 4, "maxItems": 4, "items": {"type": "number"}},
)
tool(
    "export_geojson",
    "Save approved boxes with map coordinates in a local GeoJSON file. Includes precise geographic locations.",
    permission="export",
)


tool(
    "run_arena",
    "Benchmark 2–4 detectors on identical approved validation images. First model is the baseline. Gain is absolute F1, maxP95 in ms.",
    "models",
    "jobs",
    models={"type": "array", "items": TEXT, "minItems": 2, "maxItems": 4, "uniqueItems": True},
    limit=INTEGER,
    size=INTEGER,
    confidence={"type": "number"},
    minGain={"type": "number"},
    maxP95={"type": "number"},
)
tool(
    "arena_report",
    "Read frozen validation scores, errors and latency for a completed arena job.",
    "job",
    job=INTEGER,
)
tool(
    "inspect_failures",
    "Return a JPEG of the frozen reference and each candidate side by side. Ask before sharing pixels.",
    "job id",
    "pixels",
    job=INTEGER,
    id=INTEGER,
)


tool(
    "improvement_plan",
    "Rank weak classes and pending training examples resembling validation errors. Does not change splits or labels.",
    "job",
    job=INTEGER,
    model=TEXT,
    limit=INTEGER,
)


BUDGET = {k: {"type": "integer", "minimum": 0} for k in ("maxRemoteCalls", "maxCostCents")}
tool(
    "estimate_cost",
    "Count potential API requests before labeling. Costs use the rate set in the connector, in cents per image and remote model. No provider is contacted.",
    "configs scope",
    configs={"type": "array", "items": {"type": "object"}, "maxItems": 6},
    scope={"type": "string", "enum": ["all", "current", "pending", "selection"]},
    id={"oneOf": [INTEGER, IDS]},
    **BUDGET,
)
tool(
    "operation_history",
    "Read this project's recent MCP action requests and outcomes, excluding keys, filenames and user content.",
    limit=INTEGER,
)
tool(
    "get_progress",
    "Read the status of up to 32 jobs as a group. Includes completed and failed tasks.",
    "jobs",
    jobs=IDS,
)


LARGE = (".zip", ".mp4", ".mov", ".avi", ".m4v")


def files(path):
    require(
        isinstance(path, str) and path and not Path(path).is_absolute() and ".." not in Path(path).parts,
        "Provide a relative path under the import directory.",
    )
    root = ROOT.expanduser().resolve()
    target = root / path
    require(
        root.is_dir() and target.exists(), "Import folder or file not found. Configure COTA_MCP_IMPORT_DIR."
    )
    require(target.resolve() == target and target.is_relative_to(root), "Symbolic links are not allowed.")
    directory = target.is_dir()
    candidates = []
    if directory:
        for folder, dirs, names in os.walk(target, followlinks=False):
            dirs[:] = sorted(d for d in dirs if not d.startswith(".") and not (Path(folder) / d).is_symlink())
            for name in sorted(names):
                if not name.startswith(".") and Path(name).suffix.lower() in (
                    ".jpg",
                    ".jpeg",
                    ".png",
                    ".webp",
                ):
                    candidates.append(Path(folder) / name)
                    require(len(candidates) <= 2000, "Import at most 2,000 files per batch.")
    else:
        require(
            target.suffix.lower()
            in (*LARGE, ".jpg", ".jpeg", ".tif", ".tiff", ".png", ".webp"),
            "Choose a folder, video, ZIP or orthophoto.",
        )
        candidates = [target]
    require(candidates, "No supported files.")
    total, manifest = 0, []
    for item in candidates:
        require(
            item.resolve() == item and item.is_file() and item.is_relative_to(root), "Links are unsupported."
        )
        size = item.stat().st_size
        limit = 32 if directory else 4096 if item.suffix.lower() in LARGE else 160
        require(0 < size <= limit * 1024**2, f"{item.name} is empty or larger than {limit} MiB.")
        total += size
        require(total <= 4 * 1024**3, "Import up to 4 GiB at a time.")
        with item.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        manifest.append((str(item.relative_to(root)), digest))
    revision = hashlib.sha256(json.dumps(manifest).encode()).hexdigest()
    kind = "folder" if directory else "zip" if target.suffix.lower() == ".zip" else "video"
    if not directory and target.suffix.lower() in (".tif", ".tiff", ".jpg", ".jpeg", ".png", ".webp"):
        kind = "raster"
    return dict(revision=revision, files=len(manifest), bytes=total, kind=kind), manifest


def ingest(api, action, args):
    try:
        info, manifest = files(args["path"])
        if action == "import_preview":
            return info
        require(
            action == "import_" + info["kind"] and info["revision"] == args["revision"],
            "The source changed or import type is incorrect. Preview again.",
        )
        root = ROOT.expanduser().resolve()
        query = dict(project=args["project"])
        api("list?" + urlencode(query))  # A wrong project fails once, not once per file.
        if action != "import_folder":
            [(name, digest)] = manifest
            item = root / name
            require(item.resolve() == item and item.is_file(), "Import path changed.")
            with item.open("rb") as stream:
                require(hashlib.file_digest(stream, "sha256").hexdigest() == digest, "The file changed during import.")
                stream.seek(0)
                if action == "import_zip":
                    query["format"] = args["format"]
                elif action == "import_raster":
                    query.update(size=args.get("size", 1280), bounds=json.dumps(args.get("bounds")))
                else:
                    query.update(
                        change=args.get("change", 0), interval=args.get("interval", 1), limit=args.get("limit", 60)
                    )
                return api(action.replace("_", "-") + "?" + urlencode(query), stream)
        result = dict(added=0, duplicates=0, failed=[])
        for name, digest in manifest:
            item = root / name
            require(item.resolve() == item and item.is_file(), "Import path changed.")
            data = item.read_bytes()
            require(hashlib.sha256(data).hexdigest() == digest, "The file changed during import.")
            query.update(name=item.name, batch=args.get("batch", ""))
            try:
                row = api("upload?" + urlencode(query), data)
                result["duplicates" if row["duplicate"] else "added"] += 1
            except Invalid as exc:
                result["failed"].append(dict(name=item.name, error=str(exc)))
        return result
    except OSError:
        raise Invalid("Cannot read the import location.") from None
