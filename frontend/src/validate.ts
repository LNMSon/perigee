import Ajv from "ajv";
import contract from "./types/contract.json";
import type { BundleFiles, Manifest } from "./types/perigee";

const ajv = new Ajv();
export const isManifest = ajv.compile<Manifest>(contract.Manifest);
const hasShape = ajv.compile<BundleFiles>(contract.BundleFiles);

export function assertBundle(
  data: unknown,
  edition: string,
): asserts data is BundleFiles {
  if (!hasShape(data))
    throw Error(`Invalid bundle: ${ajv.errorsText(hasShape.errors)}`);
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
