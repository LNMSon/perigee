"""Run after npm run build. Real Chromium, loopback only; never alters built files."""

import contextlib
import hashlib
import json
import os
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
            [os.environ.get("CHROMEDRIVER", "chromedriver"), f"--port={port}"],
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
            "binary": shutil.which(os.environ.get("CHROMIUM_BIN", "chromium")),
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

        def visit(expected, query=""):
            start = len(Server.served)
            expected_responses = {
                (path, hashlib.sha256(body).hexdigest())
                for path, body in Server.overrides.items()
            }
            command("POST", prefix + "/url", {"url": url + query})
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
        for suffix, accepted in json.loads(
            (DIST.parents[1] / "pipeline/tests/receipt_queries.json").read_bytes()
        ):

            def query(snapshot):
                next(s for s in snapshot["sources"] if s["source"] == "horizons")[
                    "url"
                ] += "&" + suffix

            Server.overrides.clear()
            corrupt("bundle", "snapshot.json", query)
            if accepted:
                assert "22 encounters" in visit(
                    "this heuristic is not an impact probability"
                )
            else:
                assert "134 encounters" in visit("dated historical archive instead"), (
                    suffix
                )
        cases = json.loads(
            (DIST.parents[1] / "pipeline/tests/vector_mutations.json").read_bytes()
        )
        for member, path, value in cases:

            def change(d):
                keys = path.split("/")
                for k in keys[:-1]:
                    d = d[int(k) if isinstance(d, list) else k]
                d[int(keys[-1]) if isinstance(d, list) else keys[-1]] = value

            Server.overrides.clear()
            corrupt("bundle", member + ".json", change)
            assert "134 encounters" in visit("dated historical archive instead"), path
        for member, change in [
            ("ai_model_report", lambda d: d["labels"].reverse()),
            ("snapshot", lambda d: d["encounters"][0].update(v_rel=51)),
        ]:
            Server.overrides.clear()
            corrupt("bundle", member + ".json", change)
            visit("No verified display projection", "?view=triage")
            assert command(
                "POST",
                prefix + "/execute/sync",
                {
                    "script": """return [document.querySelector('main').dataset.source,document.querySelectorAll('.tw-reticle').length,document.querySelectorAll('[data-testid="triage-entry"]').length]""",
                    "args": [],
                },
            ) == ["capture", 0, 22]
        Server.overrides.clear()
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
