"""Read-only activity from Cota and independent provider-issued account totals."""

import csv
import json
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request

from . import USER_AGENT, accounts
from .providers import connect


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


def activity(ws):
    with ws.db() as db:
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
                **training(ws.root / "runs" / str(item["id"])),
            )
        elif parts[0] in ("Tracking", "YOLOE"):
            # Both run on this computer. The second part is the reference image.
            item.update(provider="yolo", model=parts[0])
        else:
            item.update(
                provider=parts[0] if len(parts) > 1 else "unknown",
                model=parts[1] if len(parts) > 1 else "Unknown",
            )
        jobs.append(item)
    return {"jobs": jobs, "updated": int(time.time() * 1000)}


def fetch_usage(key, start, end, cursor):
    query = {"start_date": start, "end_date": end}
    if cursor:
        query["cursor"] = cursor
    req = Request(
        "https://api.nan.builders/v1/usage?" + urlencode(query),
        headers={"Authorization": "Bearer " + key, "User-Agent": USER_AGENT},
    )
    with connect(req, 10) as response:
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


def provider():
    """Totals of the saved NaN account. Never persist responses, account or payment details."""
    key = accounts.key("nan")
    now = int(time.time() * 1000)
    if not key:
        return {"status": "unconfigured", "updated": now}
    today = datetime.now(timezone.utc).date()
    with lock:
        if cache.get("key") == key and cache["day"] == today and cache["expiry"] > time.monotonic():
            return cache["report"]
        try:
            report = {"status": "ready", **month(key, today)}
        except (OSError, KeyError, ValueError, TypeError, AttributeError):
            report = {"status": "unavailable"}
        report["updated"] = now
        lifetime = 300 if report["status"] == "ready" else 45
        cache.update(key=key, day=today, expiry=time.monotonic() + lifetime, report=report)
        return report
