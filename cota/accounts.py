"""Provider accounts owned by the computer running Cota. Public metadata never includes keys."""

import json
import os
import re
import tempfile
import threading
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request

from . import USER_AGENT, support
from .providers import connect
from .store import Invalid, require

PATH = support() / "providers.json"
LIMIT = 512_000
CATALOGS = {
    "qdivzero": "https://api.qdiv0.com/v1/models",
    "nan": "https://api.nan.builders/v1/models",
    "openai": "https://api.openai.com/v1/models",
    "anthropic": "https://api.anthropic.com/v1/models",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/models",
}
KINDS = tuple(CATALOGS)
SECRETS = ("sk-", "nan_pat_", "AIza")
lock = threading.Lock()


def model_id(value):
    return isinstance(value, str) and re.fullmatch(r"[a-zA-Z0-9._:/-]{1,150}", value) and ".." not in value


def _read():
    if not os.path.lexists(PATH):
        return {}
    info = PATH.lstat()
    require(
        PATH.is_file()
        and not PATH.is_symlink()
        and (os.name == "nt" or (info.st_mode & 0o077 == 0 and info.st_uid == os.getuid())),
        "Keep the accounts file private (chmod 600).",
    )
    require(info.st_size <= LIMIT, "Accounts file is too large.")
    try:
        data = json.loads(PATH.read_text())
    except (OSError, ValueError):
        raise Invalid("Could not read the accounts file.") from None
    require(isinstance(data, dict) and set(data) <= set(KINDS), "Unknown provider account.")
    result = {}
    for kind, account in data.items():
        require(
            isinstance(account, dict)
            and isinstance(account.get("key"), str)
            and re.fullmatch(r"[!-~]{1,1024}", account["key"])
            and isinstance(account.get("models"), list)
            and account["models"],
            f"Incomplete account for {kind}",
        )
        require(all(map(model_id, account["models"])), f"Invalid model for {kind}")
        result[kind] = dict(key=account["key"], models=account["models"])
    return result


def _public(accounts):
    return {kind: dict(configured=True, models=account["models"]) for kind, account in accounts.items()}


def public():
    return _public(_read())


def key(kind):
    return _read().get(kind, {}).get("key")


def credentials(config):
    """Fill a matching account without ever returning its key to the browser."""
    kind = config.get("kind")
    if kind not in KINDS or config.get("key"):
        return config
    account = _read().get(kind)
    require(
        account and config.get("model") in account["models"],
        "Enter an API key, or connect this provider in Settings and choose one of its models.",
    )
    return {**config, "key": account["key"]}


def discover(kind, secret):
    """List the model names of one account. The provider receives only its own key."""
    headers = {"Accept": "application/json", "User-Agent": USER_AGENT}
    if kind == "anthropic":
        headers.update({"x-api-key": secret, "anthropic-version": "2023-06-01"})
    elif kind == "gemini":
        headers["x-goog-api-key"] = secret
    else:
        headers["Authorization"] = "Bearer " + secret
    params, found = {}, set()
    for _ in range(50):
        request = Request(CATALOGS[kind] + ("?" + urlencode(params) if params else ""), headers=headers)
        with connect(request, 6) as response:
            data = json.loads(response.read(4_000_000))
        rows = data.get("data", data.get("models", []))
        for row in rows:
            name = row if isinstance(row, str) else row.get("id") or row.get("name")
            if kind == "gemini" and isinstance(name, str):
                name = name.removeprefix("models/")
            if model_id(name) and secret not in name and not name.startswith(SECRETS):
                found.add(name)
        if kind == "gemini" and data.get("nextPageToken"):
            params["pageToken"] = data["nextPageToken"]
        elif data.get("has_more") and rows:
            params["after_id" if kind == "anthropic" else "after"] = data.get("last_id") or rows[-1]["id"]
        else:
            require(found, "The provider returned no models.")
            return sorted(found, key=str.casefold)
    raise Invalid("The provider catalog is too long.")


def _revision():
    if not PATH.exists():
        return "empty"
    info = PATH.stat()
    return f"{info.st_ino}-{info.st_mtime_ns}"


def manage(change=None):
    """Read or change the saved accounts. The path is owner-defined, never supplied by a browser."""
    warning = None
    with lock:
        accounts = _read()
        if change is not None:
            require(isinstance(change, dict) and change.get("provider") in KINDS, "Unknown provider account.")
            require(change.get("revision") == _revision(), "Connections changed. Refresh and try again.")
            kind, action = change["provider"], change.get("action")
            if action == "disconnect":
                require(kind in accounts and change.get("confirm") is True, "Confirm this disconnection.")
                del accounts[kind]
            else:
                require(
                    action == ("update" if kind in accounts else "connect"),
                    "Connections changed. Refresh and try again.",
                )
                secret = change.get("key", accounts.get(kind, {}).get("key"))
                models = change.get("models") or []
                require(
                    isinstance(secret, str) and re.fullmatch(r"[!-~]{1,1024}", secret),
                    "Enter a valid API key without whitespace.",
                )
                require(
                    kind != "nan" or not secret.startswith("nan_pat_"),
                    "Use a NaN inference key, not a platform token.",
                )
                require(
                    isinstance(models, list)
                    and all(model_id(m) and m != secret and not m.startswith(SECRETS) for m in models),
                    "Enter one valid model ID per line.",
                )
                if change.get("discover") is True:
                    try:
                        models = models + discover(kind, secret)
                    except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError):
                        require(
                            models,
                            "Could not fetch models. Check the key or enter model IDs manually.",
                        )
                        warning = "Catalog unavailable. Saved only the model IDs shown."
                require(models, "Enter one valid model ID per line.")
                accounts[kind] = dict(key=secret, models=list(dict.fromkeys(models)))
            _write(accounts)
        return dict(accounts=_public(accounts), revision=_revision(), warning=warning)


def _write(accounts):
    data = json.dumps(accounts, indent=2).encode()
    require(len(data) <= LIMIT, "Too many saved models. Shorten the model list.")
    PATH.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    # The temporary file is private from the start and replaces the old one in a single step.
    with tempfile.NamedTemporaryFile(dir=PATH.parent, delete=False) as out:
        temporary = Path(out.name)
        try:
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
            out.close()
            os.replace(temporary, PATH)
        finally:
            temporary.unlink(missing_ok=True)
