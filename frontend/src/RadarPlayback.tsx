import { useId } from "react";
import type { Track } from "./types/perigee";
import {AU,LD,kmText,utc} from "./radarMath";
export function RadarPlayback({track,index,indices,step,sixOnly,changeCadence,move,reduced,playing,togglePlay,reset}:{
 track:Track;index:number;indices:number[];step:number;sixOnly:boolean;changeCadence:(six:boolean)=>void; move:(step:number)=>void;
 reduced:boolean;playing:boolean;togglePlay:()=>void;reset:()=>void;
}) {
 const sample = track.samples[index]!, km = Math.hypot(...sample.xyz_km), sliderId = useId();
 return <>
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
                onChange={e => changeCadence(e.target.value === "6")}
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
</>; }
