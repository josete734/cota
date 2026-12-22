"""Dataset diagnostics, conservative split proposals and reversible edits."""

import hashlib
import json
import zlib
from collections import Counter, defaultdict

from .store import clean, require, serialize, valid_box


def load(db, pid):
    project = db.execute("SELECT id,name,labels FROM projects WHERE id=?", (pid,)).fetchone()
    require(project, "Project not found.")
    state = serialize(project, "labels")
    state["images"] = [
        serialize(r, "boxes") for r in db.execute("SELECT * FROM images WHERE project=? ORDER BY id", (pid,))
    ]
    return state


def revision(state):
    rows = [(i["id"], i["version"], i["digest"], i["split"]) for i in state["images"]]
    return hashlib.sha256(json.dumps([state["id"], state["labels"], rows]).encode()).hexdigest()[:20]


def save(db, state, name):
    payload = zlib.compress(json.dumps(state, separators=(",", ":")).encode())
    return db.execute(
        "INSERT INTO versions(project,name,revision,images,payload) VALUES(?,?,?,?,?)",
        (state["id"], clean(name), revision(state), len(state["images"]), payload),
    ).lastrowid


def historic(db, pid, vid):
    row = db.execute("SELECT payload FROM versions WHERE project=? AND id=?", (pid, vid)).fetchone()
    require(row, "Version not found in this project.")
    return json.loads(zlib.decompress(row[0]))


def versions(ws, pid, action, args):
    with ws.db() as db:
        db.execute("BEGIN IMMEDIATE" if action in ("create_version", "restore_version") else "BEGIN")
        state = load(db, pid)
        if action == "create_version":
            return dict(version=save(db, state, args["name"]), revision=revision(state))
        if action == "versions":
            items = db.execute(
                """SELECT id,name,created,revision,images FROM versions
                                WHERE project=? ORDER BY id DESC LIMIT 100""",
                (pid,),
            )
            return dict(items=[dict(r) for r in items], revision=revision(state))
        old = historic(db, pid, args["version"])
        if action == "diff_versions":
            new = historic(db, pid, args["other"]) if args.get("other") else state
            before, after = ({i["id"]: i for i in s["images"]} for s in (old, new))
            changed = {
                key: sorted(i for i in before.keys() & after.keys() if before[i][key] != after[i][key])
                for key in ("boxes", "split", "reviewed")
            }
            return dict(
                labelsChanged=old["labels"] != new["labels"],
                added=sorted(after.keys() - before.keys()),
                removed=sorted(before.keys() - after.keys()),
                **changed,
            )
        # A restore always creates a branch. No source project or annotations are overwritten.
        branch = db.execute(
            "INSERT INTO projects(name,labels) VALUES(?,?)", (clean(args["name"]), json.dumps(old["labels"]))
        ).lastrowid
        for image in old["images"]:
            boxes = [{k: v for k, v in b.items() if k != "ref"} for b in image["boxes"]]
            iid = db.execute(
                """INSERT INTO images(project,name,digest,width,height,batch,split,boxes,reviewed)
                              VALUES(?,?,?,?,?,?,?,?,?)""",
                (
                    branch,
                    image["name"],
                    image["digest"],
                    image["width"],
                    image["height"],
                    image["batch"],
                    image["split"],
                    json.dumps(boxes),
                    image["reviewed"],
                ),
            ).lastrowid
            db.execute(
                "INSERT INTO provenance SELECT ?,metadata FROM provenance WHERE image=?", (iid, image["id"])
            )
        return dict(project=branch, images=len(old["images"]), source=pid, version=args["version"])


def measure(state):
    counts = {key: Counter() for key in ("train", "val", "test")}
    groups = defaultdict(list)
    for image in state["images"]:
        groups[image["batch"] or image["id"]].append(image)
        if image["reviewed"]:
            counts[image["split"]].update({b["label"] for b in image["boxes"]})
    return counts, groups


def audit(state):
    counts, groups = measure(state)
    train, val = counts["train"], counts["val"]
    labels = [r.split("=")[0] for r in state["labels"]]
    images = state["images"]
    shared = train.keys() & val.keys()
    issues = dict(
        trainOnly=sorted(train.keys() - val.keys()),
        validationOnly=sorted(val.keys() - train.keys()),
        noExamples=[k for k in labels if not any(c[k] for c in counts.values())],
        singleValidation=sorted(k for k in val if val[k] == 1),
        splitConflicts=[g for g, rows in groups.items() if len({r["split"] for r in rows}) > 1],
    )
    return dict(
        revision=revision(state),
        images=len(images),
        pending=sum(not r["reviewed"] for r in images),
        canTrain=bool(train and val),
        trainClasses=len(train),
        sharedClasses=len(shared),
        **issues,
        coverage=[
            dict(label=k, **{part: c[k] for part, c in counts.items()})
            for k in sorted(labels, key=lambda k: (bool(val[k]), train[k], val[k], k))
        ],
    )


