"""Synthetic revision/outage scenarios; the archive contains only one full Sentry capture."""

from pipeline.risk_diff import update


def step(state, rows, clock="2", scope="S"):
    return update(state, "sentry", scope, clock, rows)


def entry(des, p):
    return dict(des=des, ip=p, ts_max=0, ps_cum=-2)


def test_sentry_outage_recovery_and_scope():
    state, alerts = step({}, [entry("A", 0.01), entry("B", 0.02)], "1")
    assert not alerts
    outage, alerts = step(state, None)
    assert outage == state and not alerts
    after, alerts = step(outage, [entry("A", 0.02), entry("C", 0.01)])
    assert [a["kind"] for a in alerts] == [
        "ip",
        "left published summary",
        "entered published summary",
    ]
    assert step(after, [], clock="3", scope="different")[1] == []


def test_cad_identity_and_window():
    def r(jd, ld, des="A"):
        return dict(id=f"{des}@{jd}", des=des, jd=jd, ld=ld, tier=1, uncertainty_min=5)

    base, _ = update({}, "cad", "scope", "1", [r(12, 1.1)], [1, 15])
    _, alerts = update(
        base, "cad", "scope", "2", [r(12.001, 0.9), r(15.2, 2, "B")], [2, 16]
    )
    assert {a["kind"] for a in alerts} == {
        "nominal distance changed >5%",
        "crossed below 1 LD",
        "new Tier 1/2 encounter entered 14-day window",
    }
    assert (
        update(base, "cad", "scope", "2", [r(12.001, 0.9), r(12.002, 0.8)], [2, 16])[1]
        == []
    )
