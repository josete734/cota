"""Immutable dataset snapshots, shared by training and both export formats."""
import hashlib
import io
import json
import os
import re
import shutil
import zipfile

from PIL import Image, ImageOps, UnidentifiedImageError

from .store import Invalid, catalog, clean, require, valid_box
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


def backup(workspace, pid, target):
    """Portable project copy compatible with the browser backup format."""
    snapshot = workspace.snapshot(pid, include_pending=True)
    with workspace.db() as db:
        settings = db.execute(
            "SELECT description FROM project_settings WHERE project=?", (pid,)
        ).fetchone()
    images = []
    for photo in snapshot["images"]:
        row = dict(photo)
        row.update(project=pid, count=len(photo["boxes"]), predictions=0)
        images.append(row)
    document = dict(
        format="cota-web-1",
        name=snapshot["name"],
        labels=snapshot["labels"],
        description=settings[0] if settings else "",
        images=images,
    )
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as output:
        output.writestr("project.json", json.dumps(document, ensure_ascii=False))
        for photo in snapshot["images"]:
            output.write(workspace.path(photo["digest"]), f"photos/{photo['id']}.jpg")


def _restore_source(value):
    if value is None:
        return None
    require(isinstance(value, dict), "Procedencia inválida.")
    source = value.get("source", "")
    require(
        value.get("provider") in ("commons", "met", "synthetic")
        and isinstance(source, str)
        and (
            not source
            or re.match(
                r"https://(commons[.]wikimedia[.]org|www[.]metmuseum[.]org)/", source
            )
        )
        and all(
            isinstance(value.get(key, ""), str)
            for key in ("title", "license", "author")
        ),
        "Procedencia no admitida.",
    )
    return value


def restore(workspace, data):
    """Validate the complete copy before creating a project, without extracting the ZIP."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            infos = archive.infolist()
            require(
                len({item.filename for item in infos}) == len(infos),
                "La copia contiene entradas repetidas.",
            )
            require(
                len(infos) <= 5001 and sum(i.file_size for i in infos) <= 512 * 1024**2,
                "La copia supera 5.000 imágenes o 512 MB descomprimidos.",
            )
            require(
                all(not item.flag_bits & 1 for item in infos),
                "No se admiten copias cifradas.",
            )
            require(
                "project.json" in archive.namelist()
                and archive.getinfo("project.json").file_size <= 4_000_000,
                "Falta project.json.",
            )
            document = json.loads(archive.read("project.json"))
            require(
                isinstance(document, dict)
                and document.get("format") == "cota-web-1"
                and isinstance(document.get("name"), str)
                and isinstance(document.get("description"), str)
                and isinstance(document.get("labels"), list)
                and isinstance(document.get("images"), list)
                and len(document["images"]) <= 5000,
                "Elige una copia de proyecto de Cota.",
            )
            names = [rule.split("=")[0] for rule in catalog(document["labels"])]
            if document["description"]:
                clean(document["description"], 180)
            prepared, seen = [], set()
            digests, groups = set(), {}
            for row in document["images"]:
                require(
                    isinstance(row, dict)
                    and type(row.get("id")) is int
                    and row["id"] > 0
                    and row["id"] not in seen
                    and isinstance(row.get("digest"), str)
                    and re.fullmatch(r"[a-f0-9]{64}", row["digest"])
                    and isinstance(row.get("name"), str)
                    and isinstance(row.get("batch"), str)
                    and row.get("split") in ("train", "val", "test")
                    and type(row.get("reviewed")) in (int, bool)
                    and row["reviewed"] in (0, 1)
                    and isinstance(row.get("boxes"), list),
                    "Metadatos de imagen inválidos.",
                )
                seen.add(row["id"])
                require(
                    row["digest"] not in digests,
                    "La copia contiene imágenes duplicadas.",
                )
                digests.add(row["digest"])
                require(
                    not row["batch"]
                    or row["batch"] not in groups
                    or groups[row["batch"]] == row["split"],
                    "Un grupo mezcla particiones en la copia.",
                )
                if row["batch"]:
                    groups[row["batch"]] = row["split"]
                blob = archive.read(f"photos/{row['id']}.jpg")
                require(
                    0 < len(blob) <= 32 * 1024**2
                    and hashlib.sha256(blob).hexdigest() == row["digest"],
                    "Una imagen no coincide con la copia.",
                )
                # Decode now so a damaged later image cannot leave a partially restored project.
                with Image.open(io.BytesIO(blob), formats=["JPEG"]) as raw:
                    require(
                        raw.width * raw.height <= 36_000_000
                        and not getattr(raw, "is_animated", False),
                        "Imagen demasiado grande o animada.",
                    )
                    ImageOps.exif_transpose(raw).convert("RGB")
                boxes = [
                    valid_box(
                        {key: value for key, value in box.items() if key != "ref"},
                        names,
                    )
                    for box in row["boxes"]
                ]
                prepared.append(
                    (row, blob, boxes, _restore_source(row.get("provenance")))
                )
        pid = workspace.create(document["name"], document["labels"])
        if document["description"]:
            workspace.configure(pid, {"description": document["description"]})
        count = 0
        for row, blob, boxes, provenance in prepared:
            item = workspace.add_image(
                pid,
                row["name"],
                blob,
                row["batch"],
                provenance=provenance,
                boxes=boxes,
                partition=row["split"],
            )
            if row["reviewed"]:
                workspace.review(item["id"], 0, boxes, True, row["split"])
            count += len(boxes)
        return dict(id=pid, added=len(prepared), boxes=count)
    except Invalid:
        raise
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        AttributeError,
        zipfile.BadZipFile,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        SyntaxError,
    ):
        raise Invalid("No se pudo leer la copia del proyecto.") from None
