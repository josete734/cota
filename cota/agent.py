"""Host-side agent policy, quotes and a minimal private operation history."""

from collections import deque
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import stat

from .store import require


def remote_allowed():
    scopes = os.environ.get("COTA_MCP_PERMISSIONS")
    return scopes is None or "remote" in {v.strip() for v in scopes.split(",")}


def limits(args):
    def configured(name):
        raw = os.environ.get("COTA_MCP_" + name)
        if raw is None:
            return None
        require(raw.isascii() and raw.isdecimal() and len(raw) <= 9, "Check the MCP budget configuration.")
        return int(raw)

    def cap(key, name):
        host = configured(name)
        if key not in args:
            return host
        value = args[key]
        require(type(value) is int and value >= 0, "Limits must be non-negative integers.")
        return value if host is None else min(host, value)

    return dict(
        maxRemoteCalls=cap("maxRemoteCalls", "MAX_REMOTE_CALLS"),
        maxCostCents=cap("maxCostCents", "MAX_COST_CENTS"),
        unitCostCents=configured("REMOTE_CENTS"),
    )


def estimate(configs, count, budget):
    require(
        isinstance(configs, list)
        and 1 <= len(configs) <= 6
        and all(isinstance(c, dict) and c.get("kind") and c.get("model") for c in configs),
        "Choose one to six model configurations.",
    )
    calls = sum(c["kind"] != "yolo" for c in configs) * count
    rate = budget.get("unitCostCents")
    max_cost = budget.get("maxCostCents")
    max_calls = budget.get("maxRemoteCalls")
    require(
        all(v is None or type(v) is int and v >= 0 for v in (rate, max_cost, max_calls)),
        "Use non-negative integer limits.",
    )
    cost = 0 if calls == 0 else calls * rate if rate is not None else None
    allowed = (max_calls is None or calls <= max_calls) and (
        max_cost is None or cost is not None and cost <= max_cost
    )
    return dict(
        images=count,
        remoteCalls=calls,
        localImages=count * len(configs) - calls,
        estimatedCostCents=cost,
        withinBudget=allowed,
        maxRemoteCalls=max_calls,
        maxCostCents=max_cost,
    )


def location():
    return Path(
        os.environ.get("COTA_MCP_LOG", Path.home() / "Library/Application Support/Cota/agent-activity.jsonl")
    )


def record(action, params, accepted, result):
    path = location()
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    entry = {
        "time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "tool": "cota_" + action,
        "accepted": accepted,
    }
    for key in ("project", "id"):
        if type(params.get(key)) is int:
            entry[key] = params[key]
    if type(result.get("remoteCalls")) is int:
        entry["remoteCalls"] = result["remoteCalls"]
    fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os,"O_NOFOLLOW",0) | getattr(os,"O_NONBLOCK",0), 0o600)
    with os.fdopen(fd, "ab", buffering=0) as f:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or (os.name!="nt" and info.st_mode & 0o077):
            raise OSError("Keep the agent log private.")
        f.write((json.dumps(entry) + "\n").encode())


def history(args):
    limit = args.get("limit", 25)
    require(type(limit) is int and 1 <= limit <= 100, "Choose 1 to 100 operations.")
    path = location()
    recent = deque(maxlen=limit)
    if path.exists():
        with os.fdopen(os.open(path, os.O_RDONLY | getattr(os,"O_NOFOLLOW",0) | getattr(os,"O_NONBLOCK",0)), "rb") as f:
            info = os.fstat(f.fileno())
            require(stat.S_ISREG(info.st_mode) and (os.name=="nt" or not info.st_mode & 0o077), "Keep the agent log private.")
            for line in f:
                try:
                    row = json.loads(line)
                    if isinstance(row, dict) and row.get("project") == args["project"]:
                        recent.append(
                            {k: row[k] for k in ("time", "tool", "accepted", "id", "remoteCalls") if k in row}
                        )
                except ValueError:
                    continue
    return dict(items=list(reversed(recent)))
