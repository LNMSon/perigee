"""Tracking priority, not probability. Missing inputs earn no evidence points."""

import math, re, bisect
from .schemas import diam


def minutes(s):
    if not s:
        return None
    m = re.fullmatch(r"\s*(<\s*)?(?:(\d+)_)?(\d+):(\d{2})(?::(\d{2}))?\s*", s)
    if not m:
        return None
    n = int(m[2] or 0) * 1440 + int(m[3]) * 60 + int(m[4]) + int(m[5] or 0) / 60
    return n / 2 if m[1] else n


def features(r, p=0.14):
    def log(n):
        return math.log10(n) if n is not None and n > 0 else None

    d = diam(r["h"], p)
    v = r["v_rel"]
    energy = (
        None
        if d is None or v is None
        else 0.5 * (3000 * math.pi / 6 * (d * 1000) ** 3) * (v * 1000) ** 2
    )
    return [
        log(r["ld"]),
        log(r["corridor_km"] / r["km"] if r["km"] else None),
        v,
        r["v_inf"],
        r["h"],
        log(energy),
        minutes(r["t_sigma_f"]),
    ]


def priority(r, dossier, listed, anomaly, p=0.14):
    s = dossier or {}
    ld = r["ld"]
    d = r["diameter_km"] or s.get("diameter_km") or diam(r["h"], p)
    width = r["corridor_km"] / r["km"] if r["km"] else 1
    comp = dict(
        proximity=40 if r["km"] <= 42164 else 32 if ld < 1 else 20 if ld <= 5 else 8,
        size=0 if d is None else min(20, round(20 * min(1, d / 0.3))),
        uncertainty=min(
            15,
            max(round(15 * min(1, width)), round(15 * (s.get("condition") or 0) / 9)),
        ),
        evidence=min(
            15,
            8 * int(listed is True)
            + 4 * int(s.get("pha") is True)
            + 3 * int(s.get("moid_au") is not None and s["moid_au"] <= 0.05),
        ),
        anomaly=0 if anomaly is None else round(anomaly / 10),
    )
    total = sum(comp.values())
    reasons = [
        f"Nominal Earth distance {ld:.3f} LD.",
        (
            "Diameter unknown."
            if d is None
            else f"Diameter {d * 1000:.0f} m ({'source physical parameter' if r['diameter_km'] or s.get('diameter_km') else 'H/albedo estimate'})."
        ),
        (
            "Published Sentry entry; separate future horizon."
            if listed is True
            else "No Sentry entry in this complete summary."
            if listed is False
            else "Sentry coverage unknown."
        ),
    ]
    return dict(
        total=total,
        tier=1 if total >= 70 else 2 if total >= 50 else 3 if total >= 30 else 4,
        components=comp,
        reasons=reasons,
    )


def path_adjust(n):
    return (
        0
        if n <= 1
        else 1
        if n == 2
        else 2 * (math.log(n - 1) + 0.5772156649015329) - 2 * (n - 1) / n
    )


def infer(model, r, p=0.14):
    if model is None:
        return None
    x = [
        (v if v is not None else m)
        for v, m in zip(features(r, p), model["median"], strict=True)
    ]
    z = [
        (v - c) / s for v, c, s in zip(x, model["center"], model["scale"], strict=True)
    ]
    logs = []
    for w, mean, var in model["mixtures"]:
        logs.append(
            math.log(w)
            - 0.5
            * sum(
                math.log(2 * math.pi * b) + (a - m) ** 2 / b
                for a, m, b in zip(z, mean, var, strict=True)
            )
        )
    depth = 0
    for nodes in model["trees"]:
        i = 0
        steps = 0
        while nodes[i][0] >= 0:
            j, t, left, right = nodes[i]
            i = left if z[j] <= t else right
            steps += 1
        depth += steps + path_adjust(nodes[i][1])
    raw = 2 ** (-depth / (len(model["trees"]) * path_adjust(model["samples"])))
    cal = model["calibration"]
    pct = 100 * bisect.bisect_right(cal, raw) / len(cal)
    return {
        "cluster": model["labels"][max(range(len(logs)), key=logs.__getitem__)],
        "percentile": pct,
        "isolation": raw,
    }
