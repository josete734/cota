"""Recorded activity and provider totals."""

import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from cota import usage
from cota.store import Workspace

ROW = dict(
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


class UsageTests(unittest.TestCase):
    def test_activity_counts_real_rows_and_removes_duplicate_epochs(self):
        with tempfile.TemporaryDirectory() as td:
            ws = Workspace(td)
            pid = ws.create("Orchard", ["Tree"])
            with ws.db() as db:
                db.executemany(
                    "INSERT INTO jobs(id,project,kind,source,status,done,total) VALUES(?,?,?,?,?,?,?)",
                    [
                        (1, pid, "predict", "nan · test", "partial", 6, 10),
                        (2, pid, "train", "yolo.pt · 640px · cpu", "done", 2, 2),
                        (3, pid, "benchmark", "yolo.pt · CPU · 640px", "done", 2, 2),
                        (4, pid, "predict", "Tracking · image 7", "done", 1, 1),
                        (5, pid, "predict", "YOLOE · image 7", "done", 1, 1),
                    ],
                )
                db.executemany(
                    "INSERT INTO images(id,project,name,digest,batch,split) VALUES(?,?,?,?,'','train')",
                    [(1, pid, "a", "a"), (2, pid, "b", "b")],
                )
                db.executemany(
                    "INSERT INTO predictions VALUES(1,?,?,?)", [(1, "[{},{}]", ""), (2, "[]", "provider error")]
                )
            header = "epoch,metrics/precision(B),metrics/recall(B),metrics/mAP50(B),metrics/mAP50-95(B)\n"
            for n in (1, 2):
                run = ws.root / "runs" / str(n)
                run.mkdir()
                (run / "config.json").write_text(json.dumps(dict(device="cpu", resume=1)))
                (run / "live.csv").write_text(header + "1,.2,.3,.2,.1\n" + ("2,.2,.3,.4,.1\n" if n == 2 else ""))
            *local, train, predict = usage.activity(ws)["jobs"]
        self.assertEqual([(j["provider"], j["model"]) for j in local], [("yolo", "YOLOE"), ("yolo", "Tracking")])
        self.assertEqual((train["epoch"], train["fresh"]), (2, 1))
        self.assertEqual((train["model"], train["device"]), ("yolo.pt", "cpu"))
        self.assertEqual((predict["attempts"], predict["boxes"], predict["errors"]), (2, 2, 1))
        self.assertEqual((predict["provider"], predict["model"]), ("nan", "test"))
        self.assertNotIn("provider error", json.dumps(predict))

    def test_provider_totals_are_aggregate_and_separate(self):
        limits = [
            {"model": "model-1", "limit_credits": None, "used_credits": 6},
            {"model": "model-2", "limit_credits": 4, "used_credits": 0},
        ]
        pages = [
            dict(data=[ROW], has_more=True, next_cursor="next"),
            dict(data=[ROW], credits=dict(allowance=10, used=6, remaining=4, model_limits=limits)),
        ]
        with patch.object(usage, "fetch_usage", side_effect=pages):
            report = usage.month("test", date(2026, 3, 14))
        self.assertEqual(report["models"][0]["total_tokens"], 202)
        self.assertEqual(report["quota"]["remaining"], 4)
        self.assertEqual([x["limit"] for x in report["quota"]["limits"]], [None, 4])
        self.assertNotIn("not-for-web", json.dumps(report))

    def test_provider_report_follows_the_saved_key(self):
        self.addCleanup(usage.cache.clear)
        with patch("cota.accounts.key", return_value=None), patch.object(usage, "month") as month:
            self.assertEqual(usage.provider()["status"], "unconfigured")
            month.assert_not_called()
        with patch.object(usage, "month", side_effect=lambda key, day: dict(models=[key])) as month:
            for key, calls in (("one", 1), ("one", 1), ("two", 2)):
                with patch("cota.accounts.key", return_value=key):
                    self.assertEqual(usage.provider()["models"], [key])
                self.assertEqual(month.call_count, calls)
        with patch.object(usage, "month", side_effect=OSError()), patch("cota.accounts.key", return_value="x"):
            report = usage.provider()
        self.assertEqual(report["status"], "unavailable")
        self.assertNotIn("models", report)


if __name__ == "__main__":
    unittest.main()
