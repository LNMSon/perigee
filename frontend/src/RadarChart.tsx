import { useMemo } from "react";
import type { Track } from "./types/perigee";
import {LD, project, radius, shellNames, SHELLS, type Shell, type Scale} from "./radarMath";
export function Chart({
  track,
  scale,
  index,
  shells, indices, onSelect,
}: {
  track: Track;
  scale: Scale;
  index: number;
  shells: Set<Shell>;
  indices: number[]; onSelect:(step:number)=>void;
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
      onClick={event => {
        const svg = event.currentTarget, matrix = svg.getScreenCTM();
        if(!matrix) return;
        let best = -1, distance = 22;
        for(const [step, i] of indices.entries()) {
          const [x,y] = xy[i]!;
          const point = new DOMPoint(x,y).matrixTransform(matrix);
          const d = Math.hypot(event.clientX-point.x,event.clientY-point.y);
          if(d < distance) { best=step; distance=d; }
        }
        if(best !== -1) onSelect(best);
      }}
      aria-label="Ecliptic XY projection. Tap a knot or use Previous and Next below. The ruler readout is the full three-dimensional distance."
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
      {(["GEO", "LD"] as const).filter(n=>shells.has(n)).map(n => <text key={n} x={(n === "LD" ? -100 : 100)*radius(SHELLS[n],scale)/max} y="-1" fill="#8eb9ca" textAnchor={n === "LD" ? "end" : "start"} fontSize="3.4">{n === "LD" ? "1 LD" : n}</text>)}
      <circle r={100 / max} fill="#184353" stroke="#8ac9d8" strokeWidth=".4" />
      <path
        d={`M0 0L${p.join(" ")}`}
        stroke="#96c8d0"
        strokeDasharray="1 1"
        strokeWidth=".4"
      />
      <polyline
        points={xy.map((p) => p.join(",")).join(" ")}
        stroke="#38bdf8"
        fill="none"
        strokeWidth=".6"
      />
      {xy.map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={i === index ? 1.9 : 0.6}
          fill={i === index ? "#ffffff" : "#38bdf8"}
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
