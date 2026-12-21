"""Optional local adapter for Google's Colab CLI. Never persist its output or OAuth credentials."""
import csv
import hashlib
import json
import math
import os
import re
import selectors
import shutil
import subprocess
import tempfile
import time
import uuid
import zipfile
from pathlib import Path

from .store import Invalid, require

DEVICES = {"colab-cpu": (), "colab-t4": ("--gpu", "T4")}
MAX_INPUT = 1024**3
CHUNK = 24 * 1024**2
LIVE_FIELDS = ("epoch", "metrics/precision(B)", "metrics/recall(B)", "metrics/mAP50(B)",
               "metrics/mAP50-95(B)", "train/box_loss", "val/box_loss")
HERE = Path(__file__).resolve().parent


class WindowsPipe:
    """Wait on Windows subprocess pipes, which select() cannot monitor."""
    def __init__(self, process):
        self.process = process

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def register(self, stream, events):
        import msvcrt
        self.handle = msvcrt.get_osfhandle(stream.fileno())

    def select(self, timeout):
        import ctypes
        available = ctypes.c_ulong()
        until = time.monotonic() + timeout
        while self.process.poll() is None:
            ok = ctypes.windll.kernel32.PeekNamedPipe(ctypes.c_void_p(self.handle), None, 0,
                                                       None, ctypes.byref(available), None)
            if not ok or available.value:
                return True
            if time.monotonic() >= until:
                return False
            time.sleep(.025)
        return True


def pipe_selector(process):
    return WindowsPipe(process) if os.name == "nt" else selectors.DefaultSelector()


def executable():
    # macOS launches .command files without the PATH set by the interactive shell.
    if os.name == "nt":
        return shutil.which("colab.exe")
    return shutil.which("colab") or shutil.which(str(Path.home()/".local/bin/colab"))


def package(run, target):
    dataset = run/"dataset"
    with zipfile.ZipFile(target, "w") as archive:
        for name in ("config.json", "dataset/data.yaml"):
            archive.write(run/name, name)
        archive.write(HERE/"train.py", "train.py")
        for folder, ext in (("images", "jpg"), ("labels", "txt")):
            for split in ("train", "val", "test"):
                for path in (dataset/folder/split).glob(f"*.{ext}"):
                    require(path.stem.isdecimal() and not path.is_symlink(), "Invalid training file.")
                    archive.write(path, path.relative_to(run))
                    require(archive.fp.tell() <= MAX_INPUT, "Direct upload exceeds 1 GiB. Use the notebook instead.")
    require(target.stat().st_size <= MAX_INPUT, "Direct upload exceeds 1 GiB. Use the notebook instead.")


def restore(run, source, cfg):
    files = ("fit/weights/best.pt", "fit/results.csv", "metrics.json", "validation.json", "progress")
    if cfg["evaluate"]:
        files += ("test.json",)
    invalid = "Incomplete Colab results. Check your session and quota."
    try:
        with zipfile.ZipFile(source) as archive:
            require(set(archive.namelist()) == set(files) and len(archive.infolist()) == len(files), invalid)
            for name in files:
                limit = 180_000_000 if name.endswith(".pt") else 4_000_000
                require(0 < archive.getinfo(name).file_size <= limit, invalid)
            require(1 <= int(archive.read("progress")) <= cfg["epochs"], invalid)
            for name in files:
                if name.endswith(".json"):
                    require(isinstance(json.loads(archive.read(name)), dict), invalid)
                target = run/name
                target.parent.mkdir(exist_ok=True, parents=True)
                with archive.open(name) as src, target.open("xb") as dst:
                    shutil.copyfileobj(src, dst)
    except (OSError, KeyError, ValueError, zipfile.BadZipFile):
        raise Invalid(invalid) from None


