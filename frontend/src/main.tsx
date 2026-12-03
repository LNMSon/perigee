import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { BundleFiles } from "./types/perigee";
import { assertBundle, isManifest } from "./validate";
import "./style.css";
const files = [
  "snapshot.json",
  "trajectories.json",
  "sentry_watchlist.json",
  "risk_alerts.json",
  "risk_history.json",
  "ai_model_report.json",
] as const;
async function jsonAt(path: string) {
  const response = await fetch(path);
  if (!response.ok) throw Error(`Unavailable: ${path}`);
  return response;
}
async function load(dir: string): Promise<BundleFiles> {
  const m: unknown = await (await jsonAt(`${dir}/manifest.json`)).json();
  if (!isManifest(m)) throw Error("Invalid manifest");
  const decoded = await Promise.all(
    files.map(async (name) => {
      const buffer = await (await jsonAt(`${dir}/${name}`)).arrayBuffer();
      const sha = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)),
        (v) => v.toString(16).padStart(2, "0"),
      ).join("");
      if (
        m.files[name]?.sha256 !== sha ||
        m.files[name].bytes !== buffer.byteLength
      )
        throw Error(`Integrity failure: ${name}`);
      const obj = JSON.parse(new TextDecoder().decode(buffer));
      return [name, obj] as const;
    }),
  );
  const data: unknown = Object.fromEntries(decoded);
  assertBundle(data, dir);
  return data;
}
function App() {
  const [dir, setDir] = useState("bundle"),
    [b, setB] = useState<BundleFiles>(),
    [error, setError] = useState(""),
    [fallback, setFallback] = useState(false),
    [id, select] = useState("");
  useEffect(() => {
    let active = true;
    setB(undefined);
    setError("");
    load(dir)
      .then((v) => {
        if (active) {
          setB(v);
          select(v["snapshot.json"].encounters[0]?.id ?? "");
        }
      })
      .catch((e) => {
        if (!active) return;
        if (dir === "bundle") {
          setFallback(true);
          setDir("archive");
        } else setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [dir]);
  const s = b?.["snapshot.json"],
    r = s?.encounters.find((v) => v.id === id),
    t = b?.["trajectories.json"],
    track = t?.tracks.find((v) => v.id === id);
  return (
    <main className="mx-auto max-w-5xl px-5 py-10">
      <header>
        <p className="eyebrow">Orbital field notes / 01</p>
        <h1>Perigee</h1>
        <p>Earth encounter register</p>
      </header>
      <section>
        <label>
          Evidence edition{" "}
          <select
            value={dir}
            onChange={(e) => {
              setFallback(false);
              setDir(e.target.value);
            }}
          >
            <option value="bundle">Sprint capture</option>
            <option value="archive">Historical archive</option>
          </select>
        </label>
        <p>Saved evidence, not a live service. No upstream requests.</p>
        {fallback && b && (
          <p role="alert">
            The sprint capture could not be verified. Showing the independently
            dated historical archive instead.
          </p>
        )}
        {error && (
          <p role="alert">
            Evidence unavailable: {error}. No unverified records are displayed.
          </p>
        )}
      </section>
      {s && b ? (
        <>
          <section>
            <h2>{s.encounters.length} encounters</h2>
            <p>
              {s.scope} · CAD retrieved{" "}
              {s.sources.find((v) => v.source === "cad")?.clock}
            </p>
            <label>
              Inspect encounter{" "}
              <select value={id} onChange={(e) => select(e.target.value)}>
                {s.encounters.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.des} · {v.ld.toFixed(2)} LD
                  </option>
                ))}
              </select>
            </label>
          </section>
          {r && (
            <section>
              <p className="eyebrow">
                Encounter dossier / Tier {r.priority.tier}
              </p>
              <p>
                Review priority: {r.priority.total}/100. Higher scores
                prioritize follow-up; this heuristic is not an impact
                probability. Tier 1: 70–100; Tier 2: 50–69; Tier 3: 30–49; Tier
                4: 0–29.
              </p>
              <h2>{r.des}</h2>
              <p>
                {r.cd} TDB · {r.ld.toFixed(3)} LD ·{" "}
                {r.km.toLocaleString(undefined, { maximumFractionDigits: 0 })}{" "}
                km from Earth’s center
              </p>
              <ul>
                {r.priority.reasons.map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
              <p>
                {track
                  ? `${track.samples.length} verified positions · ${track.hours} h cadence · six-hour sampled minimum minus CAD ${track.sample_minus_cad_km.toFixed(3)} km`
                  : t?.gaps.find((v) => v.id === id)?.reason}
              </p>
              <details>
                <summary>Inspect source quantities and score</summary>
                <pre>{JSON.stringify(r, null, 2)}</pre>
              </details>
            </section>
          )}
          <section>
            <h2>Sentry watchlist</h2>
            <p>
              Long-term assessment, not the impact probability of a listed
              flyby. Showing {b["sentry_watchlist.json"].entries.length} of{" "}
              {b["sentry_watchlist.json"].count ?? "unknown"}.
            </p>
            <details>
              <summary>View ranked entries and time horizons</summary>
              <ol>
                {b["sentry_watchlist.json"].entries.map((v) => (
                  <li key={v.des}>
                    {v.des} · {v.years ?? "unknown"} · cumulative probability{" "}
                    {v.ip ?? "unknown"}
                  </li>
                ))}
              </ol>
            </details>
          </section>
          <section>
            <h2>Evidence files</h2>
            {files.map((f) => (
              <a className="block" key={f} href={`${dir}/${f}`}>
                {f}
              </a>
            ))}
            <p>SHA-256 verified against the selected edition’s manifest.</p>
          </section>
        </>
      ) : (
        !error && <p role="status">Checking saved evidence…</p>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
