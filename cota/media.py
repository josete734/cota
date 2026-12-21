"""Bounded local video sampling, example prompts and assisted outlines."""

import hashlib
from functools import partial
import json
import math
import tempfile
from pathlib import Path

from .store import require, valid_box


def import_video(ws, pid, data, interval, limit, change=0):
    import cv2

    ws.project(pid)
    require(0 <= change <= 1, "Use a change threshold from 0 to 1.")
    last = None
    skipped = 0
    require(0.1 <= interval <= 600 and 1 <= limit <= 300, "Sample 1 to 300 frames, 0.1 to 600 seconds apart.")
    require(
        data[4:8] == b"ftyp" or data[:4] == b"RIFF" and data[8:12] == b"AVI ",
        "Choose a local MP4, MOV or AVI file.",
    )
    group = "video-" + hashlib.sha256(data).hexdigest()[:20]
    ids = []
    with tempfile.TemporaryDirectory(dir=ws.root) as tmp:
        movie = Path(tmp) / ("clip.avi" if data[:4] == b"RIFF" else "clip.mp4")
        movie.write_bytes(data)
        reader = cv2.VideoCapture(str(movie))
        try:
            fps = reader.get(cv2.CAP_PROP_FPS)
            count = int(reader.get(cv2.CAP_PROP_FRAME_COUNT))
            area = reader.get(cv2.CAP_PROP_FRAME_WIDTH) * reader.get(cv2.CAP_PROP_FRAME_HEIGHT)
            require(
                reader.isOpened() and 0 < fps <= 500 and 0 < area <= 36_000_000 and count > 0,
                "Unsupported video format, resolution or frame rate.",
            )
            previous = -1
            added = 0
            for index in range(limit):
                number = round(index * interval * fps)
                if number >= count:
                    break
                if number == previous:
                    continue
                if number != previous + 1 and not reader.set(cv2.CAP_PROP_POS_FRAMES, number):
                    break
                ok, frame = reader.read()
                if not ok:
                    break
                previous = number
                if change:
                    small = cv2.resize(frame, (48, 32), interpolation=cv2.INTER_AREA)
                    if last is not None and float(cv2.absdiff(last, small).mean()) / 255 < change:
                        skipped += 1
                        continue
                    last = small
                ok, blob = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 96])
                require(ok, "Could not encode a frame.")
                item = ws.add_image(pid, f"{group}-{number:09d}.jpg", blob.tobytes(), batch=group)
                ids.append(item["id"])
                added += not item["duplicate"]
        finally:
            reader.release()
    require(ids, "No readable video frames.")
    return dict(batch=group, added=added, duplicates=len(ids) - added, ids=ids, fps=fps, skipped=skipped)


def selection(state, args):
    rows = {r["id"]: r for r in state["images"]}
    ids = args["ids"]
    require(
        isinstance(ids, list)
        and 1 <= len(ids) <= 300
        and all(type(i) is int and i in rows for i in ids)
        and len(set(ids)) == len(ids),
        "Select 1 to 300 distinct project images.",
    )
    reference = rows.get(args["id"])
    require(reference and reference["boxes"], "Save boxes on a reference image first.")
    require(reference["version"] == args["version"], "Reference changed. Reload the image.")
    return reference, [rows[i] for i in ids]


def relative(points, box, width, height):
    return [
        [
            max(0.0, min(1.0, (float(x) / width - box["x"]) / box["w"])),
            max(0.0, min(1.0, (float(y) / height - box["y"]) / box["h"])),
        ]
        for x, y in points
    ]


