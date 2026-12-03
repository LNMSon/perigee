import type { BundleFiles } from "./types/perigee";
import { assertBundle, isManifest } from "./validate";
import { checkReceipt, ledger, reportDigest } from "./displayReceipt";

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
async function sha256(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0")).join("");
}
const decoder = new TextDecoder("utf-8", { fatal: true });
// Legacy v1 has no signed display receipt. These pins bind the complete
// independently checked edition, not a history descriptor reusable with other rows.
const manifests = {
  bundle: "dff8b51b90e5eec8ae698f491b9084118ea6193cc64c7ceb0a75f1c1821abd87",
  archive: "6a75dbd9fc250034cb929910c3565a289a341b63a2d65797bb794eae5d9c4b43",
};
async function readEdition(
  base: string,
  source: Edition,
  signal: AbortSignal,
): Promise<Evidence> {
  const edition = source === "archive" ? "archive" : "bundle";
  const raw = await (await fetchFile(base, "manifest.json", signal)).arrayBuffer();
  const wire = JSON.parse(decoder.decode(raw));
  const rolling = wire?.schema === 2;
  const manifest: unknown = rolling ? {schema:1, files:wire.files} : wire;
  if (!isManifest(manifest) || (rolling
      ? source === "archive" || Object.keys(wire).sort().join() !== "display,files,schema"
      : await sha256(raw) !== manifests[edition])) throw Error("Invalid edition manifest");
  const { "risk_history.json": _history, ...display } = manifest.files;
  const entries = await Promise.all(
    Object.entries(display).map(async ([name, expected]) => {
      const bytes = await (await fetchFile(base, name, signal)).arrayBuffer();
      if (bytes.byteLength !== expected.bytes)
        throw Error(`Byte count mismatch: ${name}`);
      const hex = await sha256(bytes);
      if (hex !== expected.sha256) throw Error(`Digest mismatch: ${name}`);
      return [
        name,
        JSON.parse(decoder.decode(bytes)),
      ];
    }),
  );
  const bundle: unknown = Object.fromEntries(entries);
  assertBundle(bundle, edition);
  if (rolling) checkReceipt(wire.display, await sha256(new TextEncoder().encode(ledger(manifest.files)).buffer), manifest.files, bundle);
  // This offline projection was built from these exact snapshots and report.
  // A different feed can still support the register, but not these coordinates.
  const projectionVerified =
    manifest.files["ai_model_report.json"].sha256 ===
      reportDigest &&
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
