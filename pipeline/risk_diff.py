"""Compare complete source-specific baselines only. Fail closed on ambiguous encounters."""

from collections import defaultdict
from .score_ai import minutes


def encounter_pairs(previous, current):
    """One designation, possibly many passes. Resolve exact epochs before uncertain ones."""
    by_epoch = {r["jd"]: r for r in previous}
    current_epochs = {r["jd"] for r in current}
    remaining = [r for r in previous if r["jd"] not in current_epochs]
    candidates = {}
    uses = defaultdict(int)
    for r in current:
        if r["jd"] in by_epoch:
            continue
        options = []
        for q in remaining:
            u, v = q["uncertainty_min"], r["uncertainty_min"]
            if u is None or v is None or abs(q["jd"] - r["jd"]) * 1440 <= u + v:
                options.append(q)
                uses[q["jd"]] += 1
        candidates[r["jd"]] = options
    for r in current:
        if r["jd"] in by_epoch:
            yield r, by_epoch[r["jd"]], False
            continue
        options = candidates[r["jd"]]
        if not options:
            yield r, None, True
        elif len(options) == 1:
            q = options[0]
            if uses[q["jd"]] == 1 and None not in (
                q["uncertainty_min"],
                r["uncertainty_min"],
            ):
                yield r, q, False
        # Ambiguous or unbounded epochs establish neither a revision nor a new pass.


def update(previous, source, scope, clock, rows, window=None):
    state = {
        "schema": 1,
        "baselines": dict(previous.get("baselines", {})),
        "alerts": list(previous.get("alerts", [])),
    }
    old = state["baselines"].get(source)
    new = []
    if rows is None:
        return state, new
    if old and old["scope"] == scope and clock <= old["clock"]:
        return state, new

    def add(kind, key, before, after):
        new.append(
            dict(
                source=source,
                kind=kind,
                id=key,
                before=before,
                after=after,
                previous_clock=old["clock"],
                clock=clock,
            )
        )

    if old and old["scope"] == scope:
        if source == "sentry":
            a = {r["des"]: r for r in old["rows"]}
            b = {r["des"]: r for r in rows}
            for key in sorted(a.keys() | b.keys()):
                if key not in a:
                    add("entered published summary", key, None, None)
                elif key not in b:
                    add("left published summary", key, None, None)
                else:
                    for k in ("ip", "ps_cum", "ts_max"):
                        if (
                            a[key][k] is not None
                            and b[key][k] is not None
                            and a[key][k] != b[key][k]
                        ):
                            add(k, key, a[key][k], b[key][k])
        else:
            rows = [dict(r) for r in rows if window[0] <= r["jd"] < window[1]]
            a = defaultdict(list)
            b = defaultdict(list)
            for r in old["rows"]:
                a[r["des"]].append(r)
            for r in rows:
                b[r["des"]].append(r)
            for des, rr in b.items():
                for r, q, unmatched in encounter_pairs(a[des], rr):
                    if unmatched and r["tier"] <= 2:
                        in_overlap = old["window"][0] <= r["jd"] < old["window"][1]
                        add(
                            "Tier 1/2 encounter first seen in overlapping window"
                            if in_overlap
                            else "new Tier 1/2 encounter entered 14-day window",
                            r["id"],
                            None,
                            r["tier"],
                        )
                    if not q:
                        continue
                    r["id"] = q[
                        "id"
                    ]  # carry the baseline encounter identity across orbit/epoch revisions
                    if q["ld"] > 0 and not q["ld"] * 0.95 <= r["ld"] <= q["ld"] * 1.05:
                        add("nominal distance changed >5%", r["id"], q["ld"], r["ld"])
                    if q["ld"] >= 1 > r["ld"]:
                        add("crossed below 1 LD", r["id"], q["ld"], r["ld"])
    state["baselines"][source] = dict(
        scope=scope, clock=clock, rows=rows, window=window
    )
    state["alerts"] = (state["alerts"] + new)[-250:]
    return state, new


def compact_cad(rows):
    return [
        dict(
            id=r["id"],
            des=r["des"],
            jd=r["jd"],
            ld=r["ld"],
            tier=r["priority"]["tier"],
            uncertainty_min=minutes(r["t_sigma_f"]),
        )
        for r in rows
    ]


def compact_sentry(rows):
    return [{k: r[k] for k in ("des", "ip", "ps_cum", "ts_max")} for r in rows]
