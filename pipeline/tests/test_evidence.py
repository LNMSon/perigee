import json
from pathlib import Path
import pytest
from pipeline.schemas import cad, sentry, sbdb
from pipeline.horizons_3d import historical
from pipeline.jpl_clients import Client
from pipeline.score_ai import priority
from ai.acquire_history import window
from datetime import date

F = Path(__file__).resolve().parents[1] / "fixtures"


def raw(name):
    return json.loads((F / f"{name}.json").read_bytes())


def test_receipts():
    rows = cad(raw("cad"))
    assert len(rows) == 134 and rows == sorted(
        rows, key=lambda x: (x["ld"], x["des"], x["jd"])
    )
    r = next(r for r in rows if r["des"] == "2024 GY3")
    e = historical(raw("horizons"), r)
    assert len(e["samples"]) == 9 and round(e["sample_minus_cad_km"], 3) == 496.581
    assert (
        e
        == raw("gy3_historical")
        == json.loads(
            (F.parents[1] / "frontend/public/assets/gy3_exhibit.json").read_text()
        )
    )
    assert r["diameter_km"] is None and r["h_diameters_km"][0] < r["h_diameters_km"][2]
    assert sbdb(raw("sbdb_0"), "2024 GY3")["n_obs"] == 41
    hc = next(s for s in sentry(raw("sentry")) if s["des"] == "2024 HC")
    assert hc["n_imp"] == 28 and hc["ip"] == 1.4893883e-5
    p = priority(r, None, None, None)
    assert sum(p["components"].values()) == p["total"] and len(p["reasons"]) in (2, 3)


def test_refuses_incomplete():
    x = raw("cad")
    x["total"] += 1
    with pytest.raises(ValueError):
        cad(x)


def test_contact(tmp_path, monkeypatch):
    monkeypatch.delenv("JPL_CONTACT", raising=False)
    with pytest.raises(ValueError, match="contact"):
        Client(tmp_path)


def test_months():
    assert window(date(2026, 12, 3)) == (date(2021, 12, 1), date(2026, 12, 1))
