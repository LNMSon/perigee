import csv, math, re
from .jpl_clients import Client


def params(row):
    jd = row["jd"]
    q = {
        "COMMAND": "DES=" + row["des"] + ";",
        "OBJ_DATA": "NO",
        "MAKE_EPHEM": "YES",
        "EPHEM_TYPE": "VECTORS",
        "CENTER": "500@399",
        "REF_PLANE": "ECLIPTIC",
        "OUT_UNITS": "KM-S",
        "VEC_TABLE": "2",
        "CSV_FORMAT": "YES",
        "START_TIME": f"JD{jd - 1:.9f}",
        "STOP_TIME": f"JD{jd + 1:.9f}",
        "STEP_SIZE": "1 h",
        "TIME_TYPE": "TDB",
    }
    return {"format": "json", **{k: "'" + v + "'" for k, v in q.items()}}


def parse(x, row, start, hours, count, velocity):
    Client.validate("horizons", x)
    t = x["result"]
    head, body = t.split("$$SOE")
    data, _ = body.split("$$EOE")
    target = re.search(r"^Target body name:\s*([^{}\n]+)", head, re.M)
    if (
        not target
        or not re.search(
            r"(?<![A-Za-z0-9])" + re.escape(row["des"]) + r"(?![A-Za-z0-9])", target[1]
        )
        or not all(
            re.search(p, head, re.M)
            for p in [
                r"^Center body name:\s*Earth \(399\)",
                r"^Center-site name:\s*BODY CENTER",
                r"^Reference frame\s*:\s*Ecliptic of J2000.0",
                r"^Output units\s*:\s*KM-S",
                r"^Output type\s*:\s*GEOMETRIC cartesian states",
                r"Calendar Date \(TDB\)",
            ]
        )
    ):
        raise ValueError("target, time scale or frame mismatch")
    samples = []
    for a in csv.reader(data.strip().splitlines(), skipinitialspace=True):
        if a[-1].strip() == "":
            a.pop()
        if len(a) != (8 if velocity else 5):
            raise ValueError("wrong vector table")
        jd = float(a[0])
        vals = list(map(float, a[2:]))
        idx = len(samples)
        if (
            not all(math.isfinite(n) for n in [jd, *vals])
            or abs(jd - start - idx * hours / 24) > 1e-7
        ):
            raise ValueError("invalid vector epoch/cadence")
        samples.append(
            dict(
                jd=jd,
                tdb=a[1].strip(),
                xyz_km=vals[:3],
                velocity_km_s=vals[3:] if velocity else None,
            )
        )
    if len(samples) != count:
        raise ValueError("incomplete vector window")
    sub = samples[::6] if velocity else samples
    closest = min(sub, key=lambda s: math.hypot(*s["xyz_km"]))
    return dict(
        id=row["id"],
        des=row["des"],
        frame="J2000 ecliptic, Earth body center",
        hours=hours,
        samples=samples,
        six_hour_jds=[s["jd"] for s in sub],
        closest_six_hour_jd=closest["jd"],
        sample_minus_cad_km=math.hypot(*closest["xyz_km"]) - row["km"],
    )


def historical(x, row):
    return parse(x, row, 2460401.5, 6, 9, False)


def trajectory(x, row):
    return parse(x, row, row["jd"] - 1, 1, 49, True)
