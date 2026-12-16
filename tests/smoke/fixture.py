"""Serve the real handlers on a loopback-only ephemeral port. No production DB or credentials."""
import contextlib
import json
from pathlib import Path
import sys
import tempfile
import threading

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "server"))
import serve


class TestHandler(serve.Handler):
    def handle(self):
        # An offline transition can cancel an in-flight status poll.
        with contextlib.suppress(BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            super().handle()

    def log_request(self, code="-", size="-"):
        if str(code).startswith("5"):
            super().log_request(code, size)


def main():
    with tempfile.TemporaryDirectory(prefix="journal-smoke-") as tmp:
        dbfile = Path(tmp) / "temporary.sqlite3"
        serve.initialize(dbfile)
        with contextlib.closing(serve.connect(dbfile)) as db:
            serve.accounts.provision(db, json.loads(sys.stdin.readline()))
        with serve.ThreadingHTTPServer(("127.0.0.1", 0), TestHandler) as http:
            http.db_path = dbfile
            http.public_origin = f"http://127.0.0.1:{http.server_port}"
            worker = threading.Thread(target=http.serve_forever, daemon=True)
            worker.start()
            print(http.public_origin, flush=True)
            try:
                sys.stdin.readline()  # EOF also stops the server if the test runner exits early.
            finally:
                http.shutdown()
                worker.join()


if __name__ == "__main__":
    main()
