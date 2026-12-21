"""Cota bridge for private connections and Cometa web access. Python 3.12+, no packages."""

import argparse
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import threading
import time
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

if __package__:
    from . import usage
else:
    import importlib.util

    spec = importlib.util.spec_from_file_location("usage", Path(__file__).with_name("usage.py"))
    usage = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(usage)

WEB = "https://entrena.cometapp.org"
PORT = 4919
HOST = re.compile(r"[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.ts\.net")
POINT = "epoch precision recall map50 map loss valLoss"
CONFIG = "model version device batch seed patience mosaic flip boxes images size epochs"
SCORES = "precision recall map50 map"
PAGE = 12
STUDIO_GET = frozenset(
    "connections session projects list summary run curve library-thumb detail image backup export geojson deployment model weights agent-setup usage provider-usage".split()
)
STUDIO_POST = frozenset(
    "colab-account connections project sample demo review stop configure library library-import labels predict train studio upload import-zip import-video import-raster restore".split()
)
UPLOADS = {"restore", "import-zip", "import-video", "import-raster"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def read(request, limit=16 * 1024**2):
    # Neither a system proxy nor a redirect should receive local requests or web tickets.
    with build_opener(ProxyHandler({}), NoRedirect).open(request, timeout=6) as response:
        raw = response.read(limit + 1)
        if len(raw) > limit:
            raise ValueError("Response too large")
        return raw


def verify(ticket):
    request = Request(
        WEB + "/api/peer/verify",
        data=b"",
        headers={
            "User-Agent": "Cota-Peer/1.0.0 (+https://github.com/josete734/cota)",
            "Authorization": "Bearer " + ticket,
        },
    )
    return json.loads(read(request, 2048))


def pick(row, fields):
    return {key: row.get(key) for key in fields.split()}


def clean_run(data):
    result = dict(
        series=[pick(p, POINT) for p in data["series"][-1000:]],
        config=pick(data["config"], CONFIG) if data.get("config") else None,
    )
    if result["config"] and result["config"]["model"]:
        result["config"]["model"] = Path(result["config"]["model"]).name
    for key in ("validation", "test"):
        scores = data.get(key)
        result[key] = None
        if scores and not scores.get("error"):
            result[key] = {**pick(scores, SCORES), "classes": []}
    return result


PROVIDERS = {"qdivzero", "nan", "openai", "anthropic", "gemini"}
account_lock = threading.Lock()


def discover(kind,key):
    from urllib.parse import urlencode
    urls = {"openai":"https://api.openai.com/v1/models","nan":"https://api.nan.builders/v1/models",
            "qdivzero":"https://api.qdiv0.com/v1/models","anthropic":"https://api.anthropic.com/v1/models",
            "gemini":"https://generativelanguage.googleapis.com/v1beta/models"}
    headers={"Accept":"application/json","User-Agent":"Cota/1.0"}
    if kind=="anthropic":
        headers.update({"x-api-key":key,"anthropic-version":"2023-06-01"})
    elif kind=="gemini":
        headers["x-goog-api-key"]=key
    else:
        headers["Authorization"]="Bearer "+key
    params={}
    ids=[]
    for _ in range(50):
        url=urls[kind]+("?" + urlencode(params) if params else "")
        data=json.loads(read(Request(url,headers=headers),4_000_000))
        rows=data.get("data",data.get("models",[]))
        for row in rows:
            model=row if isinstance(row,str) else row.get("id") or row.get("name")
            if not isinstance(model,str):
                continue
            if kind=="gemini":
                model=model.removeprefix("models/")
            if (re.fullmatch(r"[a-zA-Z0-9._:/-]{1,150}",model) and ".." not in model
                    and key not in model and not model.startswith(("sk-","nan_pat_","AIza"))):
                ids.append(model)
        if kind=="gemini" and data.get("nextPageToken"):
            params["pageToken"]=data["nextPageToken"]
        elif data.get("has_more") and rows:
            params["after_id" if kind=="anthropic" else "after"]=data.get("last_id") or rows[-1]["id"]
        else:
            if not ids:
                raise ValueError()
            return sorted(set(ids),key=str.casefold)
    raise ValueError()


def connections(folder, body, local_path=None):
    # The path is operator-owned. Never accept a path, endpoint or URL from a browser.
    settings = {"providers":str(local_path),"manageProviders":True} if local_path else usage.config(folder)
    if settings.get("manageProviders") is not True:
        return 403, {"error": "Provider management is disabled."}
    path = Path(settings["providers"])
    if local_path:
        path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    warning = None
    with account_lock:
        if path.is_symlink() or not path.is_absolute():
            raise ValueError()
        if path.exists():
            st = path.stat()
            if not path.is_file() or st.st_size > 512000 or (os.name != "nt" and (st.st_mode & 0o077 or st.st_uid != os.getuid())):
                raise ValueError()
            accounts = json.loads(path.read_bytes())
            revision = f"{st.st_ino}-{st.st_mtime_ns}"
        else:
            accounts, revision = {}, "empty"
        if not isinstance(accounts, dict) or not set(accounts) <= PROVIDERS:
            raise ValueError()
        if body:
            data = json.loads(body)
            if not isinstance(data, dict) or data.get("provider") not in PROVIDERS:
                raise ValueError()
            kind = data["provider"]
            if data.get("revision") != revision:
                return 409, {"error": "Connections changed. Refresh and try again."}
            action = data.get("action")
            if action == "disconnect" and kind in accounts and data.get("confirm") is True:
                del accounts[kind]
            elif (action == "connect" and kind not in accounts) or (action == "update" and kind in accounts):
                key = data.get("key", accounts.get(kind, {}).get("key"))
                models = data.get("models")
                if not isinstance(key, str) or not re.fullmatch(r"[!-~]{1,1024}", key):
                    return 400, {"error": "Enter a valid API key without whitespace."}
                if kind == "nan" and key.startswith("nan_pat_"):
                    return 400, {"error": "Use a NaN inference key, not a platform token."}
                if data.get("discover") is True:
                    try:
                        models = list(dict.fromkeys((models or []) + discover(kind,key)))
                    except (ValueError,TypeError,KeyError,AttributeError,OSError,IndexError):
                        if not models:
                            return 400, {"error":"Could not fetch models. Check the key or enter model IDs manually."}
                        warning = "Catalog unavailable. Saved only the model IDs shown."
                if not isinstance(models, list) or not models or any(
                    not isinstance(m, str) or not re.fullmatch(r"[a-zA-Z0-9._:/-]{1,150}", m)
                    or ".." in m or m == key or m.startswith(("sk-", "nan_pat_", "AIza"))
                    for m in models
                ):
                    return 400, {"error": "Enter one valid model ID per line."}
                accounts[kind] = {"key": key, "models": list(dict.fromkeys(models))}
            else:
                raise ValueError()
        public = {}
        for provider, entry in accounts.items():
            if not isinstance(entry, dict) or not isinstance(entry.get("key"), str) or not isinstance(entry.get("models"), list):
                raise ValueError()
            public[provider] = {"configured": True, "models": entry["models"]}
        if body:
            encoded = json.dumps(accounts, indent=2).encode()
            if len(encoded) > 512000:
                return 400, {"error": "Too many saved models. Shorten the model list."}
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
                temp = Path(out.name)
                try:
                    out.write(encoded)
                    out.flush()
                    os.fsync(out.fileno())
                    out.close()
                    os.replace(temp, path)
                finally:
                    temp.unlink(missing_ok=True)
            st = path.stat()
            revision = f"{st.st_ino}-{st.st_mtime_ns}"
            if kind == "nan":
                with usage.lock:
                    usage.cache.pop(folder, None)
        return 200, {"accounts": public, "revision": revision, "warning":warning}


class Peer:
    def __init__(self, folder, port):
        self.home = folder
        self.settings = json.loads((folder / "host.json").read_text())
        self.port = port
        self.base = f"http://127.0.0.1:{port}/api/"
        self.lock = threading.Lock()
        self.tickets = {}
        self.owner = folder / "linked-account"
        self.editor = folder / "studio-account"
        self.remote = folder / "remote-account"

    def remote_enabled(self):
        return (
            self.studio_enabled()
            and self.remote.is_file()
            and hmac.compare_digest(self.remote.read_text(), self.owner.read_text())
        )

    def check(self, ticket):
        if (
            not self.remote_enabled()
            or len(ticket) > 2048
            or not re.fullmatch(r"[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+", ticket)
        ):
            return False
        try:
            proof = verify(ticket)
            return (
                proof.get("scope") == "probe"
                and proof.get("peer") == self.settings["peer"]
                and proof.get("exp", 0) > time.time() * 1000
                and self.local("session").get("authenticated") is True
            )
        except (OSError, ValueError):
            return False

    def studio_enabled(self):
        return (
            self.editor.is_file()
            and self.owner.is_file()
            and hmac.compare_digest(self.editor.read_text(), self.owner.read_text())
        )

    def local(self, path):
        return json.loads(read(self.base + path))

    def mcp(self, raw):
        try:
            message = json.loads(raw)
        except json.JSONDecodeError:
            return dict(
                jsonrpc="2.0",
                id=None,
                error={"code": -32700, "message": "Parse error."},
            )
        if isinstance(message, list):
            if not message:
                return dict(
                    jsonrpc="2.0",
                    id=None,
                    error={"code": -32600, "message": "Invalid request."},
                )
            if all(isinstance(item, dict) and "id" not in item for item in message):
                return None
            lines = [
                json.dumps(item, ensure_ascii=False, separators=(",", ":"))
                for item in message
            ]
            wanted = True
        else:
            if isinstance(message, dict) and "id" not in message:
                return None
            lines = [json.dumps(message, ensure_ascii=False, separators=(",", ":"))]
            wanted = False
        profile = self.local("agent-setup")
        host = profile.get("host") if isinstance(profile, dict) else None
        if not isinstance(host, dict) or not all(
            isinstance(host.get(key), str) and host[key]
            for key in ("command", "root", "url")
        ):
            raise OSError("MCP host is unavailable")
        env = os.environ.copy()
        env["PYTHONPATH"] = host["root"]
        env["COTA_URL"] = host["url"]
        result = subprocess.run(
            [host["command"], "-m", "cota.mcp_server"],
            cwd=host["root"],
            env=env,
            input="\n".join(lines) + "\n",
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=600,
        )
        if result.returncode != 0:
            raise OSError("MCP server failed")
        responses = [
            json.loads(line) for line in result.stdout.splitlines() if line.strip()
        ]
        if not responses:
            raise OSError("Empty MCP response")
        return responses if wanted else responses[0]

    def trusted(self, headers):
        owner = headers.get("Tailscale-User-Login", "")
        return bool(owner) and (
            headers.get("Host") == self.settings["host"] + f":{PORT}"
            and headers.get("Origin") == WEB
            and hmac.compare_digest(hashlib.sha256(owner.encode()).hexdigest(), self.settings["owner"])
        )

    def access(self, ticket, action):
        if not re.fullmatch(r"[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+", ticket) or len(ticket) > 2048:
            return 401
        key = hashlib.sha256(ticket.encode()).digest()
        with self.lock:
            self.tickets = {k: v for k, v in self.tickets.items() if v["exp"] > time.time() * 1000}
            data = self.tickets.get(key)
        if data is None:
            try:
                data = verify(ticket)
            except (OSError, ValueError):
                return 401
        with self.lock:
            if (
                data.get("peer") != self.settings["peer"]
                or data.get("exp", 0) <= time.time() * 1000
                or not re.fullmatch("[a-zA-Z0-9_-]{43}", data.get("account", ""))
            ):
                return 401
            if len(self.tickets) < 32:
                self.tickets[key] = data
            account = data["account"]
            expected_scope = action if action in ("studio", "remote") else "overview"
            if data.get("scope", "overview") != expected_scope:
                return 403
            if not self.owner.exists():
                if action != "link":
                    return 409
                with self.owner.open("x") as f:
                    f.write(account)
            if not hmac.compare_digest(self.owner.read_text(), account):
                return 403
            if action == "studio" and not self.studio_enabled():
                return 403
            if action == "remote" and not self.remote_enabled():
                return 403
            if action == "unlink":
                self.remote.unlink(missing_ok=True)
                self.editor.unlink(missing_ok=True)
                self.owner.unlink()
                self.tickets.clear()
            return 200

    def snapshot(self, pid=None, job=None):
        projects = [pick(p, "id name total approved boxes archived") for p in self.local("projects")]
        current = next((p for p in projects if p["id"] == pid), None)
        if pid is not None and not current:
            raise ValueError("Unknown project")
        if not current:
            current = next((p for p in projects if not p["archived"]), projects[0] if projects else None)
        out = dict(
            projects=projects,
            project=None,
            jobs=[],
            job=None,
            run=None,
            updated=int(time.time() * 1000),
            studio=self.studio_enabled(),
        )
        if not current:
            return out
        pid = current["id"]
        listing = self.local(f"list?project={pid}")
        runs = [
            pick(row, "id status done total created") for row in listing["jobs"] if row["kind"] == "train"
        ]
        selected = next((r for r in runs if r["id"] == job), None)
        if job is not None and not selected:
            raise ValueError("Unknown run")
        if not selected:
            selected = next(
                (r for r in runs if r["status"] in ("running", "queued")), runs[0] if runs else None
            )
        out.update(project=pid, jobs=runs)
        if selected:
            jid = selected["id"]
            data = self.local(f"run?project={pid}&job={jid}")
            out.update(job=jid, run=clean_run(data))
        return out

    def previews(self, pid, page):
        rows = self.local(f"list?project={pid}")["images"]
        images = []
        for row in rows[page * PAGE : (page + 1) * PAGE]:
            image = read(self.base + f"image?id={int(row['id'])}&thumb=1", 256 * 1024)
            images.append(dict(**pick(row, "id count split reviewed"), jpeg=base64.b64encode(image).decode()))
        return dict(project=pid, page=page, total=len(rows), images=images)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, status, payload=None):
        body = b"" if payload is None else json.dumps(payload, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.private_headers()
        self.end_headers()
        if body:
            self.wfile.write(body)

    def private_headers(self):
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        if self.headers.get("Origin") == WEB:
            self.send_header("Access-Control-Allow-Origin", WEB)
            self.send_header("Access-Control-Allow-Headers", "X-Cota-Ticket, Content-Type")
            self.send_header("Access-Control-Expose-Headers", "Content-Disposition")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "300")

    def body(self, size):
        encoded = self.headers.get("Transfer-Encoding", "").lower()
        if encoded and encoded != "chunked":
            raise ValueError("Invalid transfer encoding")
        while size:
            if encoded:
                line = self.rfile.readline(24)
                if not re.fullmatch(rb"[0-9a-fA-F]{1,10}\r\n", line):
                    raise ValueError("Invalid chunk")
                n = int(line, 16)
                if not 0 < n <= size:
                    raise ValueError("Invalid chunk length")
            else:
                n = size
            size -= n
            while n:
                data = self.rfile.read(min(128 * 1024, n))
                if not data:
                    raise ValueError("Incomplete upload")
                n -= len(data)
                yield data
            if encoded and self.rfile.read(2) != b"\r\n":
                raise ValueError("Invalid chunk terminator")
        if encoded and self.rfile.read(5) != b"0\r\n\r\n":
            raise ValueError("Missing terminator")

    def mcp_remote(self, peer):
        if len(self.headers.get_all("Content-Length", [])) > 1:
            return self.respond(400)
        encoded = self.headers.get("Transfer-Encoding", "").lower()
        if encoded and encoded != "chunked":
            return self.respond(400)
        declared = self.headers.get("X-Cota-Length", "0")
        content_length = self.headers.get("Content-Length")
        if not re.fullmatch(r"[0-9]{1,10}", declared):
            return self.respond(400)
        size = int(declared)
        if size <= 0 or size > 8 * 1024**2:
            return self.respond(413, {"error": "MCP request is too large."})
        if content_length is not None and declared != content_length:
            return self.respond(400)
        if (
            self.headers.get("Content-Type", "").split(";")[0].strip().lower()
            != "application/json"
        ):
            return self.respond(415, {"error": "Send application/json."})
        status = peer.access(self.headers.get("X-Cota-Ticket", ""), "remote")
        if status != 200:
            return self.respond(status)
        try:
            raw = b"".join(self.body(size)).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            return self.respond(400, {"error": "Invalid MCP request."})
        try:
            result = peer.mcp(raw)
        except subprocess.TimeoutExpired:
            return self.respond(504, {"error": "MCP request timed out."})
        except (OSError, ValueError, KeyError, json.JSONDecodeError):
            return self.respond(
                503, {"error": "Cota MCP is unavailable on the linked host."}
            )
        if result is None:
            return self.respond(202)
        return self.respond(200, result)

    def studio(self, peer, url, remote=False):
        # The client selects a Cota operation, never an upstream URL, port or HTTP headers.
        operation = url.path.removeprefix("/v1/studio/")
        allowed = STUDIO_GET if self.command == "GET" else STUDIO_POST
        if operation not in allowed or url.netloc or url.scheme or url.fragment or len(url.query) > 8192:
            return self.respond(404)
        if len(self.headers.get_all("Content-Length", [])) > 1 or (
            self.headers.get("Transfer-Encoding") and (not remote or "Content-Length" in self.headers)
        ):
            return self.respond(400)
        size = self.headers.get("Content-Length", "0")
        if remote:
            declared = self.headers.get("X-Cota-Length", "0")
            if "Content-Length" in self.headers and declared != size:
                return self.respond(400)
            size = declared
        if not re.fullmatch(r"[0-9]{1,10}", size):
            return self.respond(400)
        size = int(size)
        if (self.command == "POST") != (size > 0):
            return self.respond(400)
        limit = (
            160 * 1024**2 if operation in UPLOADS else 32 * 1024**2 if operation == "upload" else 2_000_000
        )
        if size > limit:
            return self.respond(413, {"error": "File exceeds the Cota upload limit."})
        status = peer.access(self.headers.get("X-Cota-Ticket", ""), "remote" if remote else "studio")
        if status != 200:
            return self.respond(status)
        if operation == "colab-account":
            if size > 4096 or url.query:
                return self.respond(400)
            if usage.config(peer.home).get("manageProviders") is not True:
                return self.respond(403)
        if operation == "connections":
            if size > 512000 or url.query:
                return self.respond(400)
            try:
                status, result = connections(peer.home, b"".join(self.body(size)) if size else None)
            except (ValueError, KeyError, TypeError, OSError, AttributeError, RecursionError):
                return self.respond(400, {"error": "Check the connection details and private host configuration."})
            return self.respond(status, result)
        if operation in ("usage", "provider-usage"):
            try:
                if operation == "provider-usage":
                    return self.respond(200, usage.provider(peer.home))
                return self.respond(200, usage.activity(peer.home))
            except Exception:
                return self.respond(503, {"error": "Usage data is unavailable on this host."})
        upstream = HTTPConnection("127.0.0.1", peer.port, timeout=300)
        started = False
        try:
            path = "/api/" + operation + ("?" + url.query if url.query else "")
            upstream.putrequest(self.command, path)
            if size:
                upstream.putheader("Content-Length", str(size))
                upstream.putheader("X-Cota", "1")
                upstream.putheader(
                    "Content-Type",
                    "application/octet-stream"
                    if operation in UPLOADS or operation == "upload"
                    else "application/json",
                )
            upstream.endheaders()
            if size:
                for chunk in self.body(size):
                    upstream.send(chunk)
            with upstream.getresponse() as result:
                if result.status not in (200, 400, 404, 500) or result.length is None:
                    return self.respond(502)
                if operation == "agent-setup" and result.status == 200:
                    profile = json.loads(result.read(512 * 1024))
                    profile.pop("host", None)
                    return self.respond(200, profile)
                self.send_response(result.status)
                self.private_headers()
                for key in ("Content-Type", "Content-Length", "Content-Disposition"):
                    if key in result.headers:
                        self.send_header(key, result.headers[key])
                started = True
                self.end_headers()
                while chunk := result.read(128 * 1024):
                    self.wfile.write(chunk)
        except (OSError, HTTPException, ValueError):
            if not started:
                self.respond(
                    503,
                    {"error": "Cota on the linked host did not respond. Check the host before resubmitting."},
                )
        finally:
            upstream.close()

    def serve(self):
        peer = self.server.peer
        if self.headers.get("X-Cota-Transport") == "vpc":
            if (
                self.headers.get("Host") != "cota.internal"
                or self.headers.get("Cookie")
                or self.headers.get("Origin")
            ):
                return self.respond(403)
            if self.command == "POST" and self.path == "/v1/check":
                try:
                    valid = (
                        peer.check(self.headers.get("X-Cota-Ticket", ""))
                        and b"".join(self.body(5)) == b"check"
                    )
                except (ValueError, OSError):
                    valid = False
                return self.respond(204 if valid else 403)
            url = urlsplit(self.path)
            if self.command == "POST" and self.path == "/v1/mcp":
                return self.mcp_remote(peer)
            if not url.path.startswith("/v1/studio/"):
                return self.respond(404)
            return self.studio(peer, url, True)
        if not peer.trusted(self.headers):
            return self.respond(403)
        if self.command == "OPTIONS":
            return self.respond(204)
        url = urlsplit(self.path)
        if url.path.startswith("/v1/studio/"):
            return self.studio(peer, url)
        if self.command == "GET" and self.path == "/v1/info":
            return self.respond(200, dict(peer=peer.settings["peer"], paired=peer.owner.exists()))
        paths = {
            ("GET", "/v1/snapshot"): "snapshot",
            ("GET", "/v1/previews"): "previews",
            ("POST", "/v1/link"): "link",
            ("POST", "/v1/unlink"): "unlink",
        }
        action = paths.get((self.command, url.path))
        if (
            not action
            or self.headers.get("Content-Length", "0") != "0"
            or self.headers.get("Transfer-Encoding")
        ):
            return self.respond(404)
        try:
            q = parse_qs(url.query, strict_parsing=True, max_num_fields=2)
            fields = {"snapshot": {"project", "job"}, "previews": {"project", "page"}}.get(action, set())
            if not fields.issuperset(q) or any(
                len(v) != 1 or not re.fullmatch("[0-9]{1,12}", v[0]) for v in q.values()
            ):
                return self.respond(400)
            status = peer.access(self.headers.get("X-Cota-Ticket", ""), action)
            if status != 200:
                return self.respond(status)
            ids = {k: int(v[0]) for k, v in q.items()}
            if action == "snapshot":
                return self.respond(200, peer.snapshot(ids.get("project"), ids.get("job")))
            if action == "previews":
                return self.respond(200, peer.previews(ids["project"], ids.get("page", 0)))
            return self.respond(200, dict(ok=True))
        except (BrokenPipeError, ConnectionResetError):
            return
        except (KeyError, TypeError, ValueError):
            return self.respond(400)
        except OSError:
            return self.respond(503)

    do_OPTIONS = do_GET = do_POST = serve


