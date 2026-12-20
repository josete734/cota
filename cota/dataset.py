"""Immutable dataset snapshots, shared by training and both export formats."""
import json
import os
import shutil
import zipfile

from .store import require
from .formats import exports, FORMATS


def prepare(snapshot, directory, workspace):
    labels = [v.split("=")[0] for v in snapshot["labels"]]
    categories = [dict(id=i+1, name=name) for i, name in enumerate(labels)]
    directory.mkdir(parents=True, exist_ok=True)
    (directory/"manifest.json").write_text(json.dumps(snapshot, ensure_ascii=False, indent=2))
    yaml = "train: images/train\nval: images/val\n"
    if any(v["split"]=="test" for v in snapshot["images"]):
        yaml += "test: images/test\n"
    (directory/"data.yaml").write_text(yaml + "names: " + json.dumps(labels, ensure_ascii=False) + "\n")
    for split in ("train", "val", "test"):
        images = directory/"images"/split
        annotations = directory/"labels"/split
        images.mkdir(parents=True, exist_ok=True)
        annotations.mkdir(parents=True, exist_ok=True)
        coco = dict(images=[], annotations=[], categories=categories)
        for photo in snapshot["images"]:
            if photo["split"] != split:
                continue
            iid = photo["id"]
            src, dst = workspace.path(photo["digest"]), images/f"{iid}.jpg"
            try:
                os.link(src, dst)
            except OSError:
                shutil.copyfile(src, dst)
            width, height = photo["width"], photo["height"]
            coco["images"].append(dict(id=iid,file_name=dst.relative_to(directory).as_posix(),
                                       width=width,height=height))
            lines = []
            for box in photo["boxes"]:
                index = labels.index(box["label"])
                x,y,w,h = (box[k] for k in ("x","y","w","h"))
                lines.append(f"{index} {x+w/2:.9f} {y+h/2:.9f} {w:.9f} {h:.9f}\n")
                bbox = [x*width,y*height,w*width,h*height]
                coco["annotations"].append(dict(id=len(coco["annotations"])+1, image_id=iid,
                    category_id=index+1, bbox=bbox, area=bbox[2]*bbox[3], iscrowd=0))
            (annotations/f"{iid}.txt").write_text("".join(lines))
        (directory/f"instances_{split}.json").write_text(json.dumps(coco, ensure_ascii=False))


def validate_training(snapshot):
    for split in ("train", "val"):
        require(any(i["split"] == split and i["boxes"] for i in snapshot["images"]),
                "Aprueba al menos una imagen con cajas en entrenamiento y otra en validación.")


def archive(snapshot, directory, workspace, target, kind="all"):
    require(kind in FORMATS, "Formato no admitido.")
    prepare(snapshot, directory, workspace)
    exports(snapshot,directory,kind)
    with zipfile.ZipFile(target, "w") as archive_file:
        for path in directory.rglob("*"):
            relative=path.relative_to(directory)
            if relative.parts[0] in ("labels","data.yaml") and kind not in ("all","yolo"):
                continue
            if path.name.startswith("instances_") and kind not in ("all","coco"):
                continue
            archive_file.write(path,relative)
