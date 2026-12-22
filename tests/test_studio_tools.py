import base64
import csv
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
from cota.store import Invalid, Workspace, require, valid_box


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

    def test_assigned_split_is_atomic_and_keeps_groups_together(self):
        a, b, c, *_ = self.ids
        with self.ws.db() as db:
            db.execute("UPDATE images SET batch='Flight' WHERE id IN (?,?)", (a, b))

        def splits():
            return [i["split"] for i in self.ws.listing(self.pid)["images"]][:3]

        move = lambda iid, split, version=1: dict(id=iid, split=split, version=version)
        for images in (
            [],
            [move(a, "holdout")],
            [move(10**6, "val")],
            [move(c, "val"), move(a, "val", version=0)],
            [move(c, "val"), move(a, "val"), move(b, "test")],
        ):
            with self.subTest(images), self.assertRaises(Invalid):
                self.call("assign_split", images=images, confirm=True)
        with self.assertRaisesRegex(Invalid, "Confirm"):
            self.call("assign_split", images=[move(c, "val")])
        self.assertEqual((splits(), self.call("versions")["items"]), (["train"] * 3, []))
        result = self.call("assign_split", images=[move(a, "val"), move(c, "train")], confirm=True)
        self.assertEqual((result["moved"], splits()), (2, ["val", "val", "train"]))
        changed = self.call("diff_versions", version=result["checkpoint"])
        self.assertEqual((changed["split"], changed["boxes"], changed["reviewed"]), ([a, b], [], []))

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
        pid = dataset.restore(self.ws, target)["id"]
        copy = self.ws.detail(self.ws.listing(pid)["images"][0]["id"])["image"]
        self.assertEqual(copy["boxes"], [box])
        self.assertEqual(copy["digest"], self.ws.image(self.ids[0])["digest"])

    def test_yolo_polygons_survive_a_round_trip(self):
        corners = [[0, 0.5], [0.5, 0], [1, 0.5], [0.5, 1]]
        for iid in self.ids:
            row = self.ws.image(iid)
            self.ws.review(iid, row["version"], [dict(self.box, polygon=corners)], True, row["split"])
        for kind in ("segment", "obb"):
            target = self.root / f"{kind}.zip"
            dataset.archive(self.ws.snapshot(self.pid), self.root / kind, self.ws, target, kind)
            pid = self.ws.create(kind, ["Car", "Bus", "Plane"])
            self.assertEqual(formats.import_zip(self.ws, pid, target, "yolo")["added"], len(self.ids))
            for image in self.ws.snapshot(pid, include_pending=True)["images"]:
                for a, b in zip(image["boxes"][0]["polygon"], corners, strict=True):
                    self.assertAlmostEqual(a[0], b[0])
                    self.assertAlmostEqual(a[1], b[1])
        self.assertEqual(len(formats.outline([[0, 0]] * 1300)), 434)
        self.assertEqual(len(formats.outline([[0, 0]] * 512)), 512)

    def test_deleted_images_come_back_from_their_version(self):
        first, second = self.ids[:2]
        self.assertRaises(Invalid, self.call, "remove_images", ids=[first])
        self.assertRaises(Invalid, self.call, "remove_images", ids=[first, 999], confirm=True)
        result = self.call("remove_images", ids=[first, second], confirm=True)
        self.assertNotIn(first, [i["id"] for i in self.ws.listing(self.pid)["images"]])
        self.assertRaises(Invalid, self.ws.detail, first)
        version = result["checkpoint"]
        self.assertEqual(self.call("diff_versions", version=version)["removed"], sorted([first, second]))
        copy = self.call("restore_version", version=version, name="Copy", confirm=True)["project"]
        self.assertEqual(len(self.ws.listing(copy)["images"]), len(self.ids))
        stream = io.BytesIO()
        Image.new("RGB", (50, 50), "purple").save(stream, "PNG")
        self.assertNotIn(self.ws.add_image(self.pid, "new.png", stream.getvalue())["id"], self.ids)

    def test_a_deleted_project_takes_only_its_own_files(self):
        other = self.ws.create("Other", ["Car"])
        shared = self.ws.path(self.ws.image(self.ids[0])["digest"])
        kept = self.ws.add_image(other, "same.jpg", shared.read_bytes(), encoded=True)["id"]
        self.assertEqual(self.ws.path(self.ws.image(kept)["digest"]), shared)
        self.assertRaises(Invalid, self.call, "delete_project", confirm=True)
        self.ws.configure(self.pid, {"archived": True})
        with self.ws.db() as db:
            job = db.execute(
                "INSERT INTO jobs(project,kind,source,total,status) VALUES(?,'train','x',1,'running')", (self.pid,)
            ).lastrowid
        self.assertRaises(Invalid, self.call, "delete_project", confirm=True)
        with self.ws.db() as db:
            db.execute("UPDATE jobs SET status='done' WHERE id=?", (job,))
        run = self.root / "runs" / str(job)
        run.mkdir(parents=True)
        self.call("create_version", name="Saved", confirm=True)
        self.call("delete_project", confirm=True)
        self.assertEqual([p["id"] for p in self.ws.projects()], [other])
        self.assertEqual(sorted(p.name for p in (self.root / "images").iterdir()),
                         sorted([shared.name, self.ws.path(shared.stem, True).name]))
        self.assertFalse(run.exists())
        self.assertGreater(self.queue.submit(other, "predict", "x", 1, lambda *_: ("done", "")), job)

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
            (self.root / "set.zip").write_bytes(b"zip")
            preview = mcp_extra.files("set.zip")[0]
            args = dict(path="set.zip", revision=preview["revision"], project=self.pid, format="yolo")
            sent = []

            def api(path, body=None):
                require(f"project={self.pid}" in path, "Project not found.")
                # A large file has to arrive as a stream instead of loading into memory.
                sent.append((path.partition("?")[0], body and body.read()))
                return dict(added=1)

            self.assertEqual(mcp_extra.ingest(api, "import_zip", args), dict(added=1))
            self.assertEqual(sent, [("list", None), ("import-zip", b"zip")])
            with self.assertRaisesRegex(Invalid, "Project not found"):
                mcp_extra.ingest(api, "import_zip", dict(args, project=99))
            self.assertEqual(len(sent), 2)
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
                    credits = csv.DictReader(io.StringIO(bundle.read("sources.csv").decode()))
                    images = {name for name in bundle.namelist() if name.endswith(".jpg")}
                    self.assertEqual({row["image"] for row in credits}, images)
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
            self.assertEqual(len(mcp_server.schemas()), 32)
            self.assertRaises(Invalid, mcp_server.call, "cota_start_inference", dict(project=1, confirm=True))

    def test_geotiff_has_real_tile_coordinates_and_roundtrips(self):
        from cota import aerial
        from PIL.TiffImagePlugin import ImageFileDirectory_v2

        meta = ImageFileDirectory_v2()
        meta[34735] = (1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326)
        meta[33550] = (0.0001, 0.0001, 0.0)
        meta[33922] = (0.0, 0.0, 0.0, -2.0, 43.0, 0.0)
        data = io.BytesIO()
        Image.new("RGB", (1280, 640), "white").save(data, "TIFF", tiffinfo=meta)
        pid = self.ws.create("Overhead", ["Car"])
        report = aerial.raster(self.ws, pid, data.getvalue(), 640)
        self.assertEqual(report["added"], 2)
        self.assertEqual(aerial.raster(self.ws, pid, data.getvalue(), 640)["duplicates"], 2)
        self.assertRaises(Invalid, aerial.raster, self.ws, pid, data.getvalue(), 1280)
        self.assertRaises(Invalid, aerial.raster, self.ws, pid, data.getvalue(), 640, [4, 5, 6, 7])
        rows = self.ws.listing(pid)["images"]
        self.assertEqual(rows[0]["batch"], rows[1]["batch"])
        self.ws.review(rows[1]["id"], 0, [self.box], True, "train")
        result = aerial.geojson(self.ws, pid)
        self.assertEqual(len(result["features"]), 1)
        ring = result["features"][0]["geometry"]["coordinates"][0]
        self.assertEqual(ring[0], ring[-1])
        self.assertAlmostEqual(ring[0][0], -2 + 0.064 + 0.0064)
        self.assertAlmostEqual(ring[0][1], 43 - 0.0064)
        target = self.root / "backup.zip"
        dataset.backup(self.ws, pid, target)
        copy = dataset.restore(self.ws, target.read_bytes())["id"]
        self.assertEqual(
            aerial.geojson(self.ws, copy)["features"][0]["geometry"], result["features"][0]["geometry"]
        )

    def test_unlocated_images_cannot_claim_geographic_coordinates(self):
        from cota import aerial

        data = io.BytesIO()
        Image.new("RGB", (65, 40), "blue").save(data, "PNG")
        self.assertRaises(Invalid, aerial.raster, self.ws, self.pid, data.getvalue(), 640)
        self.assertRaises(Invalid, aerial.raster, self.ws, self.pid, data.getvalue(), 640, [4, 5, 3, 6])
        self.assertRaises(Invalid, aerial.geojson, self.ws, self.pid)

    def test_arena_compares_only_frozen_validation_and_keeps_predictions_separate(self):
        names = ["yolo26n.pt", "yolo11n.pt"]
        for name in names:
            (self.root / "models" / name).write_bytes(name.encode())
        self.assertRaises(Invalid, self.call, "run_arena", models=names)
        self.assertRaises(Invalid, self.call, "run_arena", models=names[:1] * 2, confirm=True)

        def detector(ws, cfg, labels):
            self.assertEqual(cfg["device"], "cpu")
            return lambda path: [self.box] if cfg["model"] == names[1] else []

        with patch("cota.providers.predictor", side_effect=detector):
            job = self.call("run_arena", models=names, confirm=True)["job"]
            self.queue.trainer.shutdown(wait=True)
        state = self.call("job_status", job=job)
        self.assertEqual(state["status"], "done", state)
        report = self.call("arena_report", job=job)
        self.assertEqual(set(report["ids"]), set(self.ids[3:6]))
        self.assertEqual(report["challenger"], names[1])
        self.assertTrue(all(m["cpuMsPerImage"]>=0 for m in report["models"]))
        self.assertEqual([m["f1"] for m in report["models"]], [0, 1])
        self.assertEqual(self.call("evaluate_model")["models"], [])
        next_round = self.call("improvement_plan", job=job)
        self.assertEqual(next_round["classes"][0]["fn"], 3)
        self.assertTrue(all(i["id"] == self.ids[7] for i in next_round["items"]))
        iid = report["ids"][0]
        self.ws.review(iid, 1, [], True, "val")
        self.assertRaises(Invalid, self.call, "improvement_plan", job=job)
        view = self.call("inspect_failures", job=job, id=iid, confirm=True)
        self.assertEqual([v["boxes"] for v in view["images"]], [1, 0, 1])
        self.assertEqual(view["images"][0]["version"], 1)
        self.assertRaises(Invalid, self.call, "inspect_failures", job=job, id=self.ids[-1], confirm=True)
        self.assertRaises(
            Invalid,
            studio.dispatch,
            self.ws,
            self.queue,
            dict(action="arena_report", project=self.ws.create("Other", ["Car"]), job=job),
        )

    def test_agent_policy_and_meter_enforce_the_same_selection(self):
        from cota import agent

        configs = [
            dict(kind="compatible", url="http://localhost", model="external"),
            dict(kind="yolo", model="yolo26n.pt"),
        ]
        args = dict(configs=configs, scope="all", project=self.pid, confirm=True, maxRemoteCalls=999)
        with patch.dict(
            "os.environ",
            {
                "COTA_MCP_PERMISSIONS": "read,train,jobs",
                "COTA_MCP_MAX_REMOTE_CALLS": "8",
                "COTA_MCP_REMOTE_CENTS": "2",
                "COTA_MCP_MAX_COST_CENTS": "17",
            },
        ):
            self.assertRaises(Invalid, mcp_server.call, "cota_auto_label", args)
            self.assertRaises(
                Invalid, mcp_server.call, "cota_train", dict(device="colab-t4", consent=True, confirm=True)
            )
            budget = agent.limits(args)
            self.assertEqual(budget["maxRemoteCalls"], 8)
            estimate = self.call("estimate_cost", configs=configs, scope="all", budget=budget)
            self.assertEqual(estimate["estimatedCostCents"], 18)
            self.assertFalse(estimate["withinBudget"])
            with patch.object(self.queue, "submit") as submit:
                self.assertRaises(Invalid, self.queue.predict, self.pid, configs, "all", budget=budget)
                submit.assert_not_called()
            self.assertFalse(self.ws.listing(self.pid)["jobs"])
            self.assertEqual(
                self.call("estimate_cost", configs=configs, scope="pending", budget=budget)["remoteCalls"], 2
            )
            self.assertFalse(agent.estimate(configs, 1, dict(maxCostCents=500))["withinBudget"])
            self.assertTrue(agent.estimate(configs[1:], 1, dict(maxCostCents=0))["withinBudget"])

    def test_app_resource_and_history_are_private(self):
        uri = mcp_server.handle({"method": "resources/list"})["resources"][0]["uri"]
        page = mcp_server.handle(dict(method="resources/read", params=dict(uri=uri)))["contents"][0]
        self.assertIn("ui/initialize", page["text"])
        self.assertNotIn("__VERSION__", page["text"])
        self.assertEqual(page["mimeType"], "text/html;profile=mcp-app")
        self.assertRaises(
            Invalid, mcp_server.handle, dict(method="resources/read", params={"uri": "file:///etc/hosts"})
        )
        path = self.root / "journal.jsonl"
        with patch.dict("os.environ", {"COTA_MCP_LOG": str(path), "COTA_MCP_PERMISSIONS": "read,pixels"}):
            schema = next(s for s in mcp_server.schemas() if s["name"] == "cota_view_image")
            self.assertEqual(schema["_meta"]["ui"]["resourceUri"], uri)

            def request(tool, **kwargs):
                return mcp_server.handle(dict(method="tools/call", params=dict(name=tool, arguments=kwargs)))

            with patch("cota.mcp_server.api", return_value=dict(jpeg="encoded", images=[])):
                result = request("cota_view_image", project=self.pid, id=2, confirm=True)
                self.assertEqual(result["content"][1]["type"], "image")
                self.assertFalse(result["structuredContent"]["canReview"])
            self.assertTrue(
                request("cota_batch_review", project=self.pid, confirm=True, edits=["private text"])[
                    "isError"
                ]
            )
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertNotIn("private text", path.read_text())
            self.assertNotIn("encoded", path.read_text())
            history = mcp_server.call("cota_operation_history", dict(project=self.pid))["items"]
            self.assertEqual([r["accepted"] for r in history], [False, True])
            self.assertFalse(mcp_server.call("cota_operation_history", dict(project=2))["items"])
            # These two calls do not name the project, but its history lists them.
            answers = {"review": {"ok": True}, "project": {"id": 7}, "detail?id=5": {"image": {"project": 7}}}
            with (
                patch("cota.mcp_server.api", side_effect=lambda path, *_: answers[path]),
                patch.dict("os.environ", COTA_MCP_PERMISSIONS="read,review"),
            ):
                request("cota_create_project", name="Roads", labels=["Car"], confirm=True)
                request("cota_review", id=5, version=0, boxes=[], reviewed=True, split="val", confirm=True)
            history = mcp_server.call("cota_operation_history", dict(project=7))["items"]
            self.assertEqual([r["tool"] for r in history], ["cota_review", "cota_create_project"])
