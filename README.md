# Perigee

A read-only Earth encounter register. An edition is dated by its acquisition clocks, not by build or page-load time. Verification does not establish freshness. No browser requests to JPL, impact forecasts or alert delivery.

```mermaid
flowchart LR
  JPL["JPL CAD / Sentry / SBDB / Horizons"] --> C["Opt-in serial collector and portable scorer"]
  C --> V["Closed schema + SHA-256 + edition checks"]
  V --> F["Parentless data-feed ref (expected-ref lease)"]
  F --> D["Public CORS-enabled static JSON origin"]
  P["Pages: frontend/dist"] --> B["Browser: verify pinned manifest and displayed members"]
  D --> B
  B -->|valid| U["Display edition and CAD acquisition time"]
  B -->|invalid| A["Independently verify /archive"]
  A -->|valid| H["Dated historical display"]
  A -->|invalid| X["Unavailable; no evidence records"]
```

Without a configured feed the browser checks the **saved operational capture** in `/bundle`, not current data. `/archive` is a different edition: April 2024 encounters acquired in November 2026. See [Sprint 1 evidence](SPRINT1.md) for the capture ledger.

The browser checks the exact approved manifest and five display files, not the 149 KB revision baseline. The publisher and public release gate still validate all six members. See [display admission](docs/display-admission.md) for the approval and archive rules. Do not enable unattended publication into a pinned v1 app.

## Operate locally

Use the active Conda Python (tested 3.12). `python -m pip install -r requirements-ci.txt`; `python -m pytest -q`; `cd frontend && npx tsc --noEmit && npm run build`. From the project root, `python -m pipeline.ingest --fixture --out /tmp/perigee-archive` reads only pinned receipts into an empty destination. `python -m pipeline.publish /tmp/perigee-archive` checks the six files and their SHA-256 manifest. SHA-256 detects broken or mixed files; it is not a signature from JPL.

