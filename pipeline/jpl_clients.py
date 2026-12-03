"""Serialized, bounded, version-pinned server-side GETs. No redirects or implicit retries."""

import fcntl, os, time, re, json
from email.utils import parsedate_to_datetime
from urllib.parse import urlencode
import requests
from .config import VERSIONS, utc, digest, load, save, store


class ProviderError(ValueError):
    pass


class Client:
    def __init__(self, cache):
        contact = os.getenv("JPL_CONTACT", "").strip()
        if not re.fullmatch(
            r"[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", contact
        ) or contact.split("@")[-1].lower() in {
            "example.com",
            "example.org",
            "example.net",
        }:
            raise ValueError("owner-approved project contact required in JPL_CONTACT")
        self.cache = cache
        cache.mkdir(parents=True, exist_ok=True)
        self.session = requests.Session()
        self.session.headers["User-Agent"] = f"Perigee/2.0 ({contact})"

    def get(self, source, params, cap=2_500_000, ttl=21600):
        host = (
            "https://ssd.jpl.nasa.gov/api/"
            if source == "horizons"
            else "https://ssd-api.jpl.nasa.gov/"
        )
        url = (
            host
            + source
            + ".api"
            + ("?" + urlencode(sorted(params.items())) if params else "")
        )
        key = digest(url.encode())
        meta = self.cache / (key + ".json")
        data = self.cache / (key + ".body")
        gate = self.cache / "gate.json"
        with (self.cache / "lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            old = load(meta) if meta.exists() else {}
            now = time.time()

            def cached():
                b = data.read_bytes()
                if len(b) > cap or digest(b) != old["sha256"]:
                    raise ProviderError("invalid cache")
                x = json.loads(b)
                self.validate(source, x)
                return x, old, b

            if old and now - old["checked"] < ttl:
                return cached()
            next_at = load(gate)["next"] if gate.exists() else 0
            delay = next_at - now
            if delay > 2:
                raise ProviderError("provider backoff active")
            time.sleep(max(0, delay))
            headers = {
                k: old[v]
                for k, v in [
                    ("If-None-Match", "etag"),
                    ("If-Modified-Since", "modified"),
                ]
                if old.get(v)
            }
            save(gate, {"next": time.time() + 60})
            with self.session.get(
                url,
                headers=headers,
                stream=True,
                timeout=(5, 25),
                allow_redirects=False,
            ) as resp:
                if resp.status_code == 304 and old:
                    result = cached()
                    old["checked"] = time.time()
                    save(meta, old)
                    save(gate, {"next": time.time() + 0.25})
                    return result
                if resp.status_code != 200:
                    retry = resp.headers.get("Retry-After", "0")
                    delay = (
                        float(retry)
                        if retry.isdigit()
                        else parsedate_to_datetime(retry).timestamp() - time.time()
                    )
                    failures = (
                        load(self.cache / "failures.json")
                        if (self.cache / "failures.json").exists()
                        else 0
                    )
                    save(self.cache / "failures.json", min(8, failures + 1))
                    save(
                        gate,
                        {
                            "next": time.time()
                            + max(delay, min(21600, 60 * 2**failures))
                        },
                    )
                    raise ProviderError(f"{source} HTTP {resp.status_code}")
                buf = bytearray()
                started = time.monotonic()
                for chunk in resp.iter_content(65536):
                    if len(buf) + len(chunk) > cap or time.monotonic() - started > 60:
                        raise ProviderError("response budget exceeded")
                    buf.extend(chunk)
                b = bytes(buf)
                x = json.loads(b)
                self.validate(source, x)
                rec = {
                    "url": url,
                    "source": source,
                    "version": VERSIONS[source],
                    "retrieved_utc": utc(),
                    "http_date": resp.headers.get("Date"),
                    "sha256": digest(b),
                    "bytes": len(b),
                    "etag": resp.headers.get("ETag"),
                    "modified": resp.headers.get("Last-Modified"),
                    "checked": time.time(),
                }
                store(data, b)
                save(meta, rec)
                save(self.cache / "failures.json", 0)
                save(gate, {"next": time.time() + 0.25})
                return x, rec, b

    @staticmethod
    def validate(source, x):
        if x.get("signature", {}).get("version") != VERSIONS[source] or "error" in x:
            raise ProviderError(f"{source} signature or provider error")
