"""Private host isolation and field filtering."""

import hashlib
from http.client import HTTPConnection
import json
from pathlib import Path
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
