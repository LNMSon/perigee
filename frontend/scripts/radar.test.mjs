import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  EARTH,
  radius,
  project,
  sixIndices,
  utc,
  signed,
} from "../src/radarMath.ts";
const data = (path) =>
  JSON.parse(readFileSync(new URL(`../public/${path}`, import.meta.url)));
const tracks = data("bundle/trajectories.json").tracks;
const gy3 = data("assets/gy3_exhibit.json");
test("one radial map for bodies, shells, ruler and vectors", () => {
  for (const mode of ["true", "compressed"]) {
    assert.equal(radius(0, mode), 0);
    assert.equal(radius(EARTH, mode), 1);
    const p = project([30000, 40000, 120000], mode);
    assert.ok(Math.abs(Math.hypot(...p) - radius(130000, mode)) < 1e-10);
    assert.ok(Math.abs(p[0] / p[1] - 0.75) < 1e-14);
    assert.ok(radius(384400, mode) > radius(42000, mode));
  }
  assert.equal(radius(2 * EARTH, "true"), 2);
  assert.ok(radius(2 * EARTH, "compressed") < 2);
});
test("six-hour selection indexes raw source knots without resampling", () => {
  for (const t of tracks) {
    assert.equal(t.samples.length, 49);
    assert.deepEqual(sixIndices(t), [0, 6, 12, 18, 24, 30, 36, 42, 48]);
  }
  assert.deepEqual(sixIndices(gy3), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});
test("GY3 compares scalar ranges, does not fill unavailable velocity", () => {
  const closest = gy3.samples.find((s) => s.jd === gy3.closest_six_hour_jd);
  assert.equal(closest.velocity_km_s, null);
  assert.equal(
    signed(Math.hypot(...closest.xyz_km) - 5221085.895642175),
    "+496.581",
  );
  assert.equal(utc(closest.jd), "2024-04-01 05:58:51");
  assert.equal(signed(tracks[0].sample_minus_cad_km), "-0.000");
});
test("UTC is rounded independently of site timezone; out-of-range dates are not extrapolated", () => {
  assert.equal(utc(tracks[0].samples[0].jd), "2026-12-03 23:15:52");
  for (const jd of [2460310.49, 2461406.5, NaN, Infinity])
    assert.match(utc(jd), /Unavailable/);
});
