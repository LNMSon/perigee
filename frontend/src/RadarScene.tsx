import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Track } from "./types/perigee";
import {
  AU,
  LD,
  SHELLS,
  kmText,
  project,
  radius,
  shellNames,
  sixIndices,
  utc,
  type Scale,
  type Shell,
} from "./radarMath";
import type { CameraAction, RadarView } from "./radarRenderer";
import "./radar.css";

export interface RadarProps {
  track: Track;
  scale: Scale;
  onScale: (s: Scale) => void;
}
const motion = () => window.matchMedia("(prefers-reduced-motion: reduce)");
function subscribeMotion(fn: () => void) {
  const m = motion();
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
}
function Chart({
  track,
  scale,
  index,
  shells,
}: {
  track: Track;
  scale: Scale;
  index: number;
  shells: Set<Shell>;
}) {
  const pts = useMemo(
    () => track.samples.map((s) => project(s.xyz_km, scale)),
    [track, scale],
  );
  const max =
    Math.max(radius(LD, scale), ...pts.map((p) => Math.hypot(...p))) * 1.16;
  const xy = pts.map((p) => [(p[0] * 100) / max, (-p[1] * 100) / max] as const),
    p = xy[index]!;
  return (
    <svg
      className="rs-chart"
      viewBox="-110 -110 220 220"
      role="img"
      aria-label="Ecliptic XY projection. The ruler readout is the full three-dimensional distance."
    >
      <g fill="none" strokeWidth=".24" stroke="#416774">
        <path d="M-104 0H104 M0 -101V101" />
        <circle r="94" />
        {Array.from({ length: 72 }, (_, i) => (
          <path
            key={i}
            transform={`rotate(${i * 5})`}
            d={i % 6 ? "M93 0h1" : "M91 0h3"}
          />
        ))}
      </g>
      {shellNames
        .filter((n) => shells.has(n))
        .map((n) => (
          <circle
            key={n}
            r={(100 * radius(SHELLS[n], scale)) / max}
            fill="none"
            stroke="#59879e"
            strokeWidth=".35"
          />
        ))}
      <circle r={100 / max} fill="#184353" stroke="#8ac9d8" strokeWidth=".4" />
      <path
        d={`M0 0L${p.join(" ")}`}
        stroke="#96c8d0"
        strokeDasharray="1 1"
        strokeWidth=".4"
      />
      <polyline
        points={xy.map((p) => p.join(",")).join(" ")}
        stroke="#6befb7"
        fill="none"
        strokeWidth=".6"
      />
      {xy.map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={i === index ? 1.9 : 0.6}
          fill={i === index ? "#ffffff" : "#65e8b3"}
        />
      ))}
      <g fill="#a0c0ce" fontSize="4" fontFamily="monospace">
        <text x="96" y="-2">
          +X
        </text>
        <text x="2" y="-96">
          +Y
        </text>
        <text x="1" y="6">
          EARTH
        </text>
      </g>
    </svg>
  );
}

