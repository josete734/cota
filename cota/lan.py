"""Optional, paired HTTPS access to one trusted private subnet."""
import hashlib
import html
import ipaddress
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
SESSION_TTL = 12 * 3600
PRIVATE = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def interface(value):
    addr = ipaddress.IPv4Interface(value)
    if not (any(addr.network.subnet_of(net) for net in PRIVATE)
            and addr.ip not in (addr.network.network_address, addr.network.broadcast_address)):
        raise ValueError("Usa una dirección privada de esta máquina con la máscara de su red.")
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


class LanServer(ThreadingHTTPServer):
    def __init__(self, address, port, handler, cert, key, name=None):
        if name and not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}\.local", name, re.I):
            raise ValueError("El nombre de red debe terminar en .local.")
        if key.stat().st_mode & 0o077:
            raise ValueError("La clave TLS debe ser privada (chmod 600).")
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
    body = f"""<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · Cota</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;min-height:100svh;display:grid;place-items:center;
background:#f2f6f7;color:#172635;font:16px/1.5 system-ui,sans-serif;padding:16px}}
main{{background:white;border:1px solid #dfe5eb;border-radius:20px;padding:clamp(20px,5vw,36px);
width:min(100%,490px);min-width:0;box-shadow:0 12px 40px #1726350b}}
header{{display:flex;align-items:center;gap:12px;font-weight:740;font-size:23px;letter-spacing:-.04em}}
header i{{width:32px;height:32px;border:6px solid #06736f;border-radius:11px;display:grid;place-items:center}}
i:after{{content:'';width:10px;height:10px;background:#ff7849;border-radius:50%}}
header span{{margin-left:auto;background:#e2f5f2;color:#086862;font-size:12px;letter-spacing:0;padding:5px 10px;border-radius:20px}}
h1{{font-size:26px;letter-spacing:-.04em;margin:28px 0 10px;line-height:1.2}}
p,details{{font-size:14px;color:#516370}}a{{color:#086862;overflow-wrap:anywhere}}
code{{display:block;font-size:13px;overflow-wrap:anywhere;margin:8px 0}}
form{{margin:16px 0}}button,input,output{{display:block;width:100%;border-radius:10px;padding:12px;
font:inherit;text-align:center}}input,output{{border:1px solid #b5c8cd;font:600 24px monospace;
letter-spacing:.16em;margin:6px 0 12px}}button{{background:#06736f;color:white;border:0;cursor:pointer;font-weight:600}}
.secondary{{color:#25384d;background:#edf2f6}}summary{{cursor:pointer}}output{{background:#e2f5f2;border:none;color:#086862}}
</style><main><header><i></i>Cota<span>Red local</span></header><h1>{title}</h1>{content}</main></html>""".encode()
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
        notice = f'<output>{code}</output><p>Un solo uso. Caduca en 5 minutos o tras 5 intentos.</p>'
    elif action == "/lan/revoke":
        lan.pairing.revoke()
        notice = "<p>Se han cerrado todas las sesiones de red y retirado el código.</p>"
    links = "<br>".join(f'<a href="https://{html.escape(host)}/">https://{html.escape(host)}</a>'
                        for host in lan.hosts)
    page(handler, "Conectar otro dispositivo", f"""
<p>Abre esta dirección en otro dispositivo de tu red.</p>{links}
<details><summary>Comprobar el certificado local</summary>
<p>Si tu navegador avisa, comprueba que la huella SHA-256 coincide con esta antes de introducir el código.</p>
<code>{lan.fingerprint}</code></details>
<p>Vincula solo equipos de confianza. Tendrán acceso a todos los proyectos y podrán usar el cómputo de este equipo y de Colab.</p>
{notice}<form method="post" action="/lan/issue"><button>Generar código</button></form>
<p>Sesiones activas en red · {lan.pairing.count()} · Duración de 12 horas</p>
<form method="post" action="/lan/revoke"><button class="secondary">Revocar todos los accesos</button></form>
<a href="/">Volver al estudio</a>""")


def login(handler, failed=False):
    message = "<p role='alert'>Código incorrecto, agotado o caducado. Genera otro en el equipo de origen.</p>" if failed else ""
    page(handler, "Vincular este dispositivo", f"""
<p>En el equipo que ejecuta Cota, abre <b>Configuración → Red local</b> y genera un código.</p>{message}
<form method="post" action="/lan/join"><label>Código de un solo uso
<input name="code" type="text" inputmode="numeric" pattern="[0-9]{{8}}" maxlength="8" autocomplete="one-time-code" autofocus required></label>
<button>Entrar en Cota</button></form>
<p>La sesión dura 12 horas. Trabajarás con los proyectos compartidos en el equipo de origen.</p>""",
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
        require(host in server.hosts, "Host inválido.")
        require(origin == f"https://{host}" or (not post and not origin), "Origen inválido.")
        pairing = server.pairing
        cookies = handler.headers.get("Cookie", "").split(";")
        token = next((v.strip().partition("=")[2] for v in cookies if v.strip().startswith(COOKIE+"=")), "")
        if post and path == "/lan/join":
            size = int(handler.headers.get("Content-Length", 0))
            require(0 < size <= 64 and handler.headers.get_content_type() == "application/x-www-form-urlencoded",
                    "Formulario no válido.")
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
                handler.send_json({"error":"Vuelve a vincular el dispositivo."},401)
            return False
        if path == "/lan" and not post:
            page(handler, "Dispositivo vinculado", """<p>Guardas los proyectos en el equipo de origen.</p>
<form method="post" action="/lan/leave"><button>Desconectar este dispositivo</button></form><a href="/">Volver al estudio</a>""")
            return False
        if post and path == "/lan/leave":
            pairing.revoke(token)
            redirect(handler, "")
            return False
    else:
        require(host in (f"127.0.0.1:{port}",f"localhost:{port}"), "Host inválido.")
        require(not origin or origin == f"http://{host}", "Origen inválido.")
        local_lan = getattr(server,"lan",None)
        if local_lan and ((not post and path == "/lan") or (post and path in ("/lan/issue", "/lan/revoke"))):
            require(not post or origin == f"http://{host}", "Origen inválido.")
            admin(handler, local_lan, path)
            return False
    if path == "/lan" or path.startswith("/lan/"):
        handler.send_json({"error":"Acceso no disponible."},403)
        return False
    return True
