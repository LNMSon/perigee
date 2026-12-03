import { useEffect, useState } from "react";
import mapUrl from "./triage-watchlist-data/map.json?url&no-inline";
import replayUrl from "./triage-watchlist-data/replay.json?url&no-inline";
import type { Alert } from "./types/perigee";
type XY = [number, number];
type MapAsset = {
  model: string;
  references: { id: string; label: string; xy: XY }[];
  editions: Record<string, Record<string, XY>>;
};
type Replay = {
  changes: Alert[];
  receipts: { count: number; clock: string; sha256: string }[];
};
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function keys(v: unknown, fields: string): v is Record<string, unknown> {
  return record(v) && Object.keys(v).sort().join(" ") === fields;
}
const hash = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const xy = (v: unknown): v is XY =>
  Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
const mapShape = (v: unknown): v is MapAsset =>
  keys(v, "editions model references") &&
  hash(v.model) &&
  Array.isArray(v.references) &&
  v.references.length === 600 &&
  v.references.every(
    (p) =>
      keys(p, "id label xy") &&
      typeof p.id === "string" &&
      typeof p.label === "string" &&
      xy(p.xy),
  ) &&
  record(v.editions) &&
  Object.entries(v.editions).every(
    ([k, rows]) => hash(k) && record(rows) && Object.values(rows).every(xy),
  );
const replayShape = (v: unknown): v is Replay =>
  keys(v, "changes receipts") &&
  Array.isArray(v.receipts) &&
  v.receipts.length === 2 &&
  v.receipts.every(
    (r) =>
      keys(r, "clock count sha256") &&
      typeof r.clock === "string" &&
      Number.isInteger(r.count) &&
      hash(r.sha256),
  ) &&
  Array.isArray(v.changes) &&
  v.changes.length === 36 &&
  v.changes.every(
    (a) =>
      keys(a, "after before clock id kind previous_clock source") &&
      a.source === "sentry" &&
      [a.clock, a.id, a.kind, a.previous_clock].every(
        (s) => typeof s === "string",
      ) &&
      [a.before, a.after].every((n) => n === null || Number.isFinite(n)),
  );
function immutable<T>(
  url: string,
  digest: string,
  valid: (v: unknown) => v is T,
) {
  let cached: Promise<T> | undefined;
  return () => {
    if (!cached)
      cached = (async () => {
        const response = await fetch(url);
        if (!response.ok) throw Error("unavailable");
        const bytes = await response.arrayBuffer();
        const sha = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
          (n) => n.toString(16).padStart(2, "0"),
        ).join("");
        if (sha !== digest) throw Error("digest mismatch");
        const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
        if (!valid(data)) throw Error("invalid shape");
        return data;
      })().catch((e) => {
        cached = undefined;
        throw e;
      });
    return cached;
  };
}
export const loadMap = immutable(
  mapUrl,
  "f4a3d432f74f0ebda0969b66aa68084a7db3e8cd902beed64ce81195702a37dc",
  mapShape,
);
export const loadReplay = immutable(
  replayUrl,
  "f6b352126580fed7ff44529e9574e35d0e601b12f09c5ff67e055f0fa59df3f0",
  replayShape,
);
export function useAsset<T>(load: () => Promise<T>) {
  const [data, set] = useState<T | null>();
  useEffect(() => {
    let mounted = true;
    load().then(
      (v) => {
        if (mounted) set(v);
      },
      () => {
        if (mounted) set(null);
      },
    );
    return () => {
      mounted = false;
    };
  }, [load]);
  return data;
}
