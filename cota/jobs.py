"""Bounded local execution. Never store provider credentials or raw provider errors."""
import json
import hashlib
import os
import shutil
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

from . import accounts, colab
from .dataset import prepare, validate_training
from .providers import normalize, predictor
from .store import Invalid, require


class Queue:
    def __init__(self, workspace):
        self.ws = workspace
        self.predictors = ThreadPoolExecutor(max_workers=4)
        self.trainer = ThreadPoolExecutor(max_workers=1)
        self.events = {}
        self.lock = threading.Lock()
        self.download = threading.Lock()

    def close(self):
        with self.lock:
            for event in self.events.values():
                event.set()
        self.trainer.shutdown()
        self.predictors.shutdown()

    def update(self, job, **fields):
        columns = ", ".join(f"{key}=?" for key in fields)
        with self.ws.db() as db:
            db.execute(f"UPDATE jobs SET {columns} WHERE id=?", [*fields.values(),job])

    def stop(self, job):
        with self.lock:
            event = self.events.get(job)
            require(event, "Job already finished.")
            event.set()
            self.update(job, status="stopping")

    def weights(self, filename):
        target = self.ws.root/"models"/filename
        with self.download:
            require(not target.is_symlink(), "Links to external weights are unsupported.")
            if not target.is_file():
                require(filename in ("yolo26n.pt","yolo11n.pt"), "Weights not found.")
                url = "https://github.com/ultralytics/assets/releases/download/v8.4.0/" + filename
                temp = target.with_suffix(".download")
                try:
                    with urlopen(url, timeout=60) as response, temp.open("wb") as file:
                        shutil.copyfileobj(response, file)
                    temp.replace(target)
                except OSError:
                    raise Invalid(f"Could not download {filename}. Copy the weights into data/models.") from None
        return target

    def submit(self, pid, kind, source, total, work, *args):
        with self.lock:
            require(len(self.events) < 32, "Queue full. Wait for a job to finish.")
            with self.ws.db() as db:
                job = db.execute("INSERT INTO jobs(project,kind,source,total) VALUES(?,?,?,?)",
                                 (pid,kind,source,total)).lastrowid
            event = self.events[job] = threading.Event()
            pool = self.trainer if kind == "train" else self.predictors
            pool.submit(self.execute, job, event, work, args)
        return job

    def execute(self, job, event, work, args):
        state = "done"
        message = ""
        cleanup_failed = False
        try:
            if not event.is_set():
                self.update(job, status="running")
                state, message = work(job, event, *args)
        except colab.CleanupError as exc:
            state, message, cleanup_failed = "error", str(exc), True
        except Invalid as exc:
            state, message = "error", str(exc)
        except Exception as exc:
            state, message = "error", f"Engine error ({type(exc).__name__}). Check your installation."
        finally:
            with self.lock:
                if event.is_set() and not cleanup_failed:
                    state, message = "stopped", "Canceled"
                self.update(job, status=state, message=message)
                del self.events[job]

    def predict(self, pid, configs, scope, image_id=None):
        require(isinstance(configs,list) and 1 <= len(configs) <= 6, "Choose 1 to 6 models.")
        configs = [normalize(accounts.credentials(cfg), self.ws.models()) for cfg in configs]
        labels = self.ws.project(pid)["labels"]
        require(scope in ("current", "pending", "all"), "Invalid selection.")
        with self.ws.db() as db:
            items = db.execute("SELECT id,digest,reviewed FROM images WHERE project=? ORDER BY id", (pid,))
            selected = [(r["id"], r["digest"]) for r in items if scope=="all"
                        or (scope=="current" and image_id==r["id"]) or (scope=="pending" and not r["reviewed"])]
        require(selected, "No matching images.")
        return [self.submit(pid,"predict",f'{cfg["kind"]} · {cfg["model"]}',len(selected),
                            self.detect,cfg,labels,selected) for cfg in configs]

    def detect(self, job, event, cfg, labels, selected):
        if cfg["kind"]=="yolo":
            self.weights(cfg["model"])
        detect = predictor(self.ws, cfg, labels)
        failures, last = 0, ""
        for done, (iid,digest) in enumerate(selected,1):
            if event.is_set():
                break
            boxes, error = [], ""
            try:
                boxes = detect(self.ws.path(digest))
            except Exception as exc:
                failures += 1
                last = error = str(exc) if isinstance(exc,Invalid) else "Could not process image."
            if event.is_set():
                break
            with self.ws.db() as db:
                db.execute("INSERT INTO predictions VALUES(?,?,?,?)", (job,iid,json.dumps(boxes),error))
            self.update(job, done=done, errors=failures, message=last)
            if error.startswith(("HTTP 401.", "HTTP 403.", "HTTP 429.")):
                return "error", error
        return ("error" if failures==len(selected) else "partial" if failures else "done"), last

    def train(self, pid, model, epochs, size, device, options=None, *, consent=False):
        snapshot = self.ws.snapshot(pid)
        validate_training(snapshot)
        require(model in self.ws.models(), "Invalid weights.")
        require(type(epochs) is int and 1 <= epochs <= 1000 and size in (128,320,640,960,1280)
                and device in ("cpu","mps","0",*colab.DEVICES), "Invalid training parameters.")
        if device in colab.DEVICES:
            require(consent is True, "Confirm the dataset transfer and use of Google Colab compute.")
            require(model in ("yolo26n.pt","yolo11n.pt"), "Colab requires official weights.")
            require(colab.executable(), "Google Colab CLI not found. Use the notebook.")
        params = dict(batch=2, seed=0, patience=20, mosaic=1.0, flip=.5, evaluate=False)
        if options is not None:
            require(isinstance(options,dict) and set(options)<=set(params),"Unsupported option.")
            params.update(options)
        for key,lo,hi in (("batch",1,128),("seed",0,2147483647),("patience",0,1000)):
            require(type(params[key]) is int and lo<=params[key]<=hi, f"Invalid parameter {key}")
        for key in ("mosaic","flip"):
            require(type(params[key]) in (int,float) and 0<=params[key]<=1,"Invalid augmentation.")
        require(type(params["evaluate"]) is bool,"Invalid evaluation setting.")
        if params["evaluate"]:
            require(any(i["split"]=="test" and i["boxes"] for i in snapshot["images"]),
                    "The test split needs at least one positive image.")
        data = [(i["digest"],i["split"],[{k:v for k,v in b.items() if k!="ref"} for b in i["boxes"]])
                for i in snapshot["images"]]
        labels = [r.split("=")[0] for r in snapshot["labels"]]
        version = hashlib.sha256(json.dumps([labels,data],sort_keys=True).encode()).hexdigest()[:12]
        cfg = dict(model=model,epochs=epochs,size=size,device=device,labels=labels,version=version,
                   images=len(data),boxes=sum(len(row[2]) for row in data),**params)
        return self.submit(pid,"train",f"{model} · {size}px · {device}",epochs,self.fit,snapshot,cfg)

    def fit(self, job, event, snapshot, cfg):
        run = self.ws.root/"runs"/str(job)
        prepare(snapshot,run/"dataset",self.ws)
        if cfg["device"] in colab.DEVICES:
            (run/"config.json").write_text(json.dumps(cfg,indent=2))
            colab.train(run, cfg, event, lambda **fields: self.update(job, **fields))
            if event.is_set():
                return "stopped", "Canceled"
        elif self.fit_local(job, event, run, cfg):
            return "stopped", "Canceled"
        best = run/"fit/weights/best.pt"
        name = f"cota-{job}.pt"
        target = self.ws.root/"models"/name
        require(not target.exists(), "Weights with that name already exist. Find best.pt in the run directory.")
        temp = target.with_suffix(".tmp")
        shutil.copyfile(best, temp)
        os.replace(temp,target)
        self.update(job, done=int((run/"progress").read_text()) if (run/"progress").exists() else cfg["epochs"])
        stats = json.loads((run/"metrics.json").read_text())
        metrics = " · ".join(f"{key.split('/')[-1]} {value:.3f}" for key,value in stats.items())
        return "done", f"{name} · {metrics}"

    def fit_local(self, job, event, run, cfg):
        weights = self.weights(cfg["model"])
        with weights.open("rb") as file:
            cfg["weightsSha256"]=hashlib.file_digest(file,"sha256").hexdigest()
        (run/"config.json").write_text(json.dumps(cfg,indent=2))
        command = [sys.executable,"-m","cota.train",str(run),str(weights)]
        with (run/"train.log").open("w") as log:
            process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT,
                                       cwd=Path(__file__).resolve().parents[1])
            try:
                previous = 0
                while process.poll() is None:
                    if event.wait(.5):
                        process.terminate()
                        try:
                            process.wait(8)
                        except subprocess.TimeoutExpired:
                            process.kill()
                        return True
                    if (run/"progress").exists():
                        epoch = int((run/"progress").read_text())
                        if epoch != previous:
                            self.update(job, done=epoch)
                            previous = epoch
            finally:
                if process.poll() is None:
                    process.kill()
                process.wait()
        require(not process.returncode and (run/"fit/weights/best.pt").exists(),
                f"See runs/{job}/train.log. Check the device and available memory.")
        return False
