import { useState } from "react";
import type { Alert, BundleFiles, Encounter } from "./types/perigee";
import { loadReplay, useAsset } from "./triageWatchlistAssets";
import "./triage-watchlist.css";

type Props = {
  bundle: BundleFiles;
  encounter: Encounter;
  onSelect: (id: string) => void;
};
const label: Record<string, string> = {
  ip: "Cumulative impact probability",
  ps_cum: "Cumulative Palermo",
  ts_max: "Maximum Torino",
};
const nullLabel = "Not reported";
function Timeline({
  rows,
}: {
  rows: readonly (Pick<
    Alert,
    "before" | "after" | "clock" | "previous_clock" | "id" | "kind"
  > & { source: string })[];
}) {
  return (
    <ol className="tw-log" data-testid="alert-list">
      {rows.map((a, i) => (
        <li key={`${a.clock}/${a.kind}/${a.id}/${i}`} data-testid="alert-row">
          <span className="tw-event-index">
            {String(i + 1).padStart(2, "0")}
          </span>
          <div>
            <b>{a.id}</b>
            <span>{label[a.kind] ?? a.kind}</span>
          </div>
          <div>
            {a.before !== null || a.after !== null ? (
              <span>
                {a.before ?? "—"} → {a.after ?? "—"}
              </span>
            ) : (
              <span>Membership change</span>
            )}
            <small>
              {a.source.toUpperCase()} · <time>{a.previous_clock}</time> →{" "}
              <time>{a.clock}</time>
            </small>
          </div>
        </li>
      ))}
    </ol>
  );
}
export function Watchlist({ bundle, encounter, onSelect }: Props) {
  const [view, setView] = useState<"changes" | "history" | "replay">("changes");
  const snap = bundle["snapshot.json"],
    watch = bundle["sentry_watchlist.json"],
    alerts = bundle["risk_alerts.json"];
  const matches = snap.encounters.filter((e) => e.sentry === true),
    unknown = snap.encounters.filter((e) => e.sentry === null).length;
  const replay = useAsset(loadReplay);
  const rows = view === "replay" ? replay?.changes : alerts[view];
  return (
    <div className="tw" data-testid="watchlist">
      <h2>Watchlist & revisions</h2>
      <p className="tw-intro">
        Track what changed between source captures. A Sentry entry describes a
        possible future impact horizon, not an impact prediction for the close
        approach shown here.
      </p>
      <section className="tw-section">
        <div className="tw-rule">
          <h3>Revision log</h3>
          <span>CAD + SENTRY</span>
        </div>
        <div
          className="tw-switch"
          role="group"
          aria-label="Revision log source"
        >
          {(
            [
              ["changes", "This capture", alerts.changes.length],
              ["history", "Retained history", alerts.history.length],
              ["replay", "Historical replay", replay?.changes.length ?? "—"],
            ] as const
          ).map(([v, t, n]) => (
            <button
              type="button"
              key={v}
              data-testid={`log-${v}`}
              aria-pressed={v === view}
              onClick={() => setView(v)}
            >
              {t} <b>{n}</b>
            </button>
          ))}
        </div>
        {view === "replay" && replay ? (
          <div className="tw-replay">
            <strong>Archived comparison · 30 Nov → 03 Dec 2026</strong>
            <p>
              Independent replay of two complete, verified Sentry Mode S v2.0
              summaries (
              {replay.receipts
                .map((r) => r.count.toLocaleString("en-US"))
                .join(" → ")}{" "}
              entries). Not current alerts. CAD windows have different scopes
              and were not compared.
            </p>
            <p>
              {Object.entries(
                replay.changes.reduce<Record<string, number>>((counts, a) => {
                  counts[a.kind] = (counts[a.kind] ?? 0) + 1;
                  return counts;
                }, {}),
              )
                .map(([k, n]) => `${n} ${label[k] ?? k}`)
                .join(" · ")}
            </p>
          </div>
        ) : null}
        {!rows ? (
          <p role="status">
            {replay === undefined
              ? "Verifying archived comparison…"
              : "Historical replay unavailable: its asset could not be verified."}
          </p>
        ) : rows.length ? (
          <Timeline rows={rows} />
        ) : (
          <div className="tw-empty" role="status">
            <b>
              {view === "history"
                ? "No retained revisions"
                : "No changes recorded in this capture"}
            </b>
            <p>
              A first complete baseline emits no alerts. An empty log does not
              establish that the sky is unchanged.
            </p>
          </div>
        )}
        <details>
          <summary>Trigger rules & comparison windows</summary>
          <ul className="tw-notes">
            <li>
              Compare strictly newer complete captures of the same source
              version and scope. An unavailable source cannot clear its
              baseline. Retained history is capped at 250 changes.
            </li>
            <li>
              The operational CAD window covers 14 calendar dates from the run’s
              UTC date, start inclusive and end exclusive in JD TDB. A
              previously unmatched Tier 1/2 pass is labeled “first seen in
              overlapping window” if its epoch falls inside the prior window;
              otherwise it “entered 14-day window.” Neither means discovery.
            </li>
            <li>
              Pair identical designation and epoch first. A shifted pass must be
              the unique mutually compatible same-designation match with known,
              overlapping time uncertainties. Ambiguous or unbounded
              associations do not establish a revision.
            </li>
            <li>
              For a matched pass: nominal distance changes strictly more than 5%
              from a positive previous value, or moves from ≥1 LD to &lt;1 LD.
              The boundaries ±5% do not trigger a distance change.
            </li>
            <li>
              Compare all Mode S designations, not just the Top 25. Entry and
              exit flag published-summary membership only. Changed non-null
              cumulative IP, cumulative Palermo or maximum Torino values each
              trigger separately. A missing value is not zero; leaving the
              summary is not independently confirmed risk removal.
            </li>
          </ul>
        </details>
      </section>
      <section className="tw-section">
        <div className="tw-rule">
          <h3>Encounter matches</h3>
          <span>
            {matches.length} matched / {snap.encounters.length} passes
          </span>
        </div>
        <p>
          Exact normalized designations matched against the complete summary,
          independently of Top 25 rank.{" "}
          {unknown > 0
            ? `${unknown} encounter(s) have unknown coverage.`
            : "No match means no entry in this summary, not zero risk."}
        </p>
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
      </section>
      <section className="tw-section">
        <div className="tw-rule">
          <h3>Sentry Top 25</h3>
          <span>
            {watch.entries.length} / {watch.count ?? "unknown"}
          </span>
        </div>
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
      </section>
    </div>
  );
}
