"""Optional, paired HTTPS access to one trusted private subnet."""
import hashlib
import html
import ipaddress
import os
import re
import secrets
import socket
import ssl
import threading
import time
from http.server import ThreadingHTTPServer
from socketserver import TCPServer
from urllib.parse import parse_qs

from .store import require

COOKIE = "__Host-cota-lan"
MARK = ('<svg viewBox="0 0 36 36" width="28" height="28" fill="none" stroke="currentColor" stroke-width="3.5" '
        'aria-hidden="true"><path d="M13 4H4v9m19-9h9v9M4 23v9h9m10 0h9v-9"/><path d="M23 13a7 7 0 1 0 0 10"/></svg>')
SESSION_TTL = 12 * 3600
PRIVATE = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def interface(value):
    addr = ipaddress.IPv4Interface(value)
    if not (any(addr.network.subnet_of(net) for net in PRIVATE)
            and addr.ip not in (addr.network.network_address, addr.network.broadcast_address)):
        raise ValueError("Use a private address on this computer and its network prefix.")
    return addr


class Pairing:
    def __init__(self):
        self.lock = threading.Lock()
        self.sessions = {}
        self.code = None
        self.deadline = 0
        self.remaining = 0

    def issue(self):
        with self.lock:
            self.code = f"{secrets.randbelow(10**8):08d}"
            self.deadline = time.monotonic() + 300
            self.remaining = 5
            return self.code

    def redeem(self, value):
        with self.lock:
            if not self.code or not self.remaining or time.monotonic() >= self.deadline:
                return None
            self.remaining -= 1
            if not value.isascii() or not secrets.compare_digest(self.code, value):
                return None
            self.code = None
            token = secrets.token_urlsafe(32)
            self.sessions[token] = time.monotonic() + SESSION_TTL
            return token

    def valid(self, token):
        with self.lock:
            return self.sessions.get(token, 0) > time.monotonic()

    def count(self):
        with self.lock:
            now = time.monotonic()
            self.sessions = {key: expiry for key, expiry in self.sessions.items() if expiry > now}
            return len(self.sessions)

    def revoke(self, token=None):
        with self.lock:
            if token is None:
                self.sessions.clear()
                self.code = None
            else:
                self.sessions.pop(token, None)


class StudioServer(ThreadingHTTPServer):
    # A gallery can open more connections than the default five while loading thumbnails.
    request_queue_size = 64


class LanServer(StudioServer):
    def __init__(self, address, port, handler, cert, key, name=None):
        if name and not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}\.local", name, re.I):
            raise ValueError("The network name must end in .local.")
        if os.name != "nt" and key.stat().st_mode & 0o077:
            raise ValueError("Restrict the TLS key to its owner (chmod 600).")
        self.network = address.network
        self.context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.context.minimum_version = ssl.TLSVersion.TLSv1_2
        self.context.load_cert_chain(cert, key)
        public = ssl.PEM_cert_to_DER_cert(cert.read_text().split("-----END CERTIFICATE-----")[0] +
                                          "-----END CERTIFICATE-----")
        self.fingerprint = hashlib.sha256(public).digest().hex(":").upper()
        self.pairing = Pairing()
        super().__init__((str(address.ip), port), handler)
        self.hosts = [f"{address.ip}:{self.server_port}"]
        if name:
            self.hosts.append(f"{name.lower()}:{self.server_port}")

    def server_bind(self):
        # A residential router may never answer reverse DNS for the local address.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address

    def verify_request(self, request, client_address):
        return ipaddress.IPv4Address(client_address[0]) in self.network

    def finish_request(self, request, client_address):
        # TLS negotiation must not block other clients on the accept thread.
        request.settimeout(20)
        try:
            with self.context.wrap_socket(request, server_side=True) as secured:
                super().finish_request(secured, client_address)
                # The original socket has been detached, so TCPServer cannot half-close it.
                secured.shutdown(socket.SHUT_WR)
        except OSError:
            return


def page(handler, title, content, status=200):
    body = f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · Cota</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;min-height:100svh;display:grid;place-items:center;
