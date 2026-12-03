from datetime import timedelta, datetime, timezone
from pipeline.config import ROOT, cad_query, store, save, load, digest
from pipeline.jpl_clients import Client
from pipeline.schemas import cad


def window(today):
    end = today.replace(day=1)
    return end.replace(year=end.year - 5), end


def acquire(today):
    start, end = window(today)
    folder = ROOT / "ai/data_raw" / f"{start}_{end}"
    body = folder / "cad.json"
    meta = folder / "receipt.json"
    q = cad_query(start, str(end - timedelta(days=1)) + "T23:59:59")
    cap = 32 * 1024 * 1024
    if meta.exists():
        m = load(meta)
        b = body.read_bytes()
        if digest(b) != m["sha256"] or m["params"] != q:
            raise ValueError("history receipt mismatch")
        return folder
    x, rec, b = Client(ROOT / ".cache/jpl").get("cad", q, cap, ttl=86400)
    rows = cad(x)
    if not rows or any(
        not (
            str(start)
            <= datetime.strptime(r["cd"], "%Y-%b-%d %H:%M").date().isoformat()
            < str(end)
        )
        or r["ld"] > 20.00000001
        for r in rows
    ):
        raise ValueError("invalid history scope")
    store(body, b)
    save(meta, {**rec, "params": q, "months": 60, "count": len(rows), "byte_cap": cap})
    return folder


if __name__ == "__main__":
    print(acquire(datetime.now(timezone.utc).date()))
