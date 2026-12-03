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
    requests = []

    def end_headers(self):
        # Each navigation is a different fixture scenario at the same URLs.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(DIST), **kw)

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.requests.append(self.path)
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
    subprocess.run(["node", "scripts/test-display-contract.mjs"], cwd=DIST.parent, check=True)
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

        def visit(edition, query=""):
            start = len(Server.requests)
            served_start = len(Server.served)
            command("POST", prefix + "/url", {"url": url + query})
            def evaluate(script):
                return command("POST", prefix + "/execute/sync", {"script": script, "args": []})

            wait(lambda: evaluate("return document.querySelector('main')?.dataset.source") == edition)
            paths = set(Server.requests[start:])
            assert not any(path.endswith("/risk_history.json") for path in paths), paths
            for path, body in Server.overrides.items():
                if path.endswith("/manifest.json") or path in paths:
                    assert (path, hashlib.sha256(body).hexdigest()) in Server.served[served_start:], path
            if edition != "unavailable":
                folder = "bundle" if edition == "capture" else edition
                files = json.loads((DIST / folder / "manifest.json").read_bytes())["files"]
                assert {f"/{folder}/{n}" for n in files if n != "risk_history.json"} <= paths
            return evaluate("return document.body.innerText")

        visit("capture")
        print("valid: all five verified display members, no history request")
        for suffix, _ in json.loads(
            (DIST.parents[1] / "pipeline/tests/receipt_queries.json").read_bytes()
        ):

            def query(snapshot):
                next(s for s in snapshot["sources"] if s["source"] == "horizons")[
                    "url"
                ] += "&" + suffix

            Server.overrides.clear()
            corrupt("bundle", "snapshot.json", query)
            # Even a semantically equivalent URL changes the exact legacy edition.
            # The underlying vector validator is exercised separately, without the pin.
            visit("archive")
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
            visit("archive")
        for member, change in [
            ("ai_model_report", lambda d: d["labels"].reverse()),
            ("snapshot", lambda d: d["encounters"][0].update(v_rel=51)),
        ]:
            Server.overrides.clear()
            corrupt("bundle", member + ".json", change)
            visit("archive", "?view=triage")
        # Keep the approved manifest untouched: a same-length byte substitution
        # must fail the member digest check rather than the manifest pin.
        Server.overrides.clear()
        report = (DIST / "bundle/ai_model_report.json").read_bytes()
        altered = report.replace(b'"UMAP"', b'"FAKE"')
        assert altered != report and len(altered) == len(report)
        Server.overrides["/bundle/ai_model_report.json"] = altered
        visit("archive", "?view=triage")
        Server.overrides.clear()
        corrupt("bundle", "snapshot.json", lambda d: d["encounters"][0].pop("priority"))
        visit("archive")
        print("rehashed missing priority: verified historical fallback")
        Server.overrides.clear()
        corrupt(
            "bundle",
            "risk_history.json",
            lambda d: d["baselines"]["sentry"]["rows"][0].update(ip=[]),
        )
        visit("archive")
        print("rehashed nested non-rendered history: verified historical fallback")
        corrupt(
            "archive",
            "trajectories.json",
            lambda d: d["tracks"][0]["samples"][0].update(xyz_km=[1, 2]),
        )
        text = visit("unavailable")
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
