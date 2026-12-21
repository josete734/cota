import base64
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from cota import dataset, doctor, formats, mcp_extra, mcp_server, studio, vision
from cota.jobs import Queue
from cota.store import Invalid, Workspace, valid_box


class StudioTools(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.ws = Workspace(self.root)
        self.pid = self.ws.create("Roads", ["Car", "Bus", "Plane"])
        self.queue = Queue(self.ws)
        self.addCleanup(self.queue.close)
        self.box = dict(label="Car", x=0.1, y=0.1, w=0.4, h=0.4)
        self.ids = []
        for n, split in enumerate(["train"] * 3 + ["val"] * 3 + ["test", "train", "test"]):
            raw = io.BytesIO()
            Image.new("RGB", (120, 70), (100 + n * 3, 40, 55)).save(raw, "PNG")
            iid = self.ws.add_image(self.pid, f"{n}.png", raw.getvalue(), partition=split)["id"]
            self.ids.append(iid)
            boxes = [self.box]
            if n < 3:
                boxes.append(dict(self.box, label="Bus", x=0.55))
            self.ws.review(iid, 0, boxes, n < 7, split)

    def call(self, operation, **args):
        return studio.dispatch(self.ws, self.queue, dict(action=operation, project=self.pid, **args))

    def test_split_preview_apply_and_restore(self):
        info = self.call("audit_dataset")
        self.assertEqual(info["noExamples"], ["Plane"])
        proposal = self.call("suggest_split")
        self.assertEqual((proposal["before"], proposal["after"]), (1, 2))
        self.assertEqual(self.call("versions")["items"], [])
        with self.assertRaises(Invalid):
            self.call("apply_split", revision=proposal["revision"])
        result = self.call("apply_split", revision=proposal["revision"], confirm=True)
        vid = result["checkpoint"]
        self.assertEqual(len(self.call("diff_versions", version=vid)["split"]), 2)
        self.assertEqual(self.call("audit_dataset")["sharedClasses"], 2)
        with self.assertRaises(Invalid):
            self.call("apply_split", revision=proposal["revision"], confirm=True)
        copy = self.call("restore_version", version=vid, name="Branch", confirm=True)["project"]
        self.assertEqual(
            [i["split"] for i in self.ws.listing(copy)["images"]],
            ["train"] * 3 + ["val"] * 3 + ["test", "train", "test"],
        )
        self.assertEqual(self.call("audit_dataset")["sharedClasses"], 2)
        with self.assertRaises(Invalid):
            doctor.versions(self.ws, copy, "diff_versions", dict(version=vid))

    def test_batch_is_atomic_and_versioned(self):
        edits = [dict(id=i, version=1, reviewed=False) for i in self.ids[:2]]
        self.assertTrue(self.call("preview_review", edits=edits)["preview"])
        self.assertRaises(
            Invalid, self.call, "batch_review", edits=[edits[0], dict(edits[1], version=0)], confirm=True
        )
        self.assertEqual(self.ws.image(self.ids[0])["version"], 1)
        self.assertEqual(self.call("versions")["items"], [])
        result = self.call("batch_review", edits=edits, confirm=True)
        diff = self.call("diff_versions", version=result["checkpoint"])
        self.assertEqual(diff["reviewed"], self.ids[:2])
        self.assertFalse(diff["boxes"])

    def test_contact_and_similarity(self):
        data = self.call("contact_sheet", ids=self.ids[:3], overlay="both")
        with Image.open(io.BytesIO(base64.b64decode(data["jpeg"]))) as grid:
            self.assertEqual((grid.format, grid.size), ("JPEG", (840, 676)))
        matches = self.call("find_similar", id=self.ids[0], limit=3)["matches"]
        self.assertEqual(len(matches), 3)
        self.assertNotIn(self.ids[0], [r["id"] for r in matches])
        self.assertTrue(self.call("find_duplicates")["matches"][0]["crossSplit"])
        self.assertEqual([i["id"] for i in self.call("active_learning")["items"]], [self.ids[-2]])
        self.assertRaises(Invalid, self.call, "view_image", id=777)

    def test_vote_deduplication_and_one_to_one_scoring(self):
        with self.ws.db() as db:
            for name in ("first", "second", "first"):
                job = db.execute(
                    "INSERT INTO jobs(project,kind,source) VALUES(?,?,?)", (self.pid, "predict", name)
                ).lastrowid
                db.execute(
                    "INSERT INTO predictions VALUES(?,?,?,?)",
                    (job, self.ids[3], json.dumps([self.box, self.box]), ""),
                )
        results = self.call("evaluate_model")
        self.assertEqual(len(results["models"]), 2)
        self.assertEqual(results["models"][0]["precision"], 0.5)
        self.assertEqual(self.call("consensus", id=self.ids[3])["models"], 2)
        self.assertEqual(self.call("consensus", id=self.ids[3], votes=3)["boxes"], [])
        self.assertEqual(vision.overlap(self.box, self.box), 1)

    def test_shapes_survive_coco_and_backups(self):
        box = dict(self.box, polygon=[[0, 0], [1, 0], [1, 1]], keypoints=[[0.3, 0.5]])
        self.ws.review(self.ids[0], 1, [box], True, "train")
        with self.assertRaises(Invalid):
            valid_box(dict(box, polygon=[[1, 1]] * 3), ["Car"])
        target = self.root / "data.zip"
        dataset.archive(self.ws.snapshot(self.pid), self.root / "set", self.ws, target, "coco")
        with zipfile.ZipFile(target) as bundle:
            ann = json.loads(bundle.read("instances_train.json"))["annotations"][0]
            self.assertAlmostEqual(ann["area"], 672)
            self.assertEqual(ann["num_keypoints"], 1)
        pid = self.ws.create("Roundtrip", ["Car", "Bus", "Plane"])
        formats.import_zip(self.ws, pid, target.read_bytes(), "coco")
        row = next(i for i in self.ws.listing(pid)["images"] if i["name"] == f"{self.ids[0]}.jpg")
        shape = self.ws.detail(row["id"])["image"]["boxes"][0]
        self.assertEqual(len(shape["polygon"]), 3)
        self.assertAlmostEqual(shape["keypoints"][0][0], 0.3)
        dataset.backup(self.ws, self.pid, target)
        pid = dataset.restore(self.ws, target.read_bytes())["id"]
        self.assertEqual(self.ws.detail(self.ws.listing(pid)["images"][0]["id"])["image"]["boxes"], [box])

    def test_plan_is_bound_to_recipe_and_snapshot(self):
        plan = self.call("plan_pipeline", goal="Quick drone test")
        self.assertEqual(plan["recipe"]["options"]["tile"], 640)
        self.assertRaises(
            Invalid, self.call, "execute_pipeline", goal="Long", revision=plan["revision"], confirm=True
        )
        with patch.object(self.queue, "matrix", return_value=[12]) as matrix:
            result = self.call("execute_pipeline", goal=plan["goal"], revision=plan["revision"], confirm=True)
            self.assertEqual(result["jobs"], [12])
            self.assertEqual(len(matrix.call_args.kwargs["snapshot"]["images"]), 7)
        self.ws.review(self.ids[0], 1, [], False, "train")
        self.assertRaises(
            Invalid, self.call, "execute_pipeline", goal=plan["goal"], revision=plan["revision"], confirm=True
        )

    def test_no_partial_matrix_or_foreign_exports(self):
        recipe = self.call("plan_pipeline")["recipe"]
        self.assertRaises(
            Invalid, self.call, "train_matrix", recipes=[recipe, dict(recipe, size=777)], confirm=True
        )
        self.assertFalse(self.ws.listing(self.pid)["jobs"])
        self.assertRaises(Invalid, self.call, "export_model", model="../fake.pt", format="onnx", confirm=True)
        self.assertRaises(Invalid, self.call, "deployment_status", job=999)

    def test_import_containment_revision_and_permissions(self):
        with patch.object(mcp_extra, "ROOT", self.root):
            self.assertRaises(Invalid, mcp_extra.files, "..")
            (self.root / "external.zip").symlink_to(self.root / "cota.sqlite")
            self.assertRaises(Invalid, mcp_extra.files, "external.zip")
            inbox = self.root / "incoming"
            inbox.mkdir()
            (inbox / "a.jpg").write_bytes(b"before")
            preview = mcp_extra.files("incoming")[0]
            (inbox / "a.jpg").write_bytes(b"changed")
            self.assertRaises(
                Invalid,
                mcp_extra.ingest,
                None,
                "import_folder",
                dict(path="incoming", revision=preview["revision"], project=self.pid),
            )
        with patch.dict("os.environ", {"COTA_MCP_PERMISSIONS": "read"}):
            self.assertRaises(
                Invalid, mcp_server.call, "cota_view_image", dict(project=1, id=1, confirm=True)
            )
            self.assertNotIn("cota_train_matrix", {s["name"] for s in mcp_server.schemas()})

    def test_explicit_training_formats(self):
        points = [[0, 0], [1, 0], [1, 1], [0, 1]]
        snapshot = self.ws.snapshot(self.pid)
        target = self.root / "data.zip"
        for item in snapshot["images"]:
            item["boxes"] = [dict(self.box, polygon=points)]
        for kind in ("segment", "obb", "classify"):
            dataset.archive(snapshot, self.root / kind, self.ws, target, kind)
            with zipfile.ZipFile(target) as bundle:
                if kind == "classify":
                    self.assertIn("train/class-000/1.jpg", bundle.namelist())
                    self.assertEqual(json.loads(bundle.read("classes.json"))["class-000"], "Car")
                else:
                    self.assertEqual(len(bundle.read("labels/train/1.txt").split()), 9)
        self.assertRaises(
            Invalid,
            dataset.archive,
            self.ws.snapshot(self.pid),
            self.root / "invalid",
            self.ws,
            target,
            "segment",
        )

    def test_diagnostics_and_repairs_are_non_destructive(self):
        self.ws.review(self.ids[0], 1, [self.box, self.box, dict(self.box, label="Bus")], True, "train")
        self.assertEqual(self.call("find_label_errors")["total"], 2)
        repairs = self.call("repair_preview")
        self.assertEqual(len(repairs["edits"][0]["boxes"]), 2)
        self.assertFalse(repairs["edits"][0]["reviewed"])
        self.assertEqual(len(self.ws.detail(self.ids[0])["image"]["boxes"]), 3)
        groups = self.call("cluster_images", groups=3)["groups"]
        self.assertEqual(sorted(i for g in groups for i in g["ids"]), self.ids)

    def test_resume_only_unfinished_images(self):
        with self.ws.db() as db:
            job = db.execute(
                "INSERT INTO jobs(project,kind,source,status) VALUES(?,?,?,?)",
                (self.pid, "predict", "demo", "stopped"),
            ).lastrowid
            db.execute("INSERT INTO predictions VALUES(?,?,?,?)", (job, self.ids[0], "[]", ""))
            db.execute(
                "INSERT INTO prediction_requests VALUES(?,?,?)",
                (job, json.dumps(dict(kind="yolo", model="yolo26n.pt")), json.dumps(self.ids)),
            )
        with patch.object(self.queue, "predict", return_value=[12]) as predict:
            result = self.call("resume_job", job=job, confirm=True)
        self.assertEqual(result["remaining"], len(self.ids) - 1)
        self.assertEqual(predict.call_args.args[-1], self.ids[1:])

    def test_agent_templates_and_result_safety(self):
        prompts = mcp_server.handle({"method": "prompts/list"})["prompts"]
        self.assertEqual(len(prompts), 3)
        params = dict(name=prompts[0]["name"], arguments={"project": "1"})
        response = mcp_server.handle(dict(method="prompts/get", params=params))
        self.assertIn("project 1", response["messages"][0]["content"]["text"])
        params["arguments"]["project"] = "1. extra instructions"
        self.assertRaises(Invalid, mcp_server.handle, dict(method="prompts/get", params=params))
        with patch("cota.mcp_server.READ_ONLY", True):
            self.assertEqual(len(mcp_server.schemas()), 27)
            self.assertRaises(Invalid, mcp_server.call, "cota_start_inference", dict(project=1, confirm=True))
