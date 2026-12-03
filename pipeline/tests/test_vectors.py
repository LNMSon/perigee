import pytest
from pipeline.config import ROOT, load, digest
from pipeline.horizons_3d import trajectory
from pipeline.score_ai import minutes, features


def test_live_reference_target_and_cadence():
    snapshot = load(ROOT / "frontend/public/bundle/snapshot.json")
    row = snapshot["encounters"][0]
    p = ROOT / "pipeline/tests/fixtures/horizons_wz4.json"
    raw = load(p)
    assert digest(p.read_bytes()) == next(
        r["sha256"]
        for r in snapshot["sources"]
        if r["source"] == "horizons" and r["target"] == row["id"]
    )
    t = trajectory(raw, row)
    assert len(t["samples"]) == 49
    for key, a, b in [
        ("center", "Earth (399)", "Moon (301)"),
        ("frame", "Ecliptic of J2000.0", "ICRF"),
        ("units", "KM-S", "AU-D"),
        ("target", "2026 WZ4", "2026 WZ40"),
        ("epoch", str(t["samples"][0]["jd"])[:11], "1234567.000"),
    ]:
        bad = {**raw, "result": raw["result"].replace(a, b)}
        with pytest.raises(ValueError):
            trajectory(bad, row)


def test_actual_censoring_and_zero():
    assert (
        minutes("< 00:01") == 0.5
        and minutes("2_09:08") == 3428
        and minutes("00:00") == 0
        and minutes(None) is None
    )
    feats = features(
        dict(
            h=None, ld=1, km=384400, corridor_km=0, v_rel=0, v_inf=None, t_sigma_f=None
        )
    )
    assert feats == [0, None, 0, None, None, None, None]