def segment(ws, state, args):
    import cv2
    import numpy as np

    image = next((i for i in state["images"] if i["id"] == args["id"]), None)
    require(image, "Image not in project.")
    box = valid_box(args["box"], [label.split("=")[0] for label in state["labels"]])
    original = cv2.imread(str(ws.path(image["digest"])))
    h, w = original.shape[:2]
    x, y = int(box["x"] * w), int(box["y"] * h)
    right, bottom = int((box["x"] + box["w"]) * w), int((box["y"] + box["h"]) * h)
    require(right - x >= 6 and bottom - y >= 6, "Draw a larger box around the object.")
    method = args.get("method", "grabcut")
    require(method in ("grabcut", "sam2", "sam3"), "Choose GrabCut, SAM 2 or SAM 3.")
    if method in ("sam2", "sam3"):
        from ultralytics import SAM
        from .search import LOCK, weights

        with LOCK:
            target = (
                weights(ws, "sam3.pt", None, None)
                if method == "sam3"
                else weights(
                    ws,
                    "sam2.1_t.pt",
                    "3c1e81ca9b037dd39d70a014ddb9a813d6c4c4e12555420db7eaff31689bd4e3",
                    "https://github.com/ultralytics/assets/releases/download/v8.3.0/sam2.1_t.pt",
                )
            )
            model = SAM(str(target))
            result = model.predict(
                original, bboxes=[[x, y, right, bottom]], device="cpu", save=False, verbose=False
            )[0]
            require(result.masks is not None and len(result.masks.xy), "No outline found.")
            contour = max(result.masks.xy, key=cv2.contourArea)
            points = cv2.approxPolyDP(contour, max(0.5, 0.001 * cv2.arcLength(contour, True)), True).reshape(
                -1, 2
            )
            polygon = relative(points[:: max(1, math.ceil(len(points) / 512))], box, w, h)
            require(len(set(map(tuple, polygon))) >= 3, "No usable outline inside the box.")
            return dict(polygon=polygon)
    roi = original[max(y - 6, 0) : bottom + 6, max(x - 6, 0) : right + 6]
    scale = min(1.0, 768 / max(roi.shape[:2]))
    roi = cv2.resize(roi, None, fx=scale, fy=scale)
    a, b = max(1, int(min(6, x) * scale)), max(1, int(min(6, y) * scale))
    rect = (
        a,
        b,
        min(int((right - x) * scale), roi.shape[1] - a - 1),
        min(int((bottom - y) * scale), roi.shape[0] - b - 1),
    )
    require(min(rect[2:]) >= 3, "The shape is too narrow.")
    mask = np.zeros(roi.shape[:2], np.uint8)
    cv2.grabCut(roi, mask, rect, None, None, 4, cv2.GC_INIT_WITH_RECT)
    contours, _ = cv2.findContours(mask & 1, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    require(contours, "No boundary found. Adjust the box or trace a polygon.")
    contour = max(contours, key=cv2.contourArea)
    points = cv2.approxPolyDP(contour, max(1.0, 0.003 * cv2.arcLength(contour, True)), True).reshape(-1, 2)
    require(3 <= len(points) <= 512, "Could not simplify the boundary.")
    original_points = points / scale + np.array([max(x - 6, 0), max(y - 6, 0)])
    return dict(polygon=relative(original_points, box, w, h))


def run_prompts(queue, job, event, mode, reference, targets, args):
    import cv2
    import numpy as np

    ws = queue.ws
    ref_path = ws.path(reference["digest"])
    labels = list(dict.fromkeys(b["label"] for b in reference["boxes"]))
    if mode == "label_by_example":
        from ultralytics import YOLOE

        model = YOLOE(str(queue.weights("yoloe-26n-seg.pt")))
        prompts = dict(
            bboxes=np.array(
                [
                    [
                        b["x"] * reference["width"],
                        b["y"] * reference["height"],
                        (b["x"] + b["w"]) * reference["width"],
                        (b["y"] + b["h"]) * reference["height"],
                    ]
                    for b in reference["boxes"]
                ],
                dtype=np.float32,
            ),
            cls=np.array([labels.index(b["label"]) for b in reference["boxes"]]),
        )
    else:
        previous = cv2.imread(str(ref_path), cv2.IMREAD_GRAYSCALE)
        tracked = reference["boxes"]
    for index, row in enumerate(targets):
        if event.is_set():
            break
        path = ws.path(row["digest"])
        boxes = []
        if mode == "label_by_example":
            params = dict(visual_prompts=prompts, refer_image=str(ref_path)) if not index else {}
            result = model.predict(
                str(path), conf=args.get("confidence", 0.25), save=False, verbose=False, **params
            )[0]
            for k, det in enumerate(result.boxes):
                x, y, r, d = det.xyxyn[0].tolist()
                box = dict(
                    x=x,
                    y=y,
                    w=r - x,
                    h=d - y,
                    label=labels[int(det.cls.item())],
                    score=float(det.conf.item()),
                )
                if result.masks is not None:
                    points = result.masks.xy[k]
                    if len(points) >= 3:
                        box["polygon"] = relative(
                            points[:: math.ceil(len(points) / 512)], box, row["width"], row["height"]
                        )
                boxes.append(box)
        else:
            frame = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)
            h, w = frame.shape
            for b in tracked:
                x, y = int(b["x"] * w), int(b["y"] * h)
                bw, bh = int(b["w"] * w), int(b["h"] * h)
                template = previous[y : y + bh, x : x + bw]
                if bw < 4 or bh < 4 or template.std() < 2:
                    continue
                left, top = max(0, x - bw), max(0, y - bh)
                region = frame[top : y + 2 * bh, left : x + 2 * bw]
                _, score, _, (u, v) = cv2.minMaxLoc(cv2.matchTemplate(region, template, cv2.TM_CCOEFF_NORMED))
                if score >= args.get("confidence", 0.65):
                    boxes.append(
                        dict(
                            x=(left + u) / w,
                            y=(top + v) / h,
                            w=bw / w,
                            h=bh / h,
                            label=b["label"],
                            score=score,
                        )
                    )
            previous, tracked = frame, boxes
        with ws.db() as db:
            db.execute("INSERT INTO predictions VALUES(?,?,?,?)", (job, row["id"], json.dumps(boxes), ""))
        queue.update(job, done=index + 1)
    return "done", f"Processed {len(targets)} images."


def prompt_job(queue, state, action, args):
    reference, targets = selection(state, args)
    confidence = args.get("confidence", 0.25)
    require(type(confidence) in (float, int) and 0.01 <= confidence <= 0.99, "Invalid threshold.")
    require(len(reference["boxes"]) <= 100, "Use at most 100 reference boxes.")
    if action == "propagate_labels":
        require(
            reference["batch"]
            and all(
                r["batch"] == reference["batch"]
                and r["width"] == reference["width"]
                and r["height"] == reference["height"]
                for r in targets
            ),
            "Choose frames from the same sequence.",
        )
        require(reference["id"] not in args["ids"], "Exclude the reference frame.")
    source = ("YOLOE" if action == "label_by_example" else "Tracking") + f" · image {reference['id']}"
    return dict(
        job=queue.submit(
            state["id"],
            "predict",
            source,
            len(targets),
            partial(run_prompts, queue),
            action,
            reference,
            targets,
            args,
        )
    )
