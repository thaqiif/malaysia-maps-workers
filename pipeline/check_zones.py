"""Millions of points: src/areas.js with the prayer zones against the original borders, before merging, simplifying or rounding.

usage: check_zones.py <malaysia.pickle> <cache dir> [millions of points, default 5] [random seed]   (after build_zones.py)

Three comparisons, for every point:
 - with the pieces build_zones.py made (zones-truth.pickle): finds faults in merging, simplifying, rounding and the lookup,
   but not in the pieces themselves, since a mistake in splits.json or in cutting the districts is in both;
 - with the map's own district borders and table.json, without build_zones.py: a district without splits must get its
   zone, and one with splits only zones that are listed for it;
 - at sea, with the nearest land: its zone must be among the choices.

None of them proves that a line is where the authorities put it; for that see areas/prayer-zones/splits.json.
"""
import json, os, pickle, subprocess, sys
from collections import Counter

import numpy as np
import shapely

HERE = os.path.dirname(os.path.abspath(__file__))
M = 1 / 111320


def raw_districts(data):
    """[geometry, codes it can have, whether splits.json cuts it], straight from the map and the two tables."""
    table, splits = (json.load(open(f"{HERE}/../areas/prayer-zones/{n}.json")) for n in ("table", "splits"))
    states = {name: geom for level, name, _, geom in data["admin"] if level == 4}
    rows = [(states[s], set(codes), False) for s, codes in table["states"].items()]
    for level, name, _, geom in data["admin"]:
        if level == 6:
            state = next(s for s, g in states.items() if g.contains(geom.representative_point()))
            cuts = splits["splits"].get(f"{state}/{name}", [])
            rows.append((geom, set(table["districts"][state][name]).union(*(c["codes"] for c in cuts)), bool(cuts)))
    return rows


