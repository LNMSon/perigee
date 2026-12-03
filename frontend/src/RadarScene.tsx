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
  shellNames,
  sixIndices,
  type Scale,
  type Shell,
} from "./radarMath";
import type { CameraAction, RadarView } from "./radarRenderer";
import { Chart } from "./RadarChart";
import { RadarPlayback } from "./RadarPlayback";
import { RadarSettings } from "./RadarSettings";
import "./radar.css";
import "./radarPanels.css";

export interface RadarProps {
  track: Track;
  scale: Scale;
  digest: string | null;
  onScale: (s: Scale) => void;
}
const motion = () => window.matchMedia("(prefers-reduced-motion: reduce)");
function subscribeMotion(fn: () => void) {
  const m = motion();
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
}

export function RadarScene(props: RadarProps) {
  if (!props.track.samples.length)
    return <p role="status">No measured trajectory samples available.</p>;
  return <Instrument {...props} />;
}
function Instrument({ track, scale, onScale, digest }: RadarProps) {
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
  const [previousTrack, remember] = useState(track), [focus, setFocus] = useState(0);
  if(track !== previousTrack) {
    remember(track); setIndex(closest); setSix(track.hours === 6); play(false);
  }
  const [shells, setShells] = useState(() => new Set<Shell>(shellNames.filter(n => n === "GEO" || n === "LD")) as Set<Shell>),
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
    geo = useRef<HTMLSpanElement>(null), moon = useRef<HTMLSpanElement>(null),
    view = useRef<RadarView | null>(null);
  const params = useRef({ track, scale, index, shells, focus });
  useEffect(() => {
    params.current = { track, scale, index, shells, focus };
    view.current?.update(track, scale, index, shells, focus);
  }, [track, scale, index, shells, focus]);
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
        const r = mountRadar(el, tag.current!, globe.current!, {GEO:geo.current!,LD:moon.current!}, warn);
        view.current = r;
        const p = params.current;
        r.update(p.track,p.scale,p.index,p.shells,p.focus);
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
  }, [flat]);
  const indices = sixOnly ? six : raw,
    step = indices.indexOf(index);
  const hintId = useId();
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
    setFocus(n=>n+1);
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
          <Chart track={track} index={index} scale={scale} shells={shells} indices={indices} onSelect={move} />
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
            <span ref={geo} className="rs-marker rs-reference">GEO</span>
            <span ref={moon} className="rs-marker rs-reference">1 LD</span>
          </>
        )}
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
          {reduced ? "Reduced motion" : fallback} · Static XY projection. Tap a knot or step below; ranges remain three-dimensional.
          {fallback && !reduced && (
            <button onClick={() => setFallback("")}>Retry 3D</button>
          )}
        </div>
      )}
      <RadarPlayback {...{track,index,indices,step,sixOnly,move,reduced,playing,togglePlay,reset}}
        changeCadence={sparse=>{
          play(false); setSix(sparse);
          if(sparse) setIndex(six.reduce((a,b)=> Math.abs(a-index)<=Math.abs(b-index) ? a:b,six[0]!));
        }} />
      <RadarSettings {...{shells,setShells,flat,track,scale,onScale,digest,hintId,assetWarning}} camera={a=>view.current?.camera(a)} />
    </section>
  );
}
