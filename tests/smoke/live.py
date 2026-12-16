"""Six anonymous GET checks for a local candidate, isolated release or explicit HTTPS host."""
import hashlib
from http.client import HTTPConnection, HTTPSConnection
import io
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile

PROJECT = Path(__file__).resolve().parents[2]
LOOPBACK = "127.0.0.1"
STABLE = re.compile(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
baseline = None


def https_host():
    host = os.environ.get("FITNESS_PUBLIC_HOST", "")
    label = r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?"
    if len(host) > 253 or not all(re.fullmatch(label, part) for part in host.split(".")):
        raise SystemExit("Set FITNESS_PUBLIC_HOST to a plain HTTPS hostname without scheme, port or path.")
    return host


def connection():
    return HTTPSConnection(https_host(), timeout=12)


def get(route, expected=200):
    # No ambient cookies, tokens, redirects or environment proxy credentials.
    client = connection()
    try:
        client.request("GET", route, headers={"Cache-Control": "no-cache"})
        response = client.getresponse()
        if response.status != expected:
            raise AssertionError(f"GET {route} returned {response.status}, expected {expected}")
        return response.headers, response.read() if expected == 200 else b""
    finally:
        client.close()


class PublicSmoke(unittest.TestCase):
    def same_bytes(self, route, path):
        _, body = get(route)
        expected = ((PROJECT / path).read_bytes() if baseline is None else
                    subprocess.check_output(["git", "show", f"{baseline}:{path}"], cwd=PROJECT))
        self.assertEqual(hashlib.sha256(body).digest(), hashlib.sha256(expected).digest(), route)

    def test_login_gate(self):
        headers, html = get("/fitness/")
        self.assertEqual(headers.get("X-Fitness-Asset"), "account-login-v1")
        self.assertIn("no-store", headers.get("Cache-Control", ""))
        self.assertIn(b"renderLogin", html)
        self.assertNotIn(b"app.js", html)

    def test_no_anonymous_records_or_session(self):
        for route in ("/fitness/session", "/api/fitness/state"):
            with self.subTest(route=route):
                get(route, 401)

    def test_no_anonymous_private_modules(self):
        for name in ("app", "store", "training", "progress", "planner", "sets", "workout", "importer", "templates"):
            with self.subTest(module=name):
                get("/fitness/" + name + ".js", 401)

    def test_login_and_offline_files(self):
        for name in ("sw.js", "manifest.webmanifest", "theme.css", "login.js", "login.css"):
            with self.subTest(asset=name):
                self.same_bytes("/fitness/" + name, "dist/" + name)

    def test_android_download(self):
        self.same_bytes("/fitness/android/training-journal.apk", "downloads/training-journal.apk")

    def test_qr_image(self):
        self.same_bytes("/fitness/qr.png", "server/entry-qr.png")


def preflight():
    """Run the exact same anonymous checks against the release candidate before publication."""
    global connection
    sys.path.insert(0, str(PROJECT / "server"))
    import serve
    from fixture import TestHandler

    with tempfile.TemporaryDirectory(prefix="journal-preview-") as tmp:
        with serve.ThreadingHTTPServer(("127.0.0.1", 0), TestHandler) as http:
            http.db_path = Path(tmp) / "preview.sqlite3"
            serve.initialize(http.db_path)
            http.public_origin = f"http://127.0.0.1:{http.server_port}"
            connection = lambda: HTTPConnection("127.0.0.1", http.server_port, timeout=12)
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            try:
                unittest.main()
            finally:
                http.shutdown()
                thread.join()


def latest_release():
    """Resolve only stable tags from local history already merged into the checkout."""
    tags = subprocess.check_output(["git", "tag", "--merged", "HEAD"], cwd=PROJECT, text=True)
    versions = {tuple(map(int, m.groups())): m[0] for name in tags.splitlines()
                if (m := STABLE.fullmatch(name))}
    if not versions:
        raise SystemExit("No reachable stable release tag. Fetch complete history and tags first.")
    tag = versions[max(versions)]
    commit = subprocess.check_output(
        ["git", "rev-parse", "--verify", f"refs/tags/{tag}^{{commit}}"], cwd=PROJECT, text=True
    ).strip()
    print(f"Isolated release {tag} · {commit}", flush=True)
    return commit


def deployed():
    """Launch a separate tagged service on loopback, with an empty temporary database."""
    global baseline, connection
    baseline = latest_release()
    with tempfile.TemporaryDirectory(prefix="journal-release-") as tmp:
        root = Path(tmp)
        archive = subprocess.check_output(
            ["git", "archive", "--format=zip", baseline, "--", "dist", "server",
             "downloads/training-journal.apk"], cwd=PROJECT
        )
        with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
            bundle.extractall(root)
        # Do not inherit runner tokens, production configuration or any persistent database.
        env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "PATH", "LD_LIBRARY_PATH") if k in os.environ}
        env.update({"HOME": tmp, "USERPROFILE": tmp, "TEMP": tmp, "TMP": tmp, "TMPDIR": tmp})
        cmd = [sys.executable, "-E", "-s", "-B", "-X", "utf8", "server/serve.py",
               "--host", LOOPBACK, "--port", "0", "--database", str(root / "release.sqlite3")]
        log = root / "startup.log"
        with log.open("wb") as output:
            child = subprocess.Popen(cmd, cwd=root, env=env, stdin=subprocess.DEVNULL, stdout=output)
            try:
                deadline = time.monotonic() + 15
                while True:
                    if child.poll() is not None:
                        raise RuntimeError("Tagged server exited before startup")
                    match = re.search(rb"listening on \('127\.0\.0\.1', ([0-9]+)\)", log.read_bytes())
                    if match:
                        break
                    if time.monotonic() >= deadline:
                        raise TimeoutError("Tagged server did not start on loopback")
                    time.sleep(0.05)
                port = int(match[1])
                connection = lambda: HTTPConnection(LOOPBACK, port, timeout=12)
                unittest.main()
            finally:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()


if __name__ == "__main__":
    if "--local" in sys.argv and "--deployed" in sys.argv:
        raise SystemExit("Choose either --local or --deployed.")
    if "--local" in sys.argv:
        sys.argv.remove("--local")
        preflight()
    elif "--deployed" in sys.argv:
        sys.argv.remove("--deployed")
        deployed()
    else:
        https_host()
        unittest.main()
