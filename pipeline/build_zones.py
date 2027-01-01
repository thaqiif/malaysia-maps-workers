"""Prayer-time zones: divide the districts by zone, merge them into one small file, and write the test answers.

usage: build_zones.py <malaysia.pickle> <zones dir> <cache dir> <test/zones-truth.json>

zones/table.json has each district's zone and zones/splits.json the lines inside districts that have more than one.
Where OpenStreetMap and the Department of Statistics (DOSM) put the same ground in different zones, both are kept.

zones.json: areas = [[codes, states, rings], ...]. One code = that zone; several = nobody has settled it, the caller
asks; no code = the sea off that state's districts (no state: off the coast). Rings are [x, y, dx, dy, ...] in 1e-5 degrees, even-odd.
"""
import hashlib, io, json, math, os, pickle, random, sys, urllib.request
from collections import defaultdict

import numpy as np
import shapely
from shapely.geometry import shape

SCALE = 1e5
SIMPLIFY = 0.00025  # degrees; coverage_simplify keeps shared borders matching, so no gaps open between zones
GRID = 1e-7
KM = 1 / 111.32
SLIVER_KM = 0.4  # half the width under which a leftover is a sliver
DISPUTED_KM = 0.3  # closer to the line than this, zone.js already offers both zones

DOSM = "https://raw.githubusercontent.com/dosm-malaysia/data-open/21a78e98efd4cd9b022a27a1bf67d167076b7591/datasets/geodata/"
DISTRICTS = ("administrative_2_district.geojson", "3edb1022b2de371bba6b7afb9802b6fc6d747c86dbcc40abf2374a9134f3c561")
DUNS = ("electoral_1_dun.geojson", "692bdccedcc31f1abe84c0f47c8bb53434034fd20edf9a74aac87a9dc4631c38")
TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12"
# DOSM's name -> OpenStreetMap's, where they differ
ALIASES = {"Ulu Selangor": "Hulu Selangor", "Ulu Langat": "Hulu Langat", "Larut Dan Matang": "Larut, Matang dan Selama",
           "Selama": "Larut, Matang dan Selama", "Maradong": "Meradong", "Sandakan": "Sandakan District",
           "Kecil Lojing": "Jajahan Gua Musang"}
TERRITORIES = {"W.P. Kuala Lumpur": "Kuala Lumpur", "W.P. Putrajaya": "Putrajaya", "W.P. Labuan": "Labuan"}


def fetch(url, path, sha256=None):
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with urllib.request.urlopen(url, timeout=120) as r:
            body = r.read()
        with open(path + ".part", "wb") as f:
            f.write(body)
        os.replace(path + ".part", path)
    body = open(path, "rb").read()
    if sha256 and hashlib.sha256(body).hexdigest() != sha256:
        sys.exit(f"{path} is not the version this was checked with")
    return body


def polygons(geom):
    if geom.geom_type == "GeometryCollection" or geom.geom_type.startswith("Multi"):
        return [p for g in shapely.get_parts(geom) for p in polygons(g)]
    return [geom] if geom.geom_type == "Polygon" and not geom.is_empty else []


def area_of(geom):
    return shapely.MultiPolygon(polygons(shapely.make_valid(geom)))


def rings_of(geom):
    out = []
    for poly in polygons(geom):
        for ring in (poly.exterior, *poly.interiors):
            xy = np.round(np.asarray(ring.coords) * SCALE).astype(int)
            xy = xy[np.r_[True, np.any(np.diff(xy, axis=0) != 0, axis=1)]]
            if len(xy) >= 4:
                out.append(np.vstack([xy[:1], np.diff(xy, axis=0)]).ravel().tolist())
    return out


def disc(lat, lon, km):
    a = np.linspace(0, 2 * math.pi, 73)[:-1]
    return shapely.polygons(np.c_[lon + km * KM / math.cos(math.radians(lat)) * np.cos(a), lat + km * KM * np.sin(a)])


def grow(geom, km):
    """Buffer in kilometres; near the equator a degree is the same both ways to within 1%."""
    return shapely.buffer(geom, km * KM)


