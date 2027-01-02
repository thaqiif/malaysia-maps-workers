"""Step 4: list everything that can be found by name, one JSON row per line, for build_search.mjs.

usage: export_search.py <malaysia.pickle> <input.osm.pbf> <search.jsonl>

Row: [name, type, osm id, lat, lon, area, importance, other names]
"""
import json, math, pickle, re, sys, time
from collections import defaultdict

import numpy as np
import osmium
import shapely

M_PER_DEG = 111_000
SAME_ROAD_M = 300   # pieces of one road with gaps up to this are one result
SAME_PLACE_M = 300  # one place mapped twice, e.g. a mall as both a point and a building
TOWN_M = 30_000
OTHER_NAMES = ("name:en", "name:ms", "alt_name", "short_name", "official_name", "old_name", "loc_name")
LANDMARK = 2  # extra importance for anything with a Wikipedia or Wikidata entry

IMPORTANCE = {
    "place/city": 10, "boundary/state": 9, "place/town": 8, "boundary/division": 6, "boundary/district": 6,
    "place/suburb": 6, "place/island": 6, "place/quarter": 5, "place/village": 5, "place/neighbourhood": 4.5,
    "place/hamlet": 4, "aeroway/aerodrome": 8, "amenity/university": 6, "amenity/hospital": 6, "shop/mall": 6,
    "railway/station": 6, "tourism/theme_park": 6, "tourism/attraction": 5, "tourism/museum": 5, "tourism/zoo": 6,
    "boundary/national_park": 6, "natural/peak": 4.5, "natural/beach": 4.5, "amenity/bus_station": 5,
    "amenity/college": 4.5, "leisure/stadium": 5, "leisure/park": 4, "amenity/place_of_worship": 4,
    "landuse/residential": 4, "tourism/hotel": 4, "amenity/school": 4, "highway/bus_stop": 1.5,
    "highway/motorway": 5, "highway/trunk": 4.5, "highway/primary": 4.5, "highway/secondary": 4,
    "highway/tertiary": 3.5, "highway/service": 2, "highway/track": 2,
}
BY_KIND = {"highway": 2.5, "building": 2.5, "landuse": 2.5, "natural": 3, "man_made": 2.5}


def importance(kind):
    return IMPORTANCE.get(kind, BY_KIND.get(kind.split("/")[0], 3))


def clusters(points_or_lines, metres):
    """Group geometries connected by gaps of at most this many metres. Yields lists of positions."""
    n = len(points_or_lines)
    if n == 1:
        return [[0]]
    parent = list(range(n))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    geoms = np.array(points_or_lines, dtype=object)
    a, b = shapely.STRtree(geoms).query(geoms, predicate="dwithin", distance=metres / M_PER_DEG)
    for i, j in zip(a.tolist(), b.tolist()):
        if i < j:
            parent[find(i)] = find(j)
    groups = defaultdict(list)
    for i in range(n):
        groups[find(i)].append(i)
    return list(groups.values())


def merge_roads(roads):
    by_name = defaultdict(list)
    for name, _, cls, oid, g in roads:
        if name:
            by_name[name.casefold()].append((name, cls.removesuffix("_link"), oid, g))
    for rows in by_name.values():
        for group in clusters([r[3] for r in rows], SAME_ROAD_M):
            part = [rows[i] for i in group]
            lengths = shapely.length([r[3] for r in part]) * M_PER_DEG
            centres = shapely.line_interpolate_point([r[3] for r in part], 0.5, normalized=True)
            x, y = np.average(shapely.get_x(centres), weights=lengths + 1), np.average(shapely.get_y(centres), weights=lengths + 1)
            mid = int(np.argmin(shapely.distance(centres, shapely.Point(x, y))))
            kind = "highway/" + max((r[1] for r in part), key=lambda c: importance("highway/" + c))
            longer = min(1.0, math.log10(1 + lengths.sum() / 1000))
            yield part[mid][0], kind, part[mid][2], centres[mid], importance(kind) + longer


