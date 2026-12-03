import { useEffect, useRef } from "react";
import type { Encounter } from "./types/perigee";
import { flybyDistance, rarity } from "./domain/plainLanguage";

export const stops = [
  { view: "radar", des: "2026 WZ4", title: "How close is the flyby?" },
  { view: "triage", des: "2023 XH3", title: "What makes a pass unusual?" },
  { view: "watchlist", des: null, title: "A different time horizon" },
  { view: "orbit-lab", des: null, title: "Between two samples" },
] as const;
export type TourStep = 0 | 1 | 2 | 3;
const previous = [0,0,1,2] as const, next = [1,2,3,3] as const;
export function GuidedTour({step, rows, go, exit}: {step: TourStep; rows: Encounter[]; go: (step: TourStep) => void; exit: () => void}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, [step]);
  const stop = stops[step], row = rows.find(r=>r.des === stop.des);
  const copy = stop.des && !row ? `${stop.des} is unavailable in this edition. No substitute target is part of this stop.`
    : step === 0 && row ? `${row.des}: ${row.ld.toFixed(3)} LD, ${flybyDistance(row.ld, row.km)}. This measures from Earth, not from the Moon.`
    : step === 1 && row ? `Inspect the five contributions to ${row.des}’s review priority. ${row.ai ? `${row.ai.percentile.toFixed(2)} percentile. ${rarity(row.ai.percentile)}.` : "No fitted rarity score is available."}`
    : step === 2 ? "A Sentry match concerns possible future impacts, not an impact on the close-approach date. Compare the matched designations below."
    : "Inspect the historical April 2024 GY3 exhibit. Compare the CAD event clock with the nearest six-hour sample; these are different measurements.";
  return <aside className="tour" aria-label="Guided tour" onKeyDown={e=>{if(e.key==='Escape') exit();}}>
    <div><small>GUIDED TOUR · {step + 1} / 4</small><h2 ref={title} tabIndex={-1}>{stop.title}</h2><p>{copy}</p></div>
    <div className="tour-controls"><button disabled={!step} onClick={()=>go(previous[step])}>Back</button>{step<3 && <button onClick={()=>go(next[step])}>Next</button>}<button onClick={exit}>Exit tour</button></div>
  </aside>;
}
