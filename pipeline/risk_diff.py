"""Compare complete source-specific baselines only. Fail closed on ambiguous encounters."""

from collections import defaultdict
from .score_ai import minutes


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
            a = defaultdict(list)
            b = defaultdict(list)
            for r in old["rows"]:
                a[r["des"]].append(r)
            for r in rows:
                b[r["des"]].append(r)
            for des, rr in b.items():
                for r in rr:
                    if not a[des] and r["tier"] <= 2:
                        add(
                            "new Tier 1/2 encounter entered 14-day window",
                            r["id"],
                            None,
                            r["tier"],
                        )
                    # A shifted solution is accepted only for a unique pair with overlapping reported epoch bounds.
                    exact = [q for q in a[des] if q["jd"] == r["jd"]]
                    q = exact[0] if len(exact) == 1 else None
                    if not q and len(a[des]) == len(rr) == 1:
                        prev = a[des][0]
                        u, v = prev["uncertainty_min"], r["uncertainty_min"]
                        if (
                            u is not None
                            and v is not None
                            and abs(prev["jd"] - r["jd"]) * 1440 <= u + v
                        ):
                            q = prev
                    if not q:
                        continue
                    r["id"] = q[
                        "id"
                    ]  # carry the baseline encounter identity across orbit/epoch revisions
                    if q["ld"] > 0 and not q["ld"] * .95 <= r["ld"] <= q["ld"] * 1.05:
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
