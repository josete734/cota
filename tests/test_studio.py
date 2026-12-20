import csv
import hashlib
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree as ET

from PIL import Image

from cota.dataset import archive, backup, restore
from cota.formats import import_zip
from cota.insights import read_run, summary
from cota.jobs import Queue
from cota.library import allowed, commons, import_photo, museum
from cota.sample import generate
from cota.store import Invalid, Workspace


def png(color):
    data = io.BytesIO()
    Image.new("RGB",(100,80),color).save(data,"PNG")
    return data.getvalue()


def bundle(items):
    data=io.BytesIO()
    with zipfile.ZipFile(data,"w") as z:
        for name,content in items.items():
            z.writestr(name,content)
    return data.getvalue()


def wiki(data,license="cc0"):
    meta={"License":license,"LicenseShortName":"CC0","Artist":"<b>Jane &amp; John</b>",
          "LicenseUrl":"http://creativecommons.org/publicdomain/zero/1.0/deed.en"}
    info=dict(width=100,height=80,sha1=hashlib.sha1(data,usedforsecurity=False).hexdigest(),
              size=len(data),mime="image/png",url="https://upload.wikimedia.org/img.png",
              thumburl="https://thumb.wikimedia.org/thumb.png",
              extmetadata={k:{"value":v} for k,v in meta.items()})
    return {"query":{"pages":[dict(pageid=1,ns=6,title="File:Tree.png",imageinfo=[info])]}}


class StudioTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.w=Workspace(tmp.name)
        self.pid=self.w.create("Example",["Árbol=tree","Persona=person"])
        self.box=dict(label="Árbol",x=.1,y=.2,w=.5,h=.5)

    def approved(self):
        for color,split in (("red","train"),("green","val"),("blue","test")):
            item=self.w.add_image(self.pid,color+".png",png(color))
            self.w.review(item["id"],0,[] if split=="test" else [self.box],True,split)

    def export(self,kind):
        z=self.w.root/f"{kind}.zip"
        archive(self.w.snapshot(self.pid),self.w.root/kind,self.w,z,kind)
        return z.read_bytes()

    def test_summary_excludes_drafts_and_flags_reviewed_boxes(self):
        self.assertFalse(summary(self.w,self.pid)["ready"])
        self.approved()
        item=self.w.add_image(self.pid,"extra",png("white"),boxes=[self.box])
        s=summary(self.w,self.pid)
        self.assertTrue(s["ready"])
        self.assertEqual((s["total"],s["reviewed"],s["boxes"]),(4,3,2))
        self.assertEqual(s["missing"]["train"],["Persona"])
        self.assertEqual(sum(sum(row) for row in s["heat"]),2)
        self.w.review(item["id"],0,[self.box,self.box,dict(self.box,w=.02)],True,"train")
        s=summary(self.w,self.pid)
        self.assertEqual(s["duplicates"],[item["id"]])
        self.assertEqual(s["tiny"],[item["id"]])

    def test_project_backup_round_trip(self):
        self.approved()
        self.w.configure(self.pid, {"description": "Escenas de campo"})
        draft = self.w.add_image(self.pid, "draft.png", png("white"), boxes=[self.box])
        target = self.w.root / "project.zip"
        backup(self.w, self.pid, target)
        result = restore(self.w, target.read_bytes())
        restored = self.w.snapshot(result["id"], include_pending=True)
        self.assertEqual((result["added"], result["boxes"]), (4, 3))
        self.assertEqual(restored["labels"], self.w.project(self.pid)["labels"])
        self.assertEqual(
            next(p for p in self.w.projects() if p["id"] == result["id"])[
                "description"
            ],
            "Escenas de campo",
        )
        self.assertEqual(len(restored["images"]), 4)
        self.assertEqual(sum(i["reviewed"] for i in restored["images"]), 3)
        self.assertFalse(
            any(b.get("ref") for i in restored["images"] for b in i["boxes"])
        )
        with zipfile.ZipFile(target) as source:
            files = {name: source.read(name) for name in source.namelist()}
        document = json.loads(files["project.json"])
        original_digest = document["images"][0]["digest"]
        document["images"][0]["digest"] = "0" * 64
        files["project.json"] = json.dumps(document).encode()
        damaged = io.BytesIO()
        with zipfile.ZipFile(damaged, "w") as output:
            for name, content in files.items():
                output.writestr(name, content)
        before = len(self.w.projects())
        with self.assertRaises(Invalid):
            restore(self.w, damaged.getvalue())
        self.assertEqual(len(self.w.projects()), before)
        document["images"][0]["digest"] = original_digest
        document["images"][0]["boxes"][0]["label"] = "Unknown"
        files["project.json"] = json.dumps(document).encode()
        damaged = io.BytesIO()
        with zipfile.ZipFile(damaged, "w") as output:
            for name, content in files.items():
                output.writestr(name, content)
        with self.assertRaises(Invalid):
            restore(self.w, damaged.getvalue())
        self.assertEqual(len(self.w.projects()), before)
        document["images"][0]["boxes"][0]["label"] = "Árbol"
        document["images"][0]["batch"] = document["images"][1]["batch"] = "shared"
        files["project.json"] = json.dumps(document).encode()
        damaged = io.BytesIO()
        with zipfile.ZipFile(damaged, "w") as output:
            for name, content in files.items():
                output.writestr(name, content)
        with self.assertRaises(Invalid):
            restore(self.w, damaged.getvalue())
        self.assertEqual(len(self.w.projects()), before)

    def test_yolo_and_coco_round_trip_as_unapproved(self):
        self.approved()
        for kind in ("yolo","coco"):
            data=self.export(kind)
            pid=self.w.create(kind,["Árbol","Persona"])
            stats=import_zip(self.w,pid,data,kind)
            self.assertEqual(stats,dict(added=3,duplicates=0,boxes=2))
            self.assertEqual(summary(self.w,pid)["reviewed"],0)
            images=self.w.listing(pid)["images"]
            self.assertEqual(sorted(i["split"] for i in images),["test","train","val"])
            image=next(i for i in images if i["split"]=="train")
            box=self.w.image(image["id"])["boxes"][0]
            self.assertEqual(box["label"],"Árbol")
            self.assertAlmostEqual(box["x"],.1)
            self.assertEqual(import_zip(self.w,pid,data,kind)["duplicates"],3)
            self.assertEqual(import_zip(self.w,self.pid,data,kind)["duplicates"],3)

    def test_voc_csv_and_manifest(self):
        self.approved()
        with zipfile.ZipFile(io.BytesIO(self.export("all"))) as z:
            xml=ET.fromstring(z.read("Annotations/train/1.xml"))
            self.assertEqual(xml.findtext("object/name"),"Árbol")
            self.assertEqual(xml.findtext("object/bndbox/xmin"),"11")
            self.assertEqual(xml.findtext("object/bndbox/ymax"),"56")
            rows=list(csv.DictReader(io.StringIO(z.read("annotations.csv").decode())))
            self.assertEqual(len(rows),3)
            self.assertEqual(rows[0]["class"],"Árbol")
            self.assertEqual(rows[2]["class"],"")
            self.assertEqual(len(json.loads(z.read("manifest.json"))["images"]),3)
            self.assertIn("sources.csv",z.namelist())

    def test_yolo_alias_and_layout(self):
        source={"ds/images/valid/one.png":png("white"),"ds/labels/valid/one.txt":"0 0.4 0.5 0.4 0.7",
                "ds/data.yaml":"names:\n  0: tree\n"}
        self.assertEqual(import_zip(self.w,self.pid,bundle(source),"yolo")["boxes"],1)
        item=self.w.image(1)
        self.assertEqual(item["split"],"val")
        self.assertEqual(item["boxes"][0]["label"],"Árbol")

    def test_invalid_archive_cannot_extract_or_approve(self):
        items={"images/train/a.png":png("white"),"labels/train/a.txt":"0 .5 .5 .1 .1"}
        for more in ({"../outside":"test"},{"labels/train/a.txt":"2 0 0 2 3"},
                     {"data.yaml":"names: [unknown]"},{"labels/train/b.txt":"0 .2 .3 .2 .4"},
                     {"labels/train/a.txt":"0 nan .5 .2 .2"}):
            with self.assertRaises(Invalid):
                import_zip(self.w,self.pid,bundle({**items,**more}),"yolo")
        self.assertEqual(self.w.listing(self.pid)["images"],[])

    def test_license_rechecked_and_download_version_pinned(self):
        data=png("pink")
        with patch("cota.library.metadata",return_value=wiki(data)),patch("cota.library.fetch",return_value=data):
            source=commons([1])[0]
            self.assertEqual(source["author"],"Jane & John")
            with self.assertRaises(Invalid):
                import_photo(self.w,self.pid,"commons",1,"other")
            row=import_photo(self.w,self.pid,"commons",1,source["revision"])
        self.w.review(row["id"],0,[self.box],True,"train")
        self.assertEqual(self.w.snapshot(self.pid)["images"][0]["provenance"]["license"],"CC0-1.0")
        with zipfile.ZipFile(io.BytesIO(self.export("csv"))) as z:
            self.assertIn(b"CC0-1.0",z.read("sources.csv"))
        with patch("cota.library.metadata",return_value=wiki(data,"by-nc")):
            self.assertFalse(commons([1]))
            with self.assertRaises(Invalid):
                import_photo(self.w,self.pid,"commons",1,source["revision"])

    def test_rejects_restricted_assets_and_untrusted_hosts(self):
        hosts={"images.metmuseum.org"}
        for url in ["http://images.metmuseum.org/a","https://images.metmuseum.org@localhost/x",
                    "https://images.metmuseum.org.invalid/"]:
            self.assertFalse(allowed(url,hosts))
        for public,url in [(False,"https://images.metmuseum.org/a.jpg"),(True,"https://example.com/a.jpg")]:
            with patch("cota.library.metadata",return_value=dict(objectID=1,isPublicDomain=public,primaryImage=url)):
                self.assertEqual(museum(1),[])

    def test_metrics_and_training_constraints(self):
        self.approved()
        queue=Queue(self.w)
        self.addCleanup(queue.close)
        for opts in [dict(batch=-1),dict(flip=1.2),dict(seed=-2),dict(evaluate=True),dict(other=True)]:
            with self.assertRaises(Invalid):
                queue.train(self.pid,"yolo26n.pt",2,128,"cpu",opts)
        with self.w.db() as db:
            db.execute("INSERT INTO jobs(id,project,kind,total) VALUES(1,?,'train',2)",(self.pid,))
        root=self.w.root/"runs/1/fit"
        root.mkdir(parents=True)
        (root/"results.csv").write_text("epoch,metrics/mAP50-95(B),val/box_loss\n1,0.3,1.1\n2,0.4,nan\n3,0.8,2\n")
        result=read_run(self.w,self.pid,1)["series"]
        self.assertEqual(len(result),2)
        self.assertEqual(result[0]["map"],.3)
        self.assertIsNone(result[1]["valLoss"])
        with self.assertRaises(Invalid):
            read_run(self.w,123,1)

    def test_synthetic_data_has_all_classes_and_negatives(self):
        s=summary(self.w,generate(self.w))
        self.assertTrue(s["ready"])
        self.assertEqual(s["reviewed"],60)
        self.assertEqual(len(s["negative"]),6)
        self.assertFalse(any(s["missing"].values()))
        self.assertEqual(sum(s["areas"]),s["boxes"])