def high_ground(cache, lat, lon, km, metres):
    """Ground at least this high within the circle, from 12-zoom elevation tiles (about 38 m a pixel)."""
    from PIL import Image

    n = 2 ** 12
    row = lambda v: (1 - math.asinh(math.tan(math.radians(v))) / math.pi) / 2 * n
    circle = disc(lat, lon, km)
    w, s, e, t = circle.bounds
    boxes = []
    for x in range(int((w + 180) / 360 * n), int((e + 180) / 360 * n) + 1):
        for y in range(int(row(t)), int(row(s)) + 1):
            png = fetch(f"{TILES}/{x}/{y}.png", f"{cache}/terrain/{x}_{y}.png")
            rgb = np.asarray(Image.open(io.BytesIO(png)).convert("RGB")).astype(float)
            r, c = np.nonzero(rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768 >= metres)
            lons = lambda c: (x + c / 256) / n * 360 - 180
            lats = lambda r: np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * (y + r / 256) / n))))
            boxes.append(shapely.box(lons(c), lats(r + 1), lons(c + 1), lats(r)))
    ground = grow(grow(shapely.union_all(np.concatenate(boxes)), .1), -.1)
    filled = shapely.union_all([shapely.Polygon(p.exterior) for p in polygons(ground) if p.area > .02 * KM ** 2])
    return shapely.intersection(shapely.simplify(filled, .03 * KM), circle)


class Shapes:
    """Turns the "where" of zones/splits.json into geometry, inside one district."""

    def __init__(self, data, duns, dosm, cache):
        self.admin, self.duns, self.dosm, self.cache = data["admin"], duns, dosm, cache

    def of(self, spec, district, state):
        (kind, v), = spec.items()
        sub = lambda s: self.of(s, district, state)
        if kind == "admin":
            found = [g for level, name, _, g in self.admin if [level, name] == v and g.intersects(district)]
        elif kind == "dun":
            found = [g for s, name, g in self.duns if name == v and s == state]
        elif kind == "dosm":
            found = [g for p, g in self.dosm if p["district"] == v and p["state"] == state]
        elif kind == "circle":
            return disc(*v)
        elif kind == "box":
            return shapely.box(v[1], v[0], v[3], v[2])
        elif kind == "above":
            return high_ground(self.cache, *v)
        elif kind == "near":
            return grow(sub(v[0]), v[1])
        elif kind == "any":
            return shapely.union_all([sub(s) for s in v])
        elif kind == "all":
            return shapely.intersection_all([sub(s) for s in v])
        elif kind == "not":
            return shapely.difference(district, sub(v))
        else:
            sys.exit(f"unknown shape: {kind}")
        if len(found) != 1:
            sys.exit(f"{len(found)} boundaries match {spec} in {state}")
        return found[0]


def absorb_crumbs(mine):
    """Bits too small or thin to mean anything, where two sources' lines nearly coincide, join the piece they touch most.

    Islets touch nothing and stay as they are.
    """
    crumbs, bodies = [], []
    for k, part in enumerate(mine):
        small = lambda p: p.area < .01 * KM ** 2 or 2 * p.area / p.length < .01 * KM
        pieces = polygons(part[3])
        crumbs += [(k, p) for p in pieces if small(p)]
        bodies.append([p for p in pieces if not small(p)])
    tree = shapely.STRtree([p for ps in bodies for p in ps])
    owner = [k for k, ps in enumerate(bodies) for _ in ps]
    extra = defaultdict(list)
    for k, crumb in crumbs:
        rim = shapely.buffer(crumb, 1e-6)
        near = tree.query(rim, predicate="intersects")
        best = max(near, key=lambda i: tree.geometries[i].intersection(rim).area, default=None)
        extra[k if best is None else owner[best]].append(crumb)
    for k, part in enumerate(mine):
        part[3] = area_of(shapely.union_all(bodies[k] + extra[k]))


