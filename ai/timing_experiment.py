"""Offline paired experiment. Emits diagnostics on stdout; never writes model assets."""

import itertools
import json
import platform
import statistics

import numpy as np
import scipy
import sklearn
from sklearn.ensemble import IsolationForest
from sklearn.impute import SimpleImputer
from sklearn.metrics import adjusted_rand_score, davies_bouldin_score, silhouette_score
from sklearn.mixture import GaussianMixture
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import RobustScaler

from pipeline.config import ROOT, digest, encoded, load
from pipeline.schemas import cad
from pipeline.score_ai import features, priority

SEEDS = (4242, 43, 31415)
ARMS = ('baseline', 'candidate')
SHA = '7407f247ea342aa7f064ec5bc392a45ce616bb7446391ef2d021b89d1afe5610'


def prepare(x, tr, te):
    preprocessing = make_pipeline(SimpleImputer(strategy='median'), RobustScaler())
    return preprocessing.fit_transform(x[tr]), preprocessing.transform(x[te])


def mixture(train, test, seed):
    fits = [GaussianMixture(k, covariance_type='diag', random_state=seed, n_init=4,
                            max_iter=300).fit(train) for k in (4, 5, 6)]
    bic = [fit.bic(train) for fit in fits]
    fit = fits[np.argmin(bic)]
    return fit.predict(test), dict(k=fit.n_components, bic=dict(zip(('4','5','6'), bic)),
                                   converged=fit.converged_)


def metrics(z, labels):
    return dict(silhouette=silhouette_score(z, labels), db=davies_bouldin_score(z, labels))


def audit(raw, candidate, censored):
    path = ROOT / 'ai/artifacts/triage.json'
    model = load(path)
    assert model['corpus'] == SHA
    cut = len(raw) * 4 // 5
    xt = raw[cut:]
    z = (np.where(np.isnan(xt), model['median'], xt) - model['center']) / model['scale']
    ll = [np.log(w) - 0.5 * np.sum(np.log(2*np.pi*np.array(v)) + (z - mu)**2/v, axis=1)
          for w, mu, v in model['mixtures']]
    labels = np.argmax(ll, axis=0)
    centers = np.array([z[labels == j].mean(0) for j in range(len(ll))])
    scatter = np.array([np.linalg.norm(z[labels == j] - c, axis=1).mean()
                        for j, c in enumerate(centers)])
    dist = np.linalg.norm(centers[:, None] - centers, axis=2)
    np.fill_diagonal(dist, np.inf)
    ratios = (scatter[:, None] + scatter) / dist
    original = metrics(z, labels)
    assert abs(original['db'] - 19.15937291173899) < 1e-8
    ztr, zte = prepare(candidate, slice(None, cut), slice(cut, None))
    new, fit = mixture(ztr, zte, SEEDS[0])
    components = []
    for j in (1, 5):
        ix = labels == j
        peer = int(np.argmax(ratios[j]))
        components.append(dict(component=j, count=int(ix.sum()), censored=int(censored[cut:][ix].sum()),
                               timing_minutes_min_median_max=np.quantile(xt[ix, -1], [0,.5,1]).tolist(),
                               scaled_timing_centroid=centers[j, -1], scatter=scatter[j], worst_peer=peer,
                               worst_ratio=ratios[j,peer], peer_distance=dist[j,peer],
                               candidate_membership=np.bincount(new[ix], minlength=fit['k']).tolist(),
                               candidate_scaled_timing_centroid=zte[ix, -2].mean(),
                               candidate_scatter_same_rows=np.linalg.norm(zte[ix]-zte[ix].mean(0), axis=1).mean()))
    return dict(model_sha256=digest(path.read_bytes()), train=cut, test=len(z), **original,
                timing_scale=model['scale'][-1], memberships=np.bincount(labels).tolist(),
                candidate_diagnostic=dict(**fit, **metrics(zte, new)), components=components)


def rank(scores, ids):
    return set(np.lexsort((ids, -np.asarray(scores)))[:20])


def review(train, test, base_scores, ids, seed):
    forest = IsolationForest(n_estimators=200, max_samples=256, n_jobs=1, random_state=seed).fit(train)
    ref = np.sort(-forest.score_samples(train))
    percentiles = 100 * np.searchsorted(ref, -forest.score_samples(test), side='right') / len(ref)
    scores = base_scores + np.rint(percentiles/10).astype(int)
    return rank(scores, ids), set(np.flatnonzero(scores >= 50))


