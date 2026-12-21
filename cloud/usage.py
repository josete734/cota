"""Read-only activity from Cota and independent provider-issued account totals."""

from contextlib import closing
import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sqlite3
import threading
import time
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


def config(folder):
    return json.loads((folder / "usage.json").read_text())


def training(run):
    result = {"epoch": None, "fresh": None, "device": None}
    try:
        cfg = json.loads((run / "config.json").read_text())
        result["device"] = str(cfg["device"])[:40]

        # A resumed CSV contains an unchanged prefix from the previous run.
        def curve(directory):
            path = directory / "fit/results.csv"
            if not path.exists():
                path = directory / "live.csv"
            with path.open() as stream:
                return [
                    tuple(
                        float(row[k])
                        for k in (
                            "epoch",
                            "metrics/precision(B)",
                            "metrics/recall(B)",
                            "metrics/mAP50(B)",
                            "metrics/mAP50-95(B)",
                        )
                    )
                    for row in csv.DictReader(stream, skipinitialspace=True)
                ]

        rows = curve(run)
        result["epoch"] = len(rows)
        same = 0
        if cfg.get("resume"):
            previous = curve(run.parent / str(int(cfg["resume"])))
            for a, b in zip(rows, previous):
                if a != b:
                    break
                same += 1
        result["fresh"] = len(rows) - same
    except (OSError, ValueError, TypeError, KeyError, csv.Error):
        pass
    return result


def activity(folder):
    dbfile = Path(config(folder)["database"]).resolve(strict=True)
    with closing(sqlite3.connect(dbfile.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
        db.execute("PRAGMA query_only=ON")
        db.row_factory = sqlite3.Row
        rows = db.execute("""
            SELECT j.id,j.project,p.name AS projectName,j.kind,j.source,j.status,j.created,j.done,j.total,
                   count(r.image) AS attempts,
                   sum(CASE WHEN r.error!='' THEN 1 ELSE 0 END) AS errors,
                   coalesce(sum(CASE WHEN r.error='' THEN json_array_length(r.boxes) ELSE 0 END),0) AS boxes
            FROM jobs j JOIN projects p ON p.id=j.project LEFT JOIN predictions r ON r.job=j.id
            WHERE j.kind IN ('predict','train') GROUP BY j.id ORDER BY j.id DESC
        """).fetchall()
    jobs = []
    for row in rows:
        item = dict(row)
        parts = item.pop("source").split(" · ")
        if item["kind"] == "train":
            item.update(
                provider="yolo",
                model=Path(parts[0]).name,
                **training(dbfile.parent / "runs" / str(item["id"])),
            )
        else:
            item.update(
                provider=parts[0] if len(parts) > 1 else "unknown",
                model=parts[1] if len(parts) > 1 else "Unknown",
            )
        jobs.append(item)
    return {"jobs": jobs, "updated": int(time.time() * 1000)}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch_usage(key, start, end, cursor):
    query = {"start_date": start, "end_date": end}
    if cursor:
        query["cursor"] = cursor
    req = Request(
        "https://api.nan.builders/v1/usage?" + urlencode(query),
        headers={
            "Authorization": "Bearer " + key,
            "User-Agent": "Cota-Peer/1.0.0 (+https://github.com/josete734/cota)",
        },
    )
    with build_opener(ProxyHandler({}), NoRedirect).open(req, timeout=10) as response:
        return json.loads(response.read(4_000_000))


def month(key, today):
    start = today.replace(day=1).isoformat()
    end = today.isoformat()
    fields = (
        "prompt_tokens",
        "completion_tokens",
        "cached_tokens",
        "total_tokens",
        "api_requests",
        "credits",
    )
    models = {}
    daily = {}
    cursor = None
    seen = set()
    for _ in range(20):
        page = fetch_usage(key, start, end, cursor)
        for row in page["data"]:
            day = row["date"][:10]
            model = row["model"]
            if not start <= day <= end or not re.fullmatch(r"[a-zA-Z0-9._:/-]{1,160}", model):
                continue
            summary = models.setdefault(model, {k: 0 for k in fields})
            for k in fields:
                value = row.get(k, 0)
                if type(value) not in (int, float) or value < 0:
                    raise ValueError("Invalid report")
                summary[k] += value
            daily[day] = daily.get(day, 0) + row["total_tokens"]
        if not page.get("has_more"):
            break
        cursor = page.get("next_cursor")
        if not cursor or cursor in seen:
            raise ValueError("Incomplete report")
        seen.add(cursor)
    else:
        raise ValueError("Incomplete report")
    quota = None
    credits = page.get("credits")
    if isinstance(credits, dict) and all(
        type(credits.get(k)) in (int, float) for k in ("allowance", "used", "remaining")
    ):
        quota = {k: credits[k] for k in ("allowance", "used", "remaining")}
        quota.update(
            start=str(credits.get("period_start", ""))[:10], end=str(credits.get("period_end", ""))[:10]
        )
        quota["limits"] = [
            {
                "model": row["model"],
                "used": row["used_credits"],
                "limit": row["limit_credits"],
                "reached": row.get("limit_reached") is True,
            }
            for row in (credits.get("model_limits") or [])
            if isinstance(row, dict)
            and re.fullmatch(r"[a-zA-Z0-9._:/-]{1,160}", row.get("model", ""))
            and "limit_credits" in row
            and (
                row["limit_credits"] is None
                or (type(row["limit_credits"]) in (int, float) and row["limit_credits"] >= 0)
            )
            and type(row.get("used_credits")) in (int, float)
        ]
    return {
        "quota": quota,
        "start": start,
        "end": end,
        "models": [dict(model=name, **data) for name, data in models.items()],
        "daily": daily,
    }


cache = {}
lock = threading.Lock()


def provider(folder):
    # Only the provider receives its own key. Never persist responses, account or payment details.
    with lock:
        today = datetime.now(timezone.utc).date()
        if folder in cache:
            expiry, day, report = cache[folder]
            if day == today and expiry > time.monotonic():
                return report
        report = {"status": "unavailable"}
        try:
            path = Path(config(folder)["providers"])
            if path.is_symlink() or path.stat().st_mode & 0o077 or path.stat().st_size > 512000:
                raise ValueError()
            account = json.loads(path.read_text()).get("nan", {})
            key = account.get("key")
            if key:
                report = {"status": "ready", **month(key, today)}
            else:
                report = {"status": "unconfigured"}
        except (OSError, KeyError, ValueError, TypeError, AttributeError):
            pass
        report["updated"] = int(time.time() * 1000)
        cache[folder] = (time.monotonic() + (300 if report["status"] == "ready" else 45), today, report)
        return report
