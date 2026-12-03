import rules from "./types/vector-rules.json";
import type { Snapshot, Trajectories } from "./types/perigee";
function requireEvidence(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(`Vector contract: ${reason}`);
}
const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
function tdbCalendarJD(label: string) {
  const m =
    /^A\.D\. (\d{4})-([A-Z][a-z]{2})-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{1,6})$/.exec(
      label,
    );
  if (!m) return NaN;
  const mon = month.indexOf(m[2]!),
    d = new Date(Date.UTC(+m[1]!, mon, +m[3]!, +m[4]!, +m[5]!, +m[6]!));
  if (
    mon < 0 ||
    d.getUTCMonth() !== mon ||
    d.getUTCDate() !== +m[3]! ||
    d.getUTCHours() !== +m[4]! ||
    d.getUTCMinutes() !== +m[5]! ||
    d.getUTCSeconds() !== +m[6]!
  )
    return NaN;
  // UTC methods here implement calendar arithmetic, not a time-scale conversion.
  return 2440587.5 + (d.getTime() / 1000 + Number("0." + m[7])) / 86400;
}
export function verifyVectors(snapshot: Snapshot, trajectories: Trajectories) {
  const live = snapshot.mode === "operational",
    good = live ? "verified" : "archived";
  const sources = snapshot.sources.filter((s) => s.source === "horizons"),
    receipts = new Map(sources.map((s) => [s.target, s]));
  const rows = new Map(snapshot.encounters.map((r) => [r.id, r])),
    targets = new Set(trajectories.tracks.map((t) => t.id));
  requireEvidence(
    sources.length === receipts.size &&
      sources.every(
        (s) =>
          s.target &&
          rows.has(s.target) &&
          (s.status === good
            ? targets.has(s.target)
            : s.status === "unavailable" && !targets.has(s.target)),
      ),
    "receipt coverage",
  );
  if (live) {
    const order = [...rows.values()]
      .sort(
        (a, b) =>
          a.ld - b.ld ||
          (a.des < b.des ? -1 : a.des > b.des ? 1 : 0) ||
          a.jd - b.jd,
      )
      .slice(0, 6);
    requireEvidence(
      order.length === receipts.size && order.every((r) => receipts.has(r.id)),
      "six closest target coverage",
    );
  }
  const nearKm = (a: number, b: number) =>
      Math.abs(a - b) <= rules.rangeToleranceKm,
    nearJD = (a: number, b: number) => Math.abs(a - b) <= rules.jdToleranceDays;
  for (const r of rows.values()) {
    const [name, epoch, ...extra] = r.id.split("@");
    requireEvidence(
      name === r.des &&
        !extra.length &&
        /^\d+\.\d+$/.test(epoch ?? "") &&
        Number(epoch) === r.jd &&
        snapshot.window_jd_tdb[0] <= r.jd &&
        r.jd < snapshot.window_jd_tdb[1],
      "CAD target/epoch",
    );
    requireEvidence(
      Math.abs(tdbCalendarJD(`A.D. ${r.cd}:00.0`) - r.jd) <=
        30 / 86400 + rules.jdToleranceDays,
      "CAD calendar minute",
    );
    for (const prefix of ["", "min_", "max_"] as const) {
      const km = r[`${prefix}km`];
      requireEvidence(
        nearKm(km, r[`${prefix}au`] * rules.auKm) &&
          nearKm(km, r[`${prefix}ld`] * rules.ldKm),
        "CAD distance units",
      );
    }
    requireEvidence(
      0 <= r.min_km &&
        r.min_km <= r.km &&
        r.km <= r.max_km &&
        nearKm(r.max_km - r.min_km, r.corridor_km),
      "CAD interval",
    );
  }
  for (const t of trajectories.tracks) {
    const r = rows.get(t.id),
      s = receipts.get(t.id),
      hours = live ? 1 : 6;
    requireEvidence(
      r &&
        s?.status === good &&
        s.clock &&
        s.version === "1.2" &&
        /^[a-f0-9]{64}$/.test(s.sha256 ?? ""),
      "target receipt",
    );
    requireEvidence(
      t.des === r.des && t.frame === rules.frame && t.hours === hours,
      "target/frame/cadence",
    );
    const url = new URL(s.url ?? ""),
      q = url.searchParams,
      start = live ? r.jd - 1 : rules.archiveStart;
    requireEvidence(
      url.origin + url.pathname === rules.endpoint &&
        !url.hash &&
        !url.username &&
        !url.password,
      "receipt endpoint",
    );
    const expected: Record<string, string> = {
      ...rules.query,
      COMMAND: `DES=${r.des};`,
      STEP_SIZE: `${hours} h`,
      VEC_TABLE: live ? "2" : "1",
    };
    if (live) {
      Object.assign(expected, rules.liveQuery);
      for (const [key, jd] of [
        ["START_TIME", start],
        ["STOP_TIME", start + 2],
      ] as const) {
        const v = q.getAll(key);
        requireEvidence(
          v.length === 1 &&
            /^'JD\d+\.\d+'$/.test(v[0]!) &&
            nearJD(Number(v[0]!.slice(3, -1)), jd),
          "receipt interval",
        );
        expected[key] = v[0]!.slice(1, -1);
      }
    } else {
      requireEvidence(
        t.id === rules.archiveId && s.sha256 === rules.archiveReceipt,
        "historical identity",
      );
      Object.assign(expected, {
        START_TIME: "2024-04-01",
        STOP_TIME: "2024-04-03",
      });
    }
    for (const [key, value] of Object.entries(rules.queryDefaults))
      if (q.has(key)) expected[key] = value;
    requireEvidence(
      q.get("format") === "json" && q.size === Object.keys(expected).length + 1,
      "receipt query keys/format",
    );
    for (const [k, value] of Object.entries(expected))
      requireEvidence(
        q.getAll(k).length === 1 && q.get(k) === `'${value}'`,
        "receipt query",
      );
    requireEvidence(t.samples.length === 48 / hours + 1, "sample count");
    t.samples.forEach((p, i) => {
      requireEvidence(
        nearJD(p.jd, start + (i * hours) / 24) &&
          nearJD(tdbCalendarJD(p.tdb), p.jd),
        "epoch/cadence/TDB label",
      );
      requireEvidence(
        p.xyz_km.every(Number.isFinite) &&
          (live
            ? p.velocity_km_s?.every(Number.isFinite)
            : p.velocity_km_s === null),
        "state components",
      );
    });
    const sub = t.samples.filter((_, i) => i % (6 / hours) === 0);
    requireEvidence(
      t.six_hour_jds.length === sub.length &&
        sub.every((p, i) => t.six_hour_jds[i] === p.jd),
      "six-hour subset",
    );
    const closest = sub.reduce((a, b) =>
      Math.hypot(...a.xyz_km) <= Math.hypot(...b.xyz_km) ? a : b,
    );
    requireEvidence(
      t.closest_six_hour_jd === closest.jd &&
        nearKm(t.sample_minus_cad_km, Math.hypot(...closest.xyz_km) - r.km),
      "six-hour minimum/delta",
    );
  }
}
