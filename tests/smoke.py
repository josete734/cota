"""Offline smoke test with real weights. Run with pnpm smoke after building."""
import io
import json
import zipfile
import shutil
import subprocess
import sys
import tempfile
import time
from importlib.util import find_spec
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
weight = ROOT / "data/models/yolo26n.pt"
if not weight.is_file():
    sys.exit("Auto-label one image with Local YOLO first. This downloads data/models/yolo26n.pt.")


def check(base):
    def call(path, body=None):
        data = None if body is None else json.dumps(body).encode()
        with urlopen(Request(base+"/api/"+path, data=data, headers={"X-Cota":"1"}),timeout=15) as result:
            return json.load(result)

    def wait(project):
        for _ in range(240):
            result = call(f"list?project={project}")
            if all(j["status"] not in ("queued","running") for j in result["jobs"]):
                for job in result["jobs"]:
                    assert job["status"]=="done" and job["done"]==job["total"], job
                return result
            time.sleep(.5)
        raise TimeoutError("Job did not finish in 120 seconds")

    pid = call("project",dict(name="City streets",labels=["Person","Bus","Tie"]))["id"]
    assets = Path(find_spec("ultralytics").origin).parent/"assets"
    for name in ("bus.jpg","zidane.jpg"):
        with urlopen(Request(base+f"/api/upload?project={pid}&name={name}",data=(assets/name).read_bytes(),
                             headers={"X-Cota":"1"})) as result:
            assert not json.load(result)["duplicate"]
    call("predict",dict(project=pid,scope="all",configs=[dict(kind="yolo",model="yolo26n.pt")]))
    dataset = wait(pid)
    assert len(dataset["images"])==2
    for image in dataset["images"]:
        iid = image["id"]
        prediction = call(f"detail?id={iid}")["predictions"][0]
        boxes = [dict(b, ref=f"{prediction['job']}.{i}") for i,b in enumerate(prediction["boxes"])]
        assert boxes, image["name"]
        print(image["name"], len(boxes), image["split"])
        call("review",dict(id=iid,version=0,boxes=boxes,reviewed=True,split=image["split"]))
    train = call("train",dict(project=pid,model="yolo26n.pt",epochs=1,size=128,device="cpu"))["job"]
    result = wait(pid)
    trained = f"cota-{train}.pt"
    assert trained in result["models"]
    print(result["jobs"][0]["message"])
    with urlopen(base+f"/api/weights?job={train}") as response:
        assert len(response.read())>100000
    with urlopen(base+f"/api/model?job={train}") as response:
        with zipfile.ZipFile(io.BytesIO(response.read())) as archive:
            assert {"best.pt","config.json","data.yaml","results.csv","validation.json"}<=set(archive.namelist())
            assert not any(name.endswith(".jpg") for name in archive.namelist())
    report = call(f"run?project={pid}&job={train}")
    assert len(report["series"])==1 and report["validation"] and not report["test"]
    call("predict",dict(project=pid,scope="all",configs=[
        dict(kind="yolo",model=model) for model in ("yolo26n.pt",trained)]))
    latest = wait(pid)
    assert all(i["predictions"]==3 and i["reviewed"] and i["count"]>0 for i in latest["images"])
    print("OK: 2 images, 1 epoch, weights download and two concurrent models")


with tempfile.TemporaryDirectory() as tmp:
    models = Path(tmp)/"models"
    models.mkdir()
    shutil.copyfile(weight,models/weight.name)
    service = subprocess.Popen([sys.executable,"-m","cota","--port","0","--data",tmp],
                               cwd=ROOT,stdout=subprocess.PIPE,text=True)
    try:
        base = service.stdout.readline().strip().split()[-1]
        assert base.startswith("http://127.0.0.1:")
        check(base)
    finally:
        service.terminate()
        service.wait()
