"""Evaluate candidates on one frozen validation set, independently of saved predictions."""

from collections import defaultdict
from functools import partial
import hashlib
import json
import math
import statistics
import time

from . import doctor, providers, vision
from .store import require


def schedule(queue, state, args):
    models = args["models"]
    allowed = queue.ws.models()
    require(
        isinstance(models, list)
        and 2 <= len(models) <= 4
        and all(m in allowed for m in models)
        and len(set(models)) == len(models),
        "Choose two to four distinct local detectors.",
    )
    limit = args.get("limit", 200)
    size = args.get("size", 640)
    confidence = args.get("confidence", 0.25)
    gain = args.get("minGain", 0.01)
    latency = args.get("maxP95")
    require(
        type(limit) is int and 1 <= limit <= 200 and type(size) is int and size in (320, 640, 960, 1280),
        "Choose 1 to 200 images and a supported resolution.",
    )
    require(
        type(confidence) in (float, int)
        and 0.01 <= confidence <= 0.99
        and type(gain) in (float, int)
        and 0 <= gain <= 1
        and (latency is None or type(latency) in (float, int) and 0 < latency <= 600000),
        "Check confidence, minimum F1 gain and latency budget.",
    )
    rows = [r for r in state["images"] if r["reviewed"] and r["split"] == "val"]
    # Fixed hash order avoids always taking the start of a single capture.
    sample = sorted(rows, key=lambda row: row["digest"])[:limit]
    require(any(r["boxes"] for r in sample), "Approve positive examples in validation or increase the limit.")
    frozen = dict(state, images=sample)
    settings = dict(
        size=size,
        confidence=confidence,
        minGain=gain,
        maxP95=latency,
        revision=doctor.revision(frozen),
        available=len(rows),
        device="cpu",
    )
    job = queue.submit(
        state["id"],
        "arena",
        " vs ".join(models),
        len(sample) * len(models),
        partial(run, queue),
        frozen,
        models,
        settings,
    )
    return dict(job=job, images=len(sample), **settings)


def run(queue, job, event, state, models, settings):
    ws = queue.ws
    directory = ws.root / "runs" / str(job)
    directory.mkdir(parents=True, exist_ok=True)
    records = state["images"]
    layers = defaultdict(dict)
    performance = {}
    done = 0
    for name in models:
        if event.is_set():
            return "stopped", ""
        path = queue.weights(name)
        with path.open("rb") as f:
            fingerprint = hashlib.file_digest(f, "sha256").hexdigest()
        cfg = dict(
            kind="yolo", model=name, confidence=settings["confidence"], size=settings["size"], device="cpu"
        )
        detect = providers.predictor(ws, cfg, state["labels"])
        detect(ws.path(records[0]["digest"]))
        elapsed = []
        cpu = []
        for image in records:
            if event.is_set():
                return "stopped", ""
            start_cpu = time.process_time()
            start = time.perf_counter()
            boxes = detect(ws.path(image["digest"]))
            elapsed.append(1000 * (time.perf_counter() - start))
            cpu.append((time.process_time() - start_cpu) * 1000)
            layers[image["id"]][name] = dict(job=job, boxes=boxes)
            done += 1
            queue.update(job, done=done)
        performance[name] = dict(
            p50=round(statistics.median(elapsed), 2),
            p95=round(sorted(elapsed)[math.ceil(0.95 * len(elapsed)) - 1], 2),
            cpuMsPerImage=round(statistics.mean(cpu), 2),
            tensorBytes=detect.tensor_bytes() if hasattr(detect, "tensor_bytes") else None,
            bytes=path.stat().st_size,
            sha256=fingerprint,
        )
        del detect
    scores = vision.evaluate(state, layers)
    for result in scores["models"]:
        result.update(performance[result["source"]])
        result["f1"] = 2 * result["tp"] / max(1, 2 * result["tp"] + result["fp"] + result["fn"])
    baseline, *challengers = scores["models"]
    contenders = [
        m
        for m in challengers
        if m["f1"] > baseline["f1"]
        and m["f1"] - baseline["f1"] + 1e-12 >= settings["minGain"]
        and (settings["maxP95"] is None or m["p95"] <= settings["maxP95"])
    ]
    leader = max(contenders, key=lambda m: (m["f1"], -m["p95"]), default=None)
    for image in records:
        iid = image["id"]
        payload = dict(truth=image["boxes"], version=image["version"], predictions=layers[iid])
        (directory / f"validation-{iid}.json").write_text(json.dumps(payload))
    scores.update(
        settings,
        job=job,
        project=state["id"],
        baseline=baseline["source"],
        challenger=leader["source"] if leader else None,
        ids=[i["id"] for i in records],
    )
    (directory / "arena.json").write_text(json.dumps(scores))
    return "done", f"{len(records)} validation {'image' if len(records) == 1 else 'images'} · " + (
        "Review " + leader["source"] if leader else "Keep baseline"
    )


def report(ws, pid, args):
    job = args["job"]
    require(type(job) is int, "Choose an arena job.")
    with ws.db() as db:
        require(
            db.execute(
                "SELECT id FROM jobs WHERE project=? AND id=? AND kind='arena' AND status='done'", (pid, job)
            ).fetchone(),
            "Choose a completed arena job from this project.",
        )
    directory = ws.root / "runs" / str(job)
    data = json.loads((directory / "arena.json").read_text())
    if args["action"] == "arena_report":
        return data
    iid = args["id"]
    require(type(iid) is int and iid in data["ids"], "Choose a validation image in this report.")
    row = json.loads((directory / f"validation-{iid}.json").read_text())
    panels = [
        ("Reference", row["truth"]),
        *((name, layer["boxes"]) for name, layer in row["predictions"].items()),
    ]
    return vision.render(ws, pid, dict(ids=[iid] * len(panels)), panels=panels, version=row["version"])


def improvement(ws, state, args):
    data = report(ws, state["id"], dict(action="arena_report", job=args["job"]))
    limit = args.get("limit", 12)
    require(type(limit) is int and 1 <= limit <= 100, "Choose 1 to 100 images.")
    rows = {r["id"]: r for r in state["images"]}
    require(
        all(i in rows for i in data["ids"])
        and doctor.revision(dict(state, images=[rows[i] for i in data["ids"]])) == data["revision"],
        "Validation changed. Run a fresh comparison.",
    )
    source = args.get("model", data["baseline"])
    model = next((m for m in data["models"] if m["source"] == source), None)
    require(model, "Choose a model from this comparison.")
    classes = sorted(
        (dict(label=k, **v) for k, v in model["classes"].items() if v["fn"] or v["fp"]),
        key=lambda r: -(r["fn"] + r["fp"]),
    )

    def feature(i):
        return vision.signature(ws.path(rows[i]["digest"], True))

    examples = {e["id"]: feature(e["id"]) for e in data["errors"] if e["source"] == source}
    pending = []
    if examples:
        for i, row in rows.items():
            if row["split"] != "train" or row["reviewed"]:
                continue
            f = feature(i)
            distance, ref = min((vision.distance(f, v), k) for k, v in examples.items())
            if distance > 0.04:
                pending.append(dict(id=i, reference=ref, distance=round(distance, 4)))
    pending.sort(key=lambda i: i["distance"])
    return dict(model=source, classes=classes, items=pending[:limit], revision=data["revision"])
