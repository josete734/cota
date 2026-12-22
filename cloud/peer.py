"""Bridge between Cota and the browsers linked over Cota Web or Tailscale. Python 3.12+, no packages."""

import argparse
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import threading
import time
from contextlib import suppress
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

VERSION = "1.1.0"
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
    "colab-account connections project sample review stop configure library library-import labels predict train studio upload import-zip import-video import-raster restore".split()
)
UPLOADS = {"restore": 4096, "import-zip": 4096, "import-video": 4096, "import-raster": 160, "upload": 32}
CLOSED = "Cota is not running on the computer. Open it there and try again."
REFUSED = {
    401: "Your session expired. Reload Cota and sign in again.",
    403: "This computer is linked to another Cometa account. Sign in with that one.",
    409: "This computer is not linked to a Cometa account. Link it from Connection settings.",
    503: "The computer could not check your sign-in with Cota Web. Try again in a moment.",
}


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
            "User-Agent": f"Cota-Peer/{VERSION} (+https://github.com/josete734/cota)",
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
        self.port = port
        self.base = f"http://127.0.0.1:{port}/api/"
        self.lock = threading.Lock()
        self.tickets = {}
        self.owner = folder / "linked-account"
        self.editor = folder / "studio-account"
        self.remote = folder / "remote-account"
        self.manager = folder / "connections-account"
        self.revoked = folder / "revoked-at"

    def granted(self, permission):
        """Every permission names the account it was given to, so a new link never inherits one."""
        return (
            permission.is_file()
            and self.owner.is_file()
            and hmac.compare_digest(permission.read_text(), self.owner.read_text())
        )

    def studio_enabled(self):
        return self.granted(self.editor)

    def remote_enabled(self):
        return self.studio_enabled() and self.granted(self.remote)

    def connections_enabled(self):
        return self.studio_enabled() and self.granted(self.manager)

    def revoke(self, *permissions):
        for permission in permissions:
            permission.unlink(missing_ok=True)
        # Connected apps keep their approval for 90 days. Turning access on again must not revive it.
        self.revoked.write_text(str(int(time.time() * 1000)))

    def refusal(self, status, action):
        """Say what the person has to do, because the page or the app shows this text as is."""
        if status == 403 and action == "studio" and not self.studio_enabled():
            return "Studio access is off on the computer. Turn it on there with cloud/peer.py --enable-studio."
        if status == 403 and action in ("remote", "mcp") and not self.remote_enabled():
            return "Cota Web access is off on the computer. Turn it on there with cloud/peer.py --enable-remote."
        if status == 401 and action == "mcp" and self.revoked.exists():
            return "This connection was revoked on the computer. Remove Cota from the app and add it again."
        return REFUSED[status]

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
            except HTTPError as exc:
                return 401 if exc.code in (401, 403) else 503
            except OSError:
                return 503
            except ValueError:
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
            expected_scope = {"studio": "studio", "remote": "remote", "mcp": "remote"}.get(action, "overview")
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
            if action in ("remote", "mcp") and not self.remote_enabled():
                return 403
            if (
                action == "mcp"
                and self.revoked.exists()
                and (data.get("approved") or 0) <= int(self.revoked.read_text())
            ):
                return 401
            if action == "unlink":
                self.revoke(self.manager, self.remote, self.editor)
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

    def finish(self):
        super().finish()
        # Closing with unread bytes resets the connection before the client reads the error.
        with suppress(OSError):
            self.connection.shutdown(socket.SHUT_WR)
            self.connection.settimeout(1)
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline and self.connection.recv(1 << 20):
                pass

    def respond(self, status, payload=None):
        if payload is None and status >= 400:
            payload = {"error": "The computer rejected this request."}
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
        status = peer.access(self.headers.get("X-Cota-Ticket", ""), "mcp")
        if status != 200:
            return self.respond(status, {"error": peer.refusal(status, "mcp")})
        try:
            raw = b"".join(self.body(size)).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            return self.respond(400, {"error": "Invalid MCP request."})
        try:
            result = peer.mcp(raw)
        except subprocess.TimeoutExpired:
            return self.respond(
                504, {"error": "Cota did not answer in time and may still be working. Check the project before retrying."}
            )
        except (OSError, ValueError, KeyError, json.JSONDecodeError):
            return self.respond(503, {"error": CLOSED})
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
        if size > UPLOADS.get(operation, 32) * 1024**2:
            return self.respond(413, {"error": "File exceeds the Cota upload limit."})
        action = "remote" if remote else "studio"
        status = peer.access(self.headers.get("X-Cota-Ticket", ""), action)
        if status != 200:
            return self.respond(status, {"error": peer.refusal(status, action)})
        if operation in ("connections", "colab-account"):
            if url.query or size > (4096 if operation == "colab-account" else 512_000):
                return self.respond(400)
            if not peer.connections_enabled():
                # Not an access failure of this session, so clients can show the message.
                return self.respond(
                    400,
                    {
                        "error": "Account management is off for Cota Web. Turn it on at the computer with "
                        "cloud/peer.py --enable-connections."
                    },
                )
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
                    "application/octet-stream" if operation in UPLOADS else "application/json",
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
        except ConnectionRefusedError:
            self.respond(503, {"error": CLOSED})
        except (OSError, HTTPException, ValueError):
            if not started:
                self.respond(
                    503,
                    {"error": "Cota did not finish answering on the computer. Check Activity before you try again."},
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
            return self.respond(403, {"error": "This device must use the Tailscale user that owns the computer."})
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
                return self.respond(status, {"error": peer.refusal(status, action)})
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
            return self.respond(503, {"error": CLOSED})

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
    actions.add_argument(
        "--disable-studio",
        action="store_true",
        help="Make this computer read-only again and revoke every connected app.",
    )
    actions.add_argument(
        "--enable-remote",
        action="store_true",
        help="Allow Cota Web access through the private Worker binding.",
    )
    actions.add_argument(
        "--disable-remote", action="store_true", help="Turn Cota Web access off and revoke every connected app."
    )
    actions.add_argument(
        "--enable-connections",
        action="store_true",
        help="Allow the linked editor to manage AI and Colab accounts.",
    )
    actions.add_argument(
        "--disable-connections", action="store_true", help="Manage AI and Colab accounts only on this computer."
    )
    parser.add_argument("--tailscale", default="tailscale")
    parser.add_argument("--port", type=int, default=4918, help="Local Cota HTTP port")
    args = parser.parse_args()
    os.umask(0o077)
    if args.init:
        return setup(args.data, args.tailscale)
    if args.enable_connections or args.disable_connections:
        peer = Peer(args.data, args.port)
        if args.disable_connections:
            peer.manager.unlink(missing_ok=True)
        elif peer.studio_enabled():
            peer.manager.write_text(peer.owner.read_text())
        else:
            raise SystemExit("Link your Cometa account and enable studio access first.")
        return
    if args.enable_remote or args.disable_remote:
        peer = Peer(args.data, args.port)
        if args.disable_remote:
            peer.revoke(peer.remote)
        elif peer.studio_enabled():
            peer.remote.write_text(peer.owner.read_text())
        else:
            raise SystemExit("Enable studio access for the linked user first.")
        return
    if args.enable_studio or args.disable_studio:
        peer = Peer(args.data, args.port)
        if args.disable_studio:
            return peer.revoke(peer.manager, peer.remote, peer.editor)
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
