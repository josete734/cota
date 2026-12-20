import argparse
import json
import mimetypes
import os
import shutil
import signal
import tempfile
import threading
import time
import webbrowser
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.util import find_spec
from pathlib import Path
from urllib.parse import parse_qs, urlsplit, unquote

from .dataset import archive, backup, restore
from . import colab, lan, library, insights, sample
from .formats import import_zip
from .jobs import Queue
from .store import Invalid, Workspace, require

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT/"out"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, code, mime, size, download=None):
        self.send_response(code)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(size))
        private = self.path.startswith(("/api","/lan")) or isinstance(self.server,lan.LanServer)
        self.send_header("Cache-Control","no-store" if private else "no-cache")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("X-Frame-Options","DENY")
        self.send_header("Cross-Origin-Resource-Policy","same-origin")
        # Native pairing forms need the browser to retain Origin on same-site POSTs.
        self.send_header("Referrer-Policy","same-origin" if self.path.startswith("/lan") or
                         isinstance(self.server,lan.LanServer) else "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; "
                         "style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'")
        if download:
            self.send_header("Content-Disposition", f'attachment; filename="{download}"')
        self.end_headers()

    def send_json(self, data, code=200):
        raw = json.dumps(data, allow_nan=False).encode()
        self.reply(code, "application/json", len(raw))
        self.wfile.write(raw)

    def file(self, path, download=None):
        require(path.is_file(), "Archivo no encontrado.")
        mime = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        with path.open("rb") as file:
            self.reply(200,mime,os.fstat(file.fileno()).st_size,download)
            shutil.copyfileobj(file,self.wfile)

    def dispatch(self):
        try:
            url = urlsplit(self.path)
            if not lan.authorize(self, url.path):
                return
            self.ws, self.queue = self.server.workspace, self.server.queue
            self.query = {k:v[0] for k,v in parse_qs(url.query).items()}
            if self.command == "POST":
                require(self.headers.get("X-Cota")=="1", "Falta la cabecera de la aplicación.")
                result = self.post(url.path)
                self.send_json(result or {"ok":True})
            else:
                self.get(url.path)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Invalid as exc:
            self.send_json({"error":str(exc)},400)
        except (ValueError, KeyError, TypeError, AttributeError, OverflowError):
            self.send_json({"error":"Parámetros no válidos."},400)
        except Exception as exc:
            self.send_json({"error":f"Error local ({type(exc).__name__})."},500)

    do_GET = do_POST = dispatch

    def get(self, path):
        q = self.query
        if path == "/api/session":
            remote = isinstance(self.server, lan.LanServer)
            self.send_json(dict(cloud=False, authenticated=True, account="local",
                                name="Equipo de la red" if remote else "Equipo local",
                                lan=remote or bool(getattr(self.server, "lan", None)),
                                colabCli=bool(colab.executable())))
        elif path == "/api/projects":
            self.send_json(self.ws.projects())
        elif path == "/api/list":
            self.send_json(self.ws.listing(int(q["project"])))
        elif path == "/api/summary":
            self.send_json(insights.summary(self.ws,int(q["project"])))
        elif path == "/api/run":
            self.send_json(insights.read_run(self.ws,int(q["project"]),int(q["job"])))
        elif path == "/api/curve":
            number=int(q["job"])
            self.file(self.ws.root/"runs"/str(number)/"fit/results.csv", f"metrics-{number}.csv")
        elif path == "/api/library-thumb":
            blob=library.preview(q["provider"],int(q["id"]),int(time.time()//600))
            self.reply(200,"image/jpeg",len(blob))
            self.wfile.write(blob)
        elif path == "/api/detail":
            self.send_json(self.ws.detail(int(q["id"])))
        elif path == "/api/image":
            photo = self.ws.image(int(q["id"]))
            self.file(self.ws.path(photo["digest"], q.get("thumb")=="1"))
        elif path == "/api/backup":
            pid = int(q["project"])
            self.ws.snapshot(pid, include_pending=True)
            with tempfile.TemporaryDirectory(dir=self.ws.root) as tmp:
                target = Path(tmp)/"project.zip"
                backup(self.ws, pid, target)
                self.file(target, f"cota-proyecto-{pid}.zip")
        elif path == "/api/export":
            pid = int(q["project"])
            snapshot = self.ws.snapshot(pid)
            with tempfile.TemporaryDirectory(dir=self.ws.root) as tmp:
                target = Path(tmp)/"dataset.zip"
                archive(snapshot, Path(tmp)/"dataset", self.ws, target,q.get("format","all"))
                self.file(target, f"cota-{pid}.zip")
        elif path == "/api/model":
            job=int(q["job"])
            with tempfile.TemporaryDirectory(dir=self.ws.root) as tmp:
                target=Path(tmp)/"model.zip"
                insights.model_package(self.ws,job,target)
                self.file(target, f"cota-model-{job}.zip")
        elif path == "/api/weights":
            number = int(q["job"])
            self.file(self.ws.root/"runs"/str(number)/"fit/weights/best.pt", f"cota-{number}.pt")
        else:
            target = (WEB/(unquote(path).lstrip("/") or "index.html")).resolve()
            if target.is_relative_to(WEB) and target.is_file():
                self.file(target)
            else:
                self.send_json({"error":"No encontrado."},404)

    def post(self, path):
        length = int(self.headers["Content-Length"])
        if path == "/api/restore":
            require(0<length<=160*1024**2, "La copia supera el máximo de 160 MB.")
            return restore(self.ws, self.rfile.read(length))
        if path == "/api/import-zip":
            require(0<length<=160*1024**2, "ZIP demasiado grande. Máximo de 160 MB.")
            return import_zip(self.ws,int(self.query["project"]), self.rfile.read(length),self.query["format"])
        upload = path == "/api/upload"
        require(0 < length <= (32*1024*1024 if upload else 2_000_000), "Tamaño no admitido (máx. 32 MB por imagen).")
        data = self.rfile.read(length)
        if upload:
            q = self.query
            return self.ws.add_image(int(q["project"]), q["name"], data, q.get("batch",""))
        payload = json.loads(data)
        if path == "/api/project":
            return {"id":self.ws.create(payload["name"],payload["labels"])}
        if path == "/api/sample":
            return {"id":sample.generate(self.ws)}
        if path == "/api/demo":
            assets = Path(find_spec("ultralytics").origin).parent/"assets"
            pid = self.ws.create("Recorrido urbano", ["Persona=person","Autobús=bus","Corbata=tie"])
            for name in ("bus.jpg","zidane.jpg"):
                self.ws.add_image(pid,name,(assets/name).read_bytes())
            self.queue.predict(pid, [dict(kind="yolo",model="yolo26n.pt")], "all")
            return {"id":pid}
        if path == "/api/review":
            return self.ws.review(payload["id"],payload["version"],payload["boxes"],
                                  payload["reviewed"],payload["split"])
        if path == "/api/stop":
            return self.queue.stop(payload["job"])
        pid = int(payload["project"])
        if path == "/api/configure":
            return self.ws.configure(pid, payload["changes"])
        if path == "/api/library":
            self.ws.project(pid)
            return library.search(payload["provider"],payload["term"],payload["page"])
        if path == "/api/library-import":
            require(payload.get("confirmed") is True,"Revisa la fuente y confirma los derechos antes de importar.")
            return library.import_photo(self.ws,pid,payload["provider"],payload["id"],payload["revision"])
        if path == "/api/labels":
            return self.ws.extend(pid,payload["labels"])
        if path == "/api/predict":
            return {"jobs": self.queue.predict(pid,payload["configs"],payload["scope"],payload.get("id"))}
        if path == "/api/train":
            return {"job":self.queue.train(pid, payload["model"], payload["epochs"], payload["size"],
                                           payload["device"], payload.get("options"), consent=payload.get("consent"))}
        raise Invalid("Operación desconocida.")


def serve(root, port, open_browser=False, *, address=None, cert=None, key=None, name=None):
    # Bind before opening the database so a second start cannot interrupt active jobs.
    with ExitStack() as stack:
        server = stack.enter_context(ThreadingHTTPServer(("127.0.0.1",port),Handler))
        server.lan = None
        if address:
            server.lan = stack.enter_context(lan.LanServer(address,server.server_port,Handler,cert,key,name))
        server.workspace = Workspace(root)
        os.environ.update(YOLO_CONFIG_DIR=str(server.workspace.root/"settings"), YOLO_AUTOINSTALL="false",
                          YOLO_OFFLINE="true", YOLO_VERBOSE="false", YOLO_TELEMETRY="false")
        server.queue = Queue(server.workspace)
        stack.callback(server.queue.close)
        if server.lan:
            server.lan.workspace, server.lan.queue = server.workspace, server.queue
            thread = threading.Thread(target=server.lan.serve_forever,name="cota-https")
            thread.start()
            stack.callback(thread.join)
            stack.callback(server.lan.shutdown)
        url = f"http://127.0.0.1:{server.server_port}"
        print(f"Cota · {url}", flush=True)
        if open_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data",type=Path,default=ROOT/"data")
    parser.add_argument("--port",type=int,default=4918)
    parser.add_argument("--open", action="store_true", help="Open the studio in the default browser")
    parser.add_argument("--lan", type=lan.interface, metavar="IP/PREFIX", help="Private interface and subnet")
    parser.add_argument("--lan-name", help="Optional .local hostname")
    parser.add_argument("--cert", type=Path, help="TLS certificate in PEM format")
    parser.add_argument("--key", type=Path, help="Private key of the TLS certificate")
    args = parser.parse_args()
    if any((args.lan,args.lan_name,args.cert,args.key)) and not all((args.lan,args.cert,args.key)):
        parser.error("Para el acceso de red se necesitan --lan, --cert y --key.")
    if not (WEB/"index.html").exists():
        parser.error("Compila la interfaz con pnpm build.")
    os.umask(0o077)
    signal.signal(signal.SIGTERM,signal.default_int_handler)
    serve(args.data,args.port,args.open,address=args.lan,cert=args.cert,key=args.key,name=args.lan_name)
