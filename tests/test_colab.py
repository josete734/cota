"""Contract tests for the optional Google CLI. Never allocate a real runtime."""
from contextlib import redirect_stdout
import hashlib
import io
import json
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from cota import colab, colab_runtime, insights
from cota.jobs import Queue
from cota.store import Invalid, Workspace


class ColabTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.ws = Workspace(self.root)
        self.pid = self.ws.create("Private title", ["Car=Auto"])
        for color, split in (("red", "train"), ("blue", "val"), ("green", "test")):
            stream = io.BytesIO()
            Image.new("RGB", (40, 40), color).save(stream, "PNG")
            iid = self.ws.add_image(self.pid, "private.png", stream.getvalue(), "")["id"]
            self.ws.review(iid, 0, [dict(label="Car", x=0, y=0, w=.5, h=.5)], split != "test", split)
        self.queue = Queue(self.ws)
        self.addCleanup(self.queue.close)
        fake = patch("cota.colab.executable", return_value="/no-real-cli")
        fake.start()
        self.addCleanup(fake.stop)

    def wait(self):
        deadline = time.monotonic() + 10
        while self.queue.events and time.monotonic() < deadline:
            time.sleep(.02)
        self.assertFalse(self.queue.events)
        return self.ws.listing(self.pid)["jobs"][0]

    def start(self):
        return self.queue.train(self.pid, "yolo26n.pt", 2, 128, "colab-t4", consent=True)

    def test_requires_consent_official_weights_and_cli(self):
        for consent in [False, 1, "true"]:
            with self.assertRaisesRegex(Invalid, "Confirm"):
                self.queue.train(self.pid, "yolo26n.pt", 1, 128, "colab-cpu", consent=consent)
        (self.root/"models/private.pt").touch()
        with self.assertRaisesRegex(Invalid, "official"):
            self.queue.train(self.pid, "private.pt", 1, 128, "colab-cpu", consent=True)
        with patch("cota.colab.executable", return_value=None), self.assertRaisesRegex(Invalid,"CLI"):
            self.start()

    @patch("cota.colab.command")
    def test_roundtrip(self, command):
        def simulate(cli, session, action, *args, **kwargs):
            if action == "new":
                self.assertEqual(args, ("--gpu", "T4"))
            elif action == "upload":
                self.assertEqual(args[1], "content/input.zip")
                with zipfile.ZipFile(args[0]) as archive:
                    names = archive.namelist()
                    self.assertNotIn("dataset/manifest.json", names)
                    self.assertEqual(len([s for s in names if s.endswith(".jpg")]), 2)
                    self.assertNotIn(b"Private title", archive.read("config.json"))
                    self.assertNotIn("private.png", str(names))
                    self.assertEqual(json.loads(archive.read("config.json"))["labels"], ["Car"])
            elif action == "exec":
                self.assertEqual(args[-1], colab.HERE/"colab_runtime.py")
                kwargs["progress"](1)
                self.assertEqual(self.ws.listing(self.pid)["jobs"][0]["done"], 1)
            elif action == "download":
                self.assertEqual(args[0], "content/output.zip")
                with zipfile.ZipFile(args[-1], "w") as archive:
                    metrics = '{"metrics/mAP50(B)":0.5,"metrics/mAP50-95(B)":0.25}'
                    for key, value in {"progress":"2", "metrics.json":metrics, "validation.json":"{}",
                                       "fit/results.csv":"epoch\n1\n2", "fit/weights/best.pt":"weights"}.items():
                        archive.writestr(key, value)
            return True
        command.side_effect = simulate
        job = self.start()
        status = self.wait()
        self.assertEqual(status["status"], "done", status)
        self.assertEqual(status["done"], 2)
        self.assertEqual(status["message"], f"cota-{job}.pt · mAP50 0.500 · mAP50–95 0.250")
        self.assertEqual((self.root/f"models/cota-{job}.pt").read_text(), "weights")
        self.assertEqual([c.args[2] for c in command.call_args_list], ["new","upload","exec","download","stop"])
        self.assertEqual(len({c.args[1] for c in command.call_args_list}), 1)
        self.assertIn(command.call_args.args[1], status["source"])
        self.assertFalse(list((self.root/"runs").rglob("*.zip")))

    @patch("cota.colab.command")
    def test_cancellation_and_failed_cleanup(self, command):
        def cancel(cli, session, action, *args, **kwargs):
            if action == "upload":
                kwargs["event"].set()
                return False
            return action != "stop"
        command.side_effect = cancel
        self.start()
        status = self.wait()
        self.assertEqual(status["status"], "error")
        self.assertIn("colab stop -s cota-", status["message"])
        self.assertEqual(command.call_args.args[2], "stop")

    @patch("cota.colab.command")
    def test_failed_transfer_always_stops_the_session(self, command):
        command.side_effect = [True,False,True]
        job = self.start()
        self.assertEqual(self.wait()["status"], "error")
        self.assertFalse((self.root/f"models/cota-{job}.pt").exists())
        self.assertEqual(command.call_args.args[2], "stop")

    @patch("cota.colab.command")
    def test_oversize_upload_does_not_allocate_a_vm(self, command):
        with patch("cota.colab.MAX_INPUT", 40):
            self.start()
            self.assertIn("1 GiB", self.wait()["message"])
        command.assert_not_called()

    def test_only_epoch_markers_reach_the_ui(self):
        cli = self.root/"cli.py"
        cli.write_text('print("private output")\nprint("COTA_EPOCH=12")\n')
        progress = []
        self.assertTrue(colab.command(sys.executable, "example", str(cli), progress=progress.append))
        self.assertEqual(progress, [12])
        event = threading.Event()
        event.set()
        cli.write_text("import time; time.sleep(20)")
        self.assertFalse(colab.command(sys.executable, "example", str(cli), event=event))

    @patch("cota.colab.command")
    def test_resume_only_trusted_checkpoints_for_the_same_project_and_recipe(self, command):
        command.side_effect = [True, False, True]
        failed = self.start()
        self.assertEqual(self.wait()["status"], "error")
        command.reset_mock(side_effect=True)

        def resume(source=failed, epochs=2, project=None):
            return self.queue.train(project or self.pid, "yolo26n.pt", epochs, 128, "colab-t4",
                                    options={"resume":source}, consent=True)
        for value in (0, True, "../", failed + 777):
            with self.assertRaises(Invalid):
                resume(value)
        with self.assertRaisesRegex(Invalid, "checkpoint"):
            resume()
        previous = self.root/"runs"/str(failed)
        folder = previous/"checkpoint"
        folder.mkdir()
        (folder/"best.pt").write_bytes(b"best")
        (folder/"last.pt").symlink_to(folder/"best.pt")
        (folder/"results.csv").write_text(",".join(colab.LIVE_FIELDS) + "\n1,0.2,0.1,0.3,0.15,2,1\n")
        with self.assertRaisesRegex(Invalid, "checkpoint"):
            resume()
        (folder/"last.pt").unlink()
        (folder/"last.pt").write_bytes(b"last")
        with self.assertRaisesRegex(Invalid, "same dataset"):
            resume(epochs=3)
        snapshot = self.ws.snapshot(self.pid)
        snapshot["id"] = self.ws.create("Other", ["Car"])
        with self.assertRaisesRegex(Invalid, "interrupted"):
            self.queue.recipe(snapshot, "yolo26n.pt", 2, 128, "colab-t4", {"resume":failed}, True)
        command.assert_not_called()
        uploads = {}

        def simulate(cli, session, action, *args, **kwargs):
            if action == "upload":
                uploads[args[1]] = args[0].read_bytes()
            if action == "exec":
                self.assertEqual(self.ws.listing(self.pid)["jobs"][0]["done"], 1)
                kwargs["progress"]([2, .4, .3, .5, .2, 1, .9])
                return False
            return True

        command.side_effect = simulate
        resumed = resume()
        self.assertEqual(self.wait()["done"], 2)
        with zipfile.ZipFile(io.BytesIO(uploads["content/resume.zip"])) as archive:
            self.assertEqual(set(archive.namelist()), {"fit/weights/last.pt","fit/weights/best.pt","fit/results.csv"})
        self.assertEqual([p["epoch"] for p in insights.read_run(self.ws, self.pid, resumed)["series"]], [1,2])
        self.assertEqual(command.call_args.args[2], "stop")

    def test_kernel_forwards_only_progress_from_child(self):
        script = self.root/"train.py"
        script.write_text('import sys\nprint("private", file=sys.stderr)\nprint("COTA_EPOCH=1")\n'
                          'print("COTA_LIVE=[invalid]")\nprint("COTA_LIVE=[1, 0.1, 0, 0, 0, 1, 2]")')
        out = io.StringIO()
        with redirect_stdout(out):
            colab_runtime.run_trainer(self.root, "yolo26x.pt")
        self.assertEqual(out.getvalue().splitlines(), ["COTA_EPOCH=1", "COTA_LIVE=[1, 0.1, 0, 0, 0, 1, 2]"])
        script.write_text("raise SystemExit(4)")
        with self.assertRaisesRegex(RuntimeError, "training process failed"):
            colab_runtime.run_trainer(self.root, "yolo26x.pt")

    def test_metrics_accept_only_bounded_numeric_rows(self):
        cli = self.root/"cli.py"
        lines = ["private output", "COTA_T4=1", "COTA_LIVE=[2,0.2,0.1,0.3,0.15,2,1]",
                 "COTA_LIVE=[0, NaN, 0, 0, 0, 0, 0]", "COTA_LIVE={}", "COTA_LIVE=bad",
                 'COTA_LIVE=[1,"private",1,1,1,1,1]', "COTA_LIVE=[true,1,1,1,1,1,1]"]
        cli.write_text("print(" + repr("\n".join(lines)) + ")")
        progress = []
        self.assertTrue(colab.command(sys.executable, "example", str(cli), progress=progress.append))
        self.assertEqual(progress, ["T4", [2, .2, .1, .3, .15, 2, 1]])

    @patch("cota.colab.CHUNK", 1024)
    @patch("cota.colab.command")
    def test_large_model_chunked_transfer_and_live_metrics(self, command):
        source, result = {}, {}
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as archive:
            for name, value in {"progress":"2", "metrics.json":'{"mAP":0.5}', "validation.json":"{}",
                                "fit/results.csv":"epoch,metrics/mAP50(B)\n1,0.4\n2,0.8",
                                "fit/weights/best.pt":b"a"*2200}.items():
                archive.writestr(name, value)
        payload = data.getvalue()
        for i, idx in enumerate(range(0, len(payload), colab.CHUNK)):
            result[f"content/output.zip.{i:03d}"] = payload[idx:idx+colab.CHUNK]
        result["content/output-meta.json"] = json.dumps({
            "parts":len(result), "sha256":hashlib.sha256(payload).hexdigest(),
        }).encode()

        def simulate(cli, session, action, *args, **kwargs):
            if action == "upload":
                source[args[1]] = args[0].read_bytes()
            if action == "exec":
                with zipfile.ZipFile(io.BytesIO(b"".join(source.values()))) as archive:
                    self.assertEqual(json.loads(archive.read("config.json"))["model"], "yolo26x.pt")
                for row in ("T4", 1, [1, .1, .2, .3, .4, 2, 1], [3, .1, .2, .3, .4, 2, 1]):
                    kwargs["progress"](row)
                job = self.ws.listing(self.pid)["jobs"][0]
                self.assertEqual(job["done"], 1)
                live = insights.read_run(self.ws, self.pid, job["id"])["series"]
                self.assertEqual(len(live), 1)
                self.assertEqual((live[0]["map50"], live[0]["valLoss"]), (.3, 1))
            if action == "download":
                args[1].write_bytes(result[args[0]])
            return True

        command.side_effect = simulate
        job = self.queue.train(self.pid, "yolo26x.pt", 2, 640, "colab-t4", consent=True)
        status = self.wait()
        self.assertEqual(status["status"], "done", status)
        self.assertGreater(len(source), 1)
        self.assertEqual((self.root/f"models/cota-{job}.pt").read_bytes(), b"a"*2200)
        series = insights.read_run(self.ws, self.pid, job)["series"]
        self.assertEqual([point["map50"] for point in series], [.4, .8])
        self.assertEqual(command.call_args.args[2], "stop")

    @patch("cota.colab.command")
    def test_invalid_result_digest(self, command):
        def simulate(cli, session, action, remote, target, **kwargs):
            target.write_bytes(b'{"parts":1,"sha256":"wrong"}' if remote.endswith(".json") else b"data")
            return True
        command.side_effect = simulate
        with self.assertRaisesRegex(Invalid, "integrity"):
            colab.download_output("cli", "id", self.root/"output.zip", {"model":"yolo26x.pt"},
                                  threading.Event(), lambda **kw: None)

    def test_rejects_unexpected_result_files(self):
        output = self.root/"output.zip"
        with zipfile.ZipFile(output, "w") as archive:
            archive.writestr("../outside", "no")
        with self.assertRaises(Invalid):
            colab.restore(self.root/"runs", output, {"evaluate":False, "epochs":1})
        self.assertFalse((self.root/"outside").exists())