def suggest(state, limit=6):
    require(type(limit) is int and 1 <= limit <= 24, "Choose 1 to 24 swaps.")
    counts, groups = measure(state)
    t, v = counts["train"], counts["val"]
    before = len(t.keys() & v.keys())
    # Freeze mixed, pending and test groups. Only swap equally sized, fully reviewed groups.
    candidates = []
    for group in groups.values():
        part = group[0]["split"]
        if part == "test" or any(not r["reviewed"] or r["split"] != part for r in group):
            continue
        labels = Counter(c for r in group for c in {b["label"] for b in r["boxes"]})
        candidates.append((part, [r["id"] for r in group], labels))
    swaps, used = [], set()
    for _ in range(limit):
        missing = {c for c in t if not v[c]}
        if not missing:
            break
        best, choice = (0, 0), None
        left = [
            g for g in candidates if g[0] == "train" and g[1][0] not in used and missing.intersection(g[2])
        ]
        right = [g for g in candidates if g[0] == "val" and g[1][0] not in used]
        left.sort(key=lambda g: -len(missing.intersection(g[2])))
        for _, train_ids, a in left[:160]:
            for _, val_ids, b in right[:240]:
                if len(train_ids) != len(val_ids):
                    continue
                labels = a.keys() | b.keys()
                delta = {k: a[k] - b[k] for k in labels}
                if any(
                    t[k] - d < min(2, counts["train"][k]) or v[k] + d < min(2, counts["val"][k])
                    for k, d in delta.items()
                ):
                    continue
                gain = sorted(missing.intersection(a))
                score = (len(gain), sum(int(v[k] + d >= 2) - int(v[k] >= 2) for k, d in delta.items()))
                if score > best:
                    best, choice = score, (train_ids, val_ids, gain, delta)
        if not choice:
            break
        train_ids, val_ids, gain, delta = choice
        swaps.append(dict(toTrain=val_ids, toVal=train_ids, gained=gain))
        used.update(train_ids + val_ids)
        t = t.copy()
        v = v.copy()
        for k, d in delta.items():
            t[k] -= d
            v[k] += d
    return dict(
        revision=revision(state),
        before=before,
        after=sum(t[c] > 0 and v[c] > 0 for c in t),
        limit=limit,
        swaps=swaps,
        trainClasses=len(counts["train"]),
    )


def apply_split(ws, pid, args):
    with ws.db() as db:
        db.execute("BEGIN IMMEDIATE")
        state = load(db, pid)
        require(revision(state) == args["revision"], "The project changed. Preview the split again.")
        proposal = suggest(state, args.get("limit", 6))
        require(proposal["swaps"], "There are no safe swaps to apply.")
        checkpoint = save(db, state, "Before split optimization")
        for pair in proposal["swaps"]:
            for key, split in (("toTrain", "train"), ("toVal", "val")):
                db.executemany(
                    "UPDATE images SET split=?, version=version+1 WHERE project=? AND id=?",
                    [(split, pid, iid) for iid in pair[key]],
                )
        return dict(**proposal, checkpoint=checkpoint)


def assign_split(ws, pid, args):
    """Move images between splits in one step. A group always moves as a whole."""
    edits = args["images"]
    require(isinstance(edits, list) and edits, "Choose images to move.")
    with ws.db() as db:
        db.execute("BEGIN IMMEDIATE")
        state = load(db, pid)
        images = {i["id"]: i for i in state["images"]}
        targets = {}
        for edit in edits:
            image = images.get(edit["id"])
            require(image and edit["split"] in ("train", "val", "test"), "Unknown image or split.")
            require(image["version"] == edit["version"], "The project changed. Preview the split again.")
            key = image["batch"] or image["id"]
            require(targets.setdefault(key, edit["split"]) == edit["split"], "Keep each group in one split.")
        checkpoint = save(db, state, "Before dataset split")
        moved = [
            (targets[key], image["id"])
            for image in state["images"]
            if (key := image["batch"] or image["id"]) in targets and image["split"] != targets[key]
        ]
        db.executemany("UPDATE images SET split=?, version=version+1 WHERE id=?", moved)
        return dict(moved=len(moved), checkpoint=checkpoint)


