from pathlib import Path
import json, hashlib, os, tempfile
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
AU = 149597870.7
LD = 384400.0
# Explicit AU equivalent of exactly 20 conventional 384400-km lunar distances.
DIST_MAX = f"{20 * LD / AU:.16g}"
SCOPE = "Earth NEA; nominal <=20 x 384400 km"
VERSIONS = {"cad": "1.5", "sentry": "2.0", "sbdb": "1.3", "horizons": "1.2"}


def utc():
    return datetime.now(timezone.utc).isoformat()


def encoded(x):
    return json.dumps(
        x, ensure_ascii=False, allow_nan=False, separators=(",", ":"), sort_keys=True
    ).encode()


def digest(b):
    return hashlib.sha256(b).hexdigest()


def store(p, b):
    p = Path(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=p.parent, delete=False) as f:
        f.write(b)
        tmp = f.name
    os.replace(tmp, p)


def save(p, x):
    store(p, encoded(x))


def load(p):
    return json.loads(Path(p).read_bytes())


def cad_query(start, end):
    return {
        "date-min": str(start),
        "date-max": str(end),
        "body": "Earth",
        "nea": "true",
        "dist-max": DIST_MAX,
        "diameter": "true",
        "fullname": "true",
        "sort": "dist",
    }
