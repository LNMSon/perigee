"""Synthetic consecutive CAD snapshots. None of these IDs is a real discovery."""

from pipeline.risk_diff import update


def row(des, jd, ld=2, minutes=5):
    return dict(
        id=f"{des}@{jd}", des=des, jd=jd, ld=ld, tier=2, uncertainty_min=minutes
    )


def step(prev, clock, rows, window):
    return update(prev, "cad", "test scope", clock, rows, window)


def test_admission_is_per_encounter_and_half_open():
    before, _ = step({}, "1", [row("A", 103), row("A", 108)], [100, 114])
    outage, alerts = step(before, "2", None, [101, 115])
    assert outage == before and not alerts
    # A has a revised match and a separate encounter exactly at the old right boundary.
    rows = [
        row("A", 103.001, 0.9),
        row("A", 108),
        row("A", 114),
        row("B", 101),
        row("C", 114.5),
    ]
    state, alerts = step(outage, "3", rows, [101, 115])
    kinds = {(a["id"], a["kind"]) for a in alerts}
    assert kinds == {
        ("A@103", "nominal distance changed >5%"),
        ("A@103", "crossed below 1 LD"),
        ("A@114", "new Tier 1/2 encounter entered 14-day window"),
        ("C@114.5", "new Tier 1/2 encounter entered 14-day window"),
        ("B@101", "Tier 1/2 encounter first seen in overlapping window"),
    }
    assert step(state, "3", rows, [101, 115]) == (state, [])
    assert step(state, "4", rows, [101, 115])[1] == []


def test_outside_current_not_admission():
    before, _ = step({}, "1", [], [100, 114])
    _, alerts = step(before, "2", [row("X", 115), row("Y", 100)], [101, 115])
    assert not alerts


def test_unknown_timing_does_not_identify_a_revision_or_new_pass():
    before, _ = step({}, "1", [row("A", 113.999, minutes=None)], [100, 114])
    _, alerts = step(before, "2", [row("A", 114.001)], [101, 115])
    assert not alerts