def main(src, pbf, dst):
    t0 = time.time()
    with open(src, "rb") as f:
        d = pickle.load(f)
    rows = {}  # osm id -> (name, type, point, importance)
    for name, types, oid, details, p in d["things"]:
        if (name := name or details.get("brand")) and types:
            rows[oid] = (name, types[0], p, importance(types[0]))
    for name, kind, value, oid, _, g in d["pois"]:
        rows[oid] = (name, f"{kind}/{value}", g.representative_point(), importance(f"{kind}/{value}"))
    for name, value, oid, p in d["places"]:
        rows[oid] = (name, f"place/{value}", p, importance(f"place/{value}"))
    for level, name, oid, g in d["admin"]:
        if level in (4, 5, 6):
            kind = "boundary/" + {4: "state", 5: "division", 6: "district"}[level]
            rows[oid] = (name, kind, g.representative_point(), importance(kind))
    for name, kind, oid, p, score in merge_roads(d["roads"]):
        rows[oid] = (name, kind, p, score)
    print(f"{len(rows)} names, {time.time()-t0:.0f}s", flush=True)

    others = {}
    landmarks = set()
    letter = {"n": "node", "w": "way", "r": "relation"}
    for o in osmium.FileProcessor(pbf).with_filter(osmium.filter.KeyFilter(*OTHER_NAMES, "wikidata", "wikipedia")):
        oid = f"{letter[o.type_str()]}/{o.id}"
        if oid not in rows:
            continue
        if "wikidata" in o.tags or "wikipedia" in o.tags:
            landmarks.add(oid)
        names = [n.strip() for k in OTHER_NAMES for n in o.tags.get(k, "").split(";")]
        if names := [n for n in dict.fromkeys(names) if n and n != rows[oid][0]]:
            others[oid] = names

    print(f"other names read, {time.time()-t0:.0f}s", flush=True)

    # One place mapped twice: keep the most important, with every name either had.
    by_name = defaultdict(list)
    for oid, (name, kind, p, score) in rows.items():
        score += LANDMARK if oid in landmarks else 0
        by_name[re.sub(r"\W+", " ", name.casefold()).strip()].append((score, oid, name, kind, p))
    kept = []
    for same in by_name.values():
        for group in clusters([r[4] for r in same], SAME_PLACE_M):
            part = sorted((same[i] for i in group), key=lambda r: (-r[0], r[1]))
            names = list(dict.fromkeys(n for r in part for n in others.get(r[1], []) if n != part[0][2]))
            kept.append((*part[0], names))

    print(f"{len(kept)} after merging, {time.time()-t0:.0f}s", flush=True)
    points = np.array([r[4] for r in kept], dtype=object)
    states = [a for a in d["admin"] if a[0] == 4]
    rough = shapely.simplify([s[3] for s in states], 0.001)
    xs, ys = shapely.get_x(points), shapely.get_y(points)
    state = np.full(len(points), -1)
    for k, s in enumerate(states):
        shapely.prepare(s[3])  # without this every point is measured against the full outline
        state[shapely.contains_xy(s[3], xs, ys)] = k
    # Piers and bridges just off the coast.
    for n in np.flatnonzero(state < 0):
        state[n] = int(np.argmin(shapely.distance(rough, points[n])))
    # The nearest town in the same state, so nothing in Kuala Lumpur is placed in Petaling Jaya.
    towns = [p for p in d["places"] if p[1] in ("city", "town")]
    town_points = np.array([t[3] for t in towns], dtype=object)
    town_state = shapely.STRtree(points).query_nearest(town_points, all_matches=False)[1]
    town = {}
    for k in range(len(states)):
        here, ours = np.flatnonzero(state == k), np.flatnonzero(state[town_state] == k)
        if len(ours):
            i, j = shapely.STRtree(town_points[ours]).query_nearest(
                points[here], max_distance=TOWN_M / M_PER_DEG, all_matches=False)
            town |= dict(zip(here[i].tolist(), ours[j].tolist()))
    print(f"areas found, {time.time()-t0:.0f}s", flush=True)

    with open(dst, "w") as f:
        for n, (score, oid, name, kind, p, names) in enumerate(kept):
            area = [towns[town[n]][0] if n in town else None, states[state[n]][1]]
            if kind in ("place/city", "place/town", "boundary/division", "boundary/district"):
                area = area[1:]
            if kind == "boundary/state":
                area = []
            area = ", ".join(dict.fromkeys(a for a in area if a))
            row = [name, kind, oid, round(p.y, 5), round(p.x, 5), area, round(score, 1), names]
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(f"{len(kept)} searchable names, {len(others)} with other names, {len(landmarks)} landmarks, {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main(*sys.argv[1:4])
