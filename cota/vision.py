"""On-demand pixels, similarity, acquisition ranking and model comparisons."""

import base64
import io
import json
import math
from collections import defaultdict, Counter
from functools import lru_cache

from PIL import Image, ImageDraw, ImageFont, ImageOps

from .store import require

SPLITS = dict(train="Training", val="Validation", test="Test")


def count(boxes):
    return f"{len(boxes)} {'box' if len(boxes) == 1 else 'boxes'}"


def render(ws, pid, args, *, panels=None, version=None):
    ids = args["ids"]
    require(
        isinstance(ids, list) and 1 <= len(ids) <= 16 and all(type(i) is int for i in ids),
        "Select one to sixteen image IDs.",
    )
    mode = args.get("overlay", "review")
    require(mode in ("none", "review", "predictions", "both"), "Invalid overlay.")
    jobs = args.get("jobs", [])
    require(isinstance(jobs, list) and len(jobs) <= 6 and all(type(n) is int for n in jobs), "Invalid jobs.")
    columns = math.ceil(math.sqrt(len(ids)))
    size = 1280 if len(ids) == 1 else 420
    height = 960 if len(ids) == 1 else 308
    sheet = Image.new("RGB", (columns * size, math.ceil(len(ids) / columns) * (height + 30)), "#14161c")
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=14)
    summary = []
    for ix, iid in enumerate(ids):
        detail = ws.detail(iid)
        row = detail["image"]
        require(row["project"] == pid, "Image not in this project.")
        with Image.open(ws.path(row["digest"])) as original:
            frame = ImageOps.contain(original, (size - 4, height))
        x = ix % columns * size + (size - frame.width) // 2
        y = ix // columns * (height + 30) + (height - frame.height) // 2
        sheet.paste(frame, (x, y))
        layers = []
        if mode in ("predictions", "both"):
            for pred in detail["predictions"]:
                if not jobs or pred["job"] in jobs:
                    layers.append((pred["boxes"], "#ff8756", f"#{pred['job']} "))
        if mode in ("review", "both"):
            layers.append((row["boxes"], "#93f7c0", ""))
        if panels:
            layers = [(panels[ix][1], "#ff8756" if ix else "#93f7c0", "")]
        for boxes, color, prefix in layers:
            for b in boxes[:300]:
                l, t = x + b["x"] * frame.width, y + b["y"] * frame.height
                r, bottom = l + b["w"] * frame.width, t + b["h"] * frame.height
                draw.rectangle((l, t, r, bottom), outline=color, width=2)
                if b.get("polygon"):
                    draw.polygon(
                        [(l + u * (r - l), t + v * (bottom - t)) for u, v in b["polygon"]],
                        outline=color,
                        width=2,
                    )
                for u, v in b.get("keypoints", []):
                    draw.circle((l + u * (r - l), t + v * (bottom - t)), 3, fill=color)
                if len(ids) < 5:
                    title = prefix + b["label"][:24]
                    if b.get("score") is not None:
                        title += f" {b['score']:.0%}"
                    ty = max(y, t - 19)
                    tx = max(x, min(l, x + frame.width - draw.textlength(title, font=font) - 6))
                    draw.rectangle((tx, ty, tx + draw.textlength(title, font=font) + 6, ty + 18), fill=color)
                    draw.text((tx + 3, ty), title, fill="#131719", font=font)
        caption = f"#{iid}    {SPLITS[row['split']]}    {count(row['boxes'])}    v{row['version']}"
        if panels:
            caption = f"#{iid} v{version} · {panels[ix][0][:34]} · {count(panels[ix][1])}"
        draw.text((ix % columns * size + 10, ix // columns * (height + 30) + height + 5), caption, font=font)
        summary.append(
            dict(
                id=iid,
                version=version if panels else row["version"],
                boxes=len(layers[0][0]) if panels else len(row["boxes"]),
                **(dict(source=panels[ix][0]) if panels else dict(reviewed=bool(row["reviewed"]))),
                width=row["width"],
                height=row["height"],
                frame=[x, y, frame.width, frame.height],
                layers=len(layers),
                truncated=any(len(b) > 300 for b, _, _ in layers),
            )
        )
    data = io.BytesIO()
    sheet.save(data, format="JPEG", quality=86)
    return dict(
        images=summary,
        project=pid,
        overlay="comparison" if panels else mode,
        legend="Green: reference. Orange: predictions."
        if panels
        else "Green: saved boxes. Orange: model predictions.",
        jpeg=base64.b64encode(data.getvalue()).decode(),
    )


@lru_cache(maxsize=16384)
def signature(path):
    with Image.open(path) as im:
        rgb = tuple(im.convert("RGB").resize((4, 4)).tobytes())
        gray = im.convert("L").resize((9, 8)).tobytes()
    bits = 0
    for i, pixel in enumerate(gray):
        if i % 9:
            bits = bits * 2 + (gray[i - 1] > pixel)
    return bits, rgb


def distance(a, b):
    return (a[0] ^ b[0]).bit_count() / 128 + sum(abs(i - j) for i, j in zip(a[1], b[1])) / (48 * 510)


def neighbors(ws, state, args):
    ref = args.get("id")
    limit = args.get("limit", 20)
    require(type(limit) is int and 1 <= limit <= 100, "Choose 1 to 100 matches.")
    rows = {r["id"]: r for r in state["images"]}
    require(ref is None or ref in rows, "Image not in project.")
    features = {i: signature(ws.path(r["digest"], True)) for i, r in rows.items()}
    if ref is not None:
        ranked = sorted((distance(f, features[ref]), i) for i, f in features.items() if i != ref)
        return dict(matches=[dict(id=i, distance=round(d, 4)) for d, i in ranked[:limit]])
    buckets = defaultdict(list)
    hits = []
    # Eight bands bound the candidate set without comparing all pairs.
    for i, (bits, _) in features.items():
        seen = set()
        for band in range(8):
            group = buckets[band, (bits >> (8 * band)) & 255]
            seen.update(group[-80:])
            group.append(i)
        for j in sorted(seen):
            if (bits ^ features[j][0]).bit_count() > 5:
                continue
            d = distance(features[j], features[i])
            if d <= 0.070:
                hits.append(
                    dict(ids=[j, i], distance=round(d, 4), crossSplit=rows[i]["split"] != rows[j]["split"])
                )
        if len(hits) > 10000:
            break
    hits.sort(key=lambda hit: (not hit["crossSplit"], hit["distance"]))
    return dict(matches=hits[:limit], truncated=len(hits) > limit, checked=len(features))


def overlap(a, b):
    w = max(0, min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"]))
    h = max(0, min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"]))
    return w * h / (a["w"] * a["h"] + b["w"] * b["h"] - w * h)


def match(truth, predicted):
    remaining = set(range(len(truth)))
    matched, extra = [], []
    for box in sorted(predicted, key=lambda b: -b.get("score", 1)):
        score, index = max(
            ((overlap(box, truth[i]), i) for i in remaining if box["label"] == truth[i]["label"]),
            default=(0, None),
        )
        if score >= 0.5:
            matched.append(box)
            remaining.remove(index)
        else:
            extra.append(box)
    return matched, extra, [truth[i] for i in sorted(remaining)]


def predictions(ws, pid, jobs):
    require(isinstance(jobs, list) and len(jobs) <= 6 and all(type(j) is int for j in jobs), "Invalid jobs.")
    with ws.db() as db:
        layers = defaultdict(dict)
        for row in db.execute(
            """SELECT job,image,boxes,source FROM predictions p JOIN jobs j ON j.id=p.job
                               WHERE project=? AND p.error='' AND j.kind='predict' ORDER BY job DESC""",
            (pid,),
        ):
            if jobs and row["job"] not in jobs:
                continue
            group = layers[row["image"]]
            if row["source"] not in group and len(group) < 6:
                group[row["source"]] = dict(job=row["job"], boxes=json.loads(row["boxes"]))
    return layers


def evaluate(state, layers, split="val"):
    require(split in ("train", "val", "test"), "Invalid evaluation split.")
    scores = defaultdict(Counter)
    classes = defaultdict(lambda: defaultdict(Counter))
    errors = []
    images = [i for i in state["images"] if i["reviewed"] and i["split"] == split]
    for i in images:
        for name, run in layers[i["id"]].items():
            matched, extra, missed = match(i["boxes"], run["boxes"])
            scores[name]["images"] += 1
            for key, boxes in (("tp", matched), ("fp", extra), ("fn", missed)):
                scores[name][key] += len(boxes)
                for b in boxes:
                    classes[name][b["label"]][key] += 1
            if extra or missed:
                errors.append(dict(id=i["id"], source=name, job=run["job"], fp=len(extra), fn=len(missed)))

    def metrics(c):
        return dict(
            tp=c["tp"],
            fp=c["fp"],
            fn=c["fn"],
            precision=c["tp"] / max(1, c["tp"] + c["fp"]),
            recall=c["tp"] / max(1, c["tp"] + c["fn"]),
        )

    models = [
        dict(
            source=name,
            images=c["images"],
            **metrics(c),
            classes={label: metrics(n) for label, n in classes[name].items()},
        )
        for name, c in scores.items()
    ]
    errors.sort(key=lambda item: -item["fp"] - item["fn"])
    return dict(split=split, iou=0.5, approved=len(images), models=models, errors=errors[:100])


def consensus(layers, reliability, votes):
    require(type(votes) is int and 1 <= votes <= 6, "Choose one to six votes.")
    groups = []
    for name, run in layers.items():
        for b in sorted(run["boxes"], key=lambda box: -box.get("score", 1))[:500]:
            options = [
                (overlap(b, g["anchor"]), ix)
                for ix, g in enumerate(groups)
                if g["anchor"]["label"] == b["label"] and name not in g["votes"]
            ]
            score, ix = max(options, default=(0, None))
            if score < 0.5:
                groups.append(dict(anchor=b, votes={}))
                ix = -1
            groups[ix]["votes"][name] = b
    results = []
    for g in groups:
        if len(g["votes"]) < votes:
            continue
        label = g["anchor"]["label"]
        weighted = []
        for source, b in g["votes"].items():
            stats = reliability.get(source, {}).get(label, {})
            # Smoothed class precision on approved training images only.
            w = (stats.get("tp", 0) + 1) / (stats.get("tp", 0) + stats.get("fp", 0) + 2)
            weighted.append((w * max(0.01, b.get("score", 1)), b))
        total = sum(w for w, _ in weighted)
        box = {k: sum(w * b[k] for w, b in weighted) / total for k in ("x", "y", "w", "h")}
        results.append(dict(**box, label=label, votes=len(weighted), sources=list(g["votes"])))
    return results


def acquisition(ws, state, args):
    limit = args.get("limit", 20)
    require(type(limit) is int and 1 <= limit <= 100, "Choose 1 to 100 images.")
    layers = predictions(ws, state["id"], args.get("jobs", []))
    candidates = []
    for image in state["images"]:
        if image["reviewed"] or image["split"] == "test":
            continue
        iid = image["id"]
        rows = list(layers[iid].values())
        uncertainty = max(
            (1 - abs(b["score"] - 0.5) * 2 for r in rows for b in r["boxes"] if "score" in b), default=0
        )
        mismatch = 0
        for other in rows[1:]:
            a, b, c = match(rows[0]["boxes"], other["boxes"])
            mismatch = max(mismatch, (len(b) + len(c)) / max(1, len(a) + len(b) + len(c)))
        candidates.append(
            dict(
                id=iid,
                models=len(rows),
                uncertainty=round(uncertainty, 3),
                disagreement=round(mismatch, 3),
                diversity=1.0,
            )
        )
    selected = []
    while candidates and len(selected) < limit:
        chosen = max(
            candidates,
            key=lambda i: 0.45 * i["disagreement"] + 0.25 * i["uncertainty"] + 0.3 * i["diversity"],
        )
        candidates.remove(chosen)
        selected.append(chosen)
        if not candidates or len(selected) == limit:
            break
        if len(selected) == 1:
            features = {
                i["id"]: signature(ws.path(i["digest"], True))
                for i in state["images"]
                if not i["reviewed"] and i["split"] != "test"
            }
        for row in candidates:
            row["diversity"] = min(
                row["diversity"], round(distance(features[row["id"]], features[chosen["id"]]) * 2, 3)
            )
    return dict(items=selected)
