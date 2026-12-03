import { useMemo } from "react";
import type { BundleFiles, Encounter } from "./types/perigee";
import { ModelReport } from "./TriageModelReport";
import { TriageMap } from "./TriageMap";
import "./triage-watchlist.css";

type Props = {
  bundle: BundleFiles;
  projectionVerified: boolean;
  encounter: Encounter;
  onSelect: (id: string) => void;
};
const factors = [
  [
    "proximity",
    40,
    "40 within 42,164 km; otherwise 32 below 1 LD, 20 through 5 LD, or 8 farther out.",
  ],
  [
    "size",
    20,
    "Diameter contributes linearly up to 300 m. Uses a source diameter first, then an H/albedo estimate.",
  ],
  [
    "uncertainty",
    15,
    "Uses the larger of the distance corridor / nominal distance and orbit condition / 9, capped at one.",
  ],
  [
    "evidence",
    15,
    "8 for a Sentry listing, 4 for a PHA flag, and 3 for MOID ≤ 0.05 AU. Missing evidence adds no points.",
  ],
  [
    "anomaly",
    10,
    "Training-calibrated isolation percentile divided by ten, rounded. Unusual does not mean dangerous.",
  ],
] as const;
export function Triage({
  bundle,
  projectionVerified,
  encounter,
  onSelect,
}: Props) {
  const snap = bundle["snapshot.json"],
    report = bundle["ai_model_report.json"];
  const rows = useMemo(
    () =>
      [...snap.encounters].sort(
        (a, b) => b.priority.total - a.priority.total || a.ld - b.ld,
      ),
    [snap],
  );
  return (
    <div className="tw" data-testid="triage">
      <div className="tw-kicker">Encounter triage</div>
      <section aria-label="Selected priority breakdown">
        <h2>{encounter.des}</h2>
        <p className="tw-score"><strong>{encounter.priority.total} / 100</strong> tracking priority · Tier {encounter.priority.tier}</p>
        <div className="tw-factors">
          {factors.map(([key, max]) => (
            <div key={key} className="tw-factor" data-testid="priority-factor">
              <b>{key}</b><strong>{encounter.priority.components[key]} <small>/ {max}</small></strong>
              <span className="tw-meter"><i style={{width:`${100 * encounter.priority.components[key] / max}%`}} /></span>
            </div>
          ))}
        </div>
        <p className={encounter.ai && encounter.ai.percentile >= 99 ? "rare-percentile" : undefined}>{encounter.ai
          ? `Isolation percentile ${encounter.ai.percentile.toFixed(2)}: roughly the top ${(100 - encounter.ai.percentile).toFixed(1)}% by unusualness among training encounters. This measures rarity, not danger.`
          : "No model inference is available."} Tracking priority is not impact probability.</p>
        <details><summary>How the score adds up</summary>
          <p>{encounter.priority.reasons.join(" ")} {encounter.ai && `Cluster centroid: ${encounter.ai.cluster}.`}</p>
          <dl>{factors.map(([key, , note]) => <div key={key}><dt>{key}</dt><dd>{note}</dd></div>)}</dl>
        </details>
      </section>
      <div className="tw-split">
        <section>
          <div className="tw-rule">
            <h3>Priority register</h3>
            <span>{rows.length} records</span>
          </div>
          <div className="tw-register" aria-label="Select encounter">
            {rows.map((r, i) => (
              <button
                type="button"
                key={r.id}
                data-testid="triage-entry"
                aria-pressed={r.id === encounter.id}
                onClick={() => onSelect(r.id)}
              >
                <small>{String(i + 1).padStart(2, "0")}</small>
                <b>{r.des}</b>
                <span>
                  T{r.priority.tier} / {r.priority.total}
                </span>
              </button>
            ))}
          </div>
        </section>
        <TriageMap {...{ bundle, projectionVerified, encounter, onSelect, rows }} />
      </div>
      {report.status === "trained" ? (
        <ModelReport r={report} />
      ) : (
        <p>Model report unavailable: model is untrained.</p>
      )}
    </div>
  );
}
