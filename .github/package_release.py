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


WHEELS = {'darwin-arm64': ('https://files.pythonhosted.org/packages/64/b9/1a4105df3afe7af99791f5b00fb037d85b2e3aaa1227e95878538d51ecf3/uv-0.10.8-py3-none-macosx_11_0_arm64.whl', 'a253e5d2cae9e02654de31918b610dfc8f1f16a33f34046603757820bc45ee1b'), 'windows-amd64': ('https://files.pythonhosted.org/packages/a4/2b/b29510efa1e6f409db105dbdafbd942ca3a2b638bef682ff2e5b9f6e4021/uv-0.10.8-py3-none-win_amd64.whl', '1e63015284ed28c2112717256c328513215fb966a57c5870788eac2e8f949f28'), 'linux-amd64': ('https://files.pythonhosted.org/packages/20/74/652129a25145732482bb0020602507f52d9a5ca0e1a40ddd6deb27402333/uv-0.10.8-py3-none-manylinux_2_17_x86_64.manylinux2014_x86_64.whl', '11dc790f732dc5fee61f0f6bd998fc2e9c200df1082245604ac091c32c23a523'), 'linux-arm64': ('https://files.pythonhosted.org/packages/c5/72/6e98e0f8b3fe80cb881c36492dca6d932fbb05f956dfdccbdb8ebe4ceff4/uv-0.10.8-py3-none-manylinux_2_17_aarch64.manylinux2014_aarch64.musllinux_1_1_aarch64.whl', '57a24e15fd9dd4a36bcec2ccbe4b26d2a172c109e954a8940f5e8a8b965dae74')}

def icon():
    """Draw app/icon.svg on the macOS icon grid."""
    from PIL import Image, ImageDraw
    unit=1648/36
    spot=lambda *points: [200+unit*p for p in points]
    image=Image.new("RGBA",(2048,2048))
    draw=ImageDraw.Draw(image)
    draw.rounded_rectangle(spot(0,0,36,36),unit*8,fill="#203ce1")
    # Two arms per corner, 3.3 units thick like the strokes of the SVG.
    for x,y in ((5,5),(31,5),(5,31),(31,31)):
        for w,h in ((8,1.65),(1.65,8)):
            across=sorted((x-1.65*(1 if x<18 else -1),x+w*(1 if x<18 else -1)))
            down=sorted((y-1.65*(1 if y<18 else -1),y+h*(1 if y<18 else -1)))
            draw.rectangle(spot(across[0],down[0],across[1],down[1]),fill="white")
    draw.arc(spot(9.45,9.35,26.75,26.65),45.6,314.4,fill="white",width=round(unit*3.3))
    out=io.BytesIO()
    image.resize((1024,1024),Image.Resampling.LANCZOS).save(out,"ICNS")
    return out.getvalue()

def launchers(studio,version):
    import plistlib
    import shutil
    with tempfile.TemporaryDirectory() as tmp:
        work=Path(tmp)
        shutil.copyfile(studio,work/"studio.zip")
        shutil.copyfile(ROOT/".github/launcher.go",work/"launcher.go")
        for platform,(url,digest) in WHEELS.items():
            system,arch=platform.split("-")
            suffix=".exe" if system=="windows" else ""
            flags=f"-s -w -X main.version={version} -X main.wheel={url} -X main.checksum={digest}"
            if suffix:
                flags+=" -H=windowsgui"
            exe=work/("Cota"+suffix)
            subprocess.run(["go","build","-trimpath","-ldflags",flags,"-o",str(exe),"launcher.go"],
                cwd=work,env=dict(os.environ,GOOS=system,GOARCH=arch,CGO_ENABLED="0"),check=True)
            dest=DIST/f"Cota-{version}-{platform.replace('darwin','macOS')}.zip"
            with zipfile.ZipFile(dest,"w",compression=zipfile.ZIP_DEFLATED) as z:
                if system=="darwin":
                    # PyTorch needs macOS 14.
                    z.writestr("Cota.app/Contents/Info.plist",plistlib.dumps(dict(CFBundleExecutable="Cota",
                        CFBundleIdentifier="org.cometapp.cota.launcher",CFBundleName="Cota",CFBundlePackageType="APPL",
                        CFBundleShortVersionString=version,CFBundleVersion=version,CFBundleIconFile="Cota",
                        LSMinimumSystemVersion="14.0",LSUIElement=True)))
                    z.writestr("Cota.app/Contents/Resources/Cota.icns",icon())
                    z.write(exe,"Cota.app/Contents/MacOS/Cota")
                else:
                    z.write(exe,exe.name)
            with (DIST/"SHA256SUMS").open("a") as out:
                out.write(hashlib.sha256(dest.read_bytes()).hexdigest()+"  "+dest.name+"\n")
            print("Built",dest.name,flush=True)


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
    if "--launchers" in sys.argv:
        launchers(target,version)
    print(f"Verified {target.name} · {digest}")


if __name__ == "__main__":
    main()
