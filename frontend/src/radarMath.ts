import type { Track, XYZ } from "./types/perigee";

export type Scale = "compressed" | "true";
export const EARTH = 6371,
  LD = 384400,
  AU = 149597870.7;
// Representative geocentric radii; these rings are references, not satellite ephemerides.
export const SHELLS = {
  LEO: EARTH + 400,
  GPS: EARTH + 20200,
  GEO: EARTH + 35786,
  LD,
};
export type Shell = keyof typeof SHELLS;
export const shellNames = Object.keys(SHELLS) as Shell[];
export function radius(km: number, mode: Scale): number {
  const r = km / EARTH;
  return mode === "true" || r <= 1 ? r : 1 + 0.46 * Math.log(r);
}
export function project(xyz: XYZ, mode: Scale): XYZ {
  const r = Math.hypot(...xyz),
    k = r ? radius(r, mode) / r : 0;
  return [xyz[0] * k, xyz[1] * k, xyz[2] * k];
}
export function sixIndices(track: Track): number[] {
  return track.samples.flatMap((s, i) =>
    track.six_hour_jds.some((j) => Math.abs(j - s.jd) < 1e-7) ? [i] : [],
  );
}
export const signed = (x: number) =>
  `${x < 0 ? "-" : "+"}${Math.abs(x).toFixed(3)}`;
// The 2024–2026 exhibits are after the 2017 leap second (TT−UTC = 69.184 s).
// TDB−TT periodic correction; report rounded seconds rather than false sub-second precision.
export function utc(jd: number): string {
  // The retained leap-second offset is certified here only for 2024–2026.
  if (!(jd >= 2460310.5 && jd < 2461406.5))
    return "Unavailable outside retained time range";
  const g = ((357.53 + 0.9856003 * (jd - 2451545)) * Math.PI) / 180;
  const delta = 69.184 + 0.001658 * Math.sin(g) + 0.000014 * Math.sin(2 * g);
  return new Date(Math.round((jd - 2440587.5) * 86400 - delta) * 1000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}
export const kmText = (km: number) =>
  km.toLocaleString("en-US", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
