import { useMemo, useRef, useState } from "react";
import type { BundleFiles, Encounter, TrainedReport } from "./types/perigee";
import { loadMap, useAsset } from "./triageWatchlistAssets";
import "./triage-watchlist.css";

type Props = {
  bundle: BundleFiles;
  projectionVerified: boolean;
  encounter: Encounter;
  onSelect: (id: string) => void;
};
const colors = [
  "#66d9cf",
  "#79a7de",
  "#bab0db",
  "#7bc292",
  "#c6aa78",
  "#8aa9aa",
];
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
function ModelReport({ r }: { r: TrainedReport }) {
  return (
    <section className="tw-section" data-testid="model-report">
      <h3>Model report</h3>
      <dl className="tw-metrics">
        {[
          ["Training encounters", r.train.toLocaleString("en-US")],
          ["Evaluation encounters", r.evaluation.toLocaleString("en-US")],
          ["GMM components", r.k],
          ["Silhouette", r.silhouette.toFixed(3)],
          ["Davies–Bouldin", r.davies_bouldin.toFixed(2)],
          [
            "Distance-only rank correlation",
            r.proximity_baseline_rank_correlation.toFixed(3),
          ],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p>
        Oldest 80% fit the model; newest 20% evaluate it. Overlap limits
        separation: these are statistical profiles, not six distinct orbital
        populations. The 2D projection is for display, not physical distance.
      </p>
      <h4>Albedo sensitivity</h4>
      <table>
        <thead>
          <tr>
            <th>Albedo</th>
            <th>Spearman ρ</th>
            <th>Tier 1/2 retained</th>
          </tr>
        </thead>
        <tbody>
          {r.sensitivity.map((s) => (
            <tr key={s.p}>
              <th>{s.p.toFixed(2)}</th>
              <td>
                <meter
                  min={-1}
                  max={1}
                  value={s.spearman}
                  aria-label={`Spearman rank correlation at albedo ${s.p}`}
                />{" "}
                {s.spearman.toFixed(5)}
              </td>
              <td>
                {s.tier12_retention === null
                  ? "Not available"
                  : `${Math.round(s.tier12_retention * s.reference_tier12)}/${s.reference_tier12} (${100 * s.tier12_retention}%)`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Changing assumed reflectivity changes the H-derived diameter and energy
        proxy. Rank stability is measured against p = 0.14, not against impact
        outcomes.
      </p>
      <details>
        <summary>Training diagnostics and benchmarks</summary>
        <p>
          Training BIC (lower is better):{" "}
          {Object.entries(r.bic)
            .map(([k, v]) => `K${k} ${v.toFixed(1)}`)
            .join(" · ")}
          . The {r.receipt.months}-month corpus contains{" "}
          {r.receipt.count.toLocaleString("en-US")} encounters;{" "}
          {r.censored.toLocaleString("en-US")} time uncertainties were
          interval-censored.
        </p>
        <p>
          Highest held-out isolation: {r.top_anomaly.id.split("@")[0]} (
          {r.top_anomaly.raw.toFixed(4)} raw).
        </p>
        <table>
          <thead>
            <tr>
              <th>Benchmark</th>
              <th>LD</th>
              <th>Rarity %ile</th>
              <th>Priority</th>
            </tr>
          </thead>
          <tbody>
            {r.benchmarks.map((b) => (
              <tr key={b.id}>
                <th>{b.id.split("@")[0]}</th>
                <td>{b.ld.toFixed(3)}</td>
                <td>{b.percentile.toFixed(1)}</td>
                <td>{b.priority}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
export function Triage({
  bundle,
  projectionVerified,
  encounter,
  onSelect,
}: Props) {
  const [nearby, setNearby] = useState<Encounter[]>([]);
  const press = useRef<{ id: number; x: number; y: number } | null>(null);
  const snap = bundle["snapshot.json"],
    report = bundle["ai_model_report.json"];
  const source = snap.sources.find((s) => s.source === "cad")?.sha256;
  const asset = useAsset(loadMap);
  const projections =
    asset &&
    projectionVerified &&
    report.status === "trained" &&
    report.scoring.sha256 === asset.model &&
    source
      ? asset.editions[source]
      : undefined;
  const position = useMemo(() => {
    if (!asset || !projections) return undefined;
    const axes = [
      ...asset.references.map((r) => r.xy),
      ...Object.values(projections),
    ];
    const xx = axes.map((p) => p[0]),
      yy = axes.map((p) => p[1]);
    const xmin = Math.min(...xx),
      ymin = Math.min(...yy),
      sx = 596 / (Math.max(...xx) - xmin),
      sy = 285 / (Math.max(...yy) - ymin);
    return ([x, y]: [number, number]) =>
      [22 + (x - xmin) * sx, 315 - (y - ymin) * sy] as const;
  }, [asset, projections]);
  const rows = useMemo(
    () =>
      [...snap.encounters].sort(
        (a, b) => b.priority.total - a.priority.total || a.ld - b.ld,
      ),
    [snap],
  );
  const plotted = rows.filter((r) => projections?.[r.id]);
  return (
    <div className="tw" data-testid="triage">
      <h2>Encounter triage</h2>
      <p className="tw-intro">
        Compare this capture against historical encounters. Select a reticle or
        a register entry to inspect its tracking priority.
      </p>
      <div className="tw-split">
        <section aria-label="Feature map">
          <div className="tw-rule">
            <h3>Feature-space map</h3>
            <span>UMAP / 2D</span>
          </div>
          {asset && position && projections && report.status === "trained" ? (
            <>
              <svg
                className="tw-map"
                viewBox="0 0 640 340"
                role="group"
                aria-label="Historical feature space and selectable capture reticles"
                onPointerDown={(e) => {
                  press.current =
                    e.isPrimary && e.button === 0
                      ? { id: e.pointerId, x: e.clientX, y: e.clientY }
                      : null;
                }}
                onPointerCancel={() => {
                  press.current = null;
                }}
                onPointerUp={(event) => {
                  const start = press.current;
                  press.current = null;
                  if (
                    !start ||
                    start.id !== event.pointerId ||
                    Math.hypot(
                      event.clientX - start.x,
                      event.clientY - start.y,
                    ) > 8
                  )
                    return;
                  // Resolve a 44 CSS pixel target around the true position,
                  // not whichever SVG glyph happens to paint last.
                  const matrix = event.currentTarget.getScreenCTM();
                  if (!matrix) return;
                  const hits = plotted.filter((r) => {
                    const [x, y] = position(projections[r.id]!);
                    const p = new DOMPoint(x, y).matrixTransform(matrix);
                    return (
                      Math.abs(p.x - event.clientX) <= 22 &&
                      Math.abs(p.y - event.clientY) <= 22
                    );
                  });
                  setNearby(hits.length > 1 ? hits : []);
                  if (hits.length === 1) onSelect(hits[0]!.id);
                }}
              >
                <defs>
                  <pattern
                    id="tw-grid"
                    width="40"
                    height="40"
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d="M40 0H0V40"
                      fill="none"
                      stroke="#263a40"
                      strokeWidth=".7"
                    />
                  </pattern>
                </defs>
                <rect width="640" height="340" fill="url(#tw-grid)" />
                {asset.references.map((p) => {
                  const [x, y] = position(p.xy);
                  return (
                    <circle
                      data-testid="reference-point"
                      aria-hidden="true"
                      key={p.id}
                      cx={x}
                      cy={y}
                      r="2.3"
                      fill={colors[report.labels.indexOf(p.label)]}
                      opacity=".75"
                    />
                  );
                })}
                {plotted.map((r) => {
                  const [x, y] = position(projections[r.id]!);
                  const active = r.id === encounter.id;
                  return (
                    <g
                      key={r.id}
                      data-testid="encounter-reticle"
                      className="tw-reticle"
                      transform={`translate(${x} ${y})`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Inspect ${r.des}, tier ${r.priority.tier}`}
                      aria-pressed={active}
                      onClick={(e) => {
                        if (e.detail === 0) onSelect(r.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelect(r.id);
                        }
                      }}
                    >
                      <title>
                        {r.des} · {r.priority.total}/100
                      </title>
                      <rect
                        x="-11"
                        y="-11"
                        width="22"
                        height="22"
                        fill="transparent"
                      />
                      <path
                        d="M-7 -2v-5h5 M2 -7h5v5 M7 2v5H2 M-2 7h-5V2"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={active ? 2.5 : 1.5}
                      />
                      {active && <circle r="2" fill="currentColor" />}
                    </g>
                  );
                })}
              </svg>
              {nearby.length > 1 && (
                <fieldset className="tw-nearby">
                  <legend>Choose an encounter at this position</legend>
                  {nearby.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => {
                        onSelect(r.id);
                        setNearby([]);
                      }}
                    >
                      {r.des}
                    </button>
                  ))}
                </fieldset>
              )}
              <div className="tw-caption">
                {asset.references.length} historical references ·{" "}
                {plotted.length} capture reticles · arbitrary axes
              </div>
              <ul className="tw-legend" aria-label="Cluster centroid profiles">
                {report.labels.map((l, i) => (
                  <li key={l}>
                    <i style={{ background: colors[i] }} />
                    {l}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>
              No verified display projection for this edition. Scores remain
              available in the register.
            </p>
          )}
        </section>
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
      </div>
      <section className="tw-section" aria-label="Selected priority breakdown">
        <div className="tw-rule">
          <h3>{encounter.des}</h3>
          <strong>
            Tier {encounter.priority.tier} · {encounter.priority.total} / 100
          </strong>
        </div>
        <p>
          {encounter.ai
            ? `Cluster centroid: ${encounter.ai.cluster}. Isolation percentile ${encounter.ai.percentile.toFixed(2)}: this encounter scores at least as unusual as ${encounter.ai.percentile.toFixed(2)}% of training encounters.`
            : "No model inference is available."}{" "}
          Tracking priority is not impact probability.
        </p>
        {factors.map(([k, max, note]) => (
          <div className="tw-factor" key={k} data-testid="priority-factor">
            <b>{k}</b>
            <span className="tw-meter">
              <i
                style={{
                  width: `${(100 * encounter.priority.components[k]) / max}%`,
                }}
              />
            </span>
            <strong>
              {encounter.priority.components[k]} / {max}
            </strong>
            <span>{note}</span>
          </div>
        ))}
        <p>{encounter.priority.reasons.join(" ")}</p>
      </section>
      {report.status === "trained" ? (
        <ModelReport r={report} />
      ) : (
        <p>Model report unavailable: model is untrained.</p>
      )}
    </div>
  );
}
