import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cota import accounts, support
from cota.store import Invalid


class SupportFolderTests(unittest.TestCase):
    def test_folder_follows_the_system_and_keeps_an_existing_one(self):
        with tempfile.TemporaryDirectory() as tmp, patch("cota.Path.home", return_value=Path(tmp)):
            mac = Path(tmp) / "Library/Application Support/Cota"
            with patch("cota.sys.platform", "darwin"):
                self.assertEqual(support(), mac)
            with patch("cota.sys.platform", "linux"):
                self.assertEqual(support(), Path(tmp) / ".cota-studio")
                mac.mkdir(parents=True)
                self.assertEqual(support(), mac)


class AccountTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "Cota" / "providers.json"
        patcher = patch("cota.accounts.PATH", self.path)
        patcher.start()
        self.addCleanup(patcher.stop)

    def store(self, data):
        self.path.parent.mkdir(exist_ok=True)
        self.path.write_text(json.dumps(data))
        self.path.chmod(0o600)

    def test_public_metadata_never_contains_keys(self):
        self.store({"nan": {"key": "secret-nan", "models": ["glm5.3-flash"]}})
        data = accounts.public()
        self.assertEqual(data["nan"], {"configured": True, "models": ["glm5.3-flash"]})
        self.assertNotIn("secret", json.dumps([data, accounts.manage()]))
        config = accounts.credentials({"kind": "nan", "model": "glm5.3-flash"})
        self.assertEqual(config["key"], "secret-nan")

    def test_only_allowlisted_models_use_the_account(self):
        self.store({"nan": {"key": "secret-nan", "models": ["glm5.3-flash"]}})
        for config in ({"kind": "nan", "model": "other"}, {"kind": "openai", "model": "any"}):
            with self.assertRaisesRegex(Invalid, "connect this provider"):
                accounts.credentials(config)

    def test_manual_keys_do_not_require_the_file(self):
        config = accounts.credentials({"kind": "nan", "model": "custom", "key": "manual"})
        self.assertEqual(config["key"], "manual")

    def test_insecure_or_damaged_files_are_rejected(self):
        self.store({"nan": {"key": "secret-nan", "models": ["a"]}})
        self.path.chmod(0o644)
        for read in (accounts.public, accounts.manage):
            with self.assertRaisesRegex(Invalid, "private"):
                read()
        self.path.write_text("{")
        self.path.chmod(0o600)
        with self.assertRaisesRegex(Invalid, "Could not read"):
            accounts.manage()
        self.store({"nan": {"key": "secret-nan", "models": []}})
        with self.assertRaisesRegex(Invalid, "Incomplete account for nan"):
            accounts.manage()

    def test_accounts_are_connected_edited_and_removed(self):
        first = accounts.manage()
        self.assertEqual(first, dict(accounts={}, revision="empty", warning=None))
        payload = dict(provider="nan", action="connect", key="fake-secret", models=["vision"], revision="empty")
        for wrong, message in (
            (dict(provider="unknown"), "Unknown provider"),
            (dict(key="nan_pat_test"), "inference key"),
            (dict(key="two words"), "without whitespace"),
            (dict(models=["../test"]), "valid model ID"),
            (dict(models=["fake-secret"]), "valid model ID"),
            (dict(models=[]), "valid model ID"),
            (dict(revision="old"), "Connections changed"),
            (dict(action="update"), "Connections changed"),
        ):
            with self.subTest(wrong), self.assertRaisesRegex(Invalid, message):
                accounts.manage({**payload, **wrong})
        self.assertFalse(self.path.exists())
        saved = accounts.manage(payload)
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.assertEqual([p.name for p in self.path.parent.iterdir()], ["providers.json"])
        self.assertEqual(saved, accounts.manage())
        with self.assertRaisesRegex(Invalid, "Connections changed"):
            accounts.manage(payload)
        edited = accounts.manage(dict(provider="nan", action="update", models=["new"], revision=saved["revision"]))
        self.assertEqual(accounts.key("nan"), "fake-secret")
        self.assertEqual(edited["accounts"]["nan"]["models"], ["new"])
        rotated = accounts.manage(
            dict(provider="nan", action="update", key="other", models=["new"], revision=edited["revision"])
        )
        self.assertEqual(accounts.key("nan"), "other")
        remove = dict(provider="nan", action="disconnect", revision=rotated["revision"])
        with self.assertRaisesRegex(Invalid, "Confirm"):
            accounts.manage(remove)
        self.assertEqual(accounts.manage({**remove, "confirm": True})["accounts"], {})

    def test_catalog_pagination_and_filter(self):
        pages = [
            b'{"models":[{"name":"models/image-a"}],"nextPageToken":"two"}',
            b'{"models":[{"name":"models/image-b"},{"name":"../invalid"}]}',
        ]
        with patch.object(accounts, "connect", side_effect=map(io.BytesIO, pages)) as send:
            self.assertEqual(accounts.discover("gemini", "fake-key"), ["image-a", "image-b"])
            self.assertTrue(send.call_args.args[0].full_url.endswith("pageToken=two"))
        reply = io.BytesIO(b'{"data":[{"id":"vision"},{"id":"fake-key"}]}')
        with patch.object(accounts, "connect", return_value=reply):
            self.assertEqual(accounts.discover("openai", "fake-key"), ["vision"])

    def test_catalog_merge_and_manual_mode(self):
        connect = dict(action="connect", provider="nan", key="test-only", discover=True, revision="empty")
        with patch.object(accounts, "discover", side_effect=OSError()):
            with self.assertRaisesRegex(Invalid, "Could not fetch models"):
                accounts.manage(connect)
        with patch.object(accounts, "discover", return_value=["a", "b"]) as listing:
            data = accounts.manage({**connect, "models": ["a"]})
            self.assertEqual(data["accounts"]["nan"]["models"], ["a", "b"])
            self.assertNotIn("test-only", json.dumps(data))
            data = accounts.manage(
                dict(action="update", provider="nan", models=["b"], revision=data["revision"])
            )
            self.assertEqual(data["accounts"]["nan"]["models"], ["b"])
            listing.assert_called_once()
        with patch.object(accounts, "discover", side_effect=OSError()):
            data = accounts.manage(
                dict(action="update", provider="nan", models=["c"], discover=True, revision=data["revision"])
            )
            self.assertIn("Catalog unavailable", data["warning"])


if __name__ == "__main__":
    unittest.main()
