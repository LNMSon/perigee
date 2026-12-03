"""Run after npm run build. Real Chromium, loopback only; never alters built files."""

import contextlib
import hashlib
import json
import shutil
import socket
import subprocess
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import requests

DIST = Path(__file__).resolve().parents[1] / "dist"


class Server(SimpleHTTPRequestHandler):
    overrides = {}
    served = []

    def end_headers(self):
        # Each navigation is a different fixture scenario at the same URLs.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(DIST), **kw)

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path not in self.overrides:
            return super().do_GET()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        body = self.overrides[self.path]
        self.wfile.write(body)
        self.served.append((self.path, hashlib.sha256(body).hexdigest()))


def corrupt(edition, member, mutate):
    root = DIST / edition
    data = json.loads((root / member).read_bytes())
    mutate(data)
    raw = json.dumps(data).encode()
    manifest = json.loads((root / "manifest.json").read_bytes())
    manifest["files"][member] = {
        "bytes": len(raw),
        "sha256": hashlib.sha256(raw).hexdigest(),
    }
    Server.overrides.update(
        {
            f"/{edition}/{member}": raw,
            f"/{edition}/manifest.json": json.dumps(manifest).encode(),
        }
    )


def wait(fn):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        if result := fn():
            return result
        time.sleep(0.04)
    raise AssertionError("timed out waiting for " + str(fn))


def run():
    with contextlib.ExitStack() as stack:
        server = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), Server))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        stack.callback(server.shutdown)
        url = f"http://127.0.0.1:{server.server_port}/"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        proc = subprocess.Popen(
            ["chromedriver", f"--port={port}"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        stack.callback(proc.wait)
        stack.callback(proc.terminate)
        base = f"http://127.0.0.1:{port}"

        def ready():
            try:
                return requests.get(base + "/status", timeout=0.5).ok
            except requests.ConnectionError:
                return False

        wait(ready)

        def command(method, path, body=None):
            r = requests.request(method, base + path, json=body, timeout=20)
            if not r.ok:
                raise RuntimeError(r.json()["value"]["message"])
            return r.json()["value"]

        opts = {
            "binary": shutil.which("chromium"),
            "args": [
                "--headless",
                "--no-sandbox",
                "--disable-background-networking",
                "--disable-dev-shm-usage",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
            ],
        }
        sid = command(
            "POST",
            "/session",
            {
                "capabilities": {
                    "alwaysMatch": {
                        "browserName": "chrome",
                        "goog:chromeOptions": opts,
                        "goog:loggingPrefs": {"browser": "ALL"},
                    }
                }
            },
        )["sessionId"]
        prefix = "/session/" + sid
        stack.callback(command, "DELETE", prefix)

        def visit(expected):
            start = len(Server.served)
            expected_responses = {
                (path, hashlib.sha256(body).hexdigest())
                for path, body in Server.overrides.items()
            }
            command("POST", prefix + "/url", {"url": url})
            text = lambda: command(
                "POST",
                prefix + "/execute/sync",
                {"script": "return document.body.innerText", "args": []},
            )
            wait(lambda: expected in text())
            if expected_responses:
                delivered = set(Server.served[start:])
                assert expected_responses <= delivered, (
                    "Mutation not served during this navigation",
                    expected_responses - delivered,
                )
                for path, sha in sorted(expected_responses):
                    print(f"served {path} sha256={sha}")
            return text()

        assert "22 encounters" in visit("this heuristic is not an impact probability")
        print("valid: 22 encounters and visible review-priority thresholds")
        corrupt("bundle", "snapshot.json", lambda d: d["encounters"][0].pop("priority"))
        assert "134 encounters" in visit("dated historical archive instead")
        print("rehashed missing priority: verified historical fallback")
        Server.overrides.clear()
        corrupt(
            "bundle",
            "risk_history.json",
            lambda d: d["baselines"]["sentry"]["rows"][0].update(ip=[]),
        )
        assert "134 encounters" in visit("dated historical archive instead")
        print("rehashed nested non-rendered history: verified historical fallback")
        corrupt(
            "archive",
            "trajectories.json",
            lambda d: d["tracks"][0]["samples"][0].update(xyz_km=[1, 2]),
        )
        text = visit("Evidence unavailable:")
        assert "encounters" not in text and "Showing the independently" not in text
        print(
            "invalid operational and fallback: explicit unavailable state, no records"
        )
        logs = command("POST", prefix + "/log", {"type": "browser"})
        assert not [
            e for e in logs if e["source"] == "javascript" and e["level"] == "SEVERE"
        ], logs


if __name__ == "__main__":
    run()
