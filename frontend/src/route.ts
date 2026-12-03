export const views = ["radar", "triage", "watchlist", "orbit-lab"] as const;
export type View = (typeof views)[number];
export type Scale = "true" | "compressed";
export interface Route {
  view: View;
  target: string;
  scale: Scale;
}
export function readRoute(search: string): Route {
  const p = new URLSearchParams(search),
    v = p.get("view");
  return {
    view: views.find((name) => name === v) ?? "radar",
    target: p.get("target") ?? "",
    scale: p.get("scale") === "true" ? "true" : "compressed",
  };
}
export function routePath(r: Route) {
  const p = new URLSearchParams({ view: r.view });
  if (r.view !== "orbit-lab" && r.target) p.set("target", r.target);
  if ((r.view === "radar" || r.view === "orbit-lab") && r.scale === "true")
    p.set("scale", "true");
  return `${location.pathname}?${p}`;
}
