"""Operational display v2: bind already verified bytes, without distributing history to clients."""
from datetime import datetime
from .config import AU, LD, ROOT, digest, load
from .risk_diff import compact_cad, compact_sentry
from .score_ai import infer, priority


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
    sentry = history['baselines']['sentry']['rows']
    listed = {s['des'] for s in sentry}
    if (compact_cad(rows) != history['baselines']['cad']['rows'] or
            history['baselines']['cad']['window'] != snap['window_jd_tdb'] or
            len(sentry) != watch['count'] or compact_sentry(watch['entries']) != sentry[:25] or
            docs['risk_alerts.json']['history'] != history['alerts']):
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