For an explicitly authorized server-side collection, set `JPL_CONTACT` privately to the owner-approved contact. Do not put it in source, output, or browser configuration. `python -m pipeline.ingest --out data/live/<new-directory> [--previous <verified-risk_history.json>]`. Serial lock and cache must be shared by any processes using the same provider quota. The 250 ms floor is not permission to poll; requests are cached for six hours, revalidated conditionally when validators exist, bounded by timeout/size, version checked, and throttling pauses further requests. There is no availability, rate, free capacity or cost guarantee. No browser access to provider APIs. [Provider fair use](https://ssd-api.jpl.nasa.gov/doc/index.php#fair_use).

History: `python -m ai.acquire_history` makes one unlimited-row, 32 MiB bounded CAD query for the last 60 completed calendar months. No pagination, no intentional truncation; reject count/data/available-total discrepancies. Preserve original bytes under ignored `ai/data_raw/` with receipt. CAD filters are Earth, NEA, nominal <=20 conventional LD (384400 km/LD, 149597870.7 km/AU), sent as an explicit AU number in both live and historical queries. This is **not 0.05 AU**, which is the separate historical exhibit scope. Date endpoints use JPL calendar strings (TDB); the operational window is 14 calendar dates starting with the run’s UTC date, not a rolling 336 h from the request clock. `within_7d` uses the same calendar origin. Source times are UTC retrieval, not orbit solution or encounter times.

Install `ai/requirements-embedding.txt` for training (or `ai/requirements-train.txt` for PCA without UMAP). `OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 NUMBA_NUM_THREADS=1 python -m ai.train_triage ai/data_raw/<window>`. Never unpickle a provider artifact. The small production JSON scorer requires no sklearn, NumPy, or GPU. `python -m ai.project frontend/public/bundle/snapshot.json` reconstructs the separately stored reference embedding and transforms new feature rows; a refit must reproduce the stored display coordinates. UMAP is for display, not probability or cluster fitting. It has an arbitrary orientation and distance scale.

## Quantities and decisions

* CAD quantities are geocentric. Bounds are provider 3σ bounds, corridor = `dist_max − dist_min`. H-derived diameters in km use `1329 × 10^(−H/5) / sqrt(p)` for p=.25/.14/.05 in that order. Physical source parameters and their sigma are separate. No estimate is labeled a measured diameter. Sentry’s diameter is its reported estimate, not a new physical measurement.
* Sentry Mode S is fetched unfiltered, joined by exact whitespace-normalized designation, ranked descending cumulative Palermo, maximum Torino, cumulative probability, then designation. Missing values sort last per key. Watchlist retains 25, baseline retains all. Entry horizons are separate from the encounter window. No match means no entry in that particular complete summary, not zero risk. A missing source means unknown.
* Closest 15 distinct CAD designations receive sequential SBDB lookups; closest six distinct encounter records receive Horizons vectors. Ties: designation, then JD. No extrapolation or substitution for gaps. Validate target, Earth body center, J2000 ecliptic, KM-S, geometric states, TDB and all 49 hourly epochs from CAD JD−1 to JD+1. Difference = smallest range among nine six-hour samples minus CAD nominal; not an ephemeris accuracy statistic. Historical GY3 uses nine original position-only vectors; velocity is null.
* Features: log10 nominal LD, log10 corridor/nominal, relative and asymptotic velocity in km/s, H, log10 kinetic energy proxy (joules; H-derived sphere, 3000 kg/m³, relative speed), and 3σ time uncertainty in minutes. `< 00:01` is interval-censored and represented by the midpoint 0.5, **not** a measured 30 seconds. `D_HH:MM` includes days. Zero/nonpositive logarithm or absent input is missing; fit medians on training only, then RobustScaler. GMM diagonal covariance, four deterministic initializations, select minimum training BIC among K=4–6, breaking ties toward fewer groups. Centroid labels use LD, relative speed and H, not arbitrary component names. Chronological oldest 80% fit all preprocessing; latest 20% supplies evaluation. The split is by encounter epoch, not retrospective catalog publication date: no prospective performance claim.
* IsolationForest: 200 trees, up to 256 rows/tree; higher raw isolation means more unusual. Percentile = fraction of calibration (training) scores ≤ candidate. GMM, forest and visualization all use seed 4242. Evaluate albedo variants by recomputing features, anomaly and priority on held-out rows; Sentry/PHA/MOID are unknown in the history-only ranking, not retrospectively applied. Baseline: rank by nominal distance alone. No impact labels, probabilities, accuracy, alert precision, or claim of six natural dynamical populations.
* Priority = **proximity** (40 if ≤42164 km geocentric, else 32 below 1 LD, 20 through 5 LD, else 8) + **size** (0–20 linearly to 0.3 km) + **uncertainty** (0–15: greater of fractional corridor, capped at one, or condition/9) + **published evidence** (8 if listed, 4 if PHA, 3 if MOID ≤.05 AU) + **anomaly** (0–10 percentile/10). Components rounded to integers; tiers 1 ≥70, 2 ≥50, 3 ≥30, else 4. Missing evidence earns no positive points; inspect nullable source fields before interpreting the score. A score is review priority, not hazard probability.
* Revision comparisons use complete same-version, like-scope captures. An outage cannot erase an earlier baseline. Exact epochs match; shifted epochs require unique same-designation records with overlapping uncertainty ranges. Ambiguity yields no distance revision. Window admission is not discovery, and leaving Mode S is not an independently confirmed impact-risk removal. Baseline initialization emits zero alerts. History retains at most 250 changes.

## Publication boundary

The provided Actions files are **not activated**. Default `PERIGEE_FEED_ENABLED` is unset; optional configured jobs need owner permission, `JPL_CONTACT`, and repository/runner capacity. The 6-hour cron is 17 minutes past 00/06/12/18 UTC. The collecting job has read-only repository permission, restores the prior feed and conditional cache, and refuses to substitute the checked-in edition if the prior feed is broken. Only the publishing job gets write access. Its temporary index creates a parentless commit of the exact seven files, and an expected-ref lease confines the single atomic update to `data-feed`; invalid or partial staging never overwrites the feed. No main ref update. The only publication rehearsal is a disposable local bare repository.

### Bootstrap and rehearse (no external writes)

Start in the repository root with Git, Python 3.12, Node 22.12+ (or 24 LTS), npm, Chromium and a matching `chromedriver` on `PATH`. Set `CHROMIUM_BIN` and `CHROMEDRIVER` for nonstandard executable paths. Install dependencies once:

```sh
python -m venv .venv && . .venv/bin/activate
python -m pip install -r requirements-ci.txt
npm --prefix frontend ci
npm --prefix frontend run check
npm --prefix frontend run build
npm --prefix frontend run dev
```

Use the development URL printed by Vite; stop the server before running the separate release rehearsal. `cp .env.example frontend/.env.local` is optional. Leave `VITE_LIVE_DATA_BASE_URL` empty for a local capture. Never put a token, private contact, service credential or raw training history in this file, in `public/`, or in a Pages build variable.

```sh
# Retained operational candidate; a clean clone has the byte-preserved /bundle.
node scripts/verify_local_deploy.mjs frontend/public/bundle
# Exact retained export: no repository or ref writes.
node scripts/verify_local_deploy.mjs --artifact-dir /path/to/exact/feed/export
```

The publication rehearsal initializes two disposable Git repositories and calls the actual publisher with an empty expected ref, then serves the exported blobs. `--artifact-dir` instead checks and serves an existing seven-file export without Git writes. In both cases a second loopback origin serves the configured production build. The gate compares exact response bytes, SHA-256, closed schema, CORS and sharing metadata, then opens fresh desktop and phone Chromium profiles. Modified manifests must select the independently verified archive; a second invalid edition must display unavailable. Neither service contacts JPL.

### GitHub and Cloudflare Pages operator checklist (not activated here)

1. Only a repository owner can authorize publishing. Create an empty **public** GitHub repository, inspect the intended public tree (exclude `.env*` except `.env.example`, `.cache/`, private contact, staging, and `ai/data_raw/`), and publish the reviewed source as `main` using the owner’s normal Git process. Do not run ingestion to bootstrap a site. Keep repository Actions workflow permissions read-only by default; permit `contents: write` only for the feed job, and allow its leased non-fast-forward update **only** on `data-feed`. Protect `main`. No PAT belongs in the frontend.
2. Bootstrap the ref once with the retained capture **only after explicit owner approval**, from a clean checkout with the intended `origin`. The publisher takes a directory, checks the whole operational contract, writes a parentless tree containing only its seven JSON files and leases the exact expected ref. The following commands are operator instructions, not part of local verification:

   ```sh
   git remote get-url origin
   git ls-remote --heads origin refs/heads/data-feed
   # First publication ONLY: the command above must succeed and return no ref.
   python -m pipeline.publish frontend/public/bundle --remote origin --expected ''
   ```

   If starting from a reviewed local `main` **without an existing remote**, the equivalent GitHub CLI bootstrap is `gh repo create OWNER/REPO --public --source=. --remote=origin` followed by `git push -u origin main`. Run these owner-only commands *before* the first-feed command above, not in the rehearsal. If `origin` already exists, inspect it rather than resetting it. Do not enable Actions, a Pages project or a schedule as a side effect of testing.

   For a later approved publication, obtain the exact prior SHA before collecting; fetch and validate that tree, pass its `risk_history.json` via `--previous`, then pass that same SHA as `--expected`. Never replace a rejected lease by blindly fetching a fresh SHA and retrying a stale candidate. The workflow implements this sequence. Only if provider use is explicitly approved should the operator configure `JPL_CONTACT` privately for the collector and set repository variable `PERIGEE_FEED_ENABLED=true`. Leave it unset otherwise. Never publish the contact, raw history or cache as feed artifacts.
3. In **Cloudflare Pages → Connect to Git**, authorize access to this repository only. Production branch **`main`**; root directory **`frontend`**; build command **`npm run build`**; output directory **`dist`** (relative to that root). Set a supported Node version and the public build variable **`VITE_LIVE_DATA_BASE_URL=https://raw.githubusercontent.com/OWNER/REPO/data-feed/`** (substitute the real public repository). Set preview branch builds to **None** and restrict production builds to `main`, so `data-feed` updates alone never rebuild Pages. No Worker, Pages Function, KV, database, API key or paid service is required by this architecture. Provider free-plan eligibility, quotas, cache propagation, Actions availability and pricing depend on the owner’s account and can change; there is no guaranteed cadence, zero-cost promise or SLA.
   `VITE_PUBLIC_ORIGIN` defaults to **`https://perigee-7t3.pages.dev`**. Remove any stale Pages environment override or set it to this verified app origin (or the actual canonical custom origin) before building. The social-image gate checks the deployed HTML as well as the PNG body; a 200 HTML fallback is a failure.
4. Check that `dist/_headers` ships with the site. Only `/assets/hashed/*` is immutable; fixed assets such as `/assets/stars.js` must remain revalidatable. Feed CORS belongs on the **data origin**: emit `Access-Control-Allow-Origin: *` or the exact app origin on every JSON response. Browser WebCrypto needs HTTPS (except loopback). A CSP that disallows `unsafe-eval` requires precompiled browser validators; no origin should be trusted to supply executable code just because it serves JSON.
   The shipped `connect-src` allows `https://raw.githubusercontent.com`; for a different approved data host, replace that origin in `frontend/public/_headers` and in the loopback rehearsal's policy mapping. Fixed catalog paths and edition manifests are explicitly revalidated. Keep credentials, `.env.local`, and raw history outside any Git add/publish operation.
5. With the owner's published **exact feed SHA** and URL, verify the public release **read-only**. Do not compare a moving branch with a vaguely similar fixture. If the branch has advanced, identify the served release and export that commit before retrying:

   ```sh
   git fetch origin refs/heads/data-feed
   test "$(git rev-parse FETCH_HEAD)" = "$EXPECTED_FEED_SHA"
   export_dir=$(mktemp -d)
   git archive "$EXPECTED_FEED_SHA" | tar -x -C "$export_dir"
   node scripts/verify_public_deploy.mjs \
     --app-url "https://perigee-7t3.pages.dev/" \
     --data-base-url "https://raw.githubusercontent.com/LNMSon/perigee/data-feed/" \
     --artifact-dir "$export_dir"
   ```

These are reproducible acceptance commands, not evidence of a hosted deployment. The source ledger, retained report and [benchmark table](SPRINT1.md#history-fit-and-evaluation) describe one dated fit: 8,821 CAD records, 7,056 training / 1,765 held out, six BIC-selected groups, silhouette 0.335 and Davies–Bouldin 19.16. For example, archived GY3’s 496.581 km is the difference between a six-hour sampled minimum and the CAD nominal, **not** a miss-distance uncertainty. Neither clustering nor a percentile measures impact probability. Unmeasured deployment latency, mobile GPU throughput and actual provider freshness must not be inferred from local verification.

The [bounded timing experiment](ai/report/timing_decision.md) retained this fit. The log-timing candidate was more stable on average, but its held-out silhouette fell sharply. The four-stop Guided tour is optional and manual: exit at any stop, or select a view or encounter to explore. The capture clock dates the NASA/JPL CAD receipt; a matching SHA-256 does not make an old capture current.
See [local release acceptance](docs/peak-acceptance.md) for paired Chromium counts, byte measurements and limits.

## Reproduce the flight-control checks

```sh
python -m pytest -q pipeline/tests frontend/scripts/test_triage_watchlist_assets.py
npm --prefix frontend ci
npm --prefix frontend run check
npm --prefix frontend run build
npm --prefix frontend test
node scripts/verify_local_deploy.mjs frontend/public/bundle
```

For optional screenshot capture, install Pillow (`python -m pip install Pillow`); oversized frames are palette-encoded without cropping or resizing.

The desktop [radar](docs/screenshots/desktop-radar.png), [triage](docs/screenshots/desktop-triage.png), [Orbit Lab](docs/screenshots/desktop-orbit-lab.png) and [mobile radar](docs/screenshots/mobile-radar.png) captures come from Chromium. Set `CAPTURE_DIR=/tmp/perigee-frames` when running `node frontend/scripts/flight-check.mjs` to reproduce them. These are viewport emulations, not tests on physical phones. The verifier checks transport and attribution to an acquisition clock, **not** that an owner has enabled a schedule or obtained new data.

Playback advances between original measured knots, not interpolated ephemerides. UTC readouts approximate TDB–TT using the annual and semiannual terms; TT–UTC is 69.184 seconds for the retained dates. Values are rounded to the nearest second; raw TDB epochs remain available. Future leap seconds require a revised conversion. Earth’s geography is a fixed illustration and the 1 LD shell is not a lunar ephemeris. The immutable local UMAP display asset pairs the original stratified reference points with projections for the two retained CAD receipts. A new feed with no matching projection still exposes its verified register and factors; it does not borrow positions from an old capture.

## Attribution

NASA/JPL SSD: [CAD](https://ssd-api.jpl.nasa.gov/doc/cad.html), [Sentry](https://ssd-api.jpl.nasa.gov/doc/sentry.html), [SBDB](https://ssd-api.jpl.nasa.gov/doc/sbdb.html), [Horizons](https://ssd-api.jpl.nasa.gov/doc/horizons.html). Source attribution is not endorsement. Raw archival receipts and their original digests are in `pipeline/fixtures/manifest.json`.

Made with [Natural Earth 1:110m coastline](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-coastline/), v5.1.2, [public domain](https://www.naturalearthdata.com/about/terms-of-use/). `frontend/public/assets/stars.js` is a regional adaptation of [David Nash / Astronexus HYG v3.8](https://github.com/astronexus/HYG-Database/tree/main/hyg/v3), retained under [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/). Filter 4.4 < RA hours < 9.5, −15 < declination < 28°, magnitude ≤7.2; 1,832 rows, RA converted to degrees, rounded coordinates, magnitudes and available proper names. No observation or telescope visibility is implied.

Original code and documentation: [MIT](LICENSE). See [credits and redistribution notices](CREDITS.md) for third-party data and asset rights.
