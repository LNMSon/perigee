import math
from .config import AU, LD
from .jpl_clients import Client


def num(x):
    if x is None or x == "":
        return None
    y = float(x)
    if not math.isfinite(y):
        raise ValueError("nonfinite number")
    return y


def identity(x):
    if not isinstance(x, str) or not x.strip():
        raise ValueError("missing designation")
    return " ".join(x.split())


def diam(h, p):
    return None if h is None else 1329 * 10 ** (-h / 5) / math.sqrt(p)


def complete(x):
    data = x.get("data", [])
    n = int(x["count"])
    if not isinstance(data, list) or n != len(data) or int(x.get("total", n)) != n:
        raise ValueError("partial source response")
    return data


def cad(x):
    Client.validate("cad", x)
    out = []
    ids = set()
    for raw in complete(x):
        r = dict(zip(x["fields"], raw, strict=True))
        des = identity(r["des"])
        jd = float(r["jd"])
        k = (des, jd)
        if k in ids:
            raise ValueError("duplicate encounter")
        ids.add(k)
        d, lo, hi = map(float, (r["dist"], r["dist_min"], r["dist_max"]))
        h = num(r["h"])
        if not (math.isfinite(jd) and 0 <= lo <= d <= hi and math.isfinite(hi)):
            raise ValueError("invalid encounter bounds")
        out.append(
            dict(
                des=des,
                fullname=r.get("fullname"),
                orbit_id=r["orbit_id"],
                jd=jd,
                cd=r["cd"],
                id=f"{des}@{jd}",
                au=d,
                km=d * AU,
                ld=d * AU / LD,
                min_au=lo,
                max_au=hi,
                min_km=lo * AU,
                max_km=hi * AU,
                min_ld=lo * AU / LD,
                max_ld=hi * AU / LD,
                corridor_km=(hi - lo) * AU,
                v_rel=num(r["v_rel"]),
                v_inf=num(r["v_inf"]),
                t_sigma_f=r["t_sigma_f"],
                h=h,
                diameter_km=num(r["diameter"]),
                diameter_sigma_km=num(r["diameter_sigma"]),
                h_diameters_km=[diam(h, p) for p in (0.25, 0.14, 0.05)],
            )
        )
    return sorted(out, key=lambda r: (r["ld"], r["des"], r["jd"]))


def sentry(x):
    Client.validate("sentry", x)
    out = []
    seen = set()
    for r in complete(x):
        des = identity(r["des"])
        if des in seen:
            raise ValueError("duplicate Sentry identity")
        seen.add(des)
        out.append(
            dict(
                des=des,
                fullname=r.get("fullname"),
                years=r.get("range"),
                last_obs=r.get("last_obs"),
                **{
                    k: num(r.get(k))
                    for k in ("ps_cum", "ts_max", "ip", "h", "diameter", "n_imp")
                },
            )
        )
    return sorted(
        out,
        key=lambda r: (
            *[(r[k] is None, -(r[k] or 0)) for k in ("ps_cum", "ts_max", "ip")],
            r["des"],
        ),
    )


def sbdb(x, des):
    Client.validate("sbdb", x)
    obj = x["object"]
    o = x["orbit"]
    p = {r["name"]: r.get("value") for r in x.get("phys_par", [])}
    els = {
        r["name"]: num(r["value"])
        for r in o["elements"]
        if r["name"] in ("e", "a", "q", "i")
    }
    if identity(obj["des"]) != des:
        raise ValueError("SBDB target mismatch")
    c = num(o.get("condition_code"))
    m = num(o.get("moid"))
    if c is not None and (not c.is_integer() or not 0 <= c <= 9):
        raise ValueError("invalid condition")
    return dict(
        des=des,
        orbit_class=obj["orbit_class"]["name"],
        **{k: els.get(k) for k in ("e", "a", "q", "i")},
        moid_au=m,
        moid_ld=None if m is None else m * AU / LD,
        condition=c,
        arc_days=num(o.get("data_arc")),
        n_obs=num(o.get("n_obs_used")),
        first_obs=o.get("first_obs"),
        last_obs=o.get("last_obs"),
        solution_time=o.get("soln_date"),
        pha=obj.get("pha"),
        albedo=num(p.get("albedo")),
        rotation_h=num(p.get("rot_per")),
        spectral=p.get("spec_T") or p.get("spec_B"),
        diameter_km=num(p.get("diameter")),
    )
