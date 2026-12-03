import shutil, subprocess
import pytest
from pipeline.config import ROOT, load
from pipeline.publish import publish, verify
from pipeline.risk_diff import update

F = ROOT / "frontend/public/bundle"


def test_real_sentry_revision():
    prev = load(ROOT / "frontend/public/archive/risk_history.json")["baselines"][
        "sentry"
    ]
    curr = load(F / "risk_history.json")["baselines"]["sentry"]
    from pipeline.config import digest
    from pipeline.schemas import sentry
    from pipeline.risk_diff import compact_sentry

    raw = ROOT / "pipeline/tests/fixtures/sentry_20261203.json"
    receipt = next(
        r for r in load(F / "snapshot.json")["sources"] if r["source"] == "sentry"
    )
    assert digest(raw.read_bytes()) == receipt["sha256"]
    assert compact_sentry(sentry(load(raw))) == curr["rows"]
    old, _ = update({}, "sentry", "Mode S v2", prev["clock"], prev["rows"])
    _, changes = update(old, "sentry", "Mode S v2", curr["clock"], curr["rows"])
    assert len(changes) == 36
    assert any(
        x["id"] == "2008 JL3"
        and x["kind"] == "ip"
        and x["before"] == 0.0001658147615
        and x["after"] == 0.0001713339431
        for x in changes
    )
    assert any(
        x["id"] == "2010 VQ" and x["kind"] == "left published summary" for x in changes
    )


def test_parentless_compare_and_swap(tmp_path, monkeypatch):
    remote = tmp_path / "remote.git"
    work = tmp_path / "work"
    work.mkdir()
    monkeypatch.chdir(work)

    def git(*args):
        return subprocess.check_output(["git", *map(str, args)], text=True).strip()

    git("init", "--bare", "-b", "main", remote)
    git("init", "-b", "main")
    one = publish(F, str(remote), "")
    ref = "refs/heads/data-feed"
    assert git("--git-dir", remote, "rev-list", "--parents", "-1", ref) == one
    with pytest.raises(ValueError, match="stale expected"):
        publish(F, str(remote), "f" * 40)
    assert git("--git-dir", remote, "rev-parse", ref) == one
    monkeypatch.setenv("GIT_COMMITTER_DATE", "2001-01-01T00:00:00Z")
    two = publish(F, str(remote), one)
    assert two != one and git("--git-dir", remote, "rev-list", "--parents", "-1", ref) == two
    with pytest.raises(ValueError, match="stale expected"):
        publish(F, str(remote), one)
    assert git("--git-dir", remote, "rev-parse", ref) == two
    assert git("--git-dir", remote, "for-each-ref", "--format=%(refname)") == ref
    bad = tmp_path / "bad"
    shutil.copytree(F, bad)
    (bad / "snapshot.json").write_text("{}")
    with pytest.raises(ValueError):
        publish(bad, str(remote), one)


def test_fixture_not_publishable():
    with pytest.raises(ValueError):
        verify(ROOT / "frontend/public/archive", True)


def test_bundle_scientific_contracts():
    verify(F, True)
    s = load(F / "snapshot.json")
    t = load(F / "trajectories.json")
    model = load(F / "ai_model_report.json")
    assert len(t["tracks"]) == 6
    from pipeline.score_ai import infer

    m = load(ROOT / "ai/artifacts/triage.json")
    from pipeline.config import digest

    assert (
        digest((ROOT / "ai/artifacts/triage.json").read_bytes())
        == model["scoring"]["sha256"]
    )
    assert model["receipt"]["count"] == model["train"] + model["evaluation"]
    for r in s["encounters"]:
        assert (
            infer(m, r) == r["ai"]
            and sum(r["priority"]["components"].values()) == r["priority"]["total"]
        )
    for tr in t["tracks"]:
        r = next(r for r in s["encounters"] if r["id"] == tr["id"])
        samples = tr["samples"]
        assert (
            len(samples) == 49
            and len(tr["six_hour_jds"]) == 9
            and all(len(v["velocity_km_s"]) == 3 for v in samples)
        )
        assert (
            abs(samples[0]["jd"] - r["jd"] + 1) < 1e-7
            and abs(samples[-1]["jd"] - r["jd"] - 1) < 1e-7
        )
