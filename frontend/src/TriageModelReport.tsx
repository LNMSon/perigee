import type { TrainedReport } from "./types/perigee";
export function ModelReport({ r }: { r: TrainedReport }) {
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