def divide(data, table, splits, shapes):
    """[codes, state, district, geometry, sure] for every piece of every district, on the map's own borders."""
    states = {a[1]: a[3] for a in data["admin"] if a[0] == 4}
    parts, found, used = [], defaultdict(set), set()
    for level, name, _, geom in data["admin"]:
        if level != 6:
            continue
        state = next(s for s, g in states.items() if g.contains(geom.representative_point()))
        found[state].add(name)
        codes = table["districts"].get(state, {}).get(name)
        if not codes:
            sys.exit(f"district not in the table: {state} / {name}")
        rest = geom
        for piece in splits["splits"].get(f"{state}/{name}", []):
            used.add(f"{state}/{name}")
            where = area_of(shapes.of(piece["where"], geom, state))
            cut = area_of(shapely.intersection(rest, where))
            if cut.is_empty:
                print(f"  nothing left for {piece['codes']} in {name}: {piece['where']}")
                continue
            parts.append([tuple(piece["codes"]), state, name, cut, piece["sure"]])
            rest = area_of(shapely.difference(rest, where))
        mine = [p for p in parts if p[1] == state and p[2] == name]
        if mine:
            # The sources' borders are not exactly the district's, which leaves slivers: those are nobody's for certain.
            body = shapely.intersection(rest, grow(grow(rest, -SLIVER_KM), SLIVER_KM * 1.5))
            slivers = defaultdict(list)
            for p in polygons(area_of(shapely.difference(rest, body))):
                beside = {c for m in mine if m[3].distance(p) < 1e-6 for c in m[0]} - set(codes)
                if beside:
                    slivers[tuple(codes) + tuple(sorted(beside))].append(p)
            for c, ps in slivers.items():
                parts.append([c, state, name, shapely.MultiPolygon(ps), "open"])
                rest = area_of(shapely.difference(rest, shapely.MultiPolygon(ps)))
        if not rest.is_empty:
            parts.append([tuple(codes), state, name, rest, "district"])
        if mine:
            absorb_crumbs([p for p in parts if p[1] == state and p[2] == name])
    for state, names in table["districts"].items():
        if missing := set(names) - found[state]:
            sys.exit(f"table names a district the map does not have: {state} / {sorted(missing)}")
    if unknown := set(splits["splits"]) - used:
        sys.exit(f"splits for districts the map does not have: {sorted(unknown)}")
    for state, geom in states.items():
        if state in table["states"]:
            parts.append([tuple(table["states"][state]), state, None, geom, "district"])
        elif state in table["districts"]:
            sea = area_of(shapely.difference(geom, shapely.union_all([p[3] for p in parts if p[1] == state])))
            if not sea.is_empty:  # some states' borders stop at the coast
                parts.append([(), state, None, sea, "sea"])
        else:
            sys.exit(f"state not in the table: {state}")
    sea = area_of(shapely.difference(data["malaysia"], shapely.union_all(list(states.values()))))
    if not sea.is_empty:  # Malaysian waters off those states
        parts.append([(), None, None, sea, "sea"])
    return [p for p in parts if not p[3].is_empty]


def disputed(parts, table, dosm):
    """[geometry, codes]: ground DOSM's map has in a district of another zone, away from the line itself."""
    pieces, out = defaultdict(list), []
    for codes, state, district, geom, _ in parts:
        pieces[(state, district)].append((codes, geom))
    land = [(set(codes), geom) for codes, _, _, geom, _ in parts if codes]
    tree = shapely.STRtree([geom for _, geom in land])
    for p, geom in dosm:
        state = TERRITORIES.get(p["state"], p["state"])
        name = None if state in table["states"] else ALIASES.get(p["district"], p["district"])
        theirs = pieces.get((state, name)) or pieces.get((state, f"Jajahan {name}"))
        if not theirs:
            sys.exit(f"DOSM district without a match: {p}")
        known = {c for codes, _ in theirs for c in codes}
        # Ground here that offers none of that district's zones, whether it is certain or asks already.
        others = [land[k][1] for k in tree.query(geom, predicate="intersects") if not land[k][0] & known]
        if not others:
            continue
        others = shapely.union_all(others)
        for g in polygons(area_of(shapely.intersection(geom, grow(others, -DISPUTED_KM)))):
            if g.area > .01 * KM ** 2:
                # Only that district's zones around here, not the ones at its other end.
                near = min(piece.distance(g) for _, piece in theirs) + 2 * KM
                codes = {c for cs, piece in theirs if piece.distance(g) <= near for c in cs}
                out.append([shapely.intersection(others, grow(g, DISPUTED_KM)), tuple(sorted(codes))])
    return out


