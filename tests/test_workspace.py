import io
import json
import tempfile
import threading
import time
import unittest
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from PIL import Image

from cota.__main__ import Handler
from cota.dataset import archive, validate_training
from cota.jobs import Queue
from cota.providers import normalize, parse_predictions, remote, request_spec
from cota.store import Invalid, Workspace, catalog, valid_box


BOX = dict(label="Persona", x=.1, y=.2, w=.4, h=.5)
LABELS = ["Persona=person","Coche=car"]


def png(color="red", orient=1):
    stream = io.BytesIO()
    exif = Image.Exif()
    exif[274] = orient
    Image.new("RGB",(80,40),color).save(stream,"PNG",exif=exif)
    return stream.getvalue()


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.w = Workspace(Path(tmp.name))
        self.pid = self.w.create("Example",LABELS)

    def add(self, color="red", batch=""):
        return self.w.add_image(self.pid,"test.png",png(color),batch)["id"]

    def wait(self, queue):
        deadline = time.monotonic()+8
        while queue.events and time.monotonic()<deadline:
            time.sleep(.02)
        self.assertFalse(queue.events)
        return self.w.listing(self.pid)["jobs"]

    def test_import_orientation_metadata_and_duplicates(self):
        row = self.w.add_image(self.pid,"photo.png",png(orient=6))
        self.assertTrue(self.w.add_image(self.pid,"copy.png",png(orient=6))["duplicate"])
        self.assertEqual(len(self.w.listing(self.pid)["images"]),1)
        item = self.w.image(row["id"])
        with Image.open(self.w.path(item["digest"])) as photo:
            self.assertEqual(photo.size,(40,80))
            self.assertFalse(photo.getexif())
        with self.assertRaises(Invalid):
            self.w.add_image(self.pid,"fake.png",b"not an image")

    def test_file_names_keep_what_prints(self):
        names = {"Screenshot 9.41.12\u202fAM.png": "Screenshot 9.41.12 AM.png", "🦉 owl.png": "🦉 owl.png",
                 "\u202e\n": "image", "x"*300: "x"*250}
        for n,(given,kept) in enumerate(names.items()):
            row = self.w.add_image(self.pid,given,png((n*60,0,0)))
            self.assertEqual(self.w.image(row["id"])["name"],kept)

    def test_listing_separates_models_from_suggested_boxes(self):
        iid = self.add()
        with self.w.db() as db:
            for job,boxes in ((1,[BOX,BOX]),(2,[])):
                db.execute("INSERT INTO jobs(id,project,kind,source,total) VALUES(?,?,'predict','x',1)",(job,self.pid))
                db.execute("INSERT INTO predictions VALUES(?,?,?,'')",(job,iid,json.dumps(boxes)))
        image, = self.w.listing(self.pid)["images"]
        self.assertEqual((image["predictions"],image["suggestions"]),(2,2))

    def test_aliases_and_stable_training_ids(self):
        with self.assertRaises(Invalid):
            catalog(["Persona=person","Person"])
        with self.assertRaises(Invalid):
            self.w.extend(self.pid,list(reversed(LABELS)))
        self.w.extend(self.pid,LABELS+["Perro=dog"])
        self.assertEqual(len(self.w.project(self.pid)["labels"]),3)

    def test_geometry_and_review_version(self):
        for bad in [{"w":0},{"x":-.1},{"w":.99},{"y":float("nan")},{"y":True},{"label":"Unknown"}]:
            with self.assertRaises(Invalid):
                valid_box({**BOX,**bad},["Persona"])
        iid = self.add()
        self.w.review(iid,0,[BOX],True,"train")
        with self.assertRaises(Invalid):
            self.w.review(iid,0,[],False,"test")
        with self.assertRaises(Invalid):
            self.w.review(iid,1,[dict(BOX,ref="2.1")],True,"val")
        self.assertEqual(self.w.image(iid)["boxes"],[BOX])

    def test_order_and_groups(self):
        a,b = self.add("red","flight"),self.add("blue","flight")
        c = self.add("yellow")
        self.assertEqual(self.w.image(c)["split"],"val")
        self.w.review(a,0,[BOX],True,"test")
        self.assertEqual(self.w.image(b)["split"],"test")
        self.assertEqual(self.w.image(self.add("black","flight"))["split"],"test")
        with self.assertRaises(Invalid):
            self.w.review(b,0,[],True,"train")

    def test_only_approved_export_and_frozen_manifest(self):
        a,b,c = self.add(),self.add("blue"),self.add("yellow")
        self.w.review(a,0,[BOX],True,"train")
        self.w.review(b,0,[],True,"val")
        self.w.review(c,0,[BOX],False,"test")
        snapshot = self.w.snapshot(self.pid)
        with self.assertRaises(Invalid):
            validate_training(snapshot)
        self.w.review(b,1,[BOX],True,"val")
        validate_training(self.w.snapshot(self.pid))
        archive(snapshot,self.w.root/"bundle",self.w,self.w.root/"data.zip")
        with zipfile.ZipFile(self.w.root/"data.zip") as z:
            self.assertEqual(z.read(f"labels/val/{b}.txt"),b"")
            self.assertNotIn(f"images/test/{c}.jpg",z.namelist())
            coords = z.read(f"labels/train/{a}.txt").split()
            self.assertEqual(list(map(float,coords)),[0,.3,.45,.4,.5])
            annotation = json.loads(z.read("instances_train.json"))["annotations"][0]
            self.assertEqual(annotation["bbox"],[8,8,32,20])
            self.assertEqual(annotation["category_id"],1)
            self.assertNotIn(b"path:",z.read("data.yaml"))

    def test_endpoints_and_non_yolo_models(self):
        for url in ["http://example.org/run","file:///tmp/x","https://user:pass@localhost/p",
                    "https://example.com/run?key=test"]:
            with self.assertRaises(Invalid):
                normalize(dict(kind="compatible",url=url,model="x"),[])
        with self.assertRaises(Invalid):
            normalize(dict(kind="yolo",model="../file.pt"),self.w.models())
        cfg = normalize(dict(kind="compatible",url="http://127.0.0.1:11434/v1/chat/completions",
                             model="local"),[])
        self.assertNotIn("Authorization",request_spec(cfg,b"data",LABELS).headers)

    def test_multimodal_contracts(self):
        text = json.dumps([dict(label="person",box_2d=[200,100,700,500])])
        for kind,body,header in [
            ("openai",{"choices":[{"message":{"content":text}}]},"Authorization"),
            ("gemini",{"candidates":[{"content":{"parts":[{"text":text}]}}]},"X-goog-api-key"),
            ("anthropic",{"content":[{"type":"text","text":text}]},"X-api-key")]:
            cfg = normalize(dict(kind=kind,model="vision",key="test-only"),[])
            req = request_spec(cfg,b"jpeg",LABELS)
            self.assertIn(header,req.headers)
            self.assertNotIn(b"test-only",req.data)
            self.assertNotIn("test-only",req.full_url)
            self.assertEqual(parse_predictions(kind,body,LABELS),[BOX])
        with self.assertRaises(Invalid):
            parse_predictions("detector",dict(boxes=[dict(BOX,w=5)]),LABELS)

    def test_vision_gateways(self):
        image = self.add()
        with self.w.db() as db:
            path = self.w.path(db.execute("SELECT digest FROM images WHERE id=?", (image,)).fetchone()[0])
        for kind, host, model in [("nan", "api.nan.builders", "qwen3.8-flash"),
                                  ("qdivzero", "api.qdiv0.com", "unlimited:qwen/qwen-3.8-27b")]:
            cfg = normalize(dict(kind=kind, model=model, key="sk-example", url="https://invalid.test"), [])
            req = request_spec(cfg, b"jpeg", LABELS)
            self.assertEqual(req.full_url, f"https://{host}/v1/chat/completions")
            self.assertEqual(req.headers["Authorization"], "Bearer sk-example")
            self.assertTrue(req.headers["User-agent"].startswith("CotaStudio/"))
            self.assertNotIn(b"sk-example", req.data)
            payload = json.loads(req.data)
            self.assertEqual(payload["model"], model)
            self.assertEqual(payload["messages"][0]["content"][1]["image_url"]["url"], "data:image/jpeg;base64,anBlZw==")
            with patch("cota.providers.build_opener") as opener:
                choice = dict(message=dict(content='[{"label":"person","box_2d":[200,100,700,500]}]'))
                def answer(**fields):
                    opener.return_value.open.return_value = io.BytesIO(json.dumps(dict(choices=[choice], **fields)).encode())
                    return remote(cfg, path, LABELS)
                self.assertEqual(answer(model=model), [BOX])
                if kind == "nan":
                    with self.assertRaisesRegex(Invalid, "different model"):
                        answer(model="fallback")
                choice["finish_reason"] = "length"
                with self.assertRaisesRegex(Invalid, "truncated"):
                    answer()
            for bad in ["", "x\r\nX-Fake: test"]:
                with self.assertRaises(Invalid):
                    normalize(dict(kind=kind,model=model,key=bad),[])
        for model, key in [("glm5.3","sk-example"),("qwen3.8-flash","nan_pat_example")]:
            with self.assertRaises(Invalid):
                normalize(dict(kind="nan",model=model,key=key),[])

    def test_parallel_http_models_and_isolated_review(self):
        iid = self.add()
        gate = threading.Barrier(2,timeout=4)
        class Provider(BaseHTTPRequestHandler):
            def log_message(self,*args):
                pass
            def do_POST(self):
                data=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                gate.wait()
                result = {"boxes":[BOX]} if data["model"]=="local" else {
                    "choices":[{"message":{"content":json.dumps([dict(label="Persona",box_2d=[200,100,700,500])])}}]}
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps(result).encode())
        server=ThreadingHTTPServer(("127.0.0.1",0), Provider)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.shutdown)
        queue = Queue(self.w)
        self.addCleanup(queue.close)
        url = f"http://127.0.0.1:{server.server_port}/detect"
        configs=[dict(kind=k,model=m,url=url,key="mock-value-only") for k,m in
                 [("detector","local"),("compatible","other")]]
        ids = queue.predict(self.pid,configs,"current",iid)
        self.assertEqual([j["status"] for j in self.wait(queue)],["done","done"])
        self.assertFalse(self.w.image(iid)["reviewed"])
        self.assertEqual(len(self.w.detail(iid)["predictions"]),2)
        self.w.review(iid,0,[dict(BOX,ref=f"{ids[0]}.0")],True,"train")
        self.assertNotIn("mock-value-only",json.dumps(self.w.snapshot(self.pid)))
        with self.w.db() as db:
            self.assertNotIn("mock-value-only","".join(db.iterdump()))
        with self.assertRaises(Invalid):
            queue.predict(self.pid,configs,"pending")

    def test_cancel_and_restart(self):
        iid = self.add()
        queue = Queue(self.w)
        self.addCleanup(queue.close)
        entered,release = threading.Event(),threading.Event()
        def slow(_):
            entered.set()
            release.wait(3)
            return [BOX]
        with patch("cota.jobs.predictor",return_value=slow):
            job, = queue.predict(self.pid,[dict(kind="compatible",url="http://localhost",model="slow")],"all")
            self.assertTrue(entered.wait(2))
            queue.stop(job)
            release.set()
            self.assertEqual(self.wait(queue)[0]["status"],"stopped")
        self.assertEqual(self.w.detail(iid)["predictions"],[])
        queue.update(job,status="running")
        reopened=Workspace(self.w.root)
        self.assertEqual(reopened.listing(self.pid)["jobs"][0]["status"],"stopped")
        with self.w.db() as db:
            db.execute("UPDATE jobs SET kind='train',message='cota-1.pt · mAP50(B) 0.5 · mAP50-95(B) 0.2'")
        self.assertEqual(Workspace(self.w.root).listing(self.pid)["jobs"][0]["message"],
                         "cota-1.pt · mAP50 0.5 · mAP50–95 0.2")

    def test_cancel_a_job_that_is_still_waiting(self):
        queue = Queue(self.w)
        self.addCleanup(queue.close)
        release = threading.Event()
        self.addCleanup(release.set)
        def slow(*_):
            release.wait(5)
            return "done",""
        first,second = (queue.submit(self.pid,"train","x",1,slow) for _ in range(2))
        queue.stop(second)
        status = lambda: {j["id"]: j["status"] for j in self.w.listing(self.pid)["jobs"]}
        self.assertEqual(status()[second],"stopped")
        self.assertNotIn(second,queue.events)
        release.set()
        self.wait(queue)
        self.assertEqual(status(),{first:"done",second:"stopped"})

    def test_local_http_origin_and_upload(self):
        server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
        server.workspace=self.w
        server.queue=Queue(self.w)
        self.addCleanup(server.queue.close)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.shutdown)
        base=f"http://127.0.0.1:{server.server_port}/api/"
        with urlopen(base+"agent-setup") as response:
            setup=json.load(response)
            self.assertEqual(len(setup["tools"]),66)
            self.assertEqual(sum(r["scope"]=="read" for r in setup["tools"]),32)
            self.assertEqual(setup["host"]["url"]+"/api/",base)
            self.assertNotIn("accounts",setup)
        for headers in [{},{"Origin":"https://example.com","X-Cota":"1"},{"Host":"evil.test","X-Cota":"1"}]:
            with self.assertRaises(HTTPError) as error:
                urlopen(Request(base+"project",data=b"{}",headers=headers))
            self.assertEqual(error.exception.code,400)
        with urlopen(Request(base+f"upload?project={self.pid}&name=file.png",data=png(),
                             headers={"X-Cota":"1"})) as response:
            self.assertFalse(json.load(response)["duplicate"])
        self.assertEqual(len(self.w.listing(self.pid)["images"]),1)
        # A body the server never reads must not hide the reason behind a connection reset.
        with self.assertRaises(HTTPError) as error:
            urlopen(Request(base+f"upload?project={self.pid}&name=big.png",data=bytes(32*1024**2+1),
                            headers={"X-Cota":"1"}))
        self.assertIn("32 MiB",error.exception.read().decode())
        # Outlines make one image larger than a form. The editor sends all of its boxes.
        outline=[[(i%23)/23,(i%19)/19] for i in range(512)]
        boxes=[dict(label="Persona",x=.1,y=.1,w=.5,h=.5,polygon=outline)]*150
        body=json.dumps(dict(id=1,version=0,boxes=boxes,reviewed=True,split="train")).encode()
        self.assertGreater(len(body),2_000_000)
        with urlopen(Request(base+"review",data=body,headers={"X-Cota":"1"})) as response:
            self.assertEqual(json.load(response),{"ok":True})
        with self.assertRaises(HTTPError) as error:
            urlopen(Request(base+"review",data=b"{}",headers={"X-Cota":"1","Content-Length":str(33*1024**2)}))
        self.assertNotIn("image",error.exception.read().decode())
        with urlopen(base+f"backup?project={self.pid}") as response:
            copy=response.read()
        with urlopen(Request(base+"restore",data=copy,headers={"X-Cota":"1"})) as response:
            self.assertEqual(json.load(response)["added"],1)
        self.assertFalse(list(self.w.root.glob("tmp*")))

    def test_quit_waits_for_jobs_unless_forced(self):
        server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
        server.workspace=self.w
        server.queue=Queue(self.w)
        self.addCleanup(server.queue.close)
        self.addCleanup(server.server_close)
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        def leave(**body):
            return urlopen(Request(f"http://127.0.0.1:{server.server_port}/api/quit",data=json.dumps(body).encode(),
                                   headers={"X-Cota":"1"}))
        server.queue.events[1]=threading.Event()
        with self.assertRaises(HTTPError) as error:
            leave()
        self.assertIn("Jobs are still running",error.exception.read().decode())
        self.assertTrue(thread.is_alive())
        with leave(force=True) as response:
            self.assertTrue(json.load(response)["ok"])
        thread.join(5)
        self.assertFalse(thread.is_alive())


class ProjectSettingsTests(unittest.TestCase):
    def test_project_preferences_survive_reopen(self):
        with tempfile.TemporaryDirectory() as folder:
            space = Workspace(folder)
            pid = space.create("A", ["Car"])
            space.configure(pid, {"name":"Road", "description":"April", "favorite":True, "archived":True})
            item = Workspace(folder).projects()[0]
            self.assertEqual((item["name"],item["description"],item["favorite"],item["archived"]),("Road","April",1,1))
            self.assertEqual((item["total"],item["approved"],item["boxes"]),(0,0,0))
            space.configure(pid, {"archived":False})
            self.assertEqual(space.projects()[0]["archived"],0)
            with self.assertRaises(Invalid):
                space.configure(pid, {"name":"", "archived":True})
            self.assertEqual(space.projects()[0]["name"],"Road")
