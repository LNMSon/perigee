import numpy as np
from scipy.stats import spearmanr
from pipeline.score_ai import priority, infer


def evaluate(rows, model):
    by_p = {}
    tiers = {}
    raw = []
    for p in (0.14, 0.05, 0.25):
        out = []
        tier = []
        for r in rows:
            a = infer(model, r, p)
            v = priority(r, None, None, a["percentile"], p)
            out.append(v["total"])
            tier.append(v["tier"])
            if p == 0.14:
                raw.append(a["isolation"])
        by_p[p] = out
        tiers[p] = np.array(tier)
    top = tiers[0.14] <= 2
    idx = int(np.argmax(raw))
    return dict(
        sensitivity=[
            dict(
                p=p,
                spearman=float(spearmanr(by_p[0.14], by_p[p]).statistic),
                tier12_retention=float(np.mean(tiers[p][top] <= 2))
                if top.any()
                else None,
                reference_tier12=int(top.sum()),
            )
            for p in (0.05, 0.14, 0.25)
        ],
        top_anomaly=dict(id=rows[idx]["id"], raw=raw[idx]),
        proximity_baseline_rank_correlation=float(
            spearmanr([-r["ld"] for r in rows], by_p[0.14]).statistic
        ),
    )
