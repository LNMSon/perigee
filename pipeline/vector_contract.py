"""Cross-member physical invariants; wire constants are shared with browser admission."""

from datetime import datetime, timezone
import math
import re
from urllib.parse import urlsplit, parse_qs
from .config import ROOT, load

RULE = load(ROOT / "frontend/src/types/vector-rules.json")


def require(ok, reason):
    if not ok:
        raise ValueError("vector contract: " + reason)


def verify_vectors(snapshot, trajectories):
    live = snapshot["mode"] == "operational"
    rows = {r["id"]: r for r in snapshot["encounters"]}
    good = "verified" if live else "archived"
    status = {s["target"]: s for s in snapshot["sources"] if s["source"] == "horizons"}
    require(
        len(status) == sum(s["source"] == "horizons" for s in snapshot["sources"]),
        "duplicate receipt",
    )
    targets = {r["id"] for r in trajectories["tracks"]}
    require(
        targets == {k for k, s in status.items() if s["status"] == good},
        "receipt coverage",
    )
    require(
        all(
            k in rows and (s["status"] == good or s["status"] == "unavailable")
            for k, s in status.items()
        ),
        "unexpected Horizons target/status",
    )
    if live:
        expected = sorted(rows.values(), key=lambda r: (r["ld"], r["des"], r["jd"]))[:6]
        require(
            set(status) == {r["id"] for r in expected}, "six closest target coverage"
        )
    km_tol, jd_tol = RULE["rangeToleranceKm"], RULE["jdToleranceDays"]
    for r in rows.values():
        require(
            r["id"] == f"{r['des']}@{r['jd']}"
            and snapshot["window_jd_tdb"][0] <= r["jd"] < snapshot["window_jd_tdb"][1],
            "CAD target/epoch",
        )
        minute = datetime.strptime(r["cd"], "%Y-%b-%d %H:%M").replace(
            tzinfo=timezone.utc
        )
        require(
            abs(minute.timestamp() / 86400 + 2440587.5 - r["jd"])
            <= 30 / 86400 + jd_tol,
            "CAD calendar minute",
        )
        for prefix in ("", "min_", "max_"):
            km = r[prefix + "km"]
            require(
                abs(km - r[prefix + "au"] * RULE["auKm"]) <= km_tol
                and abs(km - r[prefix + "ld"] * RULE["ldKm"]) <= km_tol,
                "CAD distance units",
            )
        require(
            0 <= r["min_km"] <= r["km"] <= r["max_km"]
            and abs(r["max_km"] - r["min_km"] - r["corridor_km"]) <= km_tol,
            "CAD interval",
        )
    for t in trajectories["tracks"]:
        r = rows[t["id"]]
        s = status[t["id"]]
        hours = 1 if live else 6
        require(
            t["des"] == r["des"]
            and t["frame"] == RULE["frame"]
            and t["hours"] == hours,
            "target/frame/cadence",
        )
        require(
            isinstance(s["sha256"], str)
            and re.fullmatch("[a-f0-9]{64}", s["sha256"])
            and s["clock"]
            and s["version"] == "1.2",
            "receipt metadata",
        )
        u = urlsplit(s["url"] or "")
        q = parse_qs(u.query, keep_blank_values=True)
        require(
            u._replace(query="", fragment="").geturl() == RULE["endpoint"]
            and not u.fragment,
            "receipt endpoint",
        )
        start = r["jd"] - 1 if live else RULE["archiveStart"]
        expected = {
            **RULE["query"],
            "COMMAND": f"DES={r['des']};",
            "STEP_SIZE": f"{hours} h",
            "VEC_TABLE": "2" if live else "1",
        }
        if live:
            expected.update(RULE["liveQuery"])
            for key, epoch in [("START_TIME", start), ("STOP_TIME", start + 2)]:
                vals = q.get(key, [])
                require(
                    len(vals) == 1
                    and re.fullmatch(r"'JD\d+\.\d+'", vals[0])
                    and abs(float(vals[0][3:-1]) - epoch) <= jd_tol,
                    "receipt interval",
                )
                expected[key] = vals[0][1:-1]
        else:
            require(
                t["id"] == RULE["archiveId"] and s["sha256"] == RULE["archiveReceipt"],
                "historical identity",
            )
            expected.update(START_TIME="2024-04-01", STOP_TIME="2024-04-03")
        # Omitted options use Horizons' geometric / ICRF defaults. If present,
        # the only admitted values describe that same geometric J2000 product.
        expected.update({k: v for k, v in RULE["queryDefaults"].items() if k in q})
        require(
            q.pop("format", None) == ["json"] and q.keys() == expected.keys(),
            "receipt query keys/format",
        )
        require(
            all(q.get(k) == [f"'{v}'"] for k, v in expected.items()), "receipt query"
        )
        samples = t["samples"]
        require(len(samples) == 48 // hours + 1, "sample count")
        for i, p in enumerate(samples):
            require(abs(p["jd"] - (start + i * hours / 24)) <= jd_tol, "epoch/cadence")
            date = datetime.strptime(p["tdb"], "A.D. %Y-%b-%d %H:%M:%S.%f").replace(
                tzinfo=timezone.utc
            )
            # Calendar arithmetic only, not TDB-to-UTC conversion.
            require(
                abs(date.timestamp() / 86400 + 2440587.5 - p["jd"]) <= jd_tol,
                "TDB label",
            )
            require(
                (p["velocity_km_s"] is not None) == live
                and all(
                    math.isfinite(x) for x in p["xyz_km"] + (p["velocity_km_s"] or [])
                ),
                "state components",
            )
        sub = samples[:: 6 // hours]
        closest = min(sub, key=lambda p: math.hypot(*p["xyz_km"]))
        require(
            t["six_hour_jds"] == [p["jd"] for p in sub]
            and t["closest_six_hour_jd"] == closest["jd"],
            "six-hour subset/minimum",
        )
        require(
            abs(math.hypot(*closest["xyz_km"]) - r["km"] - t["sample_minus_cad_km"])
            <= km_tol,
            "sample minus CAD",
        )
