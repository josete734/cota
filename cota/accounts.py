"""Server-owned provider accounts. Public metadata never includes credentials."""

import json
import os
import re
from pathlib import Path

from .store import Invalid, require

PATH = Path.home() / "Library/Application Support/Cota/providers.json"
KINDS = ("qdivzero", "nan", "openai", "anthropic", "gemini")


def _read():
    if not PATH.exists():
        return {}
    require(
        PATH.is_file() and not PATH.is_symlink() and (os.name=="nt" or PATH.stat().st_mode & 0o077 == 0),
        "Keep the accounts file private (chmod 600).",
    )
    require(PATH.stat().st_size <= 512_000, "Accounts file is too large.")
    try:
        data = json.loads(PATH.read_text())
    except (OSError, json.JSONDecodeError):
        raise Invalid("Could not read the accounts file.") from None
    require(
        isinstance(data, dict) and set(data) <= set(KINDS),
        "Unknown provider account.",
    )
    result = {}
    for kind, account in data.items():
        require(
            isinstance(account, dict)
            and isinstance(account.get("key"), str)
            and account["key"].isascii()
            and 0 < len(account["key"]) <= 1024
            and isinstance(account.get("models"), list)
            and account["models"],
            f"Incomplete account for {kind}",
        )
        models = []
        for model in account["models"]:
            require(
                isinstance(model, str)
                and re.fullmatch(r"[a-zA-Z0-9._:/-]+", model)
                and ".." not in model,
                f"Invalid model for {kind}",
            )
            models.append(model)
        result[kind] = dict(key=account["key"], models=models)
    return result


def public():
    return {
        kind: dict(configured=True, models=account["models"])
        for kind, account in _read().items()
    }


def credentials(config):
    """Fill a matching account without ever returning its key to the browser."""
    kind = config.get("kind")
    if kind not in KINDS or config.get("key"):
        return config
    account = _read().get(kind)
    require(
        account and config.get("model") in account["models"],
        "Enter an API key or choose a configured model on this host.",
    )
    return {**config, "key": account["key"]}