def remove_images(ws, pid, ids):
    """Take images out of the project. The version saved first keeps them until the project is deleted."""
    require(
        isinstance(ids, list) and ids and all(type(i) is int for i in ids) and len(set(ids)) == len(ids),
        "Choose the images to delete.",
    )
    with ws.db() as db:
        db.execute("BEGIN IMMEDIATE")
        state = load(db, pid)
        require(set(ids) <= {i["id"] for i in state["images"]}, "Unknown image.")
        checkpoint = save(db, state, "Before deleting images")
        # A detached row keeps its ID taken and its source for a restored version.
        db.executemany("UPDATE images SET project=NULL WHERE id=?", [(i,) for i in ids])
        return dict(removed=len(ids), checkpoint=checkpoint)


def review_batch(ws, pid, edits, apply=False):
    require(isinstance(edits, list) and 1 <= len(edits) <= 200, "Choose 1 to 200 images.")
    with ws.db() as db:
        db.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
        state = load(db, pid)
        images = {i["id"]: i for i in state["images"]}
        labels = [name.split("=")[0] for name in state["labels"]]
        changes, seen, updates = [], set(), []
        for edit in edits:
            require(
                isinstance(edit, dict) and set(edit) <= {"id", "version", "boxes", "reviewed"},
                "Batch review only changes boxes and approval.",
            )
            iid = edit["id"]
            require(type(iid) is int and iid in images and iid not in seen, "Unknown or repeated image.")
            seen.add(iid)
            row = images[iid]
            require(
                type(edit["version"]) is int and row["version"] == edit["version"],
                f"Image {iid} changed. Refresh the selection.",
            )
            approved = edit.get("reviewed", False)
            require(type(approved) is bool, "Invalid review status.")
            boxes = edit.get("boxes", row["boxes"])
            require(isinstance(boxes, list) and len(boxes) <= 5000, "Invalid box list.")
            checked = []
            for box in boxes:
                clean_box = valid_box(box, labels)
                if box.get("ref"):
                    ref = box["ref"]
                    require(any(b.get("ref") == ref for b in row["boxes"]), "Unknown prediction reference.")
                    clean_box["ref"] = ref
                checked.append(clean_box)
            refs = [b["ref"] for b in checked if b.get("ref")]
            require(len(refs) == len(set(refs)), "Duplicate suggestion.")
            require("reviewed" in edit or "boxes" in edit, "No review changes specified.")
            changes.append(dict(id=iid, before=len(row["boxes"]), after=len(checked), reviewed=approved))
            updates.append((json.dumps(checked), approved, iid, pid))
        if not apply:
            return dict(preview=True, changes=changes)
        checkpoint = save(db, state, "Before batch review")
        db.executemany(
            "UPDATE images SET boxes=?,reviewed=?,version=version+1 WHERE id=? AND project=?", updates
        )
        return dict(preview=False, checkpoint=checkpoint, changes=changes)


def label_errors(state):
    issues = []
    for row in state["images"]:
        if not row["reviewed"]:
            continue
        seen = {}
        for index, b in enumerate(row["boxes"]):
            key = tuple(round(b[k], 5) for k in ("x", "y", "w", "h"))
            reason = None
            if key in seen:
                reason = "duplicate geometry" if seen[key] == b["label"] else "class conflict"
            elif min(b["w"] * row["width"], b["h"] * row["height"]) < 4:
                reason = "under four pixels"
            if reason:
                issues.append(
                    dict(id=row["id"], index=index, version=row["version"], label=b["label"], reason=reason)
                )
            seen[key] = b["label"]
    return dict(total=len(issues), issues=issues[:200])


def repairs(state, args):
    ids = args.get("ids", [])
    require(
        isinstance(ids, list) and len(ids) <= 200 and all(type(i) is int for i in ids),
        "Choose up to 200 IDs.",
    )
    edits = []
    for row in state["images"]:
        if ids and row["id"] not in ids:
            continue
        seen = set()
        boxes = []
        for box in row["boxes"]:
            key = json.dumps({k: v for k, v in box.items() if k != "ref"}, sort_keys=True)
            if key not in seen:
                seen.add(key)
                boxes.append(box)
        if len(boxes) != len(row["boxes"]):
            edits.append(dict(id=row["id"], version=row["version"], reviewed=False, boxes=boxes))
    return dict(total=len(edits), edits=edits[:200])
