"""Brute-force answers from the full dataset, to check the cells and the Worker's geometry against.

usage: make_truth.py <malaysia.pickle> <truth.json>
"""
import json, math, pickle, sys

import numpy as np
import shapely

RNG = np.random.default_rng(20261215)
KX, KY = 111320, 110574


def main(src, dst):
    with open(src, "rb") as f:
        d = pickle.load(f)
    my = d["malaysia"]
    shapely.prepare(my)
    r = RNG
    pts = []
    # Uniform over the bounding box: jungle, sea and foreign soil.
    w, s, e, n = my.bounds
    pts += [(r.uniform(w, e), r.uniform(s, n)) for _ in range(700)]
    # Where people are: scattered around real addresses.
    for i in r.choice(len(d["addrs"]), 900, replace=False):
        g = d["addrs"][i][-1]
        pts.append((g.x + r.normal(0, .002), g.y + r.normal(0, .002)))
    # Along cell edges at every zoom, a few centimetres to either side.
    for i in r.choice(len(d["addrs"]), 600, replace=False):
        g, z = d["addrs"][i][-1], int(r.integers(12, 17))
        size = 360 / 2 ** z
        pts.append((round((g.x + 180) / size) * size - 180 + r.choice([-1e-7, 0, 1e-7]), g.y))
    # Hugging borders, national and state, about 20 m off.
    lines = [a[-1].boundary for a in d["admin"] if a[0] == 4] + [my.boundary]
    for i in range(400):
        p = lines[i % len(lines)].interpolate(r.uniform(), normalized=True)
        pts.append((p.x + r.choice([-2e-4, 2e-4]), p.y + r.choice([-2e-4, 2e-4])))

    layers = {k: [x for x in d[src] if keep(x)] for k, src, keep in (
        ("road", "roads", lambda x: True), ("place", "places", lambda x: True),
        ("town", "places", lambda x: x[1] in ("city", "town")), ("address", "addrs", lambda x: x[0]),
        ("postcode", "addrs", lambda x: x[2] and x[2].isdigit() and len(x[2]) == 5), ("poi", "pois", lambda x: True))}
    trees = {k: shapely.STRtree([x[-1] for x in v]) for k, v in layers.items()}

    def metres(g, lon, lat):
        kx = KX * math.cos(math.radians(lat))
        local = shapely.transform(g, lambda c: (c - (lon, lat)) * (kx, KY))
        return shapely.distance(local, shapely.Point(0, 0))

    out = []
    for lon, lat in pts:
        lon, lat = float(lon), float(lat)
        p = shapely.Point(lon, lat)
        row = {"lat": lat, "lon": lon, "border_m": round(metres(my.boundary, lon, lat), 1),
               "malaysia": bool(my.intersects(p))}
        if row["malaysia"]:
            row["admin"] = sorted(a[2] for a in d["admin"] if a[-1].intersects(p))
            row["admin_edge"] = sorted(a[2] for a in d["admin"] if a[-1].boundary.distance(p) < 3e-5)
            for k in ("road", "place", "town", "address", "postcode"):
                i, dist = trees[k].query_nearest(p, return_distance=True, all_matches=False)
                # Degrees are not quite metres, so re-rank everything almost as close.
                near = trees[k].query(p.buffer(dist[0] * 1.02 + 1e-9))
                row[k] = round(min(metres(layers[k][j][-1], lon, lat) for j in {*near.tolist(), int(i[0])}), 1)
            near = [(metres(layers["poi"][j][-1], lon, lat), layers["poi"][j][3])
                    for j in trees["poi"].query(p.buffer(320 / 109500))]
            row["poi"] = sorted([round(m, 1), i] for m, i in near if m <= 320)
        out.append(row)
    # /nearby: the closest matches of one type, over everything of that type.
    by_type = {}
    for t in d["things"]:
        for k in t[1]:
            by_type.setdefault(k, []).append(t)
    common = ["amenity/restaurant", "amenity/fuel", "amenity/atm", "worship/mosque", "shop/convenience",
              "highway/bus_stop", "railway/station", "tourism/hotel", "amenity/hospital"]
    names = common * 6 + [str(k) for k in r.choice(sorted(by_type), 60, replace=False)]
    near = []
    for i in range(900):
        lon, lat = (float(v) for v in pts[int(r.integers(0, len(pts)))])
        kind, radius = names[i % len(names)], int(r.choice([300, 2000, 10000, 50000]))
        c = np.array([(t[-1].x, t[-1].y) for t in by_type[kind]])
        m = np.hypot((c[:, 0] - lon) * KX * math.cos(math.radians(lat)), (c[:, 1] - lat) * KY)
        near.append({"lat": lat, "lon": lon, "type": kind, "radius": radius,
                     "distances": [round(float(v), 1) for v in np.sort(m[m <= radius + 5])[:20]]})
    with open(dst, "w") as f:
        json.dump({"points": out, "nearby": near}, f)
    print(len(out), "points,", sum(r["malaysia"] for r in out), "in Malaysia")


if __name__ == "__main__":
    main(*sys.argv[1:3])