export function RadarScene(props: RadarProps) {
  if (!props.track.samples.length)
    return <p role="status">No measured trajectory samples available.</p>;
  return <Instrument key={props.track.id} {...props} />;
}
function Instrument({ track, scale, onScale }: RadarProps) {
  const closest = track.samples.reduce(
    (best, s, i) =>
      Math.abs(s.jd - track.closest_six_hour_jd) <
      Math.abs(track.samples[best]!.jd - track.closest_six_hour_jd)
        ? i
        : best,
    0,
  );
  const six = useMemo(() => sixIndices(track), [track]),
    raw = useMemo(() => track.samples.map((_, i) => i), [track]);
  const [sixOnly, setSix] = useState(track.hours === 6),
    [index, setIndex] = useState(closest),
    [playing, play] = useState(false);
  const [shells, setShells] = useState(() => new Set<Shell>(shellNames)),
    [fallback, setFallback] = useState(""),
    [assetWarning, warn] = useState("");
  const reduced = useSyncExternalStore(
      subscribeMotion,
      () => motion().matches,
      () => false,
    ),
    flat = !!fallback || reduced;
  const canvas = useRef<HTMLCanvasElement>(null),
    tag = useRef<HTMLSpanElement>(null),
    globe = useRef<HTMLSpanElement>(null),
    view = useRef<RadarView | null>(null);
  const params = useRef({ scale, index, shells });
  useEffect(() => {
    params.current = { scale, index, shells };
    view.current?.update(scale, index, shells);
  }, [scale, index, shells]);
  useEffect(() => {
    if (flat) return;
    const el = canvas.current!;
    let active = true;
    function lost(e: Event) {
      e.preventDefault();
      play(false);
      setFallback("Graphics context lost");
    }
    el.addEventListener("webglcontextlost", lost);
    void import("./radarRenderer")
      .then(({ mountRadar }) => {
        if (!active) return;
        const r = mountRadar(el, track, tag.current!, globe.current!, warn);
        view.current = r;
        const p = params.current;
        r.update(p.scale, p.index, p.shells);
      })
      .catch(() => {
        if (active) setFallback("WebGL unavailable");
      });
    return () => {
      active = false;
      el.removeEventListener("webglcontextlost", lost);
      view.current?.dispose();
      view.current = null;
    };
  }, [track, flat]);
  const indices = sixOnly ? six : raw,
    step = indices.indexOf(index),
    sample = track.samples[index]!,
    km = Math.hypot(...sample.xyz_km);
  const sliderId = useId(),
    hintId = useId();
  useEffect(() => {
    if (reduced) play(false);
  }, [reduced]);
  useEffect(() => {
    function pauseHidden() {
      if (document.hidden) play(false);
    }
    document.addEventListener("visibilitychange", pauseHidden);
    return () => document.removeEventListener("visibilitychange", pauseHidden);
  }, []);
  useEffect(() => {
    if (!playing || reduced) return;
    if (step >= indices.length - 1) {
      play(false);
      return;
    }
    const id = window.setTimeout(() => setIndex(indices[step + 1]!), 650);
    return () => clearTimeout(id);
  }, [playing, reduced, step, indices]);
  function move(s: number) {
    play(false);
    setIndex(indices[Math.max(0, Math.min(indices.length - 1, s))]!);
  }
  function togglePlay() {
    if (!playing && step === indices.length - 1) setIndex(indices[0]!);
    play(!playing);
  }
  function reset() {
    play(false);
    setIndex(closest);
    view.current?.camera("home");
  }
  const actions: Record<string, CameraAction> = {
    ArrowLeft: "left",
    ArrowRight: "right",
    ArrowUp: "up",
    ArrowDown: "down",
    "+": "in",
    "=": "in",
    "-": "out",
    "1": "home",
    "2": "top",
    "3": "side",
  };
  return (
    <section
      className="radar-scene"
      aria-label={`${track.des} trajectory instrument`}
    >
      <div className="rs-head">
        <div>
          <strong>Reference frame</strong>
          <span>Geocentric · J2000</span>
        </div>
        <div className="rs-switch" role="group" aria-label="Radial scale">
          {(["compressed", "true"] as const).map((s) => (
            <button
              key={s}
              aria-pressed={scale === s}
              onClick={() => onScale(s)}
            >
              {s === "true" ? "True scale" : "Compressed"}
            </button>
          ))}
        </div>
      </div>
      <div
        className="rs-stage"
        tabIndex={0}
        aria-label="Trajectory viewport"
        aria-describedby={hintId}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          const a = actions[e.key];
          if (a && !flat) view.current?.camera(a);
          else if (e.key === "[") move(step - 1);
          else if (e.key === "]") move(step + 1);
          else if (e.key === "Home") reset();
          else if (e.key === " " && !reduced) togglePlay();
          else return;
          e.preventDefault();
        }}
      >
        {flat ? (
          <Chart track={track} index={index} scale={scale} shells={shells} />
        ) : (
          <>
            <canvas
              ref={canvas}
              aria-label="Three-dimensional Earth-centered trajectory"
            />
            <span ref={globe} className="rs-marker rs-earth">
              Earth
            </span>
            <span ref={tag} className="rs-marker">
              {track.des}
            </span>
          </>
        )}
        <div className="rs-corner rs-upper">
          {flat ? "Ecliptic XY · 2D" : "Ecliptic J2000 · 3D"}
        </div>
        <div className="rs-frame" aria-hidden="true" />
        <div className="rs-stage-foot">
          <span>
            {scale === "true"
              ? "Linear distance"
              : "Log distance outside Earth"}
          </span>
          <span>
            {String(index + 1).padStart(2, "0")} / {track.samples.length}
          </span>
        </div>
      </div>
      {flat && (
        <div className="rs-status" role="status">
          {reduced ? "Reduced motion" : fallback} · Static XY projection. Sample
          values remain three-dimensional.
          {fallback && !reduced && (
            <button onClick={() => setFallback("")}>Retry 3D</button>
          )}
        </div>
      )}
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
                view.current?.camera(e.target.value as CameraAction)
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
      <div className="rs-data">
        <dl>
          <div>
            <dt>Geocentric range</dt>
            <dd>
              {kmText(km)} <small>km</small>
            </dd>
            <span>
              {(km / LD).toFixed(5)} LD · {(km / AU).toFixed(6)} AU
            </span>
          </div>
          <div>
            <dt>Relative speed</dt>
            <dd>
              {sample.velocity_km_s
                ? Math.hypot(...sample.velocity_km_s).toFixed(3)
                : "Unavailable"}{" "}
              {sample.velocity_km_s && <small>km/s</small>}
            </dd>
          </div>
          <div>
            <dt>
              UTC{" "}
              <abbr title="Approximate conversion from TDB, rounded to the nearest second">
                ≈
              </abbr>
            </dt>
            <dd>{utc(sample.jd)}</dd>
            <span>{sample.tdb.replace(/^A\.D\. /, "")} TDB</span>
          </div>
        </dl>
      </div>
      <div className="rs-time">
        <div className="rs-time-label">
          <span>
            {track.hours === 1
              ? "Path: 49 hourly knots · step interval:"
              : "Path: 9 six-hour knots"}
          </span>
          <label htmlFor={sliderId}>
            Sample {step + 1} of {indices.length}
          </label>
          {track.hours === 1 ? (
            <label>
              Cadence{" "}
              <select
                aria-label="Sample cadence"
                value={sixOnly ? "6" : "1"}
                onChange={(e) => {
                  play(false);
                  const sparse = e.target.value === "6";
                  setSix(sparse);
                  if (sparse)
                    setIndex(
                      six.reduce(
                        (a, b) =>
                          Math.abs(a - index) <= Math.abs(b - index) ? a : b,
                        six[0] ?? index,
                      ),
                    );
                }}
              >
                <option value="1">Hourly · 49 knots</option>
                <option value="6">Six-hour · 9 knots</option>
              </select>
            </label>
          ) : (
            <span>Six-hour cadence</span>
          )}
        </div>
        <input
          id={sliderId}
          type="range"
          min="0"
          max={indices.length - 1}
          value={step}
          onChange={(e) => move(+e.target.value)}
          aria-valuetext={`Sample ${step + 1} of ${indices.length}, ${sample.tdb} TDB`}
        />
        <div className="rs-transport">
          <button disabled={step === 0} onClick={() => move(step - 1)}>
            Previous
          </button>
          <button className="rs-play" disabled={reduced} onClick={togglePlay}>
            {playing ? "Pause" : "Play"}
          </button>
          <button
            disabled={step === indices.length - 1}
            onClick={() => move(step + 1)}
          >
            Next
          </button>
          <button onClick={reset}>Reset</button>
        </div>
      </div>
      <div className="rs-metrology">
        <details className="rs-notes">
          <summary>Reference radii & time conversion</summary>
          <p>
            Earth’s mean radius is 6,371 km. LEO, GPS and GEO are illustrative
            altitude references at 400, 20,200 and 35,786 km above that radius.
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
    </section>
  );
}
