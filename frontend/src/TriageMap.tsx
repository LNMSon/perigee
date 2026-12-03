import { useMemo, useRef, useState } from "react";
import type { BundleFiles, Encounter } from "./types/perigee";
import { loadMap, useAsset } from "./triageWatchlistAssets";

type Props = {
  bundle: BundleFiles;
  projectionVerified: boolean;
  encounter: Encounter;
  onSelect: (id: string) => void;
};
const colors = [
  "#66d9cf",
  "#79a7de",
  "#bab0db",
  "#7bc292",
  "#c6aa78",
  "#8aa9aa",
];
export function TriageMap({bundle, encounter, onSelect, projectionVerified, rows}: Props & {rows: Encounter[]}) {
  const [nearby, setNearby] = useState<Encounter[]>([]);
  const press = useRef<{ id: number; x: number; y: number } | null>(null);
  const snap = bundle["snapshot.json"],
    report = bundle["ai_model_report.json"];
  const source = snap.sources.find((s) => s.source === "cad")?.sha256;
  const asset = useAsset(loadMap);
  const projections =
    asset &&
    projectionVerified &&
    report.status === "trained" &&
    report.scoring.sha256 === asset.model &&
    source
      ? asset.editions[source]
      : undefined;
  const position = useMemo(() => {
    if (!asset || !projections) return undefined;
    const axes = [
      ...asset.references.map((r) => r.xy),
      ...Object.values(projections),
    ];
    const xx = axes.map((p) => p[0]),
      yy = axes.map((p) => p[1]);
    const xmin = Math.min(...xx),
      ymin = Math.min(...yy),
      sx = 596 / (Math.max(...xx) - xmin),
      sy = 285 / (Math.max(...yy) - ymin);
    return ([x, y]: [number, number]) =>
      [22 + (x - xmin) * sx, 315 - (y - ymin) * sy] as const;
  }, [asset, projections]);
  const plotted = rows.filter(r => projections?.[r.id]);
  const neighbors = useMemo(() => {
    const center = projections?.[encounter.id];
    if (!center || !asset) return new Set<string>();
    return new Set(asset.references.map(p => ({id:p.id, distance:(p.xy[0]-center[0])**2 + (p.xy[1]-center[1])**2})).sort((a,b)=>a.distance-b.distance).slice(0,6).map(p=>p.id));
  }, [asset, projections, encounter.id]);
  const [initiallyOpen] = useState(() => matchMedia('(min-width: 761px)').matches);
  return <details className="tw-map-panel" data-testid="feature-map" open={initiallyOpen}>
    <summary>Feature-space map <small>{asset === undefined ? 'Loading projection…' : projections ? 'Historical similarity · 2D' : 'No verified display projection for this edition'}</small></summary>
          {asset && position && projections && report.status === "trained" ? (
            <>
              <svg
                className="tw-map"
                viewBox="0 0 640 340"
                role="group"
                aria-label="Historical feature space and selectable capture reticles"
                onPointerDown={(e) => {
                  press.current =
                    e.isPrimary && e.button === 0
                      ? { id: e.pointerId, x: e.clientX, y: e.clientY }
                      : null;
                }}
                onPointerCancel={() => {
                  press.current = null;
                }}
                onPointerUp={(event) => {
                  const start = press.current;
                  press.current = null;
                  if (
                    !start ||
                    start.id !== event.pointerId ||
                    Math.hypot(
                      event.clientX - start.x,
                      event.clientY - start.y,
                    ) > 8
                  )
                    return;
                  // Resolve a 44 CSS pixel target around the true position,
                  // not whichever SVG glyph happens to paint last.
                  const matrix = event.currentTarget.getScreenCTM();
                  if (!matrix) return;
                  const hits = plotted.filter((r) => {
                    const [x, y] = position(projections[r.id]!);
                    const p = new DOMPoint(x, y).matrixTransform(matrix);
                    return (
                      Math.abs(p.x - event.clientX) <= 22 &&
                      Math.abs(p.y - event.clientY) <= 22
                    );
                  });
                  setNearby(hits.length > 1 ? hits : []);
                  if (hits.length === 1) onSelect(hits[0]!.id);
                }}
              >
                <defs>
                  <pattern
                    id="tw-grid"
                    width="40"
                    height="40"
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d="M40 0H0V40"
                      fill="none"
                      stroke="#263a40"
                      strokeWidth=".7"
                    />
                  </pattern>
                </defs>
                <rect width="640" height="340" fill="url(#tw-grid)" />
                {asset.references.map((p) => {
                  const [x, y] = position(p.xy);
                  return (
                    <circle
                      data-testid="reference-point"
                      aria-hidden="true"
                      key={p.id}
                      cx={x}
                      cy={y}
                      r="2.3"
                      fill={colors[report.labels.indexOf(p.label)]}
                      opacity={neighbors.has(p.id) ? .85 : .16}
                    />
                  );
                })}
                {plotted.map((r, index) => {
                  const [x, y] = position(projections[r.id]!);
                  const active = r.id === encounter.id;
                  return (
                    <g
                      key={r.id}
                      data-testid="encounter-reticle"
                      className="tw-reticle"
                      transform={`translate(${x} ${y})`}
                      role="button"
                      tabIndex={active || (!projections[encounter.id] && index === 0) ? 0 : -1}
                      aria-label={`Inspect ${r.des}, tier ${r.priority.tier}`}
                      aria-pressed={active}
                      onClick={(e) => {
                        if (e.detail === 0) onSelect(r.id);
                      }}
                      onKeyDown={(e) => {
                        const step = ["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : ["ArrowLeft", "ArrowUp"].includes(e.key) ? -1 : 0;
                        if (step) {
                          e.preventDefault();
                          const next = (index + step + plotted.length) % plotted.length;
                          e.currentTarget.ownerSVGElement?.querySelectorAll<SVGGElement>(".tw-reticle")[next]?.focus();
                          onSelect(plotted[next]!.id);
                        } else if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelect(r.id);
                        }
                      }}
                    >
                      <title>
                        {r.des} · {r.priority.total}/100
                      </title>
                      <rect
                        x="-11"
                        y="-11"
                        width="22"
                        height="22"
                        fill="transparent"
                      />
                      <path
                        d="M-7 -2v-5h5 M2 -7h5v5 M7 2v5H2 M-2 7h-5V2"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={active ? 2.5 : 1.5}
                      />
                      {active && <circle r="2" fill="currentColor" />}
                    </g>
                  );
                })}
              </svg>
              {nearby.length > 1 && (
                <fieldset className="tw-nearby">
                  <legend>Choose an encounter at this position</legend>
                  {nearby.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => {
                        onSelect(r.id);
                        setNearby([]);
                      }}
                    >
                      {r.des}
                    </button>
                  ))}
                </fieldset>
              )}
              <div className="tw-caption">
                {asset.references.length} historical references ·{" "}
                {plotted.length} capture reticles. Brighter dots are the six nearest references in this projection, not physical neighbors. Use arrow keys to select a reticle.
              </div>
              <details data-testid="map-legend"><summary>Centroid legend</summary>
              <ul className="tw-legend" aria-label="Cluster centroid profiles">
                {report.labels.map((l, i) => (
                  <li key={l}>
                    <i style={{ background: colors[i] }} />
                    {l}
                  </li>
                ))}
              </ul>
              </details>
            </>
          ) : (
            <p>
              No verified display projection for this edition. Scores remain
              available in the register.
            </p>
          )}
  </details>;
}