def fold(rows, x, jd, des, flags, start, stop):
    tr = np.flatnonzero(jd < jd[start] - 7)
    window = np.arange(start, stop)
    te = window[~np.isin(des[window], np.unique(des[:start]))]
    assert jd[tr].max() < jd[te].min() - 7 and not np.intersect1d(des[tr], des[te]).size
    ids = np.array([rows[i]['id'] for i in te])
    base = np.asarray([priority(rows[i], None, None, None)['total'] for i in te])
    nearest = rank([-rows[i]['ld'] for i in te], ids)
    none = rank(base, ids)

    def describe(ix):
        return dict(rows=len(ix), objects=len(np.unique(des[ix])), censored=int(flags[ix].sum()),
                    first_jd=jd[ix[0]], last_jd=jd[ix[-1]],
                    ordered_ids_sha256=digest(encoded([rows[i]['id'] for i in ix])))

    out = dict(train=describe(tr), embargoed_train_rows=start-len(tr), held_window=describe(window),
               retained=describe(te), excluded_seen_rows=len(window)-len(te), arms={}, paired=[])
    predictions, reviews = {}, {}
    for arm in ARMS:
        train, test = prepare(x[arm], tr, te)
        runs, aris = [], []
        for seed in SEEDS:
            labels, fit = mixture(train, test, seed)
            predictions[arm, seed] = labels
            top, high = reviews[arm, seed] = review(train, test, base, ids, seed)
            runs.append(dict(seed=seed, **fit, **metrics(test, labels), counts=np.bincount(labels, minlength=fit['k']).tolist(),
                             top20_nearest_overlap=len(top & nearest), top20_no_model_overlap=len(top & none)))
        for a, b in itertools.combinations(SEEDS, 2):
            aris.append(dict(seeds=[a,b], ari=adjusted_rand_score(predictions[arm,a], predictions[arm,b])))
        medians = {key: statistics.median(r[key] for r in runs) for key in ('db','silhouette')}
        medians['ari'] = statistics.median(v['ari'] for v in aris)
        out['arms'][arm] = dict(runs=runs, pairwise_ari=aris, medians=medians)
    for seed in SEEDS:
        (t0,h0), (t1,h1) = (reviews[arm,seed] for arm in ARMS)
        out['paired'].append(dict(seed=seed, ari=adjusted_rand_score(*(predictions[a,seed] for a in ARMS)),
                                  top20_shared=len(t0 & t1), tier12_baseline=len(h0), tier12_candidate=len(h1),
                                  tier12_shared=len(h0 & h1), tier12_retention=len(h0 & h1)/len(h0) if h0 else None))
    return out


def main():
    folder = ROOT / 'ai/data_raw/2021-12-01_2026-12-01'
    body = (folder / 'cad.json').read_bytes()
    receipt = load(folder / 'receipt.json')
    assert digest(body) == receipt['sha256'] == SHA and len(body) == receipt['bytes']
    rows = sorted(cad(json.loads(body)), key=lambda r: (r['jd'], r['des']))
    n = len(rows)
    assert n == receipt['count'] == 8821
    raw = np.array([features(r) for r in rows], dtype=float)
    flags = np.array([(r['t_sigma_f'] or '').strip().startswith('<') for r in rows])
    candidate = np.column_stack((raw[:, :-1], np.log1p(raw[:, -1]), flags))
    original = audit(raw, candidate, flags)
    x = dict(baseline=raw, candidate=candidate)
    jd = np.array([r['jd'] for r in rows]); des = np.array([r['des'] for r in rows])
    folds = [fold(rows, x, jd, des, flags, n*i//5, n*(i+1)//5) for i in (2,3,4)]
    means = {a: {m: statistics.mean(f['arms'][a]['medians'][m] for f in folds)
                 for m in ('db','silhouette','ari')} for a in ARMS}
    b, c = (means[a] for a in ARMS)
    gates = dict(db=c['db'] <= 0.8*b['db'], silhouette=c['silhouette'] >= b['silhouette']-0.02,
                 stability=c['ari'] >= b['ari']-0.02,
                 majority_db=sum(f['arms']['candidate']['medians']['db'] < f['arms']['baseline']['medians']['db'] for f in folds) >= 2,
                 selected_converged=all(r['converged'] for f in folds for a in ARMS for r in f['arms'][a]['runs']))
    print(json.dumps(dict(protocol_sha256=digest((ROOT/'ai/report/timing_protocol.md').read_bytes()),
                          corpus_sha256=SHA, corpus_rows=n, corpus_censored=int(flags.sum()),
                          versions=dict(python=platform.python_version(), numpy=np.__version__, scipy=scipy.__version__, sklearn=sklearn.__version__),
                          original=original, folds=folds, mean_fold_medians=means, gates=gates,
                          decision='recommend integration' if all(gates.values()) else 'retain baseline'),
                     allow_nan=False, indent=2))


if __name__ == '__main__':
    main()
