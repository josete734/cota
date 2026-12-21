"""Private, read-only Cota bridge for Tailscale Serve. Python 3.12+, no packages."""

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
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

WEB = "https://entrena.cometapp.org"
PORT = 4919
HOST = re.compile(r"[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.ts\.net")
POINT = "epoch precision recall map50 map loss valLoss"
CONFIG = "model version device batch seed patience mosaic flip boxes images size epochs"
SCORES = "precision recall map50 map"
PAGE = 12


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
            "User-Agent": "Cota-Peer/0.9.2 (+https://github.com/josete734/cota)",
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


class Peer:
    def __init__(self, folder, port):
        self.home = folder
        self.settings = json.loads((folder / "host.json").read_text())
        self.base = f"http://127.0.0.1:{port}/api/"
        self.lock = threading.Lock()
        self.tickets = {}
        self.owner = folder / "linked-account"

    def local(self, path):
        return json.loads(read(self.base + path))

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
            if not self.owner.exists():
                if action != "link":
                    return 409
                with self.owner.open("x") as f:
                    f.write(account)
            if not hmac.compare_digest(self.owner.read_text(), account):
                return 403
            if action == "unlink":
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
            projects=projects, project=None, jobs=[], job=None, run=None, updated=int(time.time() * 1000)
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
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        if self.headers.get("Origin") == WEB:
            self.send_header("Access-Control-Allow-Origin", WEB)
            self.send_header("Access-Control-Allow-Headers", "X-Cota-Ticket")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "300")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def serve(self):
        peer = self.server.peer
        if not peer.trusted(self.headers):
            return self.respond(403)
        if self.command == "OPTIONS":
            return self.respond(204)
        url = urlsplit(self.path)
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
    parser.add_argument("--init", action="store_true")
    parser.add_argument("--tailscale", default="tailscale")
    parser.add_argument("--port", type=int, default=4918, help="Local Cota HTTP port")
    args = parser.parse_args()
    os.umask(0o077)
    if args.init:
        return setup(args.data, args.tailscale)
    with ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as server:
        server.peer = Peer(args.data, args.port)
        server.serve_forever()


if __name__ == "__main__":
    main()
