import type { BundleFiles, Manifest } from './types/perigee';

// A model release identity, not an edition allowlist. New rows reuse the same fit.
export const reportDigest = 'fa69ed5362ac9f1464b9082ba027c25a74aa4eb3d518d3a818e5e12be7ff0a2f';
export const ledger = (files: Manifest['files']) => Object.entries(files).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
  .map(([name,f]) => `${name}:${f.bytes}:${f.sha256}\n`).join('');

// Python's round-to-nearest-even is part of the fitted priority definition.
const round = (n:number) => n%1===0.5 ? 2*Math.round(n/2) : Math.round(n);
export function checkReceipt(value: unknown, publication: string, files: Manifest['files'], data: BundleFiles) {
  const snap = data['snapshot.json'], report = data['ai_model_report.json'];
  const cad = snap.sources.filter(s=>s.source==='cad');
  if (cad.length !== 1 || !cad[0]?.clock || !Number.isFinite(Date.parse(cad[0].clock)) || report.status!=='trained' || files['ai_model_report.json'].sha256!==reportDigest)
    throw Error('Unsupported report or ambiguous capture clock');
  const expected = { publication, model:report.scoring.sha256, cad:cad[0].sha256, clock:cad[0].clock, rows:snap.encounters.length };
  if (!value || typeof value!=='object' || Object.keys(value).length!==Object.keys(expected).length ||
      !Object.entries(expected).every(([key,v])=>(value as Record<string,unknown>)[key]===v)) throw Error('Display receipt mismatch');
  const alerts = data['risk_alerts.json'];
  const retained = alerts.history;
  const changes = alerts.changes;
  const suffix = changes.slice(-250);
  if (changes.length > 0 && JSON.stringify(retained.slice(-suffix.length)) !== JSON.stringify(suffix))
    throw Error('Sentry changes disagree with retained revision history');
  for (const r of snap.encounters) {
    const {total,tier,components} = r.priority;
    const diameter = r.diameter_km || r.sbdb?.diameter_km || r.h_diameters_km[1];
    const width = r.km ? r.corridor_km/r.km : 1;
    if (!r.ai || !report.labels.includes(r.ai.cluster) || !(r.ai.percentile>=0 && r.ai.percentile<=100) ||
        components.proximity !== (r.km<=42164?40:r.ld<1?32:r.ld<=5?20:8) ||
        components.size !== (diameter==null?0:Math.min(20,round(20*Math.min(1,diameter/.3)))) ||
        components.uncertainty !== Math.min(15,Math.max(round(15*Math.min(1,width)),round(15*(r.sbdb?.condition??0)/9))) ||
        components.evidence !== (r.sentry?8:0)+(r.sbdb?.pha?4:0)+(r.sbdb?.moid_au!=null && r.sbdb.moid_au<=.05?3:0) ||
        components.anomaly !== round(r.ai.percentile/10) ||
        total !== Object.values(components).reduce((a,b)=>a+b,0) || tier!==(total>=70?1:total>=50?2:total>=30?3:4) ||
        !(r.min_au<=r.au && r.au<=r.max_au) || r.km!==r.au*149597870.7 || r.ld!==r.km/384400 ||
        r.min_km!==r.min_au*149597870.7 || r.max_km!==r.max_au*149597870.7 ||
        r.min_ld!==r.min_km/384400 || r.max_ld!==r.max_km/384400 || r.corridor_km!==(r.max_au-r.min_au)*149597870.7 ||
        r.within_7d!==(r.jd<snap.window_jd_tdb[0]+7) ||
        r.id!==`${r.des}@${r.jd}` && !(r.id.startsWith(r.des+'@') && Number(r.id.slice(r.des.length+1))===r.jd)) throw Error('Inconsistent encounter: '+r.id);
  }
}
