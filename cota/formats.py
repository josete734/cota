"""Portable annotations. ZIP input is read in place, never extracted."""
import csv
import io
import json
import math
import re
import zipfile
from pathlib import PurePosixPath
from xml.etree import ElementTree as ET

from PIL import Image

from .store import Invalid, aliases, require, valid_box

FORMATS = ("all","yolo","coco","voc","csv","segment","obb","classify")
SPLITS = {"train":"train","val":"val","valid":"val","validation":"val","test":"test"}


def cell(text):
    if isinstance(text,str) and text.lstrip().startswith(("=","+","-","@","\t","\r")):
        return "'"+text
    return text


def exports(snapshot, directory, kind):
    with (directory/"sources.csv").open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file)
        keys = ["provider","title","author","license","licenseUrl","source","url","retrieved","originalSha256"]
        writer.writerow(["image","name","group","sha256", *keys])
        for item in snapshot["images"]:
            origin = item.get("provenance") or {}
            writer.writerow([f'images/{item["split"]}/{item["id"]}.jpg',cell(item["name"]),cell(item["batch"]),
                             item["digest"],*[cell(origin.get(key,"")) for key in keys]])
    if kind in ("all","csv"):
        with (directory/"annotations.csv").open("w",newline="",encoding="utf-8") as file:
            writer = csv.writer(file)
            writer.writerow(["filename","width","height","class","xmin","ymin","xmax","ymax","source_ref"])
            for item in snapshot["images"]:
                w,h = item["width"],item["height"]
                prefix = [f'images/{item["split"]}/{item["id"]}.jpg',w,h]
                if not item["boxes"]:
                    writer.writerow(prefix+[""]*6)
                for b in item["boxes"]:
                    writer.writerow(prefix+[cell(b["label"]),b["x"]*w,b["y"]*h,(b["x"]+b["w"])*w,
                                            (b["y"]+b["h"])*h,b.get("ref","")])
    if kind in ("all","voc"):
        for item in snapshot["images"]:
            split, iid = item["split"],item["id"]
            path = directory/"Annotations"/split
            path.mkdir(parents=True,exist_ok=True)
            root = ET.Element("annotation")
            ET.SubElement(root,"folder").text=f"images/{split}"
            ET.SubElement(root,"filename").text=f"{iid}.jpg"
            size=ET.SubElement(root,"size")
            w,h = item["width"],item["height"]
            for key,number in (("width",w),("height",h),("depth",3)):
                ET.SubElement(size,key).text=str(number)
            for b in item["boxes"]:
                obj=ET.SubElement(root,"object")
                ET.SubElement(obj,"name").text=b["label"]
                for key,val in (("pose","Unspecified"),("truncated","0"),("difficult","0")):
                    ET.SubElement(obj,key).text=val
                coords=ET.SubElement(obj,"bndbox")
                for axis,length,extent in (("x",w,"w"),("y",h,"h")):
                    low=min(length,math.floor(b[axis]*length)+1)
                    high=min(length,math.ceil((b[axis]+b[extent])*length))
                    ET.SubElement(coords,axis+"min").text=str(low)
                    ET.SubElement(coords,axis+"max").text=str(max(low,high))
            ET.indent(root)
            ET.ElementTree(root).write(path/f"{iid}.xml", encoding="utf-8",xml_declaration=True)


def names_from_yaml(data):
    # Recognize simple data.yaml names only, without invoking a YAML object loader.
    match = re.search(r"^names:[ \t]*(.*)$",data,re.MULTILINE)
    if not match:
        return []
    inline = match[1].strip()
    if inline.startswith("[") and inline.endswith("]"):
        try:
            return json.loads(inline)
        except json.JSONDecodeError:
            return [s.strip().strip("'\"") for s in inline[1:-1].split(",")]
    result=[]
    for line in data[match.end():].splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        entry = re.fullmatch(r"\s*(?:(\d+):|-)\s+(.+)",line)
        if not entry:
            break
        require(entry[1] is None or int(entry[1])==len(result),"YOLO class indices must be consecutive.")
        result.append(entry[2].strip().strip("'\""))
    return result


def detect_split(path):
    for part in reversed(PurePosixPath(path).parts[:-1]):
        if part.lower() in SPLITS:
            return SPLITS[part.lower()]
    return None


def yolo_rows(z, names, mapping, project):
    classes = None
    for name in sorted(names):
        base = PurePosixPath(name).name
        if base in ("data.yaml","data.yml","classes.txt"):
            raw = z.read(name).decode("utf-8-sig")
            classes = raw.splitlines() if base=="classes.txt" else names_from_yaml(raw)
            require(classes and isinstance(classes,list), "Supply a list or numbered names in data.yaml, or use classes.txt.")
            break
    if classes is None:
        classes = [s.split("=")[0] for s in project["labels"]]
    require(all(isinstance(s,str) and s.strip().casefold() in mapping for s in classes),
            "Unknown classes. Add them as classes or aliases first.")
    matched=set()
    for name in sorted(names):
        p = PurePosixPath(name)
        if p.suffix.lower() not in (".jpeg",".jpg",".png",".webp"):
            continue
        parts = ["labels" if part=="images" else part for part in p.parts]
        text = str(PurePosixPath(*parts).with_suffix(".txt"))
        boxes = []
        if text in names:
            matched.add(text)
            for line in z.read(text).decode("utf-8-sig").splitlines():
                if not line.strip():
                    continue
                values = line.split()
                require(len(values)==5, "YOLO detection needs a class and four coordinates.")
                cls = int(values[0])
                require(0<=cls<len(classes), "Class index out of range.")
                cx,cy,w,h = map(float,values[1:])
                x,y = cx-w/2,cy-h/2
                require(min(x,y)>=-1e-6 and x+w<=1.000001 and y+h<=1.000001, "YOLO box outside image bounds.")
                x,y=max(0,x),max(0,y)
                boxes.append(dict(label=mapping[classes[cls].strip().casefold()],x=x,y=y,
                                  w=min(1-x,w),h=min(1-y,h)))
        yield name,boxes,detect_split(name),None
    require(matched, "No labels next to the images or in labels/.")
    require(not any("labels" in PurePosixPath(f).parts and f.endswith(".txt") and f not in matched
                    for f in names), "A YOLO label file has no matching image.")