background:#f3f4f7;color:#101013;font:16px/1.5 system-ui,sans-serif;padding:16px}}
main{{background:white;border:1px solid #dedee4;border-radius:16px;padding:clamp(20px,5vw,36px);
width:min(100%,490px);min-width:0}}
header{{display:flex;align-items:center;gap:10px;font-weight:650;font-size:20px}}svg{{color:#203ce1}}
header span{{margin-left:auto;background:#edf0ff;color:#142cbf;font-size:12px;font-weight:500;padding:4px 10px;border-radius:20px}}
h1{{font-size:26px;font-weight:600;letter-spacing:-.02em;margin:28px 0 10px;line-height:1.2}}
p,label,details{{font-size:14px;color:#626573}}a{{color:#142cbf;overflow-wrap:anywhere}}
code{{display:block;font-size:13px;overflow-wrap:anywhere;margin:8px 0}}
form{{margin:16px 0}}button,input,output{{display:block;width:100%;border-radius:8px;padding:12px;
font:inherit;text-align:center}}input,output{{border:1px solid #b9bdc9;color:#101013;font:600 24px ui-monospace,monospace;
letter-spacing:.16em;margin:6px 0 12px}}button{{background:#101013;color:white;border:1px solid #101013;cursor:pointer;font-weight:600}}
button:hover{{background:#203ce1;border-color:#203ce1}}.secondary{{color:#101013;background:white;border-color:#dedee4}}
.secondary:hover{{background:#ebedf1;border-color:#dedee4}}
:focus-visible{{outline:2px solid #203ce1;outline-offset:2px}}
summary{{cursor:pointer}}output{{background:#edf0ff;border-color:#edf0ff;color:#142cbf}}
</style><main><header>{MARK}Cota<span>Local network</span></header><h1>{title}</h1>{content}</main></html>""".encode()
    handler.reply(status, "text/html; charset=utf-8", len(body))
    handler.wfile.write(body)


def redirect(handler, token):
    age = SESSION_TTL if token else 0
    handler.send_response(303)
    handler.send_header("Location", "/")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Set-Cookie", f"{COOKIE}={token}; Max-Age={age}; Secure; HttpOnly; SameSite=Strict; Path=/")
    handler.end_headers()


def admin(handler, lan, action):
    notice = ""
    if action == "/lan/issue":
        code = lan.pairing.issue()
        notice = f'<output>{code}</output><p>Single use. Expires in 5 minutes or after 5 attempts.</p>'
    elif action == "/lan/revoke":
        lan.pairing.revoke()
        notice = "<p>All network sessions ended and the code was revoked.</p>"
    links = "<br>".join(f'<a href="https://{html.escape(host)}/">https://{html.escape(host)}</a>'
                        for host in lan.hosts)
    page(handler, "Pair another device", f"""
<p>Open this address on another device on your network.</p>{links}
<details><summary>Verify the local certificate</summary>
<p>If your browser warns you, compare its SHA-256 fingerprint with this one before entering the code.</p>
<code>{lan.fingerprint}</code></details>
<p>Pair trusted devices only. They can access all projects and use local resources, configured providers and Colab compute.</p>
{notice}<form method="post" action="/lan/issue"><button>Generate code</button></form>
<p>Active network sessions · {lan.pairing.count()} · 12-hour sessions</p>
<form method="post" action="/lan/revoke"><button class="secondary">Revoke all access</button></form>
<a href="/">Back to Cota</a>""")


def login(handler, failed=False):
    message = "<p role='alert'>Invalid or expired code. Generate a new one on the host computer.</p>" if failed else ""
    page(handler, "Pair this device", f"""
<p>On the computer running Cota, open <b>Settings → Local network</b> and generate a code.</p>{message}
<form method="post" action="/lan/join"><label>One-time code
<input name="code" type="text" inputmode="numeric" pattern="[0-9]{{8}}" maxlength="8" autocomplete="one-time-code" autofocus required></label>
<button>Open Cota</button></form>
<p>Sessions last 12 hours. Projects stay on the host computer.</p>""",
         403 if failed else 200)


def authorize(handler, path):
    """Return True only for authenticated application requests or ordinary loopback requests."""
    server = handler.server
    network = isinstance(server, LanServer)
    post = handler.command == "POST"
    host = handler.headers.get("Host", "").lower()
    origin = handler.headers.get("Origin", "").lower()
    port = server.server_port
    if network:
        require(host in server.hosts, "Invalid host.")
        require(origin == f"https://{host}" or (not post and not origin), "Invalid origin.")
        pairing = server.pairing
        cookies = handler.headers.get("Cookie", "").split(";")
        token = next((v.strip().partition("=")[2] for v in cookies if v.strip().startswith(COOKIE+"=")), "")
        if post and path == "/lan/join":
            size = int(handler.headers.get("Content-Length", 0))
            require(0 < size <= 64 and handler.headers.get_content_type() == "application/x-www-form-urlencoded",
                    "Invalid form.")
            form = parse_qs(handler.rfile.read(size).decode("ascii"))
            session = pairing.redeem(form.get("code", [""])[0])
            if session:
                redirect(handler, session)
            else:
                login(handler, True)
            return False
        if not pairing.valid(token):
            if not post and path in ("/", "/lan"):
                login(handler)
            else:
                handler.send_json({"error":"Pair the device again."},401)
            return False
        if path == "/lan" and not post:
            page(handler, "Device paired", """<p>Projects stay on the host computer.</p>
<form method="post" action="/lan/leave"><button>Disconnect this device</button></form><a href="/">Back to Cota</a>""")
            return False
        if post and path == "/lan/leave":
            pairing.revoke(token)
            redirect(handler, "")
            return False
    else:
        require(host in (f"127.0.0.1:{port}",f"localhost:{port}"), "Invalid host.")
        require(not origin or origin == f"http://{host}", "Invalid origin.")
        local_lan = getattr(server,"lan",None)
        if local_lan and ((not post and path == "/lan") or (post and path in ("/lan/issue", "/lan/revoke"))):
            require(not post or origin == f"http://{host}", "Invalid origin.")
            admin(handler, local_lan, path)
            return False
    if path == "/lan" or path.startswith("/lan/"):
        handler.send_json({"error":"Access unavailable."},403)
        return False
    return True
