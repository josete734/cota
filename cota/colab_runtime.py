"""Fixed entry point for 'colab exec'. Runs in the fresh Google VM only."""
import hashlib
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path


def run_trainer(root, model):
    # A Colab kernel captures Python writes, but child file descriptors may
    # only reach the VM logs. Relay bounded progress lines through the kernel.
    cmd = [sys.executable, "-u", str(root/"train.py"), str(root), model]
    with subprocess.Popen(cmd, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, errors="replace") as process:
        for line in process.stdout:
            line = line.strip()
            if re.fullmatch(r"COTA_(?:EPOCH=[0-9]{1,4}|LIVE=\[[0-9.eE+, -]{1,500}\])", line):
                print(line, flush=True)
        if process.wait():
            raise RuntimeError("The training process failed.")


def unpack(name, root):
    if not Path(name).exists():
        parts = sorted(Path.cwd().glob(f"{name}.[0-9][0-9][0-9]"))
        with open(name, "xb") as packed:
            for index, part in enumerate(parts):
                if part.name != f"{name}.{index:03d}":
                    raise ValueError("Missing input part")
                with part.open("rb") as src:
                    shutil.copyfileobj(src, packed)
                part.unlink()
    with zipfile.ZipFile(name) as archive:
        archive.extractall(root)
    Path(name).unlink()


def run_training():
    root = Path.cwd()/"cota-run"
    root.mkdir()
    unpack("input.zip", root)
    config = root/"config.json"
    cfg = json.loads(config.read_text())
    if cfg.get("resume"):
        unpack("resume.zip", root)
    if cfg["model"] not in ("yolo26n.pt", "yolo26x.pt", "yolo11n.pt"):
        raise ValueError("Unsupported base weights")
    cfg["colab"] = True
    if cfg["device"] == "colab-t4":
        import torch
        if not torch.cuda.is_available() or "T4" not in torch.cuda.get_device_name(0).split():
            raise RuntimeError("The requested T4 is unavailable")
        cfg.update(device="0", amp=True, gpu=torch.cuda.get_device_name(0))
        print("COTA_T4=1", flush=True)
    else:
        cfg["device"] = "cpu"
    config.write_text(json.dumps(cfg))
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "ultralytics==8.4.250"], check=True)
    run_trainer(root, cfg["model"])
    if cfg.get("gpu"):
        validation = root/"validation.json"
        validation.write_text(json.dumps({**json.loads(validation.read_text()), "gpu":cfg["gpu"]}))
    with zipfile.ZipFile("output.zip", "w") as archive:
        for name in ("fit/weights/best.pt", "fit/results.csv", "validation.json", "metrics.json", "progress"):
            archive.write(root/name, name)
        if cfg["evaluate"]:
            archive.write(root/"test.json", "test.json")
    if cfg["model"] == "yolo26x.pt":
        digest = hashlib.sha256()
        count = 0
        with open("output.zip", "rb") as result:
            while chunk := result.read(24 * 1024**2):
                Path(f"output.zip.{count:03d}").write_bytes(chunk)
                digest.update(chunk)
                count += 1
        Path("output-meta.json").write_text(json.dumps({"parts":count, "sha256":digest.hexdigest()}))


if __name__ == "__main__":
    run_training()
