import type { BundleFiles, Encounter } from "./types/perigee";
import { WatchlistRevisions } from "./WatchlistRevisions";
import "./triage-watchlist.css";

type Props = {
  bundle: BundleFiles;
  encounter: Encounter;
  onSelect: (id: string) => void;
};
const nullLabel = "Not reported";
export function Watchlist({ bundle, encounter, onSelect }: Props) {
  const snap = bundle["snapshot.json"],
    watch = bundle["sentry_watchlist.json"],
    alerts = bundle["risk_alerts.json"];
  const matches = snap.encounters.filter((e) => e.sentry === true),
    unknown = snap.encounters.filter((e) => e.sentry === null).length;
  return (
    <div className="tw" data-testid="watchlist">
      <div className="tw-kicker">Watchlist & revisions</div>
      <h2>{matches.length} matched <span className="tw-subhead">· {alerts.changes.length === 0 ? "no revisions" : `${alerts.changes.length} revision${alerts.changes.length === 1 ? "" : "s"}`} in this capture</span></h2>
      <p>Sentry lists possible future impacts, not impact predictions for these close approaches.</p>
      <section className="tw-section" aria-label="Encounter matches">
        <h3>Encounter matches <small> / {snap.encounters.length} passes</small></h3>
        <div className="tw-matches">
          {matches.map((e) => (
            <button
              type="button"
              data-testid="watch-match"
              key={e.id}
              aria-pressed={e.id === encounter.id}
              onClick={() => onSelect(e.id)}
            >
              <b>{e.des}</b>
              <span>
                {e.ld.toFixed(3)} LD · T{e.priority.tier}
              </span>
            </button>
          ))}
        </div>
        {!matches.length && <p>No confirmed matches in this edition.</p>}
        <p>
          Exact normalized designations matched against the complete summary,
          independently of Top 25 rank.{" "}
          {unknown > 0
            ? `${unknown} encounter(s) have unknown coverage.`
            : "No match means no entry in this summary, not zero risk."}
        </p>
      </section>
      <WatchlistRevisions alerts={alerts} />
      <details data-testid="sentry-ranking">
        <summary>Sentry Top 25 · {watch.entries.length} of {watch.count ?? "unknown"}</summary>
        <p>
          Ranked by cumulative Palermo, maximum Torino, then cumulative impact
          probability (IP), all descending; designation breaks ties. Missing
          values sort last. IP is a probability, not a percentage.
        </p>
        <div
          className="tw-scroll"
          role="region"
          tabIndex={0}
          aria-label="Sentry ranking, scroll horizontally for all fields"
        >
          <table data-testid="sentry-table">
            <thead>
              <tr>
                {[
                  "Rank",
                  "Designation",
                  "Full name",
                  "Impact years",
                  "Last observation",
                  "Palermo (cum.)",
                  "Torino (max.)",
                  "IP (cum.)",
                  "H (mag)",
                  "Diameter estimate (km)",
                  "Potential impacts",
                ].map((v) => (
                  <th scope="col" key={v}>
                    {v}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {watch.entries.map((s, i) => (
                <tr key={s.des}>
                  <td>{String(i + 1).padStart(2, "0")}</td>
                  <th scope="row">{s.des}</th>
                  {[
                    s.fullname,
                    s.years,
                    s.last_obs,
                    s.ps_cum,
                    s.ts_max,
                    s.ip,
                    s.h,
                    s.diameter,
                    s.n_imp,
                  ].map((v, j) => (
                    <td
                      key={j}
                      className={v === null ? "tw-missing" : undefined}
                    >
                      {v ?? nullLabel}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
