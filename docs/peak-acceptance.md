# Perigee: local release acceptance

Historical measurements for `2c35047`. See the [rolling-publication repair](rolling-acceptance.md) for the current publisher/browser contract and matched follow-up measurements.

**Decision:** retain the published model, projections, archive and feed. Ship the application separately after owner review. No new observations were acquired. This is a test of a retained NASA/JPL capture, not a test of continuous operation or predictive accuracy.

The seven blobs in the audit export of `53cccd8fe35fc9524b0b6b3fd941414c7720a2d8` match `frontend/public/bundle` byte for byte. CAD acquisition: `2026-12-03T00:55:47.373002+00:00`; independent archive CAD acquisition: `2026-11-30T06:42:52.023064+00:00`. Editions and client-used bytes are verified separately from their age. `risk_history.json` (149,029 raw bytes) remains mandatory during full publisher/release verification and is not downloaded by the cold browser. A different legacy manifest requires a reviewed app pin; a newly published unapproved edition will not silently be displayed. No data-feed republication is needed for these changes.

## Model decision

[Pre-evaluation protocol](../ai/report/timing_protocol.md) · [interpretation and problematic cluster inspection](../ai/report/timing_decision.md) · [every fit and seed-pair result, full precision](../ai/report/timing_results.json). Independent offline rerun produced byte-identical JSON. Across fixed seeds on three purged chronological folds, mean fold-median DB improved **3.59575 → 1.86493** and ARI **0.97109 → 0.98140**, but silhouette fell **0.36444 → 0.16039**. That fails the prespecified loss tolerance of 0.02. The original unpurged held-out DB **19.15937** is not the rolling baseline. The original two extreme-timing components had 29 and 41 members; the candidate merged them, but changed other assignments too. Retained held-out rows: 1,690 / 1,673 / 1,653; censored: 1,203 / 1,293 / 1,279. No hazard labels were used.

## Matched cold Chromium measurements

Measurements compare the audit source checkout (`c7ae8d6`) and candidate builds on the same two loopback origins, exact feed, per-resource gzip, Chromium/SwiftShader, DPR 1, fresh sessions, and the audit's clipped DOM-range counting method. Controls include intersecting controls; headings are a proxy for competing foci, not gaze data. Counts are not quality scores. The Orbit comparison and both clocks now precede the stage, which adds visible words. The short desktop Radar stage exposes playback controls previously below the fold; its badges fell from 16 to 4 even as total visible controls rose.

| Route · viewport | Surfaces | Badges | Controls | Words | Headings | Cold transferred bytes |
|---|---:|---:|---:|---:|---:|---:|
| radar-1440 | 6 → 6 | 16 → 4 | 26 → 31 | 127 → 151 | 2 → 2 | 447,524 → 421,969 |
| triage-1440 | 4 → 4 | 4 → 4 | 38 → 18 | 167 → 160 | 3 → 2 | 261,287 → 235,201 |
| watchlist-1440 | 5 → 3 | 5 → 3 | 13 → 14 | 169 → 131 | 4 → 2 | 236,464 → 210,378 |
| orbit-lab-1440 | 5 → 6 | 3 → 2 | 14 → 9 | 79 → 104 | 1 → 2 | 448,773 → 423,218 |
| radar-390 | 5 → 5 | 4 → 2 | 13 → 10 | 74 → 80 | 2 → 2 | 447,524 → 421,969 |
| triage-390 | 4 → 4 | 3 → 3 | 29 → 12 | 118 → 109 | 3 → 2 | 261,287 → 235,201 |
| watchlist-390 | 4 → 3 | 3 → 2 | 10 → 13 | 126 → 114 | 3 → 2 | 236,464 → 210,378 |
| orbit-lab-390 | 5 → 6 | 2 → 1 | 14 → 9 | 67 → 92 | 1 → 2 | 448,773 → 423,218 |

All eight candidate navigations: zero console messages, page errors, failed requests, HTTP ≥400, horizontal overflow or idle draws in the 400 ms observation. Each made one fewer request. All measured first-fold mobile controls were at least 44×44 CSS px. The independent interaction suite also exercises actual reticle taps and ambiguous hits at 1440, 390 and 320 px. Initial GPU routes recorded 47 draw calls versus 50 before; not an FPS benchmark. Manual four-stop tours at both sizes exercised forward, back, exit and focus return, and confirmed no automatic playback.

**Whole dist is not wire cost:** 31 files both times; 2,327,975 → 2,315,316 raw bytes, 882,313 → 884,642 sum of individually gzip-9-compressed members. The disk gzip total rose 2,329 bytes, while observed cold delivery fell 25,555–26,086 bytes. CDN compression and headers can change the wire figures; the older production audit is not the matched transfer baseline.

## Code and reproducibility

- `frontend/src/RadarScene.tsx`: 502 → 222 lines. `radarRenderer.ts`: 417 → 254. Scene geometry, camera transitions, settings, playback and SVG are separate modules.
- `frontend/src/Triage.tsx`: 423 → 110; `TriageMap.tsx`: 221. `Watchlist.tsx`: 283 → 116. `style.css`: 638 → 7 ordered imports; the rules moved into named surfaces rather than disappearing.
- `frontend/src/domain/plainLanguage.ts`, `GuidedTour.tsx`, and `main.tsx` handle source-derived wording, four deliberate navigation steps, age and integrity. Unknown demonstration designations are reported, not synthesized. `OrbitLab.tsx` distinguishes the independent six-hour exhibit from current operational hourly knots.
- `frontend/vite.config.ts` defaults public sharing to `https://perigee-7t3.pages.dev`; the public gate requires canonical/OG/Twitter identity and the exact 1200×630 PNG. A stale hosted environment override must be removed or corrected by the owner.
- Reproduce first folds, cold transfer, screenshots and tour inputs with `scripts/peak_acceptance.py` (invocation in its docstring). Local evidence: `/tmp/perigee-peak-acceptance/acceptance/summary.json`, `before/` and `after/` in that directory; `/tmp/perigee-peak-exact.log` and `/tmp/perigee-peak-rehearsal.log` contain exact-member and browser receipts. Tests against malformed editions and a missing map deliberately create failures; these are separate from the healthy-route counts.
- Reproduce release gates with `python -m pytest -q`, `npm --prefix frontend run check`, `npm --prefix frontend run build`, `npm --prefix frontend test`, `node --test scripts/sharing.test.mjs`, `node scripts/verify_local_deploy.mjs` (disposable local Git remote), and `node scripts/verify_local_deploy.mjs --artifact-dir /path/to/exact/export` (no ref write).

**Limits:** no change to the hosted site, Cloudflare settings, schedule or GitHub refs was attempted. Actual CDN response, owner configuration, physical phone/projector, real GPU timing, screen-reader experience and monitoring cadence need separate evidence. A matching projector run cannot establish scientific hazard accuracy.
