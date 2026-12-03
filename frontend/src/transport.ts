import type { BundleFiles } from "./types/perigee";
import { assertBundle, isManifest } from "./validate";

export type Edition = "remote" | "capture" | "archive";
export interface Evidence {
  bundle: BundleFiles;
  source: Edition;
  base: string;
  projectionVerified: boolean;
}
const configured = import.meta.env.VITE_LIVE_DATA_BASE_URL?.trim().replace(
  /\/+$/,
  "",
);
async function fetchFile(base: string, name: string, signal: AbortSignal) {
  const response = await fetch(`${base}/${name}`, {
    signal,
    cache: "no-store",
    credentials: "omit",
  });
  if (!response.ok) throw Error(`${name}: HTTP ${response.status}`);
  return response;
}
async function readEdition(
  base: string,
  source: Edition,
  signal: AbortSignal,
): Promise<Evidence> {
  const manifest: unknown = await (
    await fetchFile(base, "manifest.json", signal)
  ).json();
  if (!isManifest(manifest)) throw Error("Invalid manifest");
  const entries = await Promise.all(
    Object.entries(manifest.files).map(async ([name, expected]) => {
      const bytes = await (await fetchFile(base, name, signal)).arrayBuffer();
      if (bytes.byteLength !== expected.bytes)
        throw Error(`Byte count mismatch: ${name}`);
      const hex = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        (n) => n.toString(16).padStart(2, "0"),
      ).join("");
      if (hex !== expected.sha256) throw Error(`Digest mismatch: ${name}`);
      return [
        name,
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      ];
    }),
  );
  const bundle: unknown = Object.fromEntries(entries);
  assertBundle(bundle, source === "archive" ? "archive" : "bundle");
  // This offline projection was built from these exact snapshots and report.
  // A different feed can still support the register, but not these coordinates.
  const projectionVerified =
    manifest.files["ai_model_report.json"].sha256 ===
      "fa69ed5362ac9f1464b9082ba027c25a74aa4eb3d518d3a818e5e12be7ff0a2f" &&
    manifest.files["snapshot.json"].sha256 ===
      (source === "archive"
        ? "dba04469afb3485c3863d1f2efbfc54c181c42d1484b0ddcaf1fe628bd88d68c"
        : "3b92dd500ceac02a9d0546f0831c5e9196ff35513f8c2d888cc539b63d161888");
  return { bundle, source, base, projectionVerified };
}
export async function loadEvidence(signal: AbortSignal): Promise<Evidence> {
  try {
    return await readEdition(
      configured || "/bundle",
      configured ? "remote" : "capture",
      signal,
    );
  } catch (e) {
    if (signal.aborted) throw e;
    return readEdition("/archive", "archive", signal);
  }
}