def setup(folder, cli):
    info = json.loads(subprocess.check_output([cli, "status", "--json"]))
    host = info["Self"]["DNSName"].rstrip(".")
    login = info["User"][str(info["Self"]["UserID"])]["LoginName"]
    if not login or not HOST.fullmatch(host):
        raise SystemExit("Sign in to Tailscale with an untagged device and enable HTTPS.")
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    file = folder / "host.json"
    if not file.exists():
        with file.open("x") as f:
            json.dump(
                dict(
                    host=host,
                    owner=hashlib.sha256(login.encode()).hexdigest(),
                    peer=secrets.token_urlsafe(24),
                ),
                f,
            )
    print(WEB + "/#peer=" + json.loads(file.read_text())["host"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path.home() / ".cota-peer")
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--init", action="store_true")
    actions.add_argument(
        "--enable-studio",
        action="store_true",
        help="Allow the currently linked account to use the full studio.",
    )
    actions.add_argument("--disable-studio", action="store_true", help="Make this host read-only again.")
    actions.add_argument(
        "--enable-remote",
        action="store_true",
        help="Allow Cometa access via a configured private Worker binding.",
    )
    actions.add_argument("--disable-remote", action="store_true", help="Disable Cometa remote access.")
    actions.add_argument("--enable-connections", action="store_true", help="Allow the linked editor to manage AI and Colab accounts.")
    actions.add_argument("--disable-connections", action="store_true")
    parser.add_argument("--tailscale", default="tailscale")
    parser.add_argument("--port", type=int, default=4918, help="Local Cota HTTP port")
    args = parser.parse_args()
    os.umask(0o077)
    if args.init:
        return setup(args.data, args.tailscale)
    if args.enable_connections or args.disable_connections:
        peer = Peer(args.data, args.port)
        if args.enable_connections and not peer.studio_enabled():
            raise SystemExit("Link your Cometa account and enable studio access first.")
        file = args.data / "usage.json"
        if file.is_symlink():
            raise SystemExit("Use a regular configuration file.")
        settings = usage.config(args.data) if file.exists() else {}
        providers = Path.home() / "Library/Application Support/Cota/providers.json"
        providers.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        settings.setdefault("providers", str(providers))
        settings.setdefault("database", str(Path(__file__).resolve().parents[1]/"data/cota.sqlite"))
        settings["manageProviders"] = args.enable_connections
        with tempfile.NamedTemporaryFile(dir=args.data, mode="w", delete=False) as out:
            json.dump(settings,out)
        os.replace(out.name,file)
        return
    if args.enable_remote or args.disable_remote:
        peer = Peer(args.data, args.port)
        if args.disable_remote:
            peer.remote.unlink(missing_ok=True)
        elif peer.studio_enabled():
            peer.remote.write_text(peer.owner.read_text())
        else:
            raise SystemExit("Enable studio access for the linked user first.")
        return
    if args.enable_studio or args.disable_studio:
        peer = Peer(args.data, args.port)
        if args.disable_studio:
            peer.remote.unlink(missing_ok=True)
            peer.editor.unlink(missing_ok=True)
            return
        if not peer.owner.exists():
            raise SystemExit("Link your Cometa account first.")
        with peer.lock:
            peer.editor.write_text(peer.owner.read_text())
        return
    with ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as server:
        server.peer = Peer(args.data, args.port)
        server.serve_forever()


if __name__ == "__main__":
    main()
