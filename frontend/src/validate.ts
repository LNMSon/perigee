import { hasShape, isManifest } from "virtual:wire-validators";
export { isManifest };
import type { BundleFiles } from "./types/perigee";
import { verifyVectors } from "./vectorContract";

export function assertBundle(
  data: unknown,
  edition: "bundle" | "archive",
): asserts data is BundleFiles {
  if (!hasShape(data)) throw Error("Invalid bundle schema");
  const snapshot = data["snapshot.json"];
  if (snapshot.mode !== (edition === "bundle" ? "operational" : "historical"))
    throw Error("Wrong edition");
  const ids = new Set(snapshot.encounters.map((r) => r.id));
  const { tracks, gaps } = data["trajectories.json"];
  const covered = new Set([
    ...tracks.map((t) => t.id),
    ...gaps.map((g) => g.id),
  ]);
  if (
    ids.size !== snapshot.encounters.length ||
    covered.size !== tracks.length + gaps.length ||
    ids.size !== covered.size ||
    [...ids].some((id) => !covered.has(id))
  )
    throw Error("Trajectory coverage mismatch");
  verifyVectors(snapshot, data["trajectories.json"]);
  if (
    snapshot.mode === "operational" &&
    (snapshot.sources.some((s) => s.status !== "verified") ||
      !["cad", "sentry"].every((name) =>
        snapshot.sources.some((s) => s.source === name),
      ) ||
      data["ai_model_report.json"].status !== "trained")
  )
    throw Error("Incomplete operational edition");
}
