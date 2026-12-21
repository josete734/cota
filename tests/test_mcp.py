import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cota import mcp_server
from cota.store import Invalid

ROOT = Path(__file__).resolve().parents[1]


class McpTests(unittest.TestCase):
    def test_initialize_and_tool_schemas(self):
        result = mcp_server.handle({"method": "initialize"})
        self.assertEqual(result["protocolVersion"], mcp_server.PROTOCOL)
        older = mcp_server.handle({"method": "initialize", "params": {"protocolVersion": "2025-06-18"}})
        self.assertEqual(older["protocolVersion"], "2025-06-18")
        unknown = mcp_server.handle({"method": "initialize", "params": {"protocolVersion": "1999-01-01"}})
        self.assertEqual(unknown["protocolVersion"], mcp_server.PROTOCOL)
        tools = mcp_server.schemas()
        self.assertEqual(len(tools), 66)
        self.assertEqual(len(tools),len({t["name"] for t in tools}))
        for action in mcp_server.WRITE_TOOLS:
            name = f"cota_{action}"
            schema = next(t for t in tools if t["name"] == name)
            self.assertIn("confirm", schema["inputSchema"]["required"])
            self.assertNotIn("key", schema["inputSchema"]["properties"])
        required = {t["name"]: t["inputSchema"]["required"] for t in tools}
        self.assertIn("project", required["cota_library_search"])
        self.assertIn("version", required["cota_review"])

    @patch("cota.mcp_server.api")
    def test_library_search_identifies_the_project(self, api):
        args = {"project": 3, "provider": "commons", "term": "owl"}
        mcp_server.call("cota_library_search", args)
        api.assert_called_once_with("library", {**args, "page": 1})
        page = dict(args, page=2, mode="prefix")
        mcp_server.call("cota_library_search", page)
        api.assert_called_with("library", page)

    @patch("cota.mcp_server.api")
    def test_review_uses_the_version_the_agent_read(self, api):
        args = dict(id=1, split="val", reviewed=False, boxes=[], confirm=True)
        with self.assertRaisesRegex(Invalid, "version"):
            mcp_server.call("cota_review", args)
        api.assert_not_called()
        mcp_server.call("cota_review", dict(args, version=0))
        api.assert_called_once_with("review", dict(id=1, version=0, split="val", reviewed=False, boxes=[]))

    @patch("cota.mcp_server.api", return_value=b"archive")
    def test_exports_require_consent_and_create_distinct_private_files(self, api):
        args = dict(project=1, backup=True)
        with self.assertRaisesRegex(Invalid, "confirm:true"):
            mcp_server.call("cota_export", args)
        args["confirm"] = True
        with patch.object(mcp_server, "READ_ONLY", True):
            self.assertNotIn("cota_export", [t["name"] for t in mcp_server.schemas()])
            with self.assertRaises(Invalid):
                mcp_server.call("cota_export", args)
        api.assert_not_called()
        with tempfile.TemporaryDirectory() as tmp, patch.object(mcp_server, "EXPORT_DIR", Path(tmp)):
            paths = [Path(mcp_server.call("cota_export", args)["path"]) for _ in range(2)]
            self.assertNotEqual(*paths)
            for path in paths:
                self.assertEqual(path.read_bytes(), b"archive")
                self.assertEqual(path.stat().st_mode & 0o077, 0)

    def test_malformed_input_cannot_reuse_an_id_or_break_the_next_request(self):
        result = subprocess.run(
            [sys.executable, "-m", "cota.mcp_server"], cwd=ROOT, timeout=10,
            input='{"jsonrpc":"2.0","id":1,"method":"ping"}\n{\n[]\n'
                  '{"jsonrpc":"2.0","id":2,"method":"ping"}\n',
            capture_output=True, text=True, check=True,
        )
        rows = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual([row["id"] for row in rows], [1, None, None, 2])
        self.assertEqual(rows[1]["error"]["code"], -32700)
        self.assertEqual(rows[2]["error"]["code"], -32600)

    def test_expensive_actions_require_confirmation_and_never_accept_keys(self):
        with self.assertRaisesRegex(Invalid, "confirm:true"):
            mcp_server.call(
                "cota_auto_label", {"project": 1, "configs": [], "scope": "current"}
            )
        with self.assertRaisesRegex(Invalid, "MCP does not accept keys"):
            mcp_server.call(
                "cota_auto_label",
                {
                    "project": 1,
                    "configs": [
                        {"kind": "nan", "model": "glm5.3-flash", "key": "secret"}
                    ],
                    "scope": "current",
                    "confirm": True,
                },
            )

    def test_auto_label_uses_only_public_model_configuration(self):
        calls = []

        def fake(path, body=None, **kwargs):
            calls.append((path, body))
            return {"jobs": [42]}

        with patch("cota.mcp_server.api", fake):
            result = mcp_server.call(
                "cota_auto_label",
                {
                    "project": 1,
                    "id": 7,
                    "scope": "current",
                    "confirm": True,
                    "configs": [{"kind": "nan", "model": "glm5.3-flash"}],
                },
            )
        self.assertEqual(result, {"jobs": [42]})
        self.assertEqual(calls[0][0], "predict")
        self.assertNotIn("key", json.dumps(calls[0][1]))

    def test_newline_delimited_stdio_protocol(self):
        env = dict(os.environ, COTA_URL="http://127.0.0.1:1", COTA_MCP_READ_ONLY="1")
        messages = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        ]
        process = subprocess.run(
            [sys.executable, "-m", "cota.mcp_server"],
            cwd=ROOT,
            env=env,
            input="\n".join(json.dumps(m) for m in messages) + "\n",
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(process.returncode, 0, process.stderr)
        responses = [json.loads(line) for line in process.stdout.splitlines()]
        self.assertEqual(len(responses), 2)
        self.assertEqual(responses[0]["result"]["serverInfo"]["name"], "cota")
        self.assertNotIn("cota_train", json.dumps(responses[1]))


if __name__ == "__main__":
    unittest.main()
