"""Fixed entry point for 'colab exec'. Runs in the fresh Google VM only."""
import json
import subprocess
import sys
import zipfile
from pathlib import Path


def run_training():
    root = Path.cwd()/"cota-run"
    root.mkdir()
    with zipfile.ZipFile("input.zip") as archive:
        archive.extractall(root)
    config = root/"config.json"
    cfg = json.loads(config.read_text())
    if cfg["model"] not in ("yolo26n.pt", "yolo11n.pt"):
        raise ValueError("Unsupported base weights")
    cfg["device"] = "0" if cfg["device"] == "colab-t4" else "cpu"
    config.write_text(json.dumps(cfg))
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "ultralytics==8.4.250"], check=True)
    subprocess.run([sys.executable, "-u", str(root/"train.py"), str(root), cfg["model"]],
                   cwd=root, check=True)
    with zipfile.ZipFile("output.zip", "w") as archive:
        for name in ("fit/weights/best.pt", "fit/results.csv", "validation.json", "metrics.json", "progress"):
            archive.write(root/name, name)
        if cfg["evaluate"]:
            archive.write(root/"test.json", "test.json")


if __name__ == "__main__":
    run_training()