def main(src, cache, millions=5.0, seed=20270101):
    data = pickle.load(open(src, "rb"))
    known = pickle.load(open(f"{cache}/zones-truth.pickle", "rb"))
    parts, doubts = known["parts"], known["doubts"]
    rng = np.random.default_rng(int(seed))
    n = int(float(millions) * 1e6)
    malaysia = known["malaysia"]
    lon0, lat0, lon1, lat1 = malaysia.bounds
    sets = {}
    sets["settlements"] = shapely.get_coordinates([p[3] for p in data["places"]])
    sets["roads"] = shapely.get_coordinates(shapely.line_interpolate_point([r[4] for r in data["roads"]], .5, normalized=True))
    sets["places and addresses"] = np.vstack([
        shapely.get_coordinates(shapely.point_on_surface([p[5] for p in data["pois"]])),
        shapely.get_coordinates([a[4] for a in data["addrs"]])])
    sets["random"] = np.c_[rng.uniform(lon0 - .3, lon1 + .3, n // 4), rng.uniform(lat0 - .3, lat1 + .3, n // 4)]

    def along(geoms, count, spread_m):
        """Points beside the outlines, evenly by length but with every outline getting some."""
        lines = np.array([shapely.multilinestrings([r for p in shapely.get_parts(g) for r in (p.exterior, *p.interiors)])
                          for g in geoms], dtype=object)
        length = shapely.length(lines)
        each = np.maximum(200, (length / length.sum() * count).astype(int))
        at = shapely.get_coordinates(shapely.line_interpolate_point(np.repeat(lines, each), rng.random(each.sum()), normalized=True))
        return at + rng.normal(0, 1, at.shape) * rng.choice(spread_m, len(at))[:, None] * M

    solid = [shapely.multipolygons([p for p in shapely.get_parts(g) if p.geom_type == "Polygon"])
             for g in [p[3] for p in parts] + [d[0] for d in doubts]]
    sets["borders"] = along(solid, n // 2, [3, 30, 200, 600])
    small = [p for g in solid for p in shapely.get_parts(g) if p.area < 20 * (1000 * M) ** 2]
    sets["small islands and pieces"] = along(small, n // 10, [3, 30, 200])
    beyond = along([shapely.multipolygons([p for p in shapely.get_parts(malaysia) if p.geom_type == "Polygon"])], n // 5, [500, 3000, 10000])
    sets["neighbours"] = beyond[~shapely.contains_xy(malaysia, beyond)]

    trees = [shapely.STRtree([r[k] for r in rows]) for rows, k in ((parts, 3), (doubts, 0))]
    raw = raw_districts(data)
    raw_tree = shapely.STRtree([r[0] for r in raw])
    ashore = [(g, p[0]) for p in parts if p[0] for g in shapely.get_parts(p[3])]
    shore = shapely.STRtree([g for g, _ in ashore])
    land = shapely.union_all([p[3] for p in parts if p[0]])
    ends = [shapely.get_coordinates(line) for g in (land, malaysia) for line in shapely.get_parts(shapely.boundary(g))]
    rim = shapely.STRtree(np.concatenate([shapely.linestrings(np.stack([c[:-1], c[1:]], 1)) for c in ends if len(c) > 1]))
    codes = sorted({c for p in parts for c in p[0]})
    bit = {c: i for i, c in enumerate(codes)}
    bad = 0
    for name, xy in sets.items():
        xy = np.round(xy, 6)
        points = shapely.points(xy)
        # A point exactly on a line belongs to either side, so each point has a list of acceptable answers.
        want = [None] * len(xy)
        for i, k in trees[0].query(points, predicate="intersects").T.tolist():
            want[i] = (want[i] or []) + [set(parts[k][0])]
        for i, k in trees[1].query(points, predicate="intersects").T.tolist():
            if want[i]:
                want[i] = [w | set(doubts[k][1]) if w else w for w in want[i]]
        xy[:, ::-1].astype("<f8").tofile(f"{cache}/check.in")
        subprocess.run(["node", f"{HERE}/check_zones.mjs", f"{cache}/check.in", f"{cache}/check.out", ",".join(codes)], check=True)
        got = np.fromfile(f"{cache}/check.out", dtype=[("reason", "<u4"), ("lo", "<u4"), ("mid", "<u4"), ("hi", "<u4")])
        assert len(got) == len(xy)
        masks = got["lo"].astype(object) | got["mid"].astype(object) << 32 | got["hi"].astype(object) << 64
        tally, wrong, edge = Counter(), [], []
        for i, options in enumerate(want):
            reason = ("outside", "inside", "border", "overlap", "nearby")[got["reason"][i]]
            tally[reason] += 1
            verdicts = set()
            for w in options or [None]:
                expected = sum(1 << bit[c] for c in w) if w else 0
                if expected and reason == "inside" and masks[i] != expected:
                    verdicts.add("wrong")  # certain, and not what the borders say
                elif expected and reason != "outside" and masks[i] & expected != expected:
                    verdicts.add("wrong")  # asks, without offering the right zone
                elif (reason == "outside" and expected) or (w is None and reason != "outside") \
                        or (not expected and reason in ("inside", "border", "overlap")) \
                        or (expected and reason == "nearby"):
                    verdicts.add("edge")
                else:
                    verdicts.add("ok")
            if "ok" not in verdicts:
                (edge if "edge" in verdicts else wrong).append(i)
        mask_of = lambda cs: sum(1 << bit[c] for c in cs)
        against_raw = 0
        for i, k in raw_tree.query(points, predicate="within").T.tolist():
            _, allowed, cut = raw[k]
            reason = got["reason"][i]
            if reason in (1, 2, 3):  # inside, border, overlap
                against_raw += 1
                if (reason == 1 and masks[i] & ~mask_of(allowed)) or (not cut and not masks[i] & mask_of(allowed)):
                    wrong.append(i)
        at_sea = np.flatnonzero(got["reason"] == 4)
        if len(at_sea):
            (i, k), d = shore.query_nearest(points[at_sea], return_distance=True, all_matches=False)
            for i, k, d in zip(at_sea[i].tolist(), k.tolist(), (d / M).tolist()):
                if d < 4900 and not masks[i] & mask_of(ashore[k][1]):
                    wrong.append(i)
        # At sea and "outside" means too far from land. Nearer, it can only be a point on the country's edge.
        far_out = np.array([i for i in np.flatnonzero(got["reason"] == 0) if want[i] == [set()]], dtype=int)
        if len(far_out):
            (i, _), d = shore.query_nearest(points[far_out], return_distance=True, all_matches=False)
            edge += far_out[i[d / M < 4900]].tolist()
        # Land or sea, Malaysia or not: only right at the edge may the simplified line decide differently.
        far = 0.0
        if edge:
            far = (rim.query_nearest(points[edge], return_distance=True, all_matches=False)[1] / M)
            worst, far = edge[int(far.argmax())], far.max()
        bad += len(wrong) + (far > 60)
        print(f"{name}: {len(xy):,} points, {len(wrong)} wrong ({against_raw:,} also checked against the map's own districts, "
              f"{len(at_sea):,} against the nearest land); {dict(tally)}; {len(edge)} on the waterline or the country's "
              f"edge went the other way, at most {far:.0f} m from it", flush=True)
        if far > 60:
            wrong.append(worst)
        for i in wrong[:5] + wrong[5:][-1:]:
            print("   ", xy[i][::-1].tolist(), "wanted", want[i], [c for c in codes if masks[i] >> bit[c] & 1])
    os.remove(f"{cache}/check.in"), os.remove(f"{cache}/check.out")
    sys.exit(int(bad > 0))


if __name__ == "__main__":
    main(*sys.argv[1:5])
