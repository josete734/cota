"""Package the committed source and static frontend, then exercise the unpacked service."""

import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.request import urlopen
import zipfile


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out"
DIST = ROOT / "dist"


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def check_bundle(path, prefix):
    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(path) as archive:
            archive.extractall(tmp)
        root = Path(tmp) / prefix
        env = dict(os.environ, HOME=tmp, PYTHONNOUSERSITE="1")
        env.pop("PYTHONPATH", None)
        service = subprocess.Popen(
            [sys.executable, "-m", "cota", "--port", "0"],
            cwd=root, env=env, stdout=subprocess.PIPE, text=True,
        )
        try:
            url = service.stdout.readline().strip().split()[-1]
            assert url.startswith("http://127.0.0.1:")
            with urlopen(url, timeout=10) as response:
                assert b'<html lang="en"' in response.read()
            with urlopen(url + "/api/projects", timeout=10) as response:
                assert json.load(response) == []
            result = subprocess.run(
                [sys.executable, "-m", "cota.mcp_server"],
                input=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                  "params": {"name": "cota_status"}}) + "\n",
                cwd=root, env=dict(env, COTA_URL=url), check=True,
                text=True, capture_output=True, timeout=15,
            )
            state = json.loads(result.stdout)["result"]["structuredContent"]
            assert state["projects"] == 0 and state["session"]["cloud"] is False
            assert not state["session"]["accounts"]
        finally:
            service.terminate()
            service.wait(timeout=10)


def main():
    if git("status", "--porcelain", "--untracked-files=no"):
        raise SystemExit("Commit changes before packaging a release.")
    if not (OUT / "index.html").is_file():
        raise SystemExit("Run pnpm build first.")
    package = json.loads((ROOT / "package.json").read_text())
    version = package["version"]
    if f'__version__ = "{version}"' not in (ROOT / "cota/__init__.py").read_text():
        raise SystemExit("Package and service versions differ.")
    prefix = f"cota-studio-{version}"
    DIST.mkdir(exist_ok=True)
    target = DIST / f"{prefix}.zip"
    source = git("archive", "--format=zip", "HEAD")
    with zipfile.ZipFile(io.BytesIO(source)) as files, zipfile.ZipFile(
        target, "w", compression=zipfile.ZIP_DEFLATED
    ) as bundle:
        for entry in files.infolist():
            if not entry.is_dir():
                name = entry.filename
                if Path(name).name == "providers.json" or name.startswith(("data/", ".env")):
                    raise SystemExit(f"Unexpected private file: {name}")
                content = files.read(entry)
                entry.filename = f"{prefix}/{name}"
                bundle.writestr(entry, content)
        for path in sorted(OUT.rglob("*")):
            if path.is_symlink():
                raise SystemExit("Unexpected symlink in static output.")
            if path.is_file() and path.name != ".DS_Store":
                bundle.write(path, f"{prefix}/{path.relative_to(ROOT)}")
    check_bundle(target, prefix)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (DIST / "SHA256SUMS").write_text(f"{digest}  {target.name}\n")
    print(f"Verified {target.name} · {digest}")


if __name__ == "__main__":
    main()
