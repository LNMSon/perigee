import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { loadEvidence, type Evidence } from "./transport";
import { views, readRoute, routePath, type Route } from "./route";
import { Register, CadRange, Readout, Dossier } from "./Register";
import { RadarScene } from "./RadarScene";
import { Triage } from "./Triage";
import { Watchlist } from "./Watchlist";
import { OrbitLab } from "./OrbitLab";
import { Mark, Icon } from "./Icon";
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
  useEffect(() => {
    const back = () => {
      setNotice("");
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
  const onSelect = (target: string) => navigate({ target }),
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
          {views.map((view, i) => (
            <button
              key={view}
              onClick={() => navigate({ view })}
              aria-current={view === route.view ? "page" : undefined}
            >
              <small>0{i + 1}</small> {names[view]}
            </button>
          ))}
        </nav>
        <div className="actions">
          <button
            aria-label="Refresh"
            title="Refresh verified evidence"
            onClick={() => refresh((v) => v + 1)}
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
              {edition.source === "capture"
                ? "Saved capture"
                : edition.source === "remote"
                  ? "Verified feed"
                  : "Historical archive"}
            </span>
            <span>
              CAD retrieved{" "}
              <time dateTime={clock ?? undefined}>
                {clock
                  ? clock.slice(0, 19).replace("T", " ") + " UTC"
                  : "unavailable"}
              </time>
            </span>
            <span className="source-tail">SHA-256 verified</span>
          </div>
          {edition.source === "archive" && (
            <p role="alert" className="alert">
              The operational edition could not be verified. Showing the
              independently dated historical archive instead.
            </p>
          )}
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
                        <p>Earth-centered trajectories & close approaches</p>
                      </div>
                      <span className="coverage">
                        {s.encounters.length} encounters <i>/</i>{" "}
                        {tracks?.length} vector tracks
                      </span>
                    </div>
                    <div className="workstation">
                      <article className="stage">
                        <div className="target-heading">
                          <div>
                            <span
                              className="target-reticle"
                              aria-hidden="true"
                            />
                            <h2>{row.des}</h2>
                          </div>
                          <span className={"tier tier-" + row.priority.tier}>
                            Tier {row.priority.tier}
                          </span>
                        </div>
                        <div className="target-clock">
                          Nominal encounter · {row.cd} TDB
                        </div>
                        {track ? (
                          <RadarScene
                            key={track.id}
                            track={track}
                            scale={route.scale}
                            onScale={onScale}
                          />
                        ) : (
                          <CadRange row={row} />
                        )}
                        <Readout row={row} />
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
