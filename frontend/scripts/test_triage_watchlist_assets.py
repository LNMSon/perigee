"""Guard the UI's pinned scientific evidence; run from repository root."""
import json
from collections import Counter
from pathlib import Path

from pipeline.risk_diff import update

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / 'frontend/public'
DATA = ROOT / 'frontend/src/triage-watchlist-data'


def load(path):
    return json.loads(path.read_bytes())


def test_reference_and_projections_cover_exact_source_ids():
    assert (DATA / 'map.json').exists(), 'no immutable map'
    m = load(DATA / 'map.json')
    assert m['references'] == load(ROOT / 'ai/artifacts/display.json')['points']
    for name in ('bundle', 'archive'):
        snapshot = load(PUBLIC / name / 'snapshot.json')
        cad = next(s for s in snapshot['sources'] if s['source'] == 'cad')
        points = m['editions'][cad['sha256']]
        assert points.keys() == {r['id'] for r in snapshot['encounters']}
        assert all(len(xy) == 2 and all(abs(x) < 1000 for x in xy) for xy in points.values())


def test_replay_matches_complete_baselines_not_the_top_25():
    assert (DATA / 'replay.json').exists(), 'no immutable replay'
    replay = load(DATA / 'replay.json')
    state = {}
    for name in ('archive', 'bundle'):
        baseline = load(PUBLIC / name / 'risk_history.json')['baselines']['sentry']
        assert baseline['scope'].split(':', 1)[1] == 'complete Mode S v2.0'
        state, changes = update(state, 'sentry', 'complete Mode S v2.0', baseline['clock'], baseline['rows'])
    assert replay['changes'] == changes
    assert Counter(a['kind'] for a in changes) == {'ps_cum': 21, 'ip': 9, 'entered published summary': 5, 'left published summary': 1}
