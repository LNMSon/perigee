"""Rehashed, synthetic corruptions of genuine saved editions."""

import shutil
import pytest
from pipeline.config import ROOT, load, save, digest
from pipeline.publish import verify


@pytest.mark.parametrize(
    "edition,member,path,value",
    [
        ("bundle", "snapshot", "encounters/0/priority", None),
        ("archive", "snapshot", "encounters/0/priority/components/size", "unknown"),
        ("bundle", "snapshot", "encounters/0/priority/tier", 5),
        ("bundle", "snapshot", "sources/0/status", "unchecked"),
        ("bundle", "trajectories", "tracks/0/samples/0/xyz_km", [1, 2]),
        ("bundle", "sentry_watchlist", "entries/0/ip", False),
        ("bundle", "risk_history", "baselines/sentry/rows/0/ip", []),
        ("bundle", "risk_alerts", "history", [{"id": "absent-fields"}]),
        ("bundle", "ai_model_report", "coverage/log10_ld", None),
        *(
            ("bundle", *case)
            for case in load(ROOT / "pipeline/tests/vector_mutations.json")
        ),
    ],
)
def test_nested_payload_rejected_after_rehash(tmp_path, edition, member, path, value):
    dst = tmp_path / "edition"
    shutil.copytree(ROOT / "frontend/public" / edition, dst)
    name = member + ".json"
    p = dst / name
    payload = load(p)
    parent = payload
    *keys, key = path.split("/")
    for k in keys:
        parent = parent[int(k) if isinstance(parent, list) else k]
    key = int(key) if isinstance(parent, list) else key
    if value is None and path != "tracks/0/samples/0/velocity_km_s":
        del parent[key]
    else:
        parent[key] = value
    save(p, payload)
    m = load(dst / "manifest.json")
    m["files"][name] = {"bytes": p.stat().st_size, "sha256": digest(p.read_bytes())}
    save(dst / "manifest.json", m)
    with pytest.raises(ValueError, match=member + "|vector contract"):
        verify(dst, edition == "bundle")


@pytest.mark.parametrize(
    "suffix,accepted", load(ROOT / "pipeline/tests/receipt_queries.json")
)
def test_rehashed_receipt_query(tmp_path, suffix, accepted):
    dst = tmp_path / "bundle"
    shutil.copytree(ROOT / "frontend/public/bundle", dst)
    path = dst / "snapshot.json"
    snapshot = load(path)
    next(s for s in snapshot["sources"] if s["source"] == "horizons")["url"] += (
        "&" + suffix
    )
    save(path, snapshot)
    manifest = load(dst / "manifest.json")
    manifest["files"][path.name] = {
        "bytes": path.stat().st_size,
        "sha256": digest(path.read_bytes()),
    }
    save(dst / "manifest.json", manifest)
    if accepted:
        verify(dst, True)
    else:
        with pytest.raises(ValueError, match="receipt query"):
            verify(dst, True)