def main(src, folder, cache, truth_path):
    data = pickle.load(open(src, "rb"))
    table, splits = (json.load(open(f"{folder}/{n}.json")) for n in ("table", "splits"))
    read = lambda f: [(x["properties"], shapely.make_valid(shape(x["geometry"])))
                      for x in json.loads(fetch(DOSM + f[0], f"{cache}/{f[0]}", f[1]))["features"]]
    duns = [(p["state"], p["dun"], g) for p, g in read(DUNS)]
    dosm = read(DISTRICTS)
    parts = divide(data, table, splits, Shapes(data, duns, dosm, cache))
    doubts = disputed(parts, table, dosm)

    trees = [shapely.STRtree([r[k] for r in rows]) for rows, k in ((parts, 3), (doubts, 0))]

    def answer(points):
        """(codes, state, district, sure) of each point: the definition itself, before merging or simplifying."""
        out = [None] * len(points)
        for i, k in trees[0].query(points, predicate="intersects").T.tolist():
            if out[i] is None:
                codes, state, district, _, sure = parts[k]
                out[i] = (codes, state, district, sure)
        for i, k in trees[1].query(points, predicate="intersects").T.tolist():
            if out[i] and out[i][0]:
                codes, state, district, _ = out[i]
                out[i] = (codes + tuple(c for c in doubts[k][1] if c not in codes), state, district, "disputed")
        return out

    # Node every line with every other, so that neighbours share each point of their border.
    lines = shapely.union_all([shapely.boundary(g) for g in [p[3] for p in parts] + [d[0] for d in doubts]], grid_size=GRID)
    faces = shapely.get_parts(shapely.polygonize(shapely.get_parts(lines)))
    groups = defaultdict(list)
    for face, a in zip(faces, answer(shapely.point_on_surface(faces))):
        if a:
            codes, state = a[0], a[1]
            groups[(codes, None if codes else state)].append((state, face))
    keys = sorted(groups, key=lambda k: (not k[0], len(k[0]) > 1, k[0], k[1] or ""))
    merged = [shapely.coverage_union_all([g for _, g in groups[k]]) for k in keys]
    if not shapely.coverage_is_valid(merged):
        sys.exit("the zones overlap or leave gaps")
    simple = shapely.coverage_simplify(merged, SIMPLIFY)
    areas = [[list(k[0]), sorted({s for s, _ in groups[k] if s}), rings_of(g)] for k, g in zip(keys, simple)]
    out = {"source": "© OpenStreetMap contributors, ODbL 1.0; lines inside districts: Department of Statistics Malaysia, "
                     "JAKIM and Jabatan Mufti Negeri Sarawak, see splits.json",
           "osm_timestamp": str(data["osm_timestamp"]), "areas": areas}
    with open(f"{folder}/zones.json", "w") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    with open(f"{cache}/zones-truth.pickle", "wb") as f:  # for pipeline/check_zones.py
        pickle.dump({"parts": parts, "doubts": doubts, "malaysia": data["malaysia"]}, f, protocol=5)

    rng = random.Random(1)
    points = [(n, p.y, p.x) for n, _, _, p in data["places"]]
    lon0, lat0, lon1, lat1 = data["malaysia"].bounds
    points += [("random", rng.uniform(lat0, lat1), rng.uniform(lon0, lon1)) for _ in range(6000)]
    for g in [p[3] for p in parts]:  # close to every border, where simplifying could move a point to the wrong side
        line = shapely.multilinestrings([r for p in polygons(g) for r in (p.exterior, *p.interiors)])
        for _ in range(12):
            p = shapely.line_interpolate_point(line, rng.random(), normalized=True)
            points.append(("border", p.y + rng.gauss(0, 0.002), p.x + rng.gauss(0, 0.002)))
    points = [(n, round(lat, 6), round(lon, 6)) for n, lat, lon in points]
    answers = answer(shapely.points([p[2] for p in points], [p[1] for p in points]))
    rows = [[*p, *((None, None, None) if a is None else (list(a[0]), a[1], a[2]))] for p, a in zip(points, answers)]
    with open(truth_path, "w") as f:
        json.dump(rows, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(areas)} areas, {sum(len(r) for a in areas for r in a[2]) // 2} points, {len(rows)} test points")


if __name__ == "__main__":
    main(*sys.argv[1:5])
