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