def command(cli, session, action, *args, event=None, timeout=300, progress=None):
    """Stream epoch markers only. Stop the CLI on cancellation, then release the VM separately."""
    command_line = [cli, action, "-s", session, *map(str, args)]
    deadline = time.monotonic() + timeout
    with subprocess.Popen(command_line, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, env={**os.environ, "PYTHONUNBUFFERED": "1"}) as proc:
        try:
            with pipe_selector(proc) as selector:
                selector.register(proc.stdout, selectors.EVENT_READ)
                tail = b""
                while True:
                    if event is not None and event.is_set():
                        return False
                    if time.monotonic() >= deadline:
                        raise Invalid("Colab timed out. Check your session and connection.")
                    if selector.select(.25):
                        chunk = os.read(proc.stdout.fileno(), 8192)
                        if not chunk:
                            break
                        if progress:
                            lines = (tail + chunk).split(b"\n")
                            tail = lines.pop()[-1024:]
                            for line in lines:
                                marker = re.fullmatch(rb"COTA_EPOCH=(\d{1,4})", line.strip())
                                if marker:
                                    progress(int(marker[1]))
                                elif line.strip() == b"COTA_T4=1":
                                    progress("T4")
                                elif line.startswith(b"COTA_LIVE=") and len(line) <= 512:
                                    try:
                                        values = json.loads(line[10:])
                                    except (ValueError, RecursionError):
                                        continue
                                    if (isinstance(values, list) and len(values) == len(LIVE_FIELDS)
                                            and type(values[0]) is int and all(
                                                type(v) in (float, int) and 0 <= v < 1e6 for v in values)):
                                        progress(values)
                return proc.wait(timeout=10) == 0
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(5)
                except subprocess.TimeoutExpired:
                    proc.kill()


class CleanupError(Invalid):
    """The named session may need manual cleanup, even after cancellation."""


def checkpoint_files(previous):
    # Only the host operator can stage trusted checkpoints. The API accepts
    # a job ID, never a path, pickle or URL from a browser or MCP client.
    folder = previous/"checkpoint"
    files = ("last.pt", "best.pt", "results.csv")
    require(not previous.is_symlink() and not folder.is_symlink() and all(
        (folder/f).is_file() and not (folder/f).is_symlink() and (folder/f).stat().st_size > 0
        for f in files), "No trusted checkpoint staged for this run.")
    require(sum((folder/f).stat().st_size for f in files) <= MAX_INPUT - 1024
            and (folder/"results.csv").stat().st_size <= 4_000_000, "Checkpoint too large.")
    return [(folder/f, "fit/" + ("" if f.endswith(".csv") else "weights/") + f) for f in files]


def upload_input(cli, session, upload, event, update):
    count = math.ceil(upload.stat().st_size / CHUNK)
    with upload.open("rb") as src:
        for index in range(count):
            if event.is_set():
                return
            part = upload
            if count > 1:
                part = upload.with_name(f"{upload.name}.{index:03d}")
                part.write_bytes(src.read(CHUNK))
            kind = "checkpoint" if upload.name == "resume.zip" else "approved data"
            update(message=f"Uploading {kind} to Google Colab · {index+1}/{count}")
            for attempt in range(3 if count > 1 else 1):
                if command(cli, session, "upload", part, f"content/{part.name}", event=event):
                    break
                if event.is_set():
                    return
            else:
                raise Invalid("Upload to Colab failed. Check the file size and your connection.")
            if part != upload:
                part.unlink()


def download_output(cli, session, result, cfg, event, update):
    def fetch(target):
        for attempt in range(3):
            if command(cli, session, "download", f"content/{target.name}", target, event=event):
                return
            if event.is_set():
                break
        raise Invalid("Missing Colab results. Check your connection.")

    if cfg["model"] != "yolo26x.pt":
        fetch(result)
        return
    metadata = result.with_name("output-meta.json")
    fetch(metadata)
    require(metadata.stat().st_size < 1024, "Invalid manifest.")
    info = json.loads(metadata.read_text())
    require(isinstance(info, dict) and type(info.get("parts")) is int and 1 <= info["parts"] <= 9,
            "Invalid result part count.")
    digest = hashlib.sha256()
    with result.open("xb") as packed:
        for index in range(info["parts"]):
            update(message=f"Downloading weights and metrics · {index+1}/{info['parts']}")
            part = result.with_name(f"output.zip.{index:03d}")
            fetch(part)
            require(0 < part.stat().st_size <= CHUNK, "Invalid result part size.")
            chunk = part.read_bytes()
            digest.update(chunk)
            packed.write(chunk)
            part.unlink()
    require(digest.hexdigest() == info.get("sha256"), "Colab results failed integrity verification.")


