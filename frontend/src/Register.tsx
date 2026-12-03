import { useState } from "react";
import type { BundleFiles, Encounter, Source } from "./types/perigee";
import { SHELLS } from "./radarMath";
const n = (v: number | null | undefined, d = 0) =>
  v == null
    ? "Unavailable"
    : v.toLocaleString("en-US", {
        maximumFractionDigits: d,
        minimumFractionDigits: d,
      });
export function CadRange({ row: r }: { row: Encounter }) {
  const extent = r.max_km - r.min_km,
    maxRadius = Math.max(r.max_km, 384400) * 1.04,
    x = (km: number) => 30 + 540 * km / maxRadius;
  return (
    <section className="cad-range">
      <h2>CAD distance interval</h2>
      <p>
        No vector available. Only scalar geocentric distances are known;
        direction and trajectory cannot be recovered.
      </p>
      <svg
        viewBox="0 0 600 120"
        aria-label="Linear distances from Earth's center: GEO 42,164 km, mean lunar distance 384,400 km, and the CAD interval"
        role="img"
      >
        <path d="M30 65H570" fill="none" stroke="#94a3b8" />
        {[[0,"Earth"],[SHELLS.GEO,"GEO"],[SHELLS.LD,"1 LD"]] .map(([km,label],i)=><g key={label} transform={`translate(${x(Number(km))} 65)`}>
          <path d={`M0 0V${i===1?29:-18}`} stroke="#94a3b8"/>
          <text y={i===1?44:-24} textAnchor={i===0?"start":"middle"} fill="#94a3b8">{label}</text>
        </g>)}
        <path d={`M${x(r.min_km)} 65H${x(r.max_km)}`} stroke="#38bdf8" strokeWidth="8"/>
        <path d={`M${x(r.km)} 54v22`} stroke="#38bdf8" strokeWidth="3"/>
      </svg>
      <div className="spread">
        <span>Min {n(r.min_km)} km</span>
        <span>Max {n(r.max_km)} km</span>
      </div>
      <p>Interval width {n(extent, 2)} km · not a spatial covariance tube.</p>
    </section>
  );
}
function Size({ row: r }: { row: Encounter }) {
  const measured = r.diameter_km ?? r.sbdb?.diameter_km,
    d = measured ?? r.h_diameters_km[1];
  if (d == null) return <p>Diameter unavailable.</p>;
  const metres = d * 1000,
    unit = 250 / Math.max(12, metres);
  return (
    <div>
      <h3>Size comparison</h3>
      <svg
        viewBox="0 0 300 110"
        role="img"
        aria-label={`Horizontal diameters on the same linear scale: object ${n(metres, 1)} metres, reference bus 12 metres`}
      >
        <g transform={`translate(12 18) scale(${unit} 1)`}>
          <path
            d={`M0 7 Q${metres * 0.25} -4 ${metres * 0.6} 0 L${metres} 8 L${metres * 0.91} 20 L${metres * 0.2} 22Z`}
            fill="#38BDF8"
          />
          <path d="M0 48Q0 44 .6 44H11Q12 44 12 48V63H0Z" fill="#829bac" />
          <path d="M1 47H11V53H1Z" fill="#050C16" />
          <ellipse cx="2" cy="63" rx=".65" ry="4" fill="#829bac" />
          <ellipse cx="10" cy="63" rx=".65" ry="4" fill="#829bac" />
        </g>
      </svg>
      <p>
        {n(metres, 1)} m{" "}
        {measured == null
          ? "estimated (H, albedo 0.14)"
          : "source physical diameter"}{" "}
        vs 12 m reference bus. Widths to scale; silhouettes illustrative.
      </p>
    </div>
  );
}
export function Dossier({
  row: r,
  sources,
}: {
  row: Encounter;
  sources: Source[];
}) {
  const o = r.sbdb;
  return (
    <section className="dossier" id="dossier">
      <div className="section-title">
        <h2>Encounter dossier</h2>
        <strong>{r.des}</strong>
      </div>
      <div className="dossier-grid">
        <div>
          <h3>
            Review priority <b>{r.priority.total}/100</b>
          </h3>
          <p>
            Tier {r.priority.tier} · this heuristic is not an impact
            probability. Tier 1: 70–100; Tier 2: 50–69; Tier 3: 30–49; Tier 4:
            0–29.
          </p>
          {(
            Object.entries(r.priority.components) as [
              keyof typeof r.priority.components,
              number,
            ][]
          ).map(([key, val]) => {
            const max = {
              proximity: 40,
              size: 20,
              uncertainty: 15,
              evidence: 15,
              anomaly: 10,
            }[key];
            return (
              <div className="factor" key={key}>
                <span>{key}</span>
                <meter min="0" max={max} value={val} aria-label={key} />
                <b>
                  {val}/{max}
                </b>
              </div>
            );
          })}
          <ul>
            {r.priority.reasons.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3>Orbit solution</h3>
          <dl className="values">
            {Object.entries({
              "SBDB class": o?.orbit_class,
              Eccentricity: o?.e,
              "Semimajor axis / AU": o?.a,
              "Perihelion / AU": o?.q,
              "Inclination / °": o?.i,
              "MOID / AU": o?.moid_au,
              "Condition code": o?.condition,
              "Data arc / days": o?.arc_days,
            }).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v ?? "Unavailable"}</dd>
              </div>
            ))}
          </dl>
        </div>
        <Size row={r} />
      </div>
      <details>
        <summary>Source clocks, coverage &amp; digests</summary>
        <dl className="values">
          {["cad", "sentry", "sbdb", "horizons"].map((name) => {
            const s = sources.find(
              (s) =>
                s.source === name &&
                (!s.target || s.target === r.des || s.target === r.id),
            );
            return (
              <div key={name}>
                <dt>{name.toUpperCase()}</dt>
                <dd>
                  {s?.status ?? "unavailable"} ·{" "}
                  {s?.clock ?? "No retrieval clock"}
                  {s?.sha256 && <><br />SHA-256: <code className="rs-digest">{s.sha256}</code></>}
                </dd>
              </div>
            );
          })}
        </dl>
      </details>
    </section>
  );
}
const filters = ["All", "7d", "3D", "Sentry", "Tier 1–2"] as const;
export function Register({
  bundle,
  row,
  onSelect,
}: {
  bundle: BundleFiles;
  row: Encounter;
  onSelect: (id: string) => void;
}) {
  const [filter, setFilter] = useState<(typeof filters)[number]>("All");
  const [open, setOpen] = useState(
    () => !matchMedia("(max-width:800px)").matches,
  );
  const snap = bundle["snapshot.json"],
    tracks = bundle["trajectories.json"].tracks,
    rows = snap.encounters.filter(
      (r) =>
        filter === "All" ||
        (filter === "7d"
          ? r.within_7d
          : filter === "3D"
            ? tracks.some((t) => t.id === r.id)
            : filter === "Sentry"
              ? r.sentry
              : r.priority.tier <= 2),
    );
  return (
    <aside className="queue">
      <button
        className="queue-title"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="register-list"
      >
        <span>Encounter queue</span>
        <b>
          {String(snap.encounters.length).padStart(2, "0")} {open ? "−" : "+"}
        </b>
      </button>
      {open && (
        <div id="register-list">
          <div className="filters" aria-label="Filter register">
            {filters.map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f === "All" && snap.mode === "operational" ? "All 14d" : f}
              </button>
            ))}
          </div>
          <div className="queue-head">
            <span>Designation</span>
            <span>Range / LD</span>
          </div>
          <div className="queue-rows">
            {rows.length === 0 ? (
              <p>No matching encounters.</p>
            ) : (
              rows.map((r) => (
                <button
                  key={r.id}
                  className="queue-row"
                  aria-pressed={row.id === r.id}
                  onClick={() => onSelect(r.id)}
                >
                  <span>
                    {row.id === r.id && <i className={"tier tier-" + r.priority.tier}>T{r.priority.tier}</i>}
                    <b>{r.des}</b>
                  </span>
                  <span>{n(r.ld, 3)}</span>
                </button>
              ))
            )}
          </div>
          <p className="queue-caption">
            {rows.length} of {snap.encounters.length} encounters · CAD nominal
          </p>
        </div>
      )}
    </aside>
  );
}
export function Readout({ row: r }: { row: Encounter }) {
  return (
    <div className="readouts">
      {[
        ["Miss distance", `${n(r.ld, 3)} LD`],
        ["Geocentric", `${n(r.km)} km`],
        ["CAD interval width", `${n(r.max_km - r.min_km)} km`],
        [
          "Relative speed",
          r.v_rel == null ? "Unavailable" : `${n(r.v_rel, 2)} km/s`,
        ],
        [
          "Rarity percentile",
          r.ai ? `${n(r.ai.percentile, 2)}%` : "Unavailable",
        ],
      ].map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}
