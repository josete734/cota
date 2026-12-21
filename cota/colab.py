"""Optional local adapter for Google's Colab CLI. Never persist its output or OAuth credentials."""
import json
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
MAX_INPUT = 160 * 1024**2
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
                    require(archive.fp.tell() <= MAX_INPUT, "Direct upload exceeds 160 MiB. Use the notebook instead.")
    require(target.stat().st_size <= MAX_INPUT, "Direct upload exceeds 160 MiB. Use the notebook instead.")


def restore(run, source, cfg):
    files = ("fit/weights/best.pt", "fit/results.csv", "metrics.json", "validation.json", "progress")
    if cfg["evaluate"]:
        files += ("test.json",)
    invalid = "Incomplete Colab results. Check your session and quota."
    try:
        with zipfile.ZipFile(source) as archive:
            require(set(archive.namelist()) == set(files) and len(archive.infolist()) == len(files), invalid)
            for name in files:
                limit = 100_000_000 if name.endswith(".pt") else 4_000_000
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
                            tail = lines.pop()[-100:]
                            for line in lines:
                                marker = re.fullmatch(rb"COTA_EPOCH=(\d{1,4})", line.strip())
                                if marker:
                                    progress(int(marker[1]))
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


def train(run, cfg, event, update):
    cli = executable()
    require(cli, "Google Colab CLI not found. Use the notebook or check your installation.")
    session = f"cota-{uuid.uuid4().hex[:12]}"
    with tempfile.TemporaryDirectory(dir=run) as tmp:
        upload, result = Path(tmp)/"input.zip", Path(tmp)/"output.zip"
        package(run, upload)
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
            update(message="Uploading the approved dataset to Google…")
            # The CLI's file API is rooted at /, but exec sets the kernel cwd to /content.
            require(command(cli, session, "upload", upload, "content/input.zip", event=event),
                    "Upload to Colab failed. Check the file size and your connection.")
            update(message="Training on Google Colab…")
            require(command(cli, session, "exec", "--timeout", "1200", "-f", HERE/"colab_runtime.py",
                            event=event, timeout=24*3600, progress=lambda n: update(done=min(n,cfg["epochs"]))),
                    "Colab training failed. Check your quota or reduce the batch size.")
            update(message="Downloading weights and metrics from Google Colab…")
            require(command(cli, session, "download", "content/output.zip", result, event=event),
                    "Missing Colab results. Try a smaller batch or check training in the notebook.")
            restore(run, result, cfg)
        finally:
            try:
                stopped = command(cli, session, "stop", timeout=60)
            except (OSError, subprocess.SubprocessError, Invalid):
                stopped = False
            if not stopped:
                raise CleanupError(f"Check your Google session. To stop it, run colab stop -s {session}")
