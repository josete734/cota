"""One local workspace. Predictions and human decisions have independent lifecycles."""
import hashlib
import io
import json
import math
import re
import shutil
import sqlite3
import zlib
from contextlib import contextmanager
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError


class Invalid(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise Invalid(message)


def clean(value, size=80):
    require(isinstance(value, str) and 0 < len(value.strip()) <= size
            and all(c.isprintable() for c in value), "Empty, invalid or excessively long text.")
    return value.strip()


def printable(name):
    """A file can have any name. Keep what prints, so macOS screenshots and emoji import too."""
    return "".join(c if c.isprintable() else " " for c in name).strip()[:250].strip() or "image"


def catalog(raw):
    require(isinstance(raw, list) and 1 <= len(raw) <= 500, "Enter 1 to 500 classes.")
    labels, keys = [], set()
    for entry in raw:
        values = [clean(part) for part in clean(entry, 250).split("=")]
        for value in values:
            require(value.casefold() not in keys, f"Duplicate class or alias {value}")
            keys.add(value.casefold())
        labels.append("=".join(values))
    return labels


def aliases(labels):
    return {entry.casefold(): rule.split("=")[0] for rule in labels for entry in rule.split("=")}


def valid_box(box, labels):
    require(isinstance(box, dict) and box.get("label") in labels, "Invalid class.")
    x, y, w, h = coords = [box.get(k) for k in ("x", "y", "w", "h")]
    require(all(type(v) in (float, int) and 0 <= v <= 1 and math.isfinite(v) for v in coords)
            and min(w, h) >= 1e-6 and x+w <= 1.00000001 and y+h <= 1.00000001,
            "Box is invalid or outside the image.")
    result = dict(label=box["label"], x=x, y=y, w=w, h=h)
    for field, minimum, maximum in (("polygon",3,512), ("keypoints",1,128)):
        if field in box:
            points = box[field]
            require(isinstance(points,list) and minimum <= len(points) <= maximum and all(
                isinstance(p,list) and len(p)==2 and all(type(v) in (float,int) and 0<=v<=1 for v in p)
                for p in points), "Invalid shape. Points must lie inside the box.")
            if field == "polygon":
                require(len(set(map(tuple,points)))>=3, "A polygon needs three distinct points.")
            result[field] = points
    return result


def serialize(row, *fields):
    result = dict(row)
    for field in fields:
        result[field] = json.loads(result[field])
    return result


SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, labels TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS embeddings (
 digest TEXT NOT NULL, model TEXT NOT NULL, vector BLOB NOT NULL, PRIMARY KEY(digest,model)
);
CREATE TABLE IF NOT EXISTS versions (
 id INTEGER PRIMARY KEY, project INTEGER NOT NULL REFERENCES projects(id), name TEXT NOT NULL,
 created TEXT DEFAULT CURRENT_TIMESTAMP, revision TEXT NOT NULL, images INTEGER NOT NULL, payload BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS versions_by_project ON versions(project,id);
CREATE TABLE IF NOT EXISTS project_settings (
 project INTEGER PRIMARY KEY REFERENCES projects(id), description TEXT NOT NULL DEFAULT '',
 favorite INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS images (
 id INTEGER PRIMARY KEY, project INTEGER REFERENCES projects(id), name TEXT NOT NULL,
 digest TEXT NOT NULL, width INTEGER, height INTEGER, batch TEXT NOT NULL, split TEXT NOT NULL,
 boxes TEXT NOT NULL DEFAULT '[]', reviewed INTEGER NOT NULL DEFAULT 0, version INTEGER DEFAULT 0,
 UNIQUE(project, digest)
);
CREATE TABLE IF NOT EXISTS provenance (
 image INTEGER PRIMARY KEY REFERENCES images(id), metadata TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
 id INTEGER PRIMARY KEY, project INTEGER REFERENCES projects(id), kind TEXT, source TEXT,
 status TEXT DEFAULT 'queued', done INTEGER DEFAULT 0, total INTEGER, errors INTEGER DEFAULT 0,
 message TEXT DEFAULT '', created TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS prediction_requests (
 job INTEGER PRIMARY KEY REFERENCES jobs(id), config TEXT NOT NULL, selection TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS predictions (
 job INTEGER REFERENCES jobs(id), image INTEGER REFERENCES images(id),
 boxes TEXT NOT NULL, error TEXT DEFAULT '', PRIMARY KEY(job,image)
);
CREATE INDEX IF NOT EXISTS by_image ON predictions(image);
CREATE INDEX IF NOT EXISTS by_project ON jobs(project);
"""


class Workspace:
    def __init__(self, path):
        self.root = Path(path).resolve()
        for name in ("images", "models", "runs", "settings"):
            (self.root/name).mkdir(mode=0o700, parents=True, exist_ok=True)
        with self.db() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA)
            # Runs from 1.0 kept the raw Ultralytics metric names.
            db.execute("""UPDATE jobs SET message=replace(replace(message,'mAP50-95(B)','mAP50–95'),'mAP50(B)','mAP50')
                          WHERE kind='train' AND message LIKE '%(B)%'""")
            db.execute("""UPDATE jobs SET status='stopped', message='Service restarted'
                          WHERE status IN ('queued','running','stopping')""")

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.root/"cota.sqlite", timeout=15)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    def projects(self):
        with self.db() as db:
            return [serialize(r, "labels") for r in db.execute("""
                SELECT p.*, coalesce(s.description,'') description, coalesce(s.favorite,0) favorite,
                 coalesce(s.archived,0) archived, count(i.id) total, coalesce(sum(i.reviewed),0) approved,
                 coalesce(sum(json_array_length(i.boxes)),0) boxes, min(i.id) cover
                FROM projects p LEFT JOIN project_settings s ON s.project=p.id
                LEFT JOIN images i ON i.project=p.id GROUP BY p.id ORDER BY p.id DESC""")]

    def configure(self, pid, changes):
        require(isinstance(changes,dict) and changes and
                set(changes) <= {"name","description","favorite","archived"},"Invalid settings.")
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            require(db.execute("SELECT 1 FROM projects WHERE id=?",(pid,)).fetchone(),"Project not found.")
            db.execute("INSERT OR IGNORE INTO project_settings(project) VALUES (?)",(pid,))
            if "name" in changes:
                db.execute("UPDATE projects SET name=? WHERE id=?",(clean(changes["name"]),pid))
            if "description" in changes:
                description = changes["description"]
                db.execute("UPDATE project_settings SET description=? WHERE project=?",
                           ("" if description == "" else clean(description,180),pid))
            for field in ("favorite","archived"):
                if field in changes:
                    require(type(changes[field]) is bool, "Invalid setting.")
                    db.execute(f"UPDATE project_settings SET {field}=? WHERE project=?",(changes[field],pid))

    def delete(self, pid):
        """Erase an archived project with its versions and runs. Trained weights stay in the model list."""
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT archived FROM project_settings WHERE project=?", (pid,)).fetchone()
            require(row and row["archived"], "Archive the project before deleting it.")
            jobs = db.execute("SELECT id,status FROM jobs WHERE project=?", (pid,)).fetchall()
            require(all(r["status"] not in ("queued","running","stopping") for r in jobs),
                    "Cancel this project's jobs or wait for them to finish.")
            for table in ("predictions", "prediction_requests"):
                db.execute(f"DELETE FROM {table} WHERE job IN (SELECT id FROM jobs WHERE project=?)", (pid,))
            for table in ("versions", "project_settings"):
                db.execute(f"DELETE FROM {table} WHERE project=?", (pid,))
            # Detached jobs keep their IDs taken, so cota-12.pt always comes from job 12.
            for table in ("images", "jobs"):
                db.execute(f"UPDATE {table} SET project=NULL WHERE project=?", (pid,))
            db.execute("DELETE FROM projects WHERE id=?", (pid,))
        for row in jobs:
            shutil.rmtree(self.root/"runs"/str(row["id"]), ignore_errors=True)
        self.purge()

    def purge(self):
        """Erase the photos that no project or saved version uses."""
        with self.db() as db:
            # The write lock keeps an import from reusing a file that is about to go.
            db.execute("BEGIN IMMEDIATE")
            ids = set()
            digests = {r[0] for r in db.execute("SELECT digest FROM images WHERE project IS NOT NULL")}
            for (payload,) in db.execute("SELECT payload FROM versions"):
                for image in json.loads(zlib.decompress(payload))["images"]:
                    ids.add(image["id"])
                    digests.add(image["digest"])
            unused = [(r[0],) for r in db.execute("""SELECT id FROM images WHERE project IS NULL
                      AND id NOT IN (SELECT image FROM predictions)""") if r[0] not in ids]
            db.executemany("DELETE FROM provenance WHERE image=?", unused)
            db.executemany("DELETE FROM images WHERE id=?", unused)
            for file in (self.root/"images").glob("*.jpg"):
                digest = file.name.partition(".")[0]
                if re.fullmatch("[a-f0-9]{64}", digest) and digest not in digests:
                    db.execute("DELETE FROM embeddings WHERE digest=?", (digest,))
                    file.unlink(missing_ok=True)

    def project(self, pid):
        with self.db() as db:
            row = db.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
            require(row, "Project not found.")
            return serialize(row, "labels")

    def create(self, name, labels):
        with self.db() as db:
            return db.execute("INSERT INTO projects(name,labels) VALUES(?,?)",
                              (clean(name), json.dumps(catalog(labels)))).lastrowid

    def extend(self, pid, labels):
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            current = self.project(pid)["labels"]
            new = catalog(labels)
            require([v.split("=")[0] for v in new[:len(current)]] ==
                    [v.split("=")[0] for v in current], "Keep existing classes in their original order.")
            db.execute("UPDATE projects SET labels=? WHERE id=?", (json.dumps(new), pid))

    def listing(self, pid):
        self.project(pid)
        with self.db() as db:
            rows = db.execute("""SELECT i.id,name,width,height,batch,split,reviewed,version,
                    json_array_length(i.boxes) AS count, count(p.job) AS predictions,
                    coalesce(sum(json_array_length(p.boxes)),0) AS suggestions
                    FROM images i LEFT JOIN predictions p ON p.image=i.id
                    WHERE i.project=? GROUP BY i.id ORDER BY i.id""", (pid,))
            images = [dict(r) for r in rows]
            jobs = [dict(r) for r in db.execute("SELECT * FROM jobs WHERE project=? ORDER BY id DESC", (pid,))]
        return dict(images=images, jobs=jobs, models=self.models())

    def models(self):
        return sorted({"yolo26n.pt", "yolo26x.pt", "yolo11n.pt"} |
                      {f.name for f in (self.root/"models").glob("*.pt")
                       if f.name != "yoloe-26n-seg.pt" and f.is_file() and not f.is_symlink() and not f.name.startswith(".")})

    def path(self, digest, thumb=False):
        return self.root/"images"/(digest + (".thumb.jpg" if thumb else ".jpg"))

    def add_image(self, pid, name, data, batch="", *, provenance=None, boxes=None, partition=None, encoded=False):
        """Store a normalized JPEG. `encoded` keeps the bytes of a photo Cota normalized before."""
        self.project(pid)
        name = printable(name)
        with self.db() as db:
            prior=db.execute("SELECT id FROM images WHERE project=? AND digest=?",
                             (pid,hashlib.sha256(data).hexdigest())).fetchone()
            if prior:
                return dict(id=prior[0],duplicate=True)
        batch = clean(batch) if batch else ""
        try:
            with Image.open(io.BytesIO(data), formats=["JPEG", "PNG", "WEBP"]) as raw:
                require(raw.width * raw.height <= 36_000_000 and not getattr(raw, "is_animated", False),
                        "Choose still images up to 36 megapixels.")
                image = ImageOps.exif_transpose(raw).convert("RGB")
                image.info.clear()
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError, SyntaxError) as exc:
            raise Invalid("Could not read JPEG, PNG or WebP image.") from exc
        # Flat tiles can have identical pixels at distinct locations. Only an opaque ID goes in the JPEG.
        metadata = {}
        if provenance and provenance.get("provider")=="orthophoto":
            location=json.dumps([provenance["originalSha256"],provenance["offset"],provenance["bounds"]])
            metadata["comment"]=hashlib.sha256(location.encode()).hexdigest().encode()
        if not encoded:
            buf = io.BytesIO()
            image.save(buf, format="JPEG", quality=96, subsampling=0, **metadata)
            data = buf.getvalue()
        digest = hashlib.sha256(data).hexdigest()
        width, height = image.size
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            if metadata:
                # A repeated upload can finish an interrupted grid, never silently change its projection.
                for row in db.execute("""SELECT id,metadata FROM images JOIN provenance ON image=id
                                         WHERE project=? AND batch=?""",(pid,batch)):
                    tile=json.loads(row["metadata"])
                    require(tile.get("grid")==provenance.get("grid"),
                            "This orthophoto already has different bounds or tile size. Use a new project.")
                    if tile.get("offset")==provenance["offset"]:
                        return dict(id=row["id"],duplicate=True)
            existing = db.execute("SELECT id FROM images WHERE project=? AND digest=?", (pid,digest)).fetchone()
            if existing:
                return dict(id=existing[0], duplicate=True)
            if not self.path(digest).exists() or not self.path(digest, True).exists():
                self.path(digest).write_bytes(data)
                image.thumbnail((220, 160))
                image.save(self.path(digest, True), quality=85)
            group = db.execute("SELECT split FROM images WHERE project=? AND batch=? AND batch<>'' LIMIT 1",
                               (pid, batch)).fetchone()
            n = db.execute("""SELECT count(DISTINCT CASE WHEN batch='' THEN id ELSE batch END)
                              FROM images WHERE project=?""", (pid,)).fetchone()[0]
            split = group[0] if group else {1:"val", 6:"val", 9:"test"}.get(n % 10, "train")
            iid = db.execute("""INSERT INTO images(project,name,digest,width,height,batch,split)
                                VALUES(?,?,?,?,?,?,?)""", (pid,name,digest,width,height,batch,split)).lastrowid
            if provenance:
                db.execute("INSERT INTO provenance VALUES(?,?)",(iid,json.dumps(provenance)))
            if partition is not None:
                require(partition in ("train","val","test"), "Invalid split.")
                require(not group or group[0]==partition, "A group spans multiple splits.")
                db.execute("UPDATE images SET split=? WHERE id=?", (partition,iid))
            if boxes:
                labels = [v.split("=")[0] for v in self.project(pid)["labels"]]
                require(len(boxes)<=5000, "Too many boxes.")
                checked = [valid_box(b,labels) for b in boxes]
                db.execute("UPDATE images SET boxes=? WHERE id=?", (json.dumps(checked),iid))
            return dict(id=iid, duplicate=False)

    def image(self, iid):
        with self.db() as db:
            row = db.execute("SELECT * FROM images WHERE id=? AND project IS NOT NULL", (iid,)).fetchone()
            require(row, "Image not found.")
            return serialize(row, "boxes")

    def detail(self, iid):
        image = self.image(iid)
        with self.db() as db:
            rows = db.execute("""SELECT job,source,boxes,error FROM predictions JOIN jobs ON job=jobs.id
                                 WHERE image=? ORDER BY job DESC""", (iid,))
            record = db.execute("SELECT metadata FROM provenance WHERE image=?", (iid,)).fetchone()
            image["provenance"] = json.loads(record[0]) if record else None
            return dict(image=image, predictions=[serialize(r,"boxes") for r in rows])

    def review(self, iid, version, boxes, reviewed, split):
        item = self.detail(iid)
        photo = item["image"]
        labels = [v.split("=")[0] for v in self.project(photo["project"])["labels"]]
        require(type(reviewed) is bool and split in ("train", "val", "test"), "Invalid review.")
        require(isinstance(boxes, list) and len(boxes) <= 5000, "Too many boxes.")
        sources = {f'{p["job"]}.{i}' for p in item["predictions"] for i in range(len(p["boxes"]))}
        result, seen = [], set()
        for b in boxes:
            box = valid_box(b, labels)
            ref = b.get("ref")
            if ref:
                require(ref in sources and ref not in seen, "Invalid or duplicate suggestion.")
                box["ref"] = ref
                seen.add(ref)
            result.append(box)
        with self.db() as db:
            changed = db.execute("""UPDATE images SET boxes=?,reviewed=?,split=?,version=version+1
                                    WHERE id=? AND version=?""", (json.dumps(result),reviewed,split,iid,version))
            require(changed.rowcount, "The image has changed. Reopen it before saving.")
            if photo["batch"] and split != photo["split"]:
                db.execute("""UPDATE images SET split=?, version=version+1
                              WHERE project=? AND batch=? AND id<>?""",
                           (split, photo["project"], photo["batch"], iid))

    def snapshot(self, pid, *, include_pending=False):
        with self.db() as db:
            db.execute("BEGIN")
            row = db.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
            require(row, "Project not found.")
            project = serialize(row,"labels")
            project["images"] = [serialize(r,"boxes") for r in db.execute(
                "SELECT * FROM images WHERE project=? AND (reviewed=1 OR ?) ORDER BY id", (pid, include_pending))]
            origins = {r[0]:json.loads(r[1]) for r in db.execute(
                "SELECT image,metadata FROM provenance JOIN images ON image=id WHERE project=?", (pid,))}
            for item in project["images"]:
                item["provenance"] = origins.get(item["id"])
            project["sources"] = {r["id"]: r["source"] for r in db.execute(
                "SELECT id,source FROM jobs WHERE project=? AND kind='predict'", (pid,))}
        require(include_pending or project["images"], "Approve at least one image first.")
        return project