def train(run, cfg, event, update):
    cli = executable()
    require(cli, "Google Colab CLI not found. Use the notebook or check your installation.")
    session = f"cota-{uuid.uuid4().hex[:12]}"
    with tempfile.TemporaryDirectory(dir=run) as tmp:
        upload, result = Path(tmp)/"input.zip", Path(tmp)/"output.zip"
        package(run, upload)
        history = {}
        resume_zip = Path(tmp)/"resume.zip"
        if cfg.get("resume"):
            previous = run.parent/str(cfg["resume"])
            with zipfile.ZipFile(resume_zip, "x") as archive:
                for file, target in checkpoint_files(previous):
                    archive.write(file, target)
            with (previous/"checkpoint/results.csv").open() as stream:
                for epoch, row in enumerate(csv.DictReader(stream, skipinitialspace=True), 1):
                    values = [float(row[k]) for k in LIVE_FIELDS]
                    require(values[0] == epoch and all(math.isfinite(v) for v in values), "Invalid training history.")
                    history[epoch] = values
            require(0 < len(history) < cfg["epochs"], "No remaining epochs.")
            shutil.copyfile(previous/"checkpoint/results.csv", run/"live.csv")
            update(done=len(history))
        if event.is_set():
            return
        # Keep the CLI name on the job even when the service restarts and resets the status message.
        update(source=f'{cfg["model"]} · {cfg["size"]}px · {cfg["device"]} · {session}',
               message="Starting Google Colab session…")
        try:
            # Let allocation settle before processing a cancellation so 'stop' can find the session.
            require(command(cli, session, "new", *DEVICES[cfg["device"]], timeout=180),
                    "Google could not allocate a runtime. Run colab usage to check access and quota.")
            if event.is_set():
                return
            upload_input(cli, session, upload, event, update)
            if resume_zip.is_file() and not event.is_set():
                upload_input(cli, session, resume_zip, event, update)
            if event.is_set():
                return

            def progress(marker):
                if marker == "T4":
                    update(message="NVIDIA T4 verified · Preparing training…")
                elif isinstance(marker, list):
                    epoch = marker[0]
                    if not 1 <= epoch <= cfg["epochs"]:
                        return
                    history[epoch] = marker
                    temp = run/"live.tmp"
                    with temp.open("w", newline="") as stream:
                        writer = csv.writer(stream)
                        writer.writerow(LIVE_FIELDS)
                        writer.writerows(history.values())
                    temp.replace(run/"live.csv")
                    update(done=max(history), message=f"Epoch {epoch} · mAP50 {marker[3]:.3f} · mAP50–95 {marker[4]:.3f}")
                elif 1 <= marker <= cfg["epochs"]:
                    update(done=marker, message=f"Epoch {marker} · Validating…")

            update(message="Starting training on Google Colab…")
            require(command(cli, session, "exec", "--timeout", "7200", "-f", HERE/"colab_runtime.py",
                            event=event, timeout=24*3600, progress=progress),
                    "Colab training failed. Check your quota or reduce the batch size.")
            update(message="Downloading weights and metrics from Google Colab…")
            download_output(cli, session, result, cfg, event, update)
            restore(run, result, cfg)
        finally:
            try:
                stopped = command(cli, session, "stop", timeout=60)
            except (OSError, subprocess.SubprocessError, Invalid):
                stopped = False
            if not stopped:
                raise CleanupError(f"Check your Google session. To stop it, run colab stop -s {session}")
