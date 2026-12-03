"""Build a new staging directory; publication is separate. No browser talks to JPL."""

import argparse
from datetime import datetime, timezone, timedelta
from pathlib import Path
import requests
from .config import ROOT, AU, LD, SCOPE, cad_query, digest, save, load
from .jpl_clients import Client
from .schemas import cad, sentry, sbdb
from .horizons_3d import trajectory, params, historical
from .score_ai import infer, priority
from .risk_diff import update, compact_cad, compact_sentry

NAMES = (
    "snapshot",
    "trajectories",
    "sentry_watchlist",
    "risk_alerts",
    "risk_history",
    "ai_model_report",
)


def build(out, previous=None, fixture=False):
    if out.exists() and any(out.iterdir()):
        raise ValueError("output must be empty staging directory")
    f = ROOT / "pipeline/fixtures"
    manifest = load(f / "manifest.json") if fixture else {}
    cli = None if fixture else Client(ROOT / ".cache/jpl")
    sources = []

    def obtain(src, query, parse, key=None, target=None):
        try:
            if fixture:
                m = manifest[key or src]
                body = (f / ((key or src) + ".json")).read_bytes()
                assert digest(body) == m["sha256"]
                x = load(f / ((key or src) + ".json"))
                rec = dict(
                    retrieved_utc=m["retrieved_utc"],
                    sha256=m["sha256"],
                    url=m["url"],
                    version=m["signature"]["version"],
                )
            else:
                x, rec, _ = cli.get(src, query)
            result = parse(x)
            sources.append(
                dict(
                    source=src,
                    target=target,
                    status="archived" if fixture else "verified",
                    clock=rec["retrieved_utc"],
                    sha256=rec["sha256"],
                    version=rec["version"],
                    url=rec["url"],
                    reason=None,
                )
            )
            return result, sources[-1]
        except (
            ValueError,
            KeyError,
            requests.RequestException,
            OSError,
            AssertionError,
        ) as e:
            reason = str(e)[:260] or type(e).__name__
            sources.append(
                dict(
                    source=src,
                    target=target,
                    status="unavailable",
                    clock=None,
                    sha256=None,
                    version=None,
                    url=None,
                    reason=reason,
                )
            )
            return None, sources[-1]

    now = datetime.now(timezone.utc)
    start = now.date()
    jd0 = (
        (
            datetime.combine(start, datetime.min.time(), timezone.utc).timestamp()
            / 86400
            + 2440587.5
        )
        if not fixture
        else 2460401.5
    )
    stop = jd0 + (30 if fixture else 14)
    scope = "Earth NEA; <=0.05 AU; April 2024 archive" if fixture else SCOPE

    def checked(x):
        rr = cad(x)
        if any(
            not jd0 <= r["jd"] < stop
            or r["au"] > (0.05 if fixture else 20 * LD / AU) + 1e-12
            for r in rr
        ):
            raise ValueError("CAD scope mismatch")
        return rr

    rows, cr = obtain(
        "cad", cad_query(start, str(start + timedelta(days=13)) + "T23:59:59"), checked
    )
    ss, sr = obtain("sentry", {}, sentry)
    full = ss is not None
    index = {r["des"]: r for r in ss or []}
    dossiers = {}
    rows = rows or []
    targets = list(dict.fromkeys(r["des"] for r in rows))[:15]
    keys = {"2024 GY3": "sbdb_0", "2024 FQ3": "sbdb_1", "2024 HC": "sbdb_2"}
    for des in keys if fixture else targets:
        dossiers[des], _ = obtain(
            "sbdb",
            {"sstr": des, "phys-par": "true"},
            lambda x: sbdb(x, des),
            keys.get(des),
            des,
        )
    model_path = ROOT / "ai/artifacts/triage.json"
    model = load(model_path) if model_path.exists() else None
    tracks = []
    gaps = []
    for i, r in enumerate(rows):
        des = r["des"]
        listed = des in index if full else None
        s = dossiers.get(des)
        a = infer(model, r)
        r.update(
            within_7d=r["jd"] < jd0 + 7,
            sbdb=s,
            sentry=listed,
            ai=a,
            priority=priority(r, s, listed, a["percentile"] if a else None),
        )
        reason = None
        track = None
        if fixture and des == "2024 GY3":
            track, _ = obtain(
                "horizons", {}, lambda x: historical(x, r), target=r["id"]
            )
        elif fixture:
            reason = "No archived vector receipt for this encounter."
        elif i < 6:
            track, receipt = obtain(
                "horizons", params(r), lambda x: trajectory(x, r), target=r["id"]
            )
            reason = receipt["reason"]
        else:
            reason = "Outside six closest encounters."
        if track:
            tracks.append(track)
        else:
            gaps.append({"id": r["id"], "reason": reason or "No verified trajectory."})
    state = load(previous) if previous else {}
    alerts = []
    for src, rec, records, domain, w in [
        ("cad", cr, compact_cad(rows) if cr["clock"] else None, scope, [jd0, stop]),
        ("sentry", sr, compact_sentry(ss) if full else None, "complete Mode S", None),
    ]:
        state, changes = update(
            state,
            src,
            ("archived:" if fixture else "operational:")
            + domain
            + " v"
            + str(rec["version"]),
            rec["clock"],
            records,
            w,
        )
        alerts.extend(changes)
    report_path = ROOT / "ai/report/ai_model_report.json"
    bundle = dict(
        snapshot=dict(
            schema=1,
            mode="historical" if fixture else "operational",
            scope=scope,
            window_jd_tdb=[jd0, stop],
            sources=sources,
            encounters=rows,
        ),
        trajectories=dict(schema=1, tracks=tracks, gaps=gaps),
        sentry_watchlist=dict(
            schema=1, count=len(ss) if full else None, entries=(ss or [])[:25]
        ),
        risk_alerts=dict(schema=1, changes=alerts, history=state["alerts"]),
        risk_history=state,
        ai_model_report=load(report_path)
        if report_path.exists()
        else {"schema": 1, "status": "untrained"},
    )
    for name, obj in bundle.items():
        save(out / (name + ".json"), obj)
    save(
        out / "manifest.json",
        {
            "schema": 1,
            "files": {
                name + ".json": {
                    "sha256": digest((out / (name + ".json")).read_bytes()),
                    "bytes": (out / (name + ".json")).stat().st_size,
                }
                for name in NAMES
            },
        },
    )
    return bundle


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--previous", type=Path)
    p.add_argument("--fixture", action="store_true")
    args = p.parse_args()
    b = build(args.out, args.previous, args.fixture)
    print(
        [
            (r["source"], r["target"], r["status"], r["reason"])
            for r in b["snapshot"]["sources"]
        ]
    )
    print(
        len(b["snapshot"]["encounters"]),
        "encounters;",
        len(b["trajectories"]["tracks"]),
        "verified tracks",
    )
