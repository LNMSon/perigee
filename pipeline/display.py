"""Operational display v2: bind already verified bytes, without distributing history to clients."""
from datetime import datetime
from .config import AU, LD, ROOT, digest, load
from .risk_diff import compact_sentry, encounter_pairs
from .score_ai import infer, minutes, priority


def receipt(files, docs):
    snap = docs['snapshot.json']
    report = docs['ai_model_report.json']
    model_path = ROOT / 'ai/artifacts/triage.json'
    if (files['ai_model_report.json']['sha256'] != digest((ROOT / 'ai/report/ai_model_report.json').read_bytes()) or
            report['scoring']['sha256'] != digest(model_path.read_bytes()) or
            report['scoring']['bytes'] != model_path.stat().st_size):
        raise ValueError('unsupported model/report pair')
    model = load(model_path)
    history = docs['risk_history.json']
    watch = docs['sentry_watchlist.json']
    clocks = {}
    for name in ('cad', 'sentry'):
        sources = [s for s in snap['sources'] if s['source'] == name]
        if len(sources) != 1 or not sources[0]['clock'] or datetime.fromisoformat(sources[0]['clock']).utcoffset() is None:
            raise ValueError('ambiguous or undated source: ' + name)
        clocks[name] = sources[0]
        if history['baselines'][name]['clock'] != sources[0]['clock']:
            raise ValueError('revision baseline clock mismatch')
    rows = snap['encounters']
    cad_baseline = history['baselines']['cad']
    sentry = history['baselines']['sentry']['rows']
    listed = {s['des'] for s in sentry}
    previous_by_designation = {}
    for previous in cad_baseline['rows']:
        previous_by_designation.setdefault(previous['des'], []).append(previous)
    current_by_designation = {}
    for row in rows:
        current_by_designation.setdefault(row['des'], []).append(row)
    matched_cad = {}
    for des, current_rows in current_by_designation.items():
        pair_rows = [dict(row, uncertainty_min=minutes(row['t_sigma_f'])) for row in current_rows]
        pairs = list(encounter_pairs(previous_by_designation.get(des, []), pair_rows))
        if len(pairs) != len(current_rows):
            raise ValueError('ambiguous revised CAD passage: ' + des)
        for row, previous, _ in pairs:
            stable_id, stable_jd = (previous['id'], previous['jd']) if previous else (row['id'], row['jd'])
            matched_cad[stable_id] = dict(
                id=stable_id, des=row['des'], jd=stable_jd, ld=row['ld'],
                tier=row['priority']['tier'], uncertainty_min=row['uncertainty_min'],
            )
    current_cad = [matched_cad.get(row['id']) for row in cad_baseline['rows']]
    alerts = docs['risk_alerts.json']
    changes, retained = alerts['changes'], history['alerts']
    if (len(rows) != len(cad_baseline['rows']) or current_cad != cad_baseline['rows'] or
            cad_baseline['window'] != snap['window_jd_tdb'] or
            len(sentry) != watch['count'] or compact_sentry(watch['entries']) != sentry[:25] or
            alerts['history'] != retained or
            (changes and retained[-min(len(changes), 250):] != changes[-250:])):
        raise ValueError('display inconsistent with publisher history')
    for row in rows:
        if (row['id'] != f"{row['des']}@{row['jd']}" or
                not 0 <= row['min_au'] <= row['au'] <= row['max_au'] or
                any(row[p+'km'] != row[p+'au'] * AU or row[p+'ld'] != row[p+'km'] / LD
                    for p in ('', 'min_', 'max_')) or
                row['corridor_km'] != (row['max_au'] - row['min_au']) * AU or
                row['within_7d'] != (row['jd'] < snap['window_jd_tdb'][0] + 7)):
            raise ValueError('inconsistent CAD quantities: ' + row['id'])
        ai = infer(model, row)
        if (ai != row['ai'] or row['sentry'] != (row['des'] in listed) or
                priority(row, row['sbdb'], row['sentry'], ai['percentile']) != row['priority']):
            raise ValueError('inconsistent model/priority: ' + row['id'])
    # ASCII, byte-defined framing. Includes the unrequested history descriptor.
    ledger = ''.join(f"{n}:{files[n]['bytes']}:{files[n]['sha256']}\n" for n in sorted(files))
    return {'publication': digest(ledger.encode()), 'model': report['scoring']['sha256'],
            'cad': clocks['cad']['sha256'], 'clock': clocks['cad']['clock'], 'rows': len(rows)}
