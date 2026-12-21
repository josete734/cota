"""Contract tests for the optional Google CLI. Never allocate a real runtime."""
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

from cota import colab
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
                    for key, value in {"progress":"2", "metrics.json":'{"mAP":0.5}', "validation.json":"{}",
                                       "fit/results.csv":"epoch\n1\n2", "fit/weights/best.pt":"weights"}.items():
                        archive.writestr(key, value)
            return True
        command.side_effect = simulate
        job = self.start()
        status = self.wait()
        self.assertEqual(status["status"], "done", status)
        self.assertEqual(status["done"], 2)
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
            self.assertIn("160 MiB", self.wait()["message"])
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
