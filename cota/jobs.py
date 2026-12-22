"""Bounded local execution. Never store provider credentials or raw provider errors."""
import json
import hashlib
import os
import platform
import shutil
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import cache
from pathlib import Path
from urllib.request import urlopen

from . import accounts, agent, colab
from .dataset import prepare, validate_training
from .providers import normalize, predictor, save
from .store import Invalid, require


@cache
def devices():
    """Training devices on this computer. PyTorch loads only when an NVIDIA driver is installed."""
    if sys.platform == "darwin" and platform.machine() == "arm64":
        return ["cpu", "mps"]
    if shutil.which("nvidia-smi"):
        import torch
        if torch.cuda.is_available():
            return ["cpu", "0"]
    return ["cpu"]


class Queue:
    def __init__(self, workspace):
        self.ws = workspace
        self.predictors = ThreadPoolExecutor(max_workers=4)
        self.trainer = ThreadPoolExecutor(max_workers=1)
        self.events = {}
        self.futures = {}
        self.lock = threading.RLock()
        self.download = threading.Lock()
        self.inference_lock=threading.Lock()
        self.detector=None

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
            if self.futures[job].cancel():
                # It was still waiting for the job ahead, so nothing else will close it.
                self.update(job, status="stopped", message="Canceled")
                self.forget(job)
            else:
                self.update(job, status="stopping")

    def forget(self, job):
        del self.events[job]
        del self.futures[job]

    def weights(self, filename):
        target = self.ws.root/"models"/filename
        with self.download:
            require(not target.is_symlink(), "Links to external weights are unsupported.")
            if not target.is_file():
                require(filename in ("yolo26n.pt","yolo26x.pt","yolo11n.pt","yoloe-26n-seg.pt"), "Weights not found.")
                url = "https://github.com/ultralytics/assets/releases/download/v8.4.0/" + filename
                temp = target.with_suffix(".download")
                try:
                    with urlopen(url, timeout=60) as response, temp.open("wb") as file:
                        save(response, file)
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
                if work==self.detect and args[0]["kind"]=="yolo":
                    cfg={k:v for k,v in args[0].items() if k in ("kind","model","confidence","tile")}
                    db.execute("INSERT INTO prediction_requests VALUES(?,?,?)",
                               (job,json.dumps(cfg),json.dumps([r[0] for r in args[2]])))
            event = self.events[job] = threading.Event()
            pool = self.trainer if kind in ("train","export","benchmark","arena") else self.predictors
            self.futures[job] = pool.submit(self.execute, job, event, work, args)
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
                self.forget(job)

    def selection(self, pid, scope, image_id=None):
        require(scope in ("current", "pending", "all", "selection"), "Invalid selection.")
        if scope=="selection":
            require(isinstance(image_id,list) and 1<=len(image_id)<=1000 and all(type(i) is int for i in image_id)
                    and len(image_id)==len(set(image_id)), "Choose distinct image IDs.")
            image_id = set(image_id)
        with self.ws.db() as db:
            items = db.execute("SELECT id,digest,reviewed FROM images WHERE project=? ORDER BY id", (pid,))
            selected = [(r["id"], r["digest"]) for r in items if scope=="all"
                        or (scope=="current" and image_id==r["id"]) or (scope=="pending" and not r["reviewed"])
                        or (scope=="selection" and r["id"] in image_id)]
        require(scope!="selection" or len(selected)==len(image_id), "Selection contains unknown images.")
        require(selected, "No matching images.")
        return selected

    def predict(self, pid, configs, scope, image_id=None, *, budget=None):
        require(isinstance(configs,list) and 1 <= len(configs) <= 6, "Choose 1 to 6 models.")
        configs = [normalize(accounts.credentials(cfg), self.ws.models()) for cfg in configs]
        labels = self.ws.project(pid)["labels"]
        selected = self.selection(pid,scope,image_id)
        quote = agent.estimate(configs,len(selected),budget or {})
        require(quote["withinBudget"], "Remote call or estimated cost limit exceeded. Check cota_estimate_cost and the limits set in the connector.")
        with self.lock:
            require(len(self.events)+len(configs)<=32, "Queue full. Wait for a job to finish.")
            jobs=[self.submit(pid,"predict",f'{cfg["kind"]} · {cfg["model"]}',len(selected),
                              self.detect,cfg,labels,selected) for cfg in configs]
        return dict(jobs=jobs,**quote) if budget is not None else jobs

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
        recipe = dict(model=model,epochs=epochs,size=size,device=device,options=options,consent=consent)
        return self.matrix(pid,[recipe])[0]

    def matrix(self,pid,recipes,*,snapshot=None):
        snapshot = snapshot or self.ws.snapshot(pid)
        validate_training(snapshot)
        configs = [self.recipe(snapshot,**recipe) for recipe in recipes]
        with self.lock:
            require(len(self.events)+len(configs)<=32, "Queue full. Wait for a job to finish.")
            return [self.submit(pid,"train",f"{c['model']} · {c['size']}px · {c['device']}",c["epochs"],
                                self.fit,snapshot,c) for c in configs]

    def recipe(self,snapshot,model,epochs,size,device,options=None,consent=False):
        require(model in self.ws.models(), "Invalid weights.")
        require(type(epochs) is int and 1 <= epochs <= 1000 and size in (128,320,640,960,1280),
                "Invalid training parameters.")
        require(device in (*devices(),*colab.DEVICES),
                f"Unavailable training device. This computer has: {', '.join(devices())}.")
        if device in colab.DEVICES:
            require(consent is True, "Confirm the dataset transfer and use of Google Colab compute.")
            require(model in ("yolo26n.pt","yolo26x.pt","yolo11n.pt"), "Colab requires official weights.")
            require(colab.executable(), "Google Colab CLI not found. Use the notebook.")
        params = dict(batch=2, seed=0, patience=20, mosaic=1.0, flip=.5, evaluate=False, tile=False)
        resume = None
        if options is not None:
            require(isinstance(options,dict) and set(options)<=set(params)|{"resume"},"Unsupported option.")
            supplied = options.copy()
            if "resume" in supplied:
                resume = supplied.pop("resume")
                require(type(resume) is int and 0 < resume < 2**63 and device in colab.DEVICES,
                        "Choose an interrupted Colab run.")
            params.update(supplied)
        for key,lo,hi in (("batch",1,128),("seed",0,2147483647),("patience",0,1000)):
            require(type(params[key]) is int and lo<=params[key]<=hi, f"Invalid parameter {key}")
        for key in ("mosaic","flip"):
            require(type(params[key]) in (int,float) and 0<=params[key]<=1,"Invalid augmentation.")
        require(type(params["evaluate"]) is bool,"Invalid evaluation setting.")
        require(params["tile"] is False or (device not in colab.DEVICES and type(params["tile"]) is int and
                params["tile"] in (320,640,960,1280)), "Choose a local device and supported tile size.")
        if params["evaluate"]:
            require(any(i["split"]=="test" and i["boxes"] for i in snapshot["images"]),
                    "The test split needs at least one positive image.")
        data = [(i["digest"],i["split"],[{k:v for k,v in b.items() if k!="ref"} for b in i["boxes"]])
                for i in snapshot["images"]]
        labels = [r.split("=")[0] for r in snapshot["labels"]]
        version = hashlib.sha256(json.dumps([labels,data],sort_keys=True).encode()).hexdigest()[:12]
        cfg = dict(model=model,epochs=epochs,size=size,device=device,labels=labels,version=version,
                   images=len(data),boxes=sum(len(row[2]) for row in data),**params)
        if resume is not None:
            with self.ws.db() as db:
                row = db.execute("""SELECT status FROM jobs WHERE id=? AND project=? AND kind='train'""",
                                 (resume, snapshot["id"])).fetchone()
            require(row and row["status"] in ("error","stopped"), "Choose an interrupted Colab run.")
            previous = self.ws.root/"runs"/str(resume)
            require((previous/"config.json").is_file(), "No previous configuration.")
            original = json.loads((previous/"config.json").read_text())
            original.pop("resume", None)
            require(original == cfg, "Resume requires the same dataset and training settings.")
            colab.checkpoint_files(previous)
            cfg["resume"] = resume
        return cfg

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
        names = {"metrics/mAP50(B)":"mAP50", "metrics/mAP50-95(B)":"mAP50–95"}
        return "done", " · ".join([name, *(f"{label} {stats[key]:.3f}" for key,label in names.items() if key in stats)])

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

    def resume_local(self, pid, job):
        """Retry missing or failed images in a new job. No credentials or external calls."""
        with self.ws.db() as db:
            row=db.execute("""SELECT config,selection,status FROM prediction_requests r JOIN jobs j
                              ON j.id=r.job WHERE r.job=? AND j.project=?""",(job,pid)).fetchone()
            require(row and row["status"] in ("partial","error","stopped"),
                    "Choose a stopped or failed local YOLO job with a saved selection.")
            complete={r[0] for r in db.execute("SELECT image FROM predictions WHERE job=? AND error=''",(job,))}
            current={r[0] for r in db.execute("SELECT id FROM images WHERE project=?",(pid,))}
        ids=[i for i in json.loads(row["selection"]) if i in current and i not in complete]
        require(ids,"No unfinished images remain.")
        return dict(jobs=self.predict(pid,[json.loads(row["config"])],"selection",ids),remaining=len(ids))
