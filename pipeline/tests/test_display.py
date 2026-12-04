import json
import shutil

import pytest

from pipeline.config import ROOT, digest, save
from pipeline.publish import seal, verify


@pytest.mark.parametrize('member,mutate', [
    ('snapshot', lambda d: d['encounters'][0].update(v_rel=51)),
    ('snapshot', lambda d: d['encounters'][-1].update(max_ld=100)),
    ('ai_model_report', lambda d: d['scoring'].update(sha256='0'*64)),
    ('sentry_watchlist', lambda d: d.update(count=1)),
    ('risk_history', lambda d: d['baselines']['cad'].update(rows=[])),
])
def test_changed_input_cannot_receive_display_receipt(tmp_path, member, mutate):
    shutil.copytree(ROOT/'frontend/public/bundle', tmp_path, dirs_exist_ok=True)
    path = tmp_path/(member+'.json')
    doc = json.loads(path.read_bytes())
    mutate(doc)
    save(path, doc)
    marker = tmp_path/'manifest.json'
    manifest = json.loads(marker.read_bytes())
    manifest['files'][path.name] = {'bytes': path.stat().st_size, 'sha256': digest(path.read_bytes())}
    save(marker, manifest)
    with pytest.raises(ValueError):
        seal(tmp_path)
    assert json.loads(marker.read_bytes()) == manifest


def test_sealed_receipt_is_verified_not_silently_regenerated(tmp_path):
    shutil.copytree(ROOT/'frontend/public/bundle', tmp_path, dirs_exist_ok=True)
    seal(tmp_path)
    marker = tmp_path/'manifest.json'
    manifest = json.loads(marker.read_bytes())
    assert manifest['schema'] == 2
    manifest['display']['rows'] += 1
    save(marker, manifest)
    with pytest.raises(ValueError, match='display receipt'):
        verify(tmp_path, True)


def _rewrite_member(folder, name, mutate):
    from pipeline.config import load

    path = folder / f'{name}.json'
    doc = json.loads(path.read_bytes())
    mutate(doc)
    save(path, doc)
    manifest = load(folder / 'manifest.json')
    manifest['files'][path.name] = {
        'bytes': path.stat().st_size,
        'sha256': digest(path.read_bytes()),
    }
    save(folder / 'manifest.json', manifest)


def test_revised_cad_epoch_keeps_stable_pass_identity(tmp_path):
    shutil.copytree(ROOT/'frontend/public/bundle', tmp_path, dirs_exist_ok=True)
    snap_path = tmp_path/'snapshot.json'
    snap = json.loads(snap_path.read_bytes())
    row = next(r for r in snap['encounters'] if r['des'] == '2026 WB4')
    old_id = row['id']
    row['jd'] += 0.000001
    row['id'] = f"{row['des']}@{row['jd']}"
    save(snap_path, snap)
    trajectories_path = tmp_path/'trajectories.json'
    tracks = json.loads(trajectories_path.read_bytes())
    for group in tracks['tracks'] + tracks['gaps']:
        if group['id'] == old_id:
            group['id'] = row['id']
    save(trajectories_path, tracks)
    from pipeline.config import load
    manifest = load(tmp_path/'manifest.json')
    for name in ('snapshot.json', 'trajectories.json'):
        path = tmp_path/name
        manifest['files'][name] = {'bytes': path.stat().st_size, 'sha256': digest(path.read_bytes())}
    save(tmp_path/'manifest.json', manifest)
    seal(tmp_path)
    verify(tmp_path, True)


def test_sentry_change_must_match_retained_history(tmp_path):
    shutil.copytree(ROOT/'frontend/public/bundle', tmp_path, dirs_exist_ok=True)
    _rewrite_member(
        tmp_path, 'risk_alerts',
        lambda doc: doc['changes'].append({
            'source': 'sentry', 'kind': 'entered published summary', 'id': '2026 WB4',
            'before': None, 'after': None, 'previous_clock': '2026-12-03T00:00:00+00:00',
            'clock': '2026-12-03T01:00:00+00:00',
        }),
    )
    with pytest.raises(ValueError, match='display inconsistent with publisher history'):
        seal(tmp_path)
