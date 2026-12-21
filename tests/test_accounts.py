import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cota import accounts
from cota.store import Invalid


class AccountTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "providers.json"
        self.path.write_text(
            json.dumps(
                {
                    "nan": {"key": "secret-nan", "models": ["glm5.3-flash"]},
                    "qdivzero": {
                        "key": "secret-qdiv",
                        "models": ["unlimited:qwen/qwen-3.8-27b"],
                    },
                }
            )
        )
        self.path.chmod(0o600)
        self.patch = patch("cota.accounts.PATH", self.path)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def test_public_metadata_never_contains_keys(self):
        data = accounts.public()
        self.assertEqual(data["nan"], {"configured": True, "models": ["glm5.3-flash"]})
        self.assertNotIn("secret", json.dumps(data))
        config = accounts.credentials({"kind": "nan", "model": "glm5.3-flash"})
        self.assertEqual(config["key"], "secret-nan")

    def test_only_allowlisted_models_use_the_account(self):
        with self.assertRaisesRegex(Invalid, "configured model"):
            accounts.credentials({"kind": "nan", "model": "other"})
        with self.assertRaisesRegex(Invalid, "configured model"):
            accounts.credentials({"kind": "openai", "model": "gpt-4.1-mini"})

    def test_manual_keys_do_not_require_the_file(self):
        with patch("cota.accounts.PATH", self.path.with_name("missing.json")):
            config = accounts.credentials(
                {"kind": "nan", "model": "custom", "key": "manual"}
            )
        self.assertEqual(config["key"], "manual")

    def test_insecure_file_is_rejected(self):
        self.path.chmod(0o644)
        with self.assertRaisesRegex(Invalid, "private"):
            accounts.public()


if __name__ == "__main__":
    unittest.main()

class CatalogTests(unittest.TestCase):
    def test_pagination_and_filter(self):
        from cloud import peer
        from unittest.mock import patch
        with patch.object(peer,"read",side_effect=[
            b'{"models":[{"name":"models/image-a"}],"nextPageToken":"two"}',
            b'{"models":[{"name":"models/image-b"},{"name":"../invalid"}]}'
        ]) as read:
            self.assertEqual(peer.discover("gemini","fake-key"),["image-a","image-b"])
            self.assertTrue(read.call_args.args[0].full_url.endswith("pageToken=two"))
        with patch.object(peer,"read",return_value=b'{"data":[{"id":"vision"},{"id":"fake-key"}]}'):
            self.assertEqual(peer.discover("openai","fake-key"),["vision"])

    def test_catalog_merge_and_manual_mode(self):
        from cloud import peer
        from unittest.mock import patch
        import tempfile,json
        from pathlib import Path
        with tempfile.TemporaryDirectory() as td, patch.object(peer,"discover",return_value=["a","b"]) as listing:
            path=Path(td)/"providers.json"
            def send(payload):
                return peer.connections(path.parent,json.dumps(payload).encode(),path)[1]
            data=send(dict(action="connect",provider="nan",key="test-only",models=["a"],discover=True,revision="empty"))
            self.assertEqual(data["accounts"]["nan"]["models"],["a","b"])
            self.assertNotIn("test-only",json.dumps(data))
            data=send(dict(action="update",provider="nan",models=["b"],revision=data["revision"]))
            self.assertEqual(data["accounts"]["nan"]["models"],["b"])
            listing.assert_called_once()
