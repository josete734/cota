"""Private host isolation and field filtering."""

import hashlib
from http.client import HTTPConnection
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from cloud import peer


class TestPeer(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        home = Path(directory.name)
        self.settings = dict(
            host="test.example.ts.net", peer="p" * 32, owner=hashlib.sha256(b"owner").hexdigest()
        )
        (home / "host.json").write_text(json.dumps(self.settings))
        self.bridge = peer.Peer(home, 4918)
        self.headers = {
            "Origin": peer.WEB,
            "Host": "test.example.ts.net:4919",
            "Tailscale-User-Login": "owner",
        }
        self.grant = dict(peer=self.settings["peer"], account="u" * 43, exp=int(time.time() * 1000) + 120000)

    def test_reader_identifies_itself_to_the_studio(self):
        with patch.object(peer, "read", return_value=json.dumps(self.grant).encode()) as send:
            self.assertEqual(peer.verify("a.b"), self.grant)
            request = send.call_args.args[0]
            self.assertEqual(request.full_url, peer.WEB + "/api/peer/verify")
            self.assertEqual(request.get_method(), "POST")
            self.assertTrue(request.get_header("User-agent").startswith("Cota-Peer/"))
            self.assertEqual(request.get_header("Authorization"), "Bearer a.b")

    def test_identity(self):
        self.assertTrue(self.bridge.trusted(self.headers))
        for key in self.headers:
            self.assertFalse(self.bridge.trusted({**self.headers, key: "stranger"}))
            self.assertFalse(self.bridge.trusted({**self.headers, key: ""}))

    def test_binding_and_revocation(self):
        with patch.object(peer, "verify", return_value=self.grant) as check:
            self.assertEqual(self.bridge.access("", "link"), 401)
            self.assertEqual(self.bridge.access("a.b", "snapshot"), 409)
            self.assertEqual(self.bridge.access("a.b", "link"), 200)
            self.assertEqual(self.bridge.access("a.b", "snapshot"), 200)
            check.assert_called_once()
            check.return_value = {**self.grant, "account": "x" * 43}
            for action in ("snapshot", "link", "previews", "unlink"):
                self.assertEqual(self.bridge.access("a.c", action), 403)
            self.assertEqual(self.bridge.access("a.b", "unlink"), 200)
            self.assertFalse(self.bridge.owner.exists())
            self.assertFalse(self.bridge.tickets)
            self.assertEqual(self.bridge.access("a.c", "snapshot"), 409)

    def test_expiry_and_target(self):
        for wrong in (dict(peer="other"), dict(exp=0), dict(account="")):
            with patch.object(peer, "verify", return_value={**self.grant, **wrong}):
                self.assertEqual(self.bridge.access("a.b", "link"), 401)
        self.assertFalse(self.bridge.owner.exists())
        with patch.object(peer, "verify", side_effect=OSError()):
            self.assertEqual(self.bridge.access("a.b", "link"), 401)

    def test_filtered_view(self):
        fixture = {
            "projects": [dict(id=1, name="Example", archived=False, notes="private")],
            "list?project=1": {
                "images": [{"name": "private"}],
                "jobs": [
                    dict(id=9, kind="train", status="running", message="private", errors="private"),
                    dict(id=10, kind="download", status="done"),
                ],
            },
            "run?project=1&job=9": dict(
                config=dict(device="cpu", model="/private/detector.pt", url="private"),
                series=[dict(epoch=1, map=0.5, note="private")],
                validation=dict(map=0.52, classes=["private"]),
                test=dict(error="private"),
            ),
        }
        with patch.object(self.bridge, "local", side_effect=fixture.__getitem__):
            data = self.bridge.snapshot()
            self.assertEqual(data["job"], 9)
            self.assertEqual(data["run"]["series"][0]["map"], 0.5)
            self.assertNotIn("private", json.dumps(data))
            self.assertRaises(ValueError, self.bridge.snapshot, 2)
            self.assertRaises(ValueError, self.bridge.snapshot, 1, 10)

    def test_http_boundary(self):
        with peer.ThreadingHTTPServer(("127.0.0.1", 0), peer.Handler) as server:
            server.peer = self.bridge
            thread = threading.Thread(target=server.serve_forever, args=(0.02,))
            thread.start()
            try:

                def check(method, path, status, headers=None):
                    conn = HTTPConnection(*server.server_address, timeout=2)
                    try:
                        conn.request(method, path, headers=headers or self.headers)
                        result = conn.getresponse()
                        self.assertEqual(result.status, status)
                        self.assertEqual(result.headers.get("Cache-Control"), "private, no-store")
                        self.assertEqual(
                            result.headers.get("Access-Control-Allow-Origin"),
                            None if status == 403 else peer.WEB,
                        )
                    finally:
                        conn.close()

                check("GET", "/v1/info", 200)
                check("GET", "/v1/info", 403, {**self.headers, "Origin": "https://other.invalid"})
                check("OPTIONS", "/v1/link", 204)
                check("GET", "/v1/snapshot", 401)
                check("GET", "/v1/previews?project=1&project=2", 400)
                check("GET", "/v1/snapshot?url=other", 400)
                check("POST", "/v1/snapshot", 404)
                check("GET", "/api/projects", 404)
                with (
                    patch.object(peer, "verify", return_value=self.grant),
                    patch.object(self.bridge, "local", return_value=[]),
                ):
                    headers = {**self.headers, "X-Cota-Ticket": "a.b"}
                    check("POST", "/v1/link", 200, headers)
                    check("GET", "/v1/snapshot", 200, headers)
                    check("POST", "/v1/unlink", 200, headers)
                    check("GET", "/v1/snapshot", 409, headers)
            finally:
                server.shutdown()
                thread.join()

    def test_studio_scope_is_opt_in_and_bound_to_one_account(self):
        with patch.object(peer, "verify", return_value=self.grant) as check:
            self.assertEqual(self.bridge.access("r.a", "link"), 200)
            self.assertEqual(self.bridge.access("r.a", "studio"), 403)
            check.return_value = dict(self.grant, scope="studio")
            self.assertEqual(self.bridge.access("w.a", "studio"), 403)
            self.bridge.editor.write_text(self.grant["account"])
            self.assertEqual(self.bridge.access("w.a", "studio"), 200)
            self.assertEqual(self.bridge.access("r.a", "studio"), 403)
            self.assertEqual(self.bridge.access("w.a", "link"), 403)
            self.assertEqual(self.bridge.access("w.a", "unlink"), 403)
            check.return_value = dict(self.grant, scope="studio", account="b" * 43)
            self.assertEqual(self.bridge.access("w.b", "studio"), 403)
            self.assertEqual(self.bridge.access("r.a", "unlink"), 200)
            self.assertFalse(self.bridge.editor.exists())
            self.assertEqual(self.bridge.access("w.a", "studio"), 409)

    def test_studio_roundtrip(self):
        import io
        import zipfile
        from PIL import Image
        from cota import __main__ as cota
        from cota.store import Workspace
        from contextlib import ExitStack

        with ExitStack() as stack:

            def serve(handler):
                server = stack.enter_context(peer.ThreadingHTTPServer(("127.0.0.1", 0), handler))
                thread = threading.Thread(target=server.serve_forever, args=(0.02,))
                thread.start()
                stack.callback(thread.join)
                stack.callback(server.shutdown)
                return server

            local = serve(cota.Handler)
            local.workspace = Workspace(self.bridge.home / "local")
            local.queue = None
            local.lan = None
            link = serve(peer.Handler)
            link.peer = peer.Peer(self.bridge.home, local.server_port)
            link.peer.owner.write_text(self.grant["account"])
            link.peer.editor.write_text(self.grant["account"])
            stack.enter_context(patch.object(peer, "verify", return_value=dict(self.grant, scope="studio")))

            def call(path, body=None, status=200, **extra):
                conn = HTTPConnection(*link.server_address, timeout=5)
                try:
                    if isinstance(body, dict):
                        body = json.dumps(body).encode()
                    conn.request(
                        "GET" if body is None else "POST",
                        "/v1/studio/" + path,
                        body,
                        {**self.headers, "X-Cota-Ticket": "w.a", **extra},
                    )
                    r = conn.getresponse()
                    raw = r.read()
                    self.assertEqual(r.status, status, raw[:100])
                    if status == 200 and path.startswith("backup?"):
                        self.assertIn("attachment", r.headers["Content-Disposition"])
                        self.assertIn("Content-Disposition", r.headers["Access-Control-Expose-Headers"])
                    return json.loads(raw) if raw and r.headers["Content-Type"] == "application/json" else raw
                finally:
                    conn.close()

            settings = link.peer.home / "usage.json"
            providers = link.peer.home / "providers.json"
            settings.write_text(json.dumps({"providers": str(providers)}))
            call("connections", {}, 403)
            call("colab-account", {"action":"status"}, 403)
            call("colab-account", status=404)
            settings.write_text(json.dumps({"providers": str(providers), "manageProviders": True}))
            with patch("cota.colab.executable",return_value=None):
                self.assertEqual(call("colab-account", {"action":"status"}), {"status":"missing"})
            call("colab-account?code=bad", {}, 400)
            first = call("connections")
            self.assertEqual(first["accounts"], {})
            payload = dict(provider="nan", action="connect", key="fake-secret", models=["vision"], revision=first["revision"])
            call("connections", {**payload, "provider":"unknown"}, 400)
            call("connections", {**payload, "key":"nan_pat_test"}, 400)
            call("connections", {**payload, "models":["../test"]}, 400)
            call("connections?key=forbidden", payload, 400)
            call("connections", b"x"*512001, 400)
            saved = call("connections", payload)
            self.assertEqual(providers.stat().st_mode & 0o777, 0o600)
            self.assertNotIn("fake-secret", json.dumps(saved))
            self.assertEqual(saved, call("connections"))
            call("connections", payload, 409)
            update = dict(action="update", provider="nan", models=["new"], revision=saved["revision"])
            edited = call("connections", update)
            self.assertEqual(json.loads(providers.read_text())["nan"]["key"], "fake-secret")
            rotated = call("connections", {**update,"revision":edited["revision"],"key":"other-secret"})
            self.assertEqual(json.loads(providers.read_text())["nan"]["key"], "other-secret")
            added = call("connections", {**payload,"revision":rotated["revision"],"provider":"openai"})
            remove = dict(action="disconnect",provider="nan",revision=added["revision"])
            call("connections", remove, 400)
            after = call("connections", {**remove, "confirm":True})
            self.assertEqual(list(after["accounts"]),["openai"])
            self.assertEqual(list(json.loads(providers.read_text())),["openai"])
            providers.chmod(0o644)
            call("connections", status=400)
            call("lan/issue", {}, 404)
            call("restore", status=404)
            call("project?path=http://other.invalid", status=404)
            call("projects", {}, 404)
            call("stop", b"", 413, **{"Content-Length": "2000001"})
            pid = call("project", dict(name="Roads", labels=["Car"]))["id"]
            self.assertEqual(local.workspace.project(pid)["name"], "Roads")
            item = io.BytesIO()
            Image.new("RGB", (80, 64), "orange").save(item, format="PNG")
            iid = call(f"upload?project={pid}&name=one.png", item.getvalue())["id"]
            self.assertTrue(call(f"image?id={iid}&thumb=1").startswith(b"\xff\xd8"))
            edit = dict(
                id=iid,
                version=0,
                reviewed=True,
                boxes=[dict(label="Car", x=0.1, y=0.2, w=0.3, h=0.4)],
                split="train",
            )
            call("review", edit)
            self.assertTrue(local.workspace.image(iid)["reviewed"])
            local.workspace.review(iid, 1, [], False, "val")
            self.assertEqual(call(f"detail?id={iid}")["image"]["split"], "val")
            self.assertIn("changed", call("review", edit, 400)["error"])
            self.assertFalse(local.workspace.image(iid)["reviewed"])
            backup = call(f"backup?project={pid}")
            self.assertTrue(zipfile.is_zipfile(io.BytesIO(backup)))
            call("restore", backup)
            self.assertEqual(len(call("projects")), 2)
            link.peer.editor.unlink()
            call("project", dict(name="No access", labels=["Car"]), 403)
            self.assertEqual(len(local.workspace.projects()), 2)

    def test_remote_authorization_and_transfer(self):
        import io

        self.bridge.owner.write_text(self.grant["account"])
        self.bridge.editor.write_text(self.grant["account"])
        with patch.object(peer, "verify", return_value=dict(self.grant, scope="remote")) as check:
            self.assertEqual(self.bridge.access("remote.a", "remote"), 403)
            self.bridge.remote.write_text(self.grant["account"])
            self.assertEqual(self.bridge.access("remote.a", "remote"), 200)
            self.assertEqual(self.bridge.access("remote.a", "studio"), 403)
            check.return_value = dict(self.grant, scope="studio")
            self.assertEqual(self.bridge.access("studio.a", "remote"), 403)
            check.return_value = dict(self.grant, scope="probe")
            self.assertEqual(self.bridge.access("check.a", "remote"), 403)
            self.bridge.remote.unlink()
            self.assertEqual(self.bridge.access("remote.a", "remote"), 403)
            self.assertEqual(self.bridge.access("studio.a", "studio"), 200)
        handler = object.__new__(peer.Handler)
        handler.headers = {"Transfer-Encoding": "chunked"}
        handler.rfile = io.BytesIO(b"3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n")
        self.assertEqual(b"".join(handler.body(5)), b"abcde")
        handler.rfile = io.BytesIO(b"3\r\nabc\r\n0\r\n\r\n")
        with self.assertRaises(ValueError):
            list(handler.body(2))

    def test_remote_mcp_requires_remote_scope_and_forwards_json_rpc(self):
        self.bridge.owner.write_text(self.grant["account"])
        self.bridge.editor.write_text(self.grant["account"])
        self.bridge.remote.write_text(self.grant["account"])
        captured = []

        def fake_run(args, **kwargs):
            captured.append((args, kwargs))
            message = json.loads(kwargs["input"].splitlines()[0])
            return subprocess.CompletedProcess(
                args,
                0,
                stdout=json.dumps(
                    {"jsonrpc": "2.0", "id": message.get("id"), "result": {"ok": True}}
                )
                + "\n",
                stderr="",
            )

        profile = {
            "host": {
                "command": "/opt/cota/.venv/bin/python",
                "root": "/opt/cota",
                "url": "http://127.0.0.1:4918",
            }
        }
        with peer.ThreadingHTTPServer(("127.0.0.1", 0), peer.Handler) as server:
            server.peer = self.bridge
            thread = threading.Thread(target=server.serve_forever, args=(0.02,))
            thread.start()
            try:

                def call(body, headers):
                    conn = HTTPConnection(*server.server_address, timeout=5)
                    try:
                        conn.request("POST", "/v1/mcp", body, headers)
                        result = conn.getresponse()
                        return result.status, result.read()
                    finally:
                        conn.close()

                base = {
                    "Host": "cota.internal",
                    "X-Cota-Transport": "vpc",
                    "X-Cota-Ticket": "a.b",
                    "Content-Type": "application/json",
                    "X-Cota-Length": "39",
                }
                body = b'{"jsonrpc":"2.0","id":1,"method":"ping"}'
                base["X-Cota-Length"] = str(len(body))
                with (
                    patch.object(
                        peer, "verify", return_value=dict(self.grant, scope="remote")
                    ),
                    patch.object(peer.Peer, "local", return_value=profile),
                    patch.object(subprocess, "run", side_effect=fake_run),
                ):
                    status, raw = call(body, base)
                    self.assertEqual(status, 200, raw)
                    self.assertEqual(
                        json.loads(raw),
                        {"jsonrpc": "2.0", "id": 1, "result": {"ok": True}},
                    )
                    args, kwargs = captured[0]
                    self.assertEqual(
                        args, ["/opt/cota/.venv/bin/python", "-m", "cota.mcp_server"]
                    )
                    self.assertEqual(kwargs["cwd"], "/opt/cota")
                    self.assertEqual(kwargs["env"]["PYTHONPATH"], "/opt/cota")
                    self.assertEqual(kwargs["env"]["COTA_URL"], "http://127.0.0.1:4918")
                    note = b'{"jsonrpc":"2.0","method":"notifications/initialized"}'
                    status, raw = call(note, {**base, "X-Cota-Length": str(len(note))})
                    self.assertEqual((status, raw), (202, b""))
                    self.assertEqual(len(captured), 1)
                    status, _ = call(body, {**base, "Cookie": "x"})
                    self.assertEqual(status, 403)
                    self.assertEqual(
                        call(body, {**base, "Content-Length": str(len(body) + 1)})[0],
                        400,
                    )
                    self.assertEqual(
                        call(body, {**base, "X-Cota-Length": str(8 * 1024**2 + 1)})[0],
                        413,
                    )
                    self.assertEqual(
                        call(body, {**base, "Content-Type": "text/plain"})[0], 415
                    )
                    self.assertEqual(
                        call(body, {**base, "X-Cota-Ticket": "bad"})[0], 401
                    )
                    self.bridge.remote.unlink()
                    self.assertEqual(call(body, base)[0], 403)
            finally:
                server.shutdown()
                thread.join()

    def test_remote_mcp_runs_the_installed_server(self):
        profile = {
            "host": {
                "command": sys.executable,
                "root": str(Path(__file__).resolve().parents[1]),
                "url": "http://127.0.0.1:1",
            }
        }
        with patch.object(peer.Peer, "local", return_value=profile):
            result = self.bridge.mcp(
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "initialize",
                        "params": {"protocolVersion": "2025-06-18"},
                    }
                )
            )
            self.assertEqual(result["result"]["protocolVersion"], "2025-06-18")
            self.assertEqual(result["result"]["serverInfo"]["name"], "cota")
            self.assertIsNone(
                self.bridge.mcp(
                    json.dumps(
                        {"jsonrpc": "2.0", "method": "notifications/initialized"}
                    )
                )
            )
            error = self.bridge.mcp("{")
            self.assertEqual(error["error"]["code"], -32700)

    def test_usage_counts_real_rows_and_removes_duplicate_epochs(self):
        from cloud import usage
        import sqlite3

        folder = self.bridge.home
        with sqlite3.connect(folder / "test.db") as db:
            db.executescript("""
            CREATE TABLE projects(id,name); INSERT INTO projects VALUES(1,'Orchard');
            CREATE TABLE jobs(id,project,kind,source,status,created,done,total);
            INSERT INTO jobs VALUES(1,1,'predict','nan · test','partial','2026-01-01',6,10);
            INSERT INTO jobs VALUES(2,1,'train','yolo.pt · cpu','done','2026-01-01',2,2);
            CREATE TABLE predictions(job,image,boxes,error);
            INSERT INTO predictions VALUES(1,1,'[{},{}]',''),(1,2,'[]','provider error');
            """)
        (folder / "usage.json").write_text(json.dumps({"database": str(folder / "test.db")}))
        header = "epoch,metrics/precision(B),metrics/recall(B),metrics/mAP50(B),metrics/mAP50-95(B)\n"
        for n in (1, 2):
            run = folder / "runs" / str(n)
            run.mkdir(parents=True)
            (run / "config.json").write_text(json.dumps(dict(device="cpu", resume=1)))
            (run / "live.csv").write_text(header + "1,.2,.3,.2,.1\n" + ("2,.2,.3,.4,.1\n" if n == 2 else ""))
        train, predict = usage.activity(folder)["jobs"]
        self.assertEqual((train["epoch"], train["fresh"]), (2, 1))
        self.assertEqual((predict["attempts"], predict["boxes"], predict["errors"]), (2, 2, 1))
        self.assertNotIn("provider error", json.dumps(predict))

    def test_provider_usage_is_aggregate_and_separate(self):
        from cloud import usage
        from datetime import date

        row = dict(
            model="model-1",
            date="2026-03-01",
            total_tokens=101,
            prompt_tokens=80,
            cached_tokens=20,
            completion_tokens=21,
            credits=3,
            api_requests=1,
            private="not-for-web",
        )
        with patch.object(
            usage,
            "fetch_usage",
            side_effect=[
                dict(data=[row], has_more=True, next_cursor="next"),
                dict(
                    data=[row],
                    credits={
                        "allowance": 10,
                        "used": 6,
                        "remaining": 4,
                        "model_limits": [
                            {"model": "model-1", "limit_credits": None, "used_credits": 6},
                            {"model": "model-2", "limit_credits": 4, "used_credits": 0},
                        ],
                    },
                ),
            ],
        ):
            report = usage.month("test", date(2026, 3, 14))
            self.assertEqual(report["models"][0]["total_tokens"], 202)
            self.assertEqual(report["quota"]["remaining"], 4)
            self.assertEqual([x["limit"] for x in report["quota"]["limits"]], [None, 4])
            self.assertNotIn("not-for-web", json.dumps(report))