def coco_rows(z,names,mapping):
    files = [n for n in names if n.lower().endswith(".json") and PurePosixPath(n).name!="manifest.json"]
    require(files,"Missing COCO JSON file.")
    for file in sorted(files):
        obj = json.loads(z.read(file))
        if not isinstance(obj,dict) or not all(k in obj for k in ("images","categories","annotations")):
            continue
        categories = {c["id"]:c["name"].casefold() for c in obj["categories"]}
        images = {i["id"]:i for i in obj["images"]}
        require(len(images)==len(obj["images"]), "Duplicate image IDs.")
        boxes = {i:[] for i in images}
        for a in obj["annotations"]:
            im = images[a["image_id"]]
            label = mapping.get(categories[a["category_id"]])
            require(label,"Unknown COCO category. Add an alias to the project.")
            x,y,w,h = a["bbox"]
            boxes[a["image_id"]].append(dict(label=label,x=x/im["width"],y=y/im["height"],
                                             w=w/im["width"],h=h/im["height"]))
            box = boxes[a["image_id"]][-1]
            for field,stride in (("segmentation",2),("keypoints",3)):
                raw = a.get(field)
                if field=="segmentation" and isinstance(raw,list) and len(raw)==1:
                    raw = raw[0]
                if not isinstance(raw,list) or not raw or not all(type(v) in (int,float) for v in raw):
                    continue
                require(w>0 and h>0 and len(raw)%stride==0,"Invalid COCO shape.")
                points = [[min(1,max(0,(raw[k]-x)/w)),min(1,max(0,(raw[k+1]-y)/h))]
                          for k in range(0,len(raw),stride) if stride==2 or raw[k+2]>0]
                if points and len(points)<=(512 if stride==2 else 128):
                    box["polygon" if stride==2 else field]=points
        for iid, im in images.items():
            name = im["file_name"]
            candidate = str(PurePosixPath(file).parent/name)
            if candidate in names:
                name=candidate
            if name not in names:
                matches=[n for n in names if n.endswith("/"+name)]
                require(len(matches)==1,"Missing or ambiguous COCO image.")
                name=matches[0]
            split=detect_split(name) or detect_split(file)
            if not split:
                match=re.search(r"instances_(train|val|test)",PurePosixPath(file).name)
                split=match[1] if match else None
            yield name,boxes[iid],split,(im["width"],im["height"])


def import_zip(ws,pid,data,kind):
    require(kind in ("yolo","coco"),"Choose YOLO or COCO.")
    project=ws.project(pid)
    mapping=aliases(project["labels"])
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            infos=z.infolist()
            require(len(infos)<=5000 and sum(i.file_size for i in infos)<=512*1024**2,
                    "Limit of 5,000 files and 512 MiB extracted.")
            names=set()
            for item in infos:
                path=PurePosixPath(item.filename)
                require(not path.is_absolute() and ".." not in path.parts and "\\" not in item.filename
                        and not item.flag_bits&1 and item.file_size<=32*1024**2
                        and item.filename not in names,"Unsupported ZIP path, size or encryption.")
                if not item.is_dir() and "__MACOSX" not in path.parts and not path.name.startswith("."):
                    names.add(item.filename)
            rows = list(yolo_rows(z,names,mapping,project) if kind=="yolo" else coco_rows(z,names,mapping))
            require(rows and len({r[0] for r in rows})==len(rows),"Missing images or duplicate entries.")
            if kind=="yolo":
                require(any(n.lower().endswith(".txt") and PurePosixPath(n).name!="classes.txt" for n in names),
                        "Missing YOLO labels.")
            for name,boxes,_,dimensions in rows:
                require(len(boxes)<=5000,"Too many boxes in one image.")
                for box in boxes:
                    valid_box(box,mapping.values())
                with Image.open(io.BytesIO(z.read(name)),formats=["JPEG","PNG","WEBP"]) as im:
                    require(im.width*im.height<=36_000_000 and im.getexif().get(274,1)==1 and
                            not getattr(im,"is_animated",False) and (not dimensions or dimensions==im.size),
                            "Check dimensions, EXIF orientation or animation for "+name)
                    im.load()
            added=duplicates=count=0
            for name,boxes,split,_ in rows:
                row=ws.add_image(pid,PurePosixPath(name).name,z.read(name),boxes=boxes,partition=split)
                if row["duplicate"]:
                    duplicates+=1
                else:
                    added+=1
                    count+=len(boxes)
            return dict(added=added,duplicates=duplicates,boxes=count)
    except Invalid:
        raise
    except (OSError,ValueError,TypeError,KeyError,AttributeError,ZeroDivisionError,OverflowError,
            zipfile.BadZipFile,RuntimeError,Image.DecompressionBombError) as exc:
        raise Invalid("Could not read dataset. Check the files and annotations in the ZIP.") from exc
