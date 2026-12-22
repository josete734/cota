"""Immutable dataset snapshots, shared by training and both export formats."""
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import zipfile
from contextlib import suppress

from PIL import Image, ImageOps, UnidentifiedImageError

from .store import Invalid, catalog, clean, require, valid_box
from .formats import exports, location, open_zip, FORMATS


def prepare(snapshot, directory, workspace):
    labels = [v.split("=")[0] for v in snapshot["labels"]]
    categories = [dict(id=i+1, name=name) for i, name in enumerate(labels)]
    directory.mkdir(parents=True, exist_ok=True)
    (directory/"manifest.json").write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
    yaml = "train: images/train\nval: images/val\n"
    if any(v["split"]=="test" for v in snapshot["images"]):
        yaml += "test: images/test\n"
    (directory/"data.yaml").write_text(yaml + "names: " + json.dumps(labels, ensure_ascii=False) + "\n", encoding="utf-8")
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
                item = coco["annotations"][-1]
                for field in ("polygon","keypoints"):
                    if field not in box:
                        continue
                    points = [((x+u*w)*width,(y+v*h)*height) for u,v in box[field]]
                    if field=="polygon":
                        item["segmentation"] = [[z for p in points for z in p]]
                        item["area"] = abs(sum(u*points[j-1][1]-v*points[j-1][0]
                                               for j,(u,v) in enumerate(points)))/2
                    else:
                        item["keypoints"] = [z for u,v in points for z in (u,v,2)]
                        item["num_keypoints"] = len(points)
            (annotations/f"{iid}.txt").write_text("".join(lines))
        (directory/f"instances_{split}.json").write_text(json.dumps(coco, ensure_ascii=False), encoding="utf-8")


def validate_training(snapshot):
    for split in ("train", "val"):
        require(any(i["split"] == split and i["boxes"] for i in snapshot["images"]),
                "Approve at least one image with boxes in each of the training and validation splits.")


def archive(snapshot, directory, workspace, target, kind="all"):
    require(kind in FORMATS, "Unsupported format.")
    prepare(snapshot, directory, workspace)
    exports(snapshot,directory,kind)
    labels = [v.split("=")[0] for v in snapshot["labels"]]
    if kind in ("segment","obb","classify"):
        for image in snapshot["images"]:
            split, iid = image["split"], image["id"]
            if kind=="classify":
                path=directory/location(snapshot,image,kind)
                path.parent.mkdir(parents=True,exist_ok=True)
                (directory/"images"/split/f"{iid}.jpg").replace(path)
                continue
            lines=[]
            for b in image["boxes"]:
                points=b.get("polygon")
                require(points and (kind!="obb" or len(points)==4),
                        f"Image #{iid} needs a polygon for each object and four corners for OBB.")
                values=[v for u,vv in points for v in (b["x"]+b["w"]*u,b["y"]+b["h"]*vv)]
                lines.append(" ".join(map(str,[labels.index(b["label"]),*values]))+"\n")
            (directory/"labels"/split/f"{iid}.txt").write_text("".join(lines))
        if kind=="classify":
            (directory/"classes.json").write_text(json.dumps({f"class-{i:03d}":c for i,c in enumerate(labels)}))
    with zipfile.ZipFile(target, "w") as archive_file:
        for path in directory.rglob("*"):
            relative=path.relative_to(directory)
            if kind=="classify" and path.is_dir():
                continue
            if relative.parts[0] in ("labels","data.yaml") and kind not in ("all","yolo","segment","obb"):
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


CLEAN = {"jfif", "jfif_version", "jfif_unit", "jfif_density", "dpi", "comment"}


def _restore_source(value):
    if value is None:
        return None
    require(isinstance(value, dict), "Invalid source information.")
    if value.get("provider")=="orthophoto":
        from .aerial import bounds
        bounds(value.get("bounds"))
        offset=value.get("offset")
        require(isinstance(offset,list) and len(offset)==2 and all(type(n) is int and n>=0 for n in offset)
                and re.fullmatch(r"[a-f0-9]{64}",value.get("originalSha256","")), "Invalid tile coordinates.")
    source = value.get("source", "")
    require(
        value.get("provider") in ("commons", "met", "synthetic","orthophoto")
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
        "Unsupported source.",
    )
    return value


def restore(workspace, data):
    """Validate the complete copy before creating a project, without extracting the ZIP."""
    try:
        with open_zip(data) as archive:
            infos = archive.infolist()
            require(
                len({item.filename for item in infos}) == len(infos),
                "Duplicate entries in backup.",
            )
            require(
                all(not item.flag_bits & 1 for item in infos),
                "Encrypted backups are unsupported.",
            )
            require("project.json" in archive.namelist(), "Choose a Cota project backup.")
            require(
                archive.getinfo("project.json").file_size <= 256 * 1024**2,
                "The backup lists more than 256 MiB of annotations.",
            )
            document = json.loads(archive.read("project.json"))
            require(
                isinstance(document, dict)
                and document.get("format") == "cota-web-1"
                and isinstance(document.get("name"), str)
                and isinstance(document.get("description"), str)
                and isinstance(document.get("labels"), list)
                and isinstance(document.get("images"), list),
                "Choose a Cota project backup.",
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
                    "Invalid image metadata.",
                )
                seen.add(row["id"])
                require(
                    row["digest"] not in digests,
                    "Duplicate images in backup.",
                )
                digests.add(row["digest"])
                require(
                    not row["batch"]
                    or row["batch"] not in groups
                    or groups[row["batch"]] == row["split"],
                    "A group spans multiple splits in the backup.",
                )
                if row["batch"]:
                    clean(row["batch"])
                    groups[row["batch"]] = row["split"]
                blob = archive.read(f"photos/{row['id']}.jpg")
                require(
                    0 < len(blob) <= 32 * 1024**2
                    and hashlib.sha256(blob).hexdigest() == row["digest"],
                    "An image does not match the backup.",
                )
                # Decode now so a damaged later image cannot leave a partially restored project.
                with Image.open(io.BytesIO(blob), formats=["JPEG"]) as raw:
                    require(
                        raw.width * raw.height <= 36_000_000
                        and not getattr(raw, "is_animated", False),
                        "Image is too large or animated.",
                    )
                    ImageOps.exif_transpose(raw).convert("RGB")
                    # Backups hold photos Cota already normalized. Anything else is normalized again.
                    encoded = raw.mode == "RGB" and not raw.getexif() and set(raw.info) <= CLEAN
                boxes = [
                    valid_box(
                        {key: value for key, value in box.items() if key != "ref"},
                        names,
                    )
                    for box in row["boxes"]
                ]
                prepared.append(
                    (row, encoded, boxes, _restore_source(row.get("provenance")))
                )
            pid = workspace.create(document["name"], document["labels"])
            if document["description"]:
                workspace.configure(pid, {"description": document["description"]})
            count = 0
            try:
                for row, encoded, boxes, provenance in prepared:
                    item = workspace.add_image(
                        pid,
                        row["name"],
                        archive.read(f"photos/{row['id']}.jpg"),
                        row["batch"],
                        provenance=provenance,
                        boxes=boxes,
                        partition=row["split"],
                        encoded=encoded,
                    )
                    if row["reviewed"]:
                        workspace.review(item["id"], 0, boxes, True, row["split"])
                    count += len(boxes)
            except BaseException:
                # A full disk must not leave half a project behind.
                with suppress(sqlite3.Error):
                    workspace.configure(pid, {"archived": True})
                    workspace.delete(pid)
                raise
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
        raise Invalid("Could not read project backup.") from None
