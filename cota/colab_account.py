"""Manage the official Colab CLI session without returning CLI output or tokens."""
import os
from pathlib import Path
import re
import secrets
import subprocess
import threading
import time
from urllib.parse import parse_qs, urlsplit

from . import colab
from .store import Invalid, require


# Execute only in the CLI's own Python environment. No secret is passed in argv.
SIGN_OUT = """
import os, sys
from colab_cli import auth
import keyring
if (auth.KEYRING_SERVICE_NAME,auth.KEYRING_USERNAME) != ('google-colab-cli','oauth_token'):
    sys.exit(2)
if os.path.lexists(auth.LEGACY_TOKEN_PATH):
    sys.exit(3)
keyring.delete_password(auth.KEYRING_SERVICE_NAME, auth.KEYRING_USERNAME)
"""
LOCK = threading.RLock()
pending = None
FAILURE = "Colab did not respond. Check your connection and the computer's keyring, then retry."


def stop():
    global pending
    if pending:
        _, process, timer = pending
        pending = None
        timer.cancel()
        close(process)


def close(process):
    if process.poll() is None:
        process.kill()
    process.communicate()


def expire(identifier):
    with LOCK:
        if pending and pending[0] == identifier:
            stop()


def google_url(output):
    match = re.search(rb"https://accounts\.google\.com/o/oauth2/(?:v2/)?auth\?[^\s]+", output)
    if not match:
        return None
    url = match.group().decode("ascii")
    params = parse_qs(urlsplit(url).query)
    require(params.get("redirect_uri") == ["https://sdk.cloud.google.com/applicationdefaultauthcode.html"]
            and params.get("code_challenge_method") == ["S256"] and params.get("code_challenge"),
            "Unsupported Google sign-in flow. Update the Colab CLI.")
    return url


def check(cli, begin=False):
    global pending
    process = subprocess.Popen([cli, "usage"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, env={**os.environ, "PYTHONUNBUFFERED":"1",
                                                              "NO_COLOR":"1"})
    keep = False
    try:
        # Keep stdin open only while the official command waits for the Google code.
        deadline = time.monotonic() + 25
        import selectors
        with colab.pipe_selector(process) as selector:
            selector.register(process.stdout, selectors.EVENT_READ)
            output = b""
            while time.monotonic() < deadline and len(output) < 65536:
                if not selector.select(0.25):
                    continue
                chunk = os.read(process.stdout.fileno(), 8192)
                if not chunk:
                    require(process.wait(timeout=3) == 0, FAILURE)
                    return {"status":"connected"}
                output += chunk
                if b"Enter the authorization code:" not in output:
                    continue
                if not begin:
                    return {"status":"disconnected"}
                url = google_url(output)
                require(url, "Update the official Colab CLI to use Google sign-in.")
                identifier = secrets.token_urlsafe(24)
                timer = threading.Timer(300, expire, args=(identifier,))
                timer.daemon = True
                pending = identifier, process, timer
                timer.start()
                keep = True
                return dict(status="pending", url=url, flow=identifier)
        raise Invalid(FAILURE)
    finally:
        if not keep:
            close(process)


def handle(data, queue):
    global pending
    require(isinstance(data, dict), "Invalid Colab action.")
    action = data.get("action")
    cli = colab.executable()
    if not cli:
        return {"status":"missing"}
    try:
        with LOCK:
            if action == "status":
                return {"status":"disconnected"} if pending else check(cli)
            if action in ("finish", "cancel"):
                require(pending and pending[0] == data.get("flow"), "Sign-in expired. Start again.")
                if action == "cancel":
                    stop()
                    return {"status":"disconnected"}
                code = data.get("code")
                require(isinstance(code,str) and re.fullmatch(r"[!-~]{1,2048}",code),
                        "Paste only the authorization code from Google.")
                _, process, timer = pending
                pending = None
                timer.cancel()
                try:
                    process.communicate((code+"\n").encode(),timeout=35)
                    require(process.returncode == 0, "Google sign-in failed. Start again with a fresh code.")
                finally:
                    close(process)
                result = check(cli)
                require(result["status"] == "connected", "Unlock the computer's keyring and try again.")
                return result
            if action == "start":
                stop()
                return check(cli, True)
            require(action == "disconnect" and data.get("confirm") is True,
                    "Confirm disconnecting the shared Colab CLI.")
            with queue.lock:
                with queue.ws.db() as db:
                    require(not db.execute("SELECT 1 FROM jobs WHERE kind='train' AND status NOT IN "
                                           "('done','error','stopped','partial') LIMIT 1").fetchone(),
                            "Wait for training to finish before disconnecting Colab.")
                stop()
                python = Path(cli).resolve().with_name("python.exe" if os.name=="nt" else "python")
                require(python.is_file(), "Install the Colab CLI with uv tool install google-colab-cli.")
                result = subprocess.run([str(python), "-I", "-c", SIGN_OUT], timeout=35,
                                        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                        stderr=subprocess.DEVNULL)
                require(result.returncode == 0, "Could not remove the CLI session. Check the computer's keyring.")
                return {"status":"disconnected"}
    except (OSError, subprocess.SubprocessError, UnicodeError):
        raise Invalid(FAILURE) from None
