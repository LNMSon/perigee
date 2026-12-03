# Rolling-publication repair: local acceptance

The updating app now consumes publisher-sealed v2 manifests as well as the two exact legacy editions, without fetching `risk_history.json`. The prior [Peak acceptance](peak-acceptance.md) describes the earlier `2c35047` build, not the present rolling contract. The saved feed, archive, maps and model were not regenerated. See [display admission](display-admission.md) for the trust boundary, owner rollout order and expected-ref safeguard.

## Same application bytes, three publications

The loopback transition test uses the retained cache, checking each original response digest first. It runs the real collector twice, removing the last one/two CAD records and advancing fixture receipt clocks by one/two hours; each derives revisions from the preceding edition. These are test fixtures, not NASA observations. All three showed their own records and exact CAD acquisition time as **remote** with no history request. New editions displayed five priority factors and no stale map.

| Format | Encounters / tracks | CAD clock on 2026-12-03 UTC | Operational map reticles |
|---|---:|---|---:|
| Exact v1 export | 22 / 6 | 00:55:47.373002 | 22 |
| First v2 | 21 / 6 | 01:55:47.373002 | 0 |
| Second v2 | 20 / 6 | 02:55:47.373002 | 0 |

Mixed bytes, invalid row totals and a changed model report (including recomputed file descriptors and ledger) selected the archive; breaking both sources showed unavailable. Changing the map bytes alone withheld the map, not the records. Corrupting unread history under an unchanged descriptor failed publisher verification, not browser verification. Advancing the browser clock changed the age from 365 d 21 h to 366 d 21 h without changing integrity or the capture clock. The release gate compares the exact export bytes, including publisher history, across two origins before checking the browser. CAS is unchanged.

## What changed on screen

First-fold Radar stage = visible canvas rectangle clipped to the initial viewport divided by viewport area. Prior review used its enclosing stage rectangle. Desktop rose **38.3% → 85.0%**, phone **38.8% → 76.6%**. Subtracting the entire overlaid readout gives **82.5% desktop and 65.0% phone**. Instrument annotations remain part of the stage. The remainder is non-stage area, not necessarily actionable chrome. The phone does **not** meet a literal 90% stage target: real source age, navigation, and a readable target summary take space. Playback and the encounter queue follow the canvas. No invisible stage extension or CSS transform was counted.

Expanded JPL time and licence links at 390 px now measure 104.89×44 and 85.92×44 CSS px. All visible links across all four expanded routes at both sizes passed center hit-testing. Amber marks ≥99th-percentile model rarity, not notice or queue tier; Sentry cards carry a rose border. Discrete cluster hues remain categorical, not a hazard scale. No claim of an exact 85/10/5 pixel distribution. GEO is 42,164 km geocentric in the scalar ruler, shell and explanation.

## Matched cold browser, `2c35047` → repair

Surfaces / badges / controls / words / headings. Transfer is measured through Chromium over the same gzip loopback origins and legacy feed, not estimated from build size.

| Route–width | First-fold counts | Cold bytes |
|---|---|---:|
| radar-1440 | 6 / 4 / 31 / 151 / 2 → 5 / 3 / 8 / 78 / 2 | 421,969 → 422,996 |
| triage-1440 | 4 / 4 / 18 / 160 / 2 → 4 / 4 / 18 / 160 / 2 | 235,201 → 236,228 |
| watchlist-1440 | 3 / 3 / 14 / 131 / 2 → 3 / 3 / 14 / 131 / 2 | 210,378 → 211,405 |
| orbit-lab-1440 | 6 / 2 / 9 / 104 / 2 → 6 / 2 / 9 / 104 / 2 | 423,218 → 424,245 |
| radar-390 | 5 / 2 / 10 / 80 / 2 → 5 / 2 / 8 / 68 / 2 | 421,969 → 422,996 |
| triage-390 | 4 / 3 / 12 / 109 / 2 → 4 / 3 / 12 / 109 / 2 | 235,201 → 236,228 |
| watchlist-390 | 3 / 2 / 13 / 114 / 2 → 3 / 2 / 13 / 114 / 2 | 210,378 → 211,405 |
| orbit-lab-390 | 6 / 1 / 9 / 92 / 2 → 6 / 1 / 9 / 92 / 2 | 423,218 → 424,245 |

The static dist grew **2,315,316 → 2,318,540 raw bytes** and **884,642 → 885,669 gzip-9 bytes**. Each cold route transferred 1,027 more bytes than `2c35047`; still 24,528–25,059 fewer than `c7ae8d6` despite the rolling admission logic. Eight healthy cold navigations and both manual tours passed; no console, HTTP, page, failed network, overflow, or idle-draw failures. No unrelated branding in measured route bodies. These are local headless software-GPU observations, not physical-device, real CDN, continuous uptime or accessibility certification.

## Verification and reproducibility

Run `python -m pytest -q`, `npm --prefix frontend run check`, `npm --prefix frontend run build` and `npm --prefix frontend test`. The latter includes sharing positive/negative cases, the independent receipt/vector checks, keyboard and touch selection, context loss, software GL and separate cold GPU-disabled interactive SVG. Run `node scripts/verify_local_deploy.mjs` for disposable publication and `--artifact-dir <exact-export>` for a read-only exact-tree rehearsal. For the independent transition scenario build once with `VITE_LIVE_DATA_BASE_URL=http://127.0.0.1:18732/`, then `python scripts/rolling_acceptance.py <dist> <fresh-output>` and `python scripts/peak_acceptance.py --dist <dist> --before <paired-before-dist> --feed <exact-v1-export> --out <fresh-matched-output>`.

Evidence for this run: `/tmp/perigee-rolling-3LfFBb/{final/receipts.json,final-gates.log,matched/summary.json,matched/after/,timing.json}`. Publisher/display boundary: `pipeline/display.py` 50 LOC, `publish.py` 136, `frontend/src/displayReceipt.ts` 35, `transport.ts` 88. Scene/render/Triage/map remain 222/254/110/221 LOC. The [original registered experiment](../ai/report/timing_protocol.md) replayed byte-identically (`3a1318df061a55dd6dcd2a715f1245a2552128cd029e2a1a6e93909bbc5053f2`); see [all fold/seed results](../ai/report/timing_results.json). Retain: DB 3.595745→1.864928 and ARI .971090→.981398, but silhouette .364437→.160390 failed the prespecified guard. The [prospective decision policy](../ai/report/timing_decision.md) requires actual stability improvement, not just noninferiority. No hazard outcome was evaluated.
