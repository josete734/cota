"""Run model conversion in a private process, keeping exports out of the model registry."""

from functools import partial
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
import zipfile

from .store import Invalid, require


def schedule(queue, pid, args):
    model = args["model"]
    size = args.get("size", 640)
    ws = queue.ws
    ws.project(pid)
    require(model in ws.models() and size in (128, 320, 640, 960, 1280), "Check the weights and image size.")
    params = dict(model=model, size=size)
    if args["action"] == "benchmark":
        ids = args["ids"]
        require(
            isinstance(ids, list) and 1 <= len(ids) <= 100 and all(type(i) is int for i in ids),
            "Choose 1 to 100 images for the benchmark.",
        )
        rows = [ws.image(i) for i in ids]
        require(all(r["project"] == pid for r in rows), "Choose images from this project.")
        return dict(
            job=queue.submit(
                pid,
                "benchmark",
                f"{model} · CPU · {size}px",
                len(rows),
                partial(benchmark, queue),
                params,
                rows,
            )
        )
    fmt = args["format"]
    require(fmt in ("onnx", "coreml", "torchscript", "engine"), "Invalid export format.")
    if fmt == "engine":
        import torch

        require(torch.cuda.is_available(), "TensorRT needs an NVIDIA GPU and TensorRT on the computer running Cota.")
    if fmt == "coreml":
        require(sys.platform == "darwin", "Core ML export requires macOS.")
    return dict(
        job=queue.submit(
            pid,
            "export",
            f"{model} · {fmt} · {size}px",
            1,
            partial(convert, queue),
            dict(**params, format=fmt),
        )
    )


def location(ws, job):
    return ws.root / "runs" / str(job)


def status(ws, pid, job):
    with ws.db() as db:
        row = db.execute(
            "SELECT id,status,kind,source,done,total,message FROM jobs WHERE project=? AND id=?", (pid, job)
        ).fetchone()
        require(row and row["kind"] in ("export", "benchmark"), "No such export or benchmark.")
    result = dict(row)
    if row["status"] == "done":
        root = location(ws, row["id"])
        try:
            result["manifest"] = json.loads((root / "manifest.json").read_text())
            if row["kind"] == "export":
                result["bytes"] = (root / "model.zip").stat().st_size
        except FileNotFoundError:
            raise Invalid(f"The files of job #{job} are no longer in runs/{job}.") from None
    return result


def benchmark(queue, job, event, params, rows):
    from ultralytics import YOLO

    weights = queue.weights(params["model"])
    model = YOLO(str(weights))

    def run(row):
        model.predict(
            str(queue.ws.path(row["digest"])), device="cpu", imgsz=params["size"], save=False, verbose=False
        )

    run(rows[0])
    times = []
    for row in rows:
        if event.is_set():
            return "stopped", "Canceled"
        start = time.perf_counter()
        run(row)
        times.append((time.perf_counter() - start) * 1000)
        queue.update(job, done=len(times))
    root = location(queue.ws, job)
    root.mkdir(exist_ok=True)
    stats = dict(
        **params,
        device="cpu",
        samples=len(times),
        bytes=weights.stat().st_size,
        p50=round(statistics.median(times), 2),
        p95=round(sorted(times)[math.ceil(0.95 * len(times)) - 1], 2),
    )
    (root / "manifest.json").write_text(json.dumps(stats))
    return "done", f"Median {stats['p50']} ms · p95 {stats['p95']} ms · {len(times)} images"


def convert(queue, job, event, params):
    root = location(queue.ws, job)
    root.mkdir(exist_ok=True)
    weights = queue.weights(params["model"])
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        folder = Path(tmp).resolve()
        shutil.copyfile(weights, folder / "model.pt")
        cmd = [sys.executable, "-m", "cota.deploy", str(folder), json.dumps(params)]
        with (root / "conversion.log").open("w") as log:
            env = dict(os.environ, YOLO_AUTOINSTALL="false", YOLO_OFFLINE="true")
            with subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, env=env) as process:
                while process.poll() is None:
                    if event.wait(0.25):
                        process.terminate()
                        try:
                            process.wait(5)
                        except subprocess.TimeoutExpired:
                            process.kill()
                        return "stopped", "Canceled"
        require(
            process.returncode == 0,
            f"Conversion failed. Install requirements-export.txt and check runs/{job}/conversion.log.",
        )
        for file in ("model.zip", "manifest.json"):
            (folder / file).replace(root / file)
    queue.update(job, done=1)
    return "done", "Model package ready."


def package(folder, params):
    from ultralytics import YOLO, settings

    settings.update({"sync": False})
    weights = folder / "model.pt"
    with weights.open("rb") as stream:
        checksum = hashlib.file_digest(stream, "sha256").hexdigest()
    model = YOLO(str(weights))
    fmt = params["format"]
    target = Path(
        model.export(
            format=fmt,
            imgsz=params["size"],
            **({"simplify": False} if fmt in ("onnx", "engine") else {}),
            device=0 if fmt == "engine" else "cpu",
            verbose=False,
        )
    ).resolve()
    require(target.is_relative_to(folder) and target != folder and target != weights, "Invalid export path.")
    if fmt == "onnx":
        import onnx

        onnx.checker.check_model(str(target))
    manifest = folder / "manifest.json"
    manifest.write_text(
        json.dumps(
            dict(**params, labels=model.names, weightsSha256=checksum, entrypoint=target.name), indent=2
        )
    )
    with zipfile.ZipFile(folder / "model.zip", "w") as bundle:
        bundle.write(manifest, manifest.name)
        for file in target.rglob("*") if target.is_dir() else [target]:
            if file.is_file():
                bundle.write(file, file.relative_to(folder))


def inference(queue, pid, args):
    """One warm detector per host. Use the existing authenticated service and no additional port."""
    from .providers import normalize, predictor

    ws = queue.ws
    labels = ws.project(pid)["labels"]
    action = args["action"]
    with queue.inference_lock:
        live = queue.detector
        if action == "start_inference":
            cfg = normalize(
                dict(kind="yolo", model=args["model"], confidence=args.get("confidence", 0.25)), ws.models()
            )
            queue.weights(cfg["model"])
            detect = predictor(ws, cfg, labels)
            queue.detector = (pid, cfg, labels, detect)
            return dict(active=True, model=cfg["model"], project=pid)
        if action == "inference_status":
            if live and live[0] == pid:
                return dict(active=True, model=live[1]["model"], project=pid)
            return dict(active=False)
        require(live and live[0] == pid, "Start a model for this project first.")
        if action == "stop_inference":
            queue.detector = None
            return dict(active=False)
        require(live[2] == labels, "Classes changed. Restart the detector.")
        image = ws.image(args["id"])
        require(image["project"] == pid, "Choose an image in this project.")
        start = time.perf_counter()
        boxes = live[3](ws.path(image["digest"]))
        return dict(
            id=image["id"],
            model=live[1]["model"],
            boxes=boxes,
            latencyMs=round((time.perf_counter() - start) * 1000, 2),
        )


if __name__ == "__main__":
    package(Path(sys.argv[1]), json.loads(sys.argv[2]))
