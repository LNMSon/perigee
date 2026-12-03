import type { Track } from "./types/perigee";
import {shellNames,SHELLS,type Shell,type Scale} from "./radarMath";
import type { CameraAction } from "./radarRenderer";
export function RadarSettings({shells, setShells, flat, camera, track, scale, onScale, digest, hintId, assetWarning}: {
  shells:Set<Shell>; setShells: React.Dispatch<React.SetStateAction<Set<Shell>>>; flat:boolean; camera:(action:CameraAction)=>void;
  track:Track; scale:Scale; onScale:(s:Scale)=>void; digest:string|null; hintId:string; assetWarning:string;
}) { return <details className="rs-notes rs-settings"><summary>Instrument settings</summary>
      <div className="rs-switch" role="group" aria-label="Radial scale">
        {(["compressed","true"] as const).map(s=><button key={s} aria-pressed={scale===s} onClick={()=>onScale(s)}>{s==="true"?"True scale":"Compressed"}</button>)}
      </div>
      <p className="rs-digest">Trajectory evidence · SHA-256: <code>{digest ?? "No source digest available"}</code></p>
      <div className="rs-options">
        <div role="group" aria-label="Reference shells">
          {shellNames.map((n) => (
            <button
              key={n}
              title={`${n} reference: ${SHELLS[n].toLocaleString("en-US")} km from Earth's center`}
              aria-pressed={shells.has(n)}
              onClick={() =>
                setShells((old) => {
                  const next = new Set(old);
                  if (next.has(n)) next.delete(n);
                  else next.add(n);
                  return next;
                })
              }
            >
              <i />
              {n === "LD" ? "1 LD" : n}
            </button>
          ))}
        </div>
        {!flat && (
          <label>
            Camera{" "}
            <select
              aria-label="Camera preset"
              value=""
              onChange={(e) =>
                camera(e.target.value as CameraAction)
              }
            >
              <option value="" disabled>
                View
              </option>
              <option value="home">Oblique</option>
              <option value="top">Ecliptic north</option>
              <option value="side">Edge-on</option>
            </select>
          </label>
        )}
      </div>
      <div className="rs-metrology">
        <details className="rs-notes">
          <summary>Reference radii & time conversion</summary>
          <p>
            Earth’s mean radius is 6,371 km. LEO and GPS are illustrative
            altitudes of 400 and 20,200 km. The GEO ring is 42,164 km from Earth’s center.
            One mean lunar distance (384,400 km) is not the Moon’s current
            position.
          </p>
          <p>
            UTC is approximate, rounded to the nearest second: TDB is converted
            to TT with a periodic correction, then TT−UTC = 69.184 s (37 leap
            seconds + 32.184 s) for these 2024–2026 captures. Raw epochs remain
            TDB.{" "}
            <a href="https://ssd.jpl.nasa.gov/horizons/manual.html#time-scales">
              JPL time scales
            </a>
            .
          </p>
        </details>
      </div>
      <details className="rs-notes">
        <summary>Frame, scale & controls</summary>
        <p>
          {track.frame}. Ruler: Earth’s center to the selected raw position.
          Lines join measured knots; they are not additional states.{" "}
          {scale === "compressed"
            ? "Outside Earth, display radius = 1 + 0.46 ln(range / 6,371 km)."
            : "All radii are linear in kilometers."}{" "}
          Shells mark representative distances, not satellite positions. The
          outer tick ring is ecliptic; the inclined ring marks the J2000 equator
          (23.4393° obliquity). Tick radii and atmospheric lighting are
          illustrative, not additional distances or a solar orientation.
        </p>
        <p id={hintId}>
          Drag to orbit; wheel or pinch to zoom. Focus the viewport for arrows
          to orbit, +/− to zoom, 1/2/3 for cameras, [ and ] to step, Space to
          play and Home to reset.
        </p>
        <p>
          Coastlines are a fixed cartographic reference. Background: regional
          HYG v3.8 star plate, David Nash / Astronexus,{" "}
          <a href="https://creativecommons.org/licenses/by-sa/2.5/">
            CC BY-SA 2.5
          </a>
          ; not an astrometric sky. {assetWarning}
        </p>
      </details>
</details>; }
