import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { loadEvidence, type Evidence } from "./transport";
import { views, readRoute, routePath, type Route } from "./route";
import { Register, CadRange, Readout, Dossier } from "./Register";
import { RadarScene } from "./RadarScene";
import { Triage } from "./Triage";
import { Watchlist } from "./Watchlist";
import { OrbitLab } from "./OrbitLab";
import { Mark, Icon } from "./Icon";
import { GuidedTour, stops, type TourStep } from "./GuidedTour";
import { captureAge, flybyDistance } from "./domain/plainLanguage";
import "./style.css";
const names = {
  radar: "Radar",
  triage: "Triage",
  watchlist: "Watchlist",
  "orbit-lab": "Orbit lab",
};
function App() {
  const [edition, setEdition] = useState<Evidence>(),
    [failure, setFailure] = useState(false),
    [revision, refresh] = useState(0),
    [route, setRoute] = useState(() => readRoute(location.search)),
    [notice, setNotice] = useState("");
  const [step, setStep] = useState<TourStep | null>(null);
  const [now, setNow] = useState(Date.now);
  const launcher = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, []);
  useEffect(() => {
    const back = () => {
      setNotice("");
      setStep(null);
      setRoute(readRoute(location.search));
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useEffect(() => {
    const c = new AbortController();
    setFailure(false);
    setEdition(undefined);
    loadEvidence(c.signal)
      .then((v) => {
        if (!c.signal.aborted) setEdition(v);
      })
      .catch(() => {
        if (!c.signal.aborted) setFailure(true);
      });
    return () => c.abort();
  }, [revision]);
  const bundle = edition?.bundle,
    s = bundle?.["snapshot.json"],
    tracks = bundle?.["trajectories.json"].tracks,
    row =
      s?.encounters.find((r) => r.id === route.target) ??
      s?.encounters.find((r) => r.id === tracks?.[0]?.id) ??
      s?.encounters[0];
  const active = { ...route, target: row?.id ?? "" };
  function navigate(change: Partial<Route>) {
    const path = routePath({ ...active, ...change });
    if (`${location.pathname}${location.search}` !== path)
      history.pushState(null, "", path);
    setRoute(readRoute(location.search));
    setNotice("");
  }
  function tour(i: TourStep) {
    const stop = stops[i], item = s?.encounters.find(r => r.des === stop.des);
    navigate({ view: stop.view, target: item?.id ?? "" });
    setStep(i);
  }
  function exitTour() {
    setStep(null);
    launcher.current?.focus();
  }
  const onSelect = (target: string) => { setStep(null); navigate({ target }); },
    onScale = (scale: Route["scale"]) => navigate({ scale });
  async function copy() {
    const link = new URL(routePath(active), location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Share link copied.");
    } catch {
      setNotice(link);
    }
  }
  const track = tracks?.find((t) => t.id === row?.id),
    clock = s?.sources.find((v) => v.source === "cad")?.clock;
  return (
    <main
      data-source={edition?.source ?? (failure ? "unavailable" : "checking")}
    >
      <header className="mast">
        <div className="brand">
          <Mark />
          <span>Perigee</span>
        </div>
        <nav aria-label="Flight control views">
          {views.map((view) => (
            <button
              key={view}
              onClick={() => { setStep(null); navigate({ view }); }}
              aria-current={view === route.view ? "page" : undefined}
            >
              {names[view]}
            </button>
          ))}
        </nav>
        <div className="actions">
          <button ref={launcher} disabled={!edition} onClick={() => tour(0)} title="Four stops, about one minute">Guided tour</button>
          <button
            aria-label="Refresh"
            title="Refresh verified evidence"
            onClick={() => { setStep(null); refresh((v) => v + 1); }}
          >
            <Icon name="refresh" />
          </button>
          <button aria-label="Copy Share Link" onClick={copy}>
            <Icon name="link" />
            <span>Copy share link</span>
          </button>
        </div>
      </header>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {!edition ? (
        <div className="empty" role={failure ? "alert" : "status"}>
          <h1>{failure ? "Evidence unavailable:" : "Verifying evidence…"}</h1>
          <p>
            {failure
              ? "Neither edition passed verification. No unverified records are displayed. Use Refresh to try again."
              : "Checking manifest, byte lengths, digests and schema."}
          </p>
        </div>
      ) : (
        <>
          <div className="source-bar">
            <span className="source-pill">
              {edition.source === "archive" ? "Historical archive" : edition.source === "remote" ? "Remote capture" : "Saved capture"} · verified
            </span>
            <span>
              NASA/JPL CAD captured{" "}
              <time dateTime={clock ?? undefined}>
                {clock
                  ? new Date(clock).toISOString().slice(0,19).replace("T"," ") + " UTC"
                  : "unavailable"}
              </time>
              {" · "}{captureAge(clock, now)}
            </span>
            <span className="source-tail">SHA-256 integrity · not a live monitor</span>
          </div>
          {edition.source === "archive" && (
            <p role="alert" className="alert">
              The operational edition could not be verified. Showing the
              independently dated historical archive instead.
            </p>
          )}
          {step !== null && s && <GuidedTour step={step} rows={s.encounters} go={tour} exit={exitTour} />}
          {route.target && s && !s.encounters.some(r=>r.id === route.target) && <p role="status" className="notice">Linked encounter unavailable in this edition. Showing the default selection.</p>}
          {bundle &&
            s &&
            (route.view === "orbit-lab" ? (
              <OrbitLab bundle={bundle} scale={route.scale} onScale={onScale} />
            ) : row ? (
              route.view === "radar" ? (
                <>
                  <section className="radar-page">
                    <div className="radar-heading">
                      <div>
                        <h1>Encounter radar</h1>
                      </div>
                      <span className="coverage">
                        {s.encounters.length} encounters <i>/</i>{" "}
                        {tracks?.length} vector tracks
                      </span>
                    </div>
                    <div className="workstation">
                      <article className={`stage${track ? " tracked" : ""}`}>
                        <div className="target-readout">
                        <div className="target-heading">
                          <div>
                            <span
                              className="target-reticle"
                              aria-hidden="true"
                            />
                            <h2>{row.des}</h2>
                          </div>
                          <span className="capture-kind">{track ? "Verified Horizons samples" : "CAD distance only"}</span>
                        </div>
                        <p className="selected-range">{flybyDistance(row.ld,row.km)}</p>
                        <p className="target-clock">{row.ld.toFixed(3)} LD · {row.v_rel == null ? "Speed unavailable" : `${row.v_rel.toFixed(2)} km/s relative to Earth`}</p>
                        </div>
                        {track ? (
                          <RadarScene
                            track={track}
                            scale={route.scale}
                            digest={s.sources.find(v=>v.source==="horizons" && v.target===track.id)?.sha256 ?? null}
                            onScale={onScale}
                          />
                        ) : (
                          <CadRange row={row} />
                        )}
                        <details className="measurement-details"><summary>Technical &amp; Verification Details</summary>
                          <p>CAD nominal encounter: {row.cd} TDB. Lunar distance (LD) is a reference radius of 384,400 km, not distance to the Moon. Horizons samples are geocentric, J2000 ecliptic. SHA-256 verifies capture bytes, not freshness or prediction accuracy.</p>
                          <Readout row={row} />
                        </details>
                      </article>
                      <Register bundle={bundle} row={row} onSelect={onSelect} />
                    </div>
                  </section>
                  <Dossier row={row} sources={s.sources} />
                </>
              ) : route.view === "triage" ? (
                <Triage
                  bundle={bundle}
                  projectionVerified={edition.projectionVerified}
                  encounter={row}
                  onSelect={onSelect}
                />
              ) : (
                <Watchlist
                  bundle={bundle}
                  encounter={row}
                  onSelect={onSelect}
                />
              )
            ) : (
              <p>No encounters in this edition.</p>
            ))}
          <footer>
            <span>Perigee · Earth encounter register</span>
            <a href={`${edition.base}/manifest.json`}>Evidence manifest</a>
          </footer>
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
