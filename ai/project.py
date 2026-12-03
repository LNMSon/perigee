"""Reconstruct the small display map without loading a pickled estimator."""

import argparse
from pathlib import Path
import numpy as np
from pipeline.config import ROOT, load
from pipeline.score_ai import features


def transform(rows):
    m = load(ROOT / "ai/artifacts/triage.json")
    a = load(ROOT / "ai/artifacts/display.json")
    x = np.array([features(r) for r in rows], float)
    x = (np.where(np.isnan(x), m["median"], x) - m["center"]) / m["scale"]
    if a["method"] == "UMAP":
        from umap import UMAP

        projector = UMAP(
            n_neighbors=15,
            n_components=2,
            random_state=a["seed"],
            transform_seed=a["seed"],
            n_jobs=1,
        )
    else:
        from sklearn.decomposition import PCA

        projector = PCA(2, random_state=a["seed"])
    xy = projector.fit_transform(np.array(a["reference_scaled"]))
    np.testing.assert_allclose(xy, [r["xy"] for r in a["points"]], atol=1e-5)
    return projector.transform(x)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("snapshot", type=Path)
    a = p.parse_args()
    print(transform(load(a.snapshot)["encounters"]).tolist())
