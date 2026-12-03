"""Fit on oldest 80% of encounters; diagnostics on latest 20%. No impact labels."""

import sys, time
from pathlib import Path
import numpy as np
from sklearn.preprocessing import RobustScaler
from sklearn.mixture import GaussianMixture
from sklearn.ensemble import IsolationForest
from sklearn.metrics import silhouette_score, davies_bouldin_score
from sklearn.decomposition import PCA
from sklearn.model_selection import StratifiedShuffleSplit
from pipeline.config import ROOT, load, save, digest
from pipeline.schemas import cad
from pipeline.score_ai import features, infer, priority
from .evaluate import evaluate

SEED = 4242
NAMES = [
    "log10_ld",
    "log10_corridor_fraction",
    "relative_km_s",
    "infinity_km_s",
    "absolute_mag",
    "log10_energy_J",
    "uncertainty_minutes",
]


def train(folder):
    rec = load(folder / "receipt.json")
    body = (folder / "cad.json").read_bytes()
    assert rec["sha256"] == digest(body) and rec["months"] == 60
    rows = sorted(cad(load(folder / "cad.json")), key=lambda r: (r["jd"], r["des"]))
    n = len(rows)
    cut = int(0.8 * n)
    X = np.array([features(r) for r in rows], float)
    med = np.nanmedian(X[:cut], axis=0)
    clean = np.where(np.isnan(X), med, X)
    scale = RobustScaler().fit(clean[:cut])
    Z = scale.transform(clean)
    tr = Z[:cut]
    te = Z[cut:]
    cand = []
    for k in (4, 5, 6):
        g = GaussianMixture(
            k, covariance_type="diag", random_state=SEED, n_init=4, max_iter=300
        ).fit(tr)
        cand.append((g.bic(tr), k, g))
    _, k, g = min(cand, key=lambda c: c[:2])
    labels = g.predict(Z)
    centers = scale.inverse_transform(g.means_)
    names = [f"{10 ** c[0]:.1f} LD / {c[2]:.1f} km/s / H {c[4]:.1f}" for c in centers]
    iso = IsolationForest(
        n_estimators=200, max_samples=256, n_jobs=1, random_state=SEED
    ).fit(tr)
    trees = []
    for est in iso.estimators_:
        t = est.tree_
        trees.append(
            [
                [
                    int(t.feature[i]),
                    float(t.threshold[i]),
                    int(t.children_left[i]),
                    int(t.children_right[i]),
                ]
                if t.children_left[i] >= 0
                else [-1, int(t.n_node_samples[i])]
                for i in range(t.node_count)
            ]
        )
    model = dict(
        schema=1,
        corpus=rec["sha256"],
        median=med.tolist(),
        center=scale.center_.tolist(),
        scale=scale.scale_.tolist(),
        mixtures=[
            [float(w), m.tolist(), v.tolist()]
            for w, m, v in zip(g.weights_, g.means_, g.covariances_)
        ],
        labels=names,
        trees=trees,
        samples=iso.max_samples_,
        calibration=sorted((-iso.score_samples(tr)).tolist()),
    )
    model_path = ROOT / "ai/artifacts/triage.json"
    save(model_path, model)
    model = load(model_path)
    start = time.perf_counter()
    actual = [infer(model, r) for r in rows[cut : cut + 64]]
    elapsed = time.perf_counter() - start
    np.testing.assert_allclose(
        [a["isolation"] for a in actual], -iso.score_samples(te[:64]), atol=1e-12
    )
    assert [a["cluster"] for a in actual] == [names[i] for i in labels[cut : cut + 64]]
    assert model_path.stat().st_size < 3_000_000
    ix = next(
        StratifiedShuffleSplit(n_splits=1, train_size=600, random_state=SEED).split(
            tr, labels[:cut]
        )
    )[0]
    anchors = tr[ix]
    st = time.perf_counter()
    try:
        from umap import UMAP
    except ImportError:
        projector = PCA(2, random_state=SEED)
        method = "PCA"
    else:
        projector = UMAP(
            n_neighbors=15,
            n_components=2,
            random_state=SEED,
            transform_seed=SEED,
            n_jobs=1,
        )
        method = "UMAP"
    xy = projector.fit_transform(anchors)
    z = projector.transform(te[:16])
    np.testing.assert_allclose(z, projector.transform(te[:16]), atol=1e-6)
    display = dict(
        method=method,
        seed=SEED,
        points=[
            {"id": rows[i]["id"], "label": names[labels[i]], "xy": v.tolist()}
            for i, v in zip(ix, xy)
        ],
        reference_scaled=anchors.tolist(),
    )
    display_path = ROOT / "ai/artifacts/display.json"
    save(display_path, display)
    proj_time = time.perf_counter() - st
    hist = cad(load(ROOT / "pipeline/fixtures/cad.json"))
    benchmarks = []
    for r in [
        next(r for r in hist if r["des"] == "2024 GY3"),
        *[r for r in hist if r["ld"] < 1][:3],
    ]:
        a = infer(model, r)
        benchmarks.append(
            dict(
                id=r["id"],
                ld=r["ld"],
                cluster=a["cluster"],
                percentile=a["percentile"],
                priority=priority(r, None, None, a["percentile"])["total"],
            )
        )
    report = dict(
        schema=1,
        status="trained",
        receipt=rec,
        features=NAMES,
        coverage={
            name: int(np.isfinite(X[:, j]).sum()) for j, name in enumerate(NAMES)
        },
        censored=sum((r["t_sigma_f"] or "").strip().startswith("<") for r in rows),
        zero_corridor=sum(r["corridor_km"] == 0 for r in rows),
        train=cut,
        evaluation=n - cut,
        first_evaluation_jd=rows[cut]["jd"],
        bic={str(k): float(b) for b, k, _ in cand},
        k=k,
        silhouette=float(silhouette_score(te, labels[cut:])),
        davies_bouldin=float(davies_bouldin_score(te, labels[cut:])),
        labels=names,
        embedding=dict(
            method=method,
            points=len(ix),
            fit_and_repeat_transform_s=proj_time,
            bytes=display_path.stat().st_size,
        ),
        scoring=dict(
            seconds_64=elapsed,
            bytes=model_path.stat().st_size,
            sha256=digest(model_path.read_bytes()),
        ),
        benchmarks=benchmarks,
        **evaluate(rows[cut:], model),
    )
    save(ROOT / "ai/report/ai_model_report.json", report)
    print(
        {
            k: report[k]
            for k in (
                "train",
                "evaluation",
                "k",
                "silhouette",
                "davies_bouldin",
                "embedding",
                "scoring",
            )
        }
    )


if __name__ == "__main__":
    train(Path(sys.argv[1]))
