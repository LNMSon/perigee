import { useEffect, useState } from "react";
import { RadarScene } from "./RadarScene";
import { kmText, signed, type Scale } from "./radarMath";
import type { BundleFiles, Track } from "./types/perigee";

const EXHIBIT_ID = "2024 GY3@2460401.721440488";
const EXHIBIT_DIGEST = "0dab51c3a5b410b722325d6dcbe0d480b7a674635de728dbefc42acc258c0b9a";
// The independent CAD nominal scalar, from the archived encounter with this exact ID.
const GY3_CAD_KM = 5221085.895642175;
export function OrbitLab({
  bundle,
  scale,
  onScale,
}: {
  bundle: BundleFiles;
  scale: Scale;
  onScale: (s: Scale) => void;
}) {
  const snapshot = bundle["snapshot.json"],
    tracks = bundle["trajectories.json"].tracks;
  const [exhibit, setAsset] = useState<Track>(),
    [error, setError] = useState(false);
  const [trackId, setTrackId] = useState(EXHIBIT_ID);
  const inspected = tracks.find(t => t.id === trackId && trackId !== EXHIBIT_ID) ?? exhibit;
  useEffect(() => {
    const controller = new AbortController();
    void fetch(import.meta.env.BASE_URL + "assets/gy3_exhibit.json", {
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error("Unavailable");
        const bytes = await r.arrayBuffer();
        const digest = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
          (n) => n.toString(16).padStart(2, "0"),
        ).join("");
        if (
          digest !==
          EXHIBIT_DIGEST
        )
          throw Error("Exhibit digest mismatch");
        const t: Track = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        );
        if (
          t.id !== EXHIBIT_ID ||
          t.hours !== 6 ||
          t.samples.length !== 9 ||
          !t.samples.every(
            (s, i) =>
              s.jd === 2460401.5 + i / 4 &&
              s.xyz_km.length === 3 &&
              s.xyz_km.every(Number.isFinite) &&
              s.velocity_km_s === null,
          )
        )
          throw Error("Invalid exhibit");
        if (!controller.signal.aborted) setAsset(t);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, []);
  const selected = exhibit?.samples.find(
      (s) => s.jd === exhibit.closest_six_hour_jd,
    ),
    range = selected && Math.hypot(...selected.xyz_km);
  return (
    <section className="orbit-lab" aria-label="Orbit Lab">
      <header>
        <h1>Orbit Lab</h1>
        <p>
          Historical exhibit · April 2024 · 2024 GY3
        </p>
      </header>
      {range !== undefined && (
        <section className="ol-comparison">
          <h2>{signed(range - GY3_CAD_KM)} km <small>sample minus CAD · 2024 GY3</small></h2>
          <dl>
            <div>
              <dt>Six-hour minimum</dt>
              <dd>{kmText(range)} km</dd>
            </div>
            <div>
              <dt>CAD nominal</dt>
              <dd>{kmText(GY3_CAD_KM)} km</dd>
            </div>
          </dl>
          <p>
            On April 1, 2024, CAD places closest approach at 05:19 TDB; the
            nearest six-hour sample is at 06:00 TDB. CAD supplies a scalar
            distance, not a position vector. The difference is not an ephemeris
            error.
          </p>
        </section>
      )}
      {exhibit && inspected ? <>
        <label className="ol-picker">Inspect verified trajectory
          <select value={inspected.id} onChange={e=>setTrackId(e.target.value)}>
            <option value={EXHIBIT_ID}>2024 GY3 · historical exhibit</option>
            {tracks.filter(t=>t.id!==EXHIBIT_ID).map(t=><option key={t.id} value={t.id}>{t.des} · {t.hours} h knots</option>)}
          </select>
        </label>
        <RadarScene track={inspected} scale={scale} onScale={onScale}
          digest={inspected.id===EXHIBIT_ID ? EXHIBIT_DIGEST : snapshot.sources.find(s=>s.source==="horizons" && s.target===inspected.id)?.sha256 ?? null} />
        <details className="ol-comparison rs-notes">
          <summary>Source samples · {inspected.des} · {inspected.hours}-hour cadence</summary>
          <p>{inspected.frame}. Distances are in kilometers from Earth’s center. No states between samples are inferred.</p>
          <div className="ol-scroll" tabIndex={0} role="region" aria-label="Source samples in TDB and Cartesian kilometers">
            <table><thead><tr>{["Epoch (TDB)","X (km)","Y (km)","Z (km)"].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>{inspected.samples.map(p=><tr key={p.jd}><th scope="row">{p.tdb}</th>{p.xyz_km.map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </details>
      </> : <p role="status">{error ? "The archived GY3 positions are unavailable." : "Loading the nine archived positions…"}</p>}
      <details className="ol-comparison rs-notes">
        <summary>Operational track comparisons</summary>
        {snapshot.mode === "operational" ? (
          <>
            <p>
              Each operational path has 49 hourly knots. This comparison uses
              nine six-hour knots centered on the CAD epoch, unlike the historical
              exhibit’s fixed grid. Signs are preserved, including differences that round to zero.
            </p>
            <div className="ol-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Object</th>
                    <th scope="col">Sampled (km)</th>
                    <th scope="col">CAD (km)</th>
                    <th scope="col">Δ (km)</th>
                  </tr>
                </thead>
                <tbody>
                  {tracks.map((t) => {
                    const row = snapshot.encounters.find((e) => e.id === t.id),
                      s = t.samples.find((s) => s.jd === t.closest_six_hour_jd);
                    return (
                      <tr key={t.id}>
                        <th scope="row">{t.des}</th>
                        <td>
                          {s ? kmText(Math.hypot(...s.xyz_km)) : "Unavailable"}
                        </td>
                        <td>{row ? kmText(row.km) : "Unavailable"}</td>
                        <td>{signed(t.sample_minus_cad_km)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p>
            Not available in the historical edition. Select the operational
            edition to compare its verified tracks.
          </p>
        )}
      </details>
    </section>
  );
}
