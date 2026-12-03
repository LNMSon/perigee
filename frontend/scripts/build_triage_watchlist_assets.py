"""Offline: PYTHONPATH=. NUMBA_NUM_THREADS=1 python frontend/scripts/build_triage_watchlist_assets.py"""
import json
from pathlib import Path
from hashlib import sha256

import numpy as np
from ai.project import transform
from pipeline.publish import verify
from pipeline.risk_diff import update

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / 'frontend/public'
OUT = ROOT / 'frontend/src/triage-watchlist-data'


def load(path):
    return json.loads(path.read_bytes())


def main():
    model = ROOT / 'ai/artifacts/triage.json'
    display = load(ROOT / 'ai/artifacts/display.json')
    digest = sha256(model.read_bytes()).hexdigest()
    assert display['method'] == 'UMAP' and len(display['points']) == 600
    chart = dict(model=digest, references=display['points'], editions={})
    state, receipts = {}, []
    for folder in (PUBLIC / 'archive', PUBLIC / 'bundle'):
        verify(folder, operational=folder.name == 'bundle')
        snapshot = load(folder / 'snapshot.json')
        report = load(folder / 'ai_model_report.json')
        assert report['scoring']['sha256'] == digest
        sources = {s['source']: s for s in snapshot['sources'] if s['target'] is None}
        rows = snapshot['encounters']
        xy = transform(rows)  # also verifies reproduced reference coordinates
        assert xy.shape == (len(rows), 2) and np.isfinite(xy).all()
        chart['editions'][sources['cad']['sha256']] = {r['id']: p.tolist() for r, p in zip(rows, xy, strict=True)}
        baseline = load(folder / 'risk_history.json')['baselines']['sentry']
        count = load(folder / 'sentry_watchlist.json')['count']
        assert len({r['des'] for r in baseline['rows']}) == len(baseline['rows']) == count
        scope = baseline['scope'].split(':', 1)[1]
        assert scope == 'complete Mode S v2.0' and baseline['clock'] == sources['sentry']['clock']
        state, changes = update(state, 'sentry', scope, baseline['clock'], baseline['rows'])
        receipts.append(dict(count=count, clock=baseline['clock'], sha256=sources['sentry']['sha256']))
    assert len(changes) == 36
    OUT.mkdir(exist_ok=True)
    for name, data in [('map', chart), ('replay', dict(receipts=receipts, changes=changes))]:
        (OUT / f'{name}.json').write_text(json.dumps(data, allow_nan=False, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main()
