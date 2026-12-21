"""Metrics from reviewed boxes and the actual Ultralytics training log."""
import csv
import json
import math
import zipfile
from collections import Counter

from .store import require


def summary(ws, pid):
    snapshot = ws.snapshot(pid, include_pending=True)
    split = ("train","val","test")
    classes = {rule.split("=")[0]:dict(train=0,val=0,test=0,images=0) for rule in snapshot["labels"]}
    class_images = {label:set() for label in classes}
    counts = {key:dict(images=0,boxes=0,negative=0) for key in split}
    heat = [[0]*10 for _ in range(6)]
    tiny, duplicates, negative, groups, origins = [], [], [], set(), Counter()
    areas = [0,0,0]
    accepted = total = reviewed = 0
    for image in snapshot["images"]:
        if not image["reviewed"]:
            continue
        reviewed+=1
        groups.add(image["batch"] or image["id"])
        origin = image.get("provenance")
        origins[origin["provider"] if origin else "local"]+=1
        part = image["split"]
        row = counts[part]
        row["images"]+=1
        boxes = image["boxes"]
        if not boxes:
            negative.append(image["id"])
            row["negative"]+=1
        for label in {b["label"] for b in boxes}:
            classes[label]["images"]+=1
            class_images[label].add(image["id"])
        seen=set()
        for b in boxes:
            classes[b["label"]][part]+=1
            row["boxes"]+=1
            total+=1
            accepted+=int(bool(b.get("ref")))
            area=b["w"]*b["h"]
            areas[0 if area<.01 else 1 if area<.1 else 2]+=1
            heat[min(5,int((b["y"]+b["h"]/2)*6))][min(9,int((b["x"]+b["w"]/2)*10))]+=1
            if min(b["w"]*image["width"], b["h"]*image["height"])<4:
                tiny.append(image["id"])
            key=(b["label"],*(round(b[k],5) for k in ("x","y","w","h")))
            if key in seen:
                duplicates.append(image["id"])
            seen.add(key)
    missing = {p:[label for label,row in classes.items() if not row[p]] for p in split}
    return dict(reviewed=reviewed, total=len(snapshot["images"]), boxes=total, accepted=accepted,
                negative=negative, counts=counts, classes=[dict(name=k,**v) for k,v in classes.items()],
                heat=heat, areas=areas, groups=len(groups), origins=origins, missing=missing,
                tiny=sorted(set(tiny)),duplicates=sorted(set(duplicates)),
                classImages={label:sorted(ids) for label,ids in class_images.items()},
                ready=bool(counts["train"]["boxes"] and counts["val"]["boxes"]))


def finite(value):
    try:
        n=float(value)
        return n if math.isfinite(n) else None
    except (ValueError,TypeError):
        return None


def read_run(ws, pid, job):
    with ws.db() as db:
        row=db.execute("SELECT * FROM jobs WHERE project=? AND id=? AND kind='train'",(pid,job)).fetchone()
        require(row,"Unknown training run.")
    root=ws.root/"runs"/str(job)
    csv_path=root/"fit/results.csv"
    if not csv_path.is_file():
        csv_path=root/"live.csv"
    series=[]
    fields={"precision":"metrics/precision(B)","recall":"metrics/recall(B)","map50":"metrics/mAP50(B)",
            "map":"metrics/mAP50-95(B)","loss":"train/box_loss","valLoss":"val/box_loss"}
    if csv_path.is_file():
        with csv_path.open() as stream:
            for entry in csv.DictReader(stream,skipinitialspace=True):
                values={str(k).strip():v for k,v in entry.items()}
                epoch=finite(values.get("epoch"))
                if not epoch or epoch>row["total"] or None in entry.values():
                    continue
                series.append({"epoch":epoch,**{key:finite(values.get(k)) for key,k in fields.items()}})
    def read(name):
        try:
            return json.loads((root/name).read_text())
        except (FileNotFoundError,json.JSONDecodeError):
            return None
    return dict(series=series,config=read("config.json"),validation=read("validation.json"),test=read("test.json"))

def model_package(ws, job, target):
    """Export model and training evidence without bundling images or local logs."""
    with ws.db() as db:
        row=db.execute("SELECT id FROM jobs WHERE id=? AND kind='train' AND status='done'", (job,)).fetchone()
        require(row, "Training is still in progress.")
    run=ws.root/"runs"/str(job)
    weights=run/"fit/weights/best.pt"
    require(weights.is_file(), "Could not find weights.")
    with zipfile.ZipFile(target,"w") as archive:
        archive.write(weights,"best.pt")
        for filename in ("config.json","validation.json","test.json","metrics.json","fit/results.csv","dataset/data.yaml"):
            path=run/filename
            if path.is_file():
                archive.write(path,path.name)