class AccountTests(unittest.TestCase):
    def setUp(self):
        from cota import colab_account
        self.account = colab_account
        self.addCleanup(colab_account.stop)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.cli = self.root / "colab"
        self.cli.write_text("""#!/usr/bin/env python3
from pathlib import Path
import sys
marker=Path(__file__).with_name('signed')
if not marker.exists():
    print('https://accounts.google.com/o/oauth2/auth?redirect_uri=https://sdk.cloud.google.com/applicationdefaultauthcode.html&code_challenge=x&code_challenge_method=S256')
    if input('Enter the authorization code: ') != 'fake-code':
        sys.exit(1)
    marker.touch()
print('sensitive CLI output')
""")
        self.cli.chmod(0o700)
        fake = patch("cota.colab.executable",return_value=str(self.cli))
        fake.start()
        self.addCleanup(fake.stop)

    def test_account(self):
        handle=self.account.handle
        self.assertEqual(handle({"action":"status"},None),{"status":"disconnected"})
        flow=handle({"action":"start"},None)
        self.assertEqual(flow["status"],"pending")
        with self.assertRaises(Invalid):
            handle(dict(action="finish",flow="other",code="fake-code"),None)
        self.assertEqual(handle(dict(action="cancel",flow=flow["flow"]),None)["status"],"disconnected")
        flow=handle(dict(action="start"),None)
        self.account.expire(flow["flow"])
        with self.assertRaises(Invalid):
            handle(dict(action="finish",flow=flow["flow"],code="fake-code"),None)
        flow=handle(dict(action="start"),None)
        with self.assertRaisesRegex(Invalid,"Google sign-in failed"):
            handle(dict(action="finish",flow=flow["flow"],code="incorrect"),None)
        flow=handle(dict(action="start"),None)
        result=handle(dict(action="finish",flow=flow["flow"],code="fake-code"),None)
        self.assertEqual(result,{"status":"connected"})
        self.assertEqual(handle(dict(action="status"),None),result)
        with self.assertRaises(Invalid):
            handle(dict(action="disconnect"),None)

    def test_disconnect(self):
        from unittest.mock import MagicMock
        queue=MagicMock()
        queue.lock=threading.Lock()
        db=queue.ws.db.return_value.__enter__.return_value
        db.execute.return_value.fetchone.return_value=(1,)
        (self.root/"python").touch()
        with patch("cota.colab_account.subprocess.run") as remove:
            with self.assertRaisesRegex(Invalid,"training"):
                self.account.handle(dict(action="disconnect",confirm=True),queue)
            remove.assert_not_called()
            db.execute.return_value.fetchone.return_value=None
            remove.return_value.returncode=0
            self.assertEqual(self.account.handle(dict(action="disconnect",confirm=True),queue),
                             {"status":"disconnected"})
            self.assertIn("delete_password",remove.call_args.args[0][-1])

    def test_missing_and_invalid_redirect(self):
        with patch("cota.colab.executable",return_value=None):
            self.assertEqual(self.account.handle(dict(action="status"),None),{"status":"missing"})
        with self.assertRaises(Invalid):
            self.account.google_url(b"https://accounts.google.com/o/oauth2/auth?redirect_uri=invalid")
