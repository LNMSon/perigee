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
