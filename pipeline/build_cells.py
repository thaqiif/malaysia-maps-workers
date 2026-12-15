"""Step 2: cut the extracted data into adaptive map cells, one small JSON file each.

usage: build_cells.py <malaysia.pickle> <assets dir> <index.json>

A cell answers any query inside it without reading a neighbour:
  * boundaries are clipped to the cell (stored as 1 when they cover all of it)
  * "nearest" features are included out to the furthest distance at which they could still be the nearest
    one for some point in the cell, up to a cap
  * "nearby" features are included within NEARBY_M of the cell
The distances here must be at least those in src/lookup.js.
"""
import json, math, os, pickle, shutil, sys, time

import numpy as np
import shapely

MIN_Z, MAX_Z = 12, 16
MAX_BYTES = 256 * 1024
SCALE = 1e5            # coordinates are integers of 1e-5 degrees (about 1.1 m)
M_PER_DEG = 109_500.0  # low on purpose: a degree is never shorter than this in Malaysia
NEARBY_M = 300
ADDRESS_M = 100
ROAD_CAP_M, PLACE_CAP_M, POSTCODE_CAP_M = 5_000, 50_000, 1_000


def bounds(z, x, y):
    n = 2 ** z
    lat = lambda row: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * row / n))))
    return x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y)


def clip(geom, b, pad):
    box = (b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad)
    try:
        return shapely.clip_by_rect(geom, *box)
    except shapely.errors.GEOSException:
        return shapely.intersection(shapely.make_valid(geom), shapely.box(*box))


class Layer:
    def __init__(self, rows, simplify_m=0):
        self.rows = rows
        self.geoms = np.array([r[-1] for r in rows], dtype=object)
        self.area_km2 = shapely.area(self.geoms) * 111.2 ** 2
        if simplify_m:
            self.geoms = shapely.simplify(self.geoms, simplify_m / M_PER_DEG)
        self.tree = shapely.STRtree(self.geoms)

    def within(self, b, pad):
        box = shapely.box(b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad)
        return np.sort(self.tree.query(box, predicate="intersects"))

    def nearest_pad(self, b, cap_m, n=8):
        """How far outside the cell a nearest feature can be: sampled worst case plus the sampling error."""
        dx, dy = (b[2] - b[0]) / n, (b[3] - b[1]) / n
        gx, gy = np.meshgrid(b[0] + dx * (np.arange(n) + .5), b[1] + dy * (np.arange(n) + .5))
        _, dist = self.tree.query_nearest(shapely.points(gx.ravel(), gy.ravel()), return_distance=True,
                                          all_matches=False)
        # 1.02 covers degrees of longitude being slightly shorter than degrees of latitude.
        return min((dist.max() + math.hypot(dx, dy) / 2) * 1.02, cap_m / M_PER_DEG)


class Cell:
    def __init__(self, z, x, y):
        self.b = bounds(z, x, y)

    def deltas(self, coords):
        c = np.rint((np.asarray(coords)[:, :2] - self.b[:2]) * SCALE).astype(np.int64)
        c = c[np.r_[True, np.any(np.diff(c, axis=0) != 0, axis=1)]]
        return np.diff(c, axis=0, prepend=np.zeros((1, 2), np.int64)).ravel().tolist()

    def rings(self, geom):
        out = []
        for p in shapely.get_parts(geom, return_index=False):
            if p.geom_type == "GeometryCollection":
                out += self.rings(p)
            elif p.geom_type == "Polygon" and not p.is_empty:
                for r in (p.exterior, *p.interiors):
                    d = self.deltas(r.coords)
                    if len(d) >= 8:
                        out.append(d)
        return out

    def lines(self, geom):
        return [self.deltas(p.coords) for p in shapely.get_parts(geom)
                if p.geom_type == "LineString" and not p.is_empty]

    def point(self, p):
        return [round((p.x - self.b[0]) * SCALE), round((p.y - self.b[1]) * SCALE)]


def main(src, assets, index_path):
    t0 = time.time()
    with open(src, "rb") as f:
        d = pickle.load(f)
    roads = Layer(d["roads"], 1)
    pois = Layer(d["pois"], 2)
    addrs = Layer([a for a in d["addrs"] if a[0]])
    postcodes = Layer([a for a in d["addrs"] if a[2] and a[2].isdigit() and len(a[2]) == 5])
    places = Layer(d["places"])
    towns = Layer([p for p in d["places"] if p[1] in ("city", "town")])
    print(f"indexed in {time.time()-t0:.0f}s", flush=True)

    out = os.path.join(assets, "cells")
    shutil.rmtree(out, ignore_errors=True)
    roots, splits, sizes = [], [], []

    def encode(z, x, y, admin):
        cell = Cell(z, x, y)
        b = cell.b
        area = (b[2] - b[0]) * (b[3] - b[1])
        doc = {"a": [], "r": [], "p": [], "h": [], "s": [], "z": []}
        for level, name, oid, g in admin:
            full = g.geom_type == "Polygon" and not g.interiors and g.area >= area * (1 - 1e-12)
            # A hair of padding keeps points on the cell's edge inside after rounding.
            doc["a"].append([level, name, oid, 1 if full else cell.rings(g)])
        pad = roads.nearest_pad(b, ROAD_CAP_M)
        for i in roads.within(b, pad):
            name, ref, cls, oid, _ = roads.rows[i]
            if line := cell.lines(clip(roads.geoms[i], b, pad)):
                doc["r"].append([name, ref, cls, oid, line])
        pad = NEARBY_M / M_PER_DEG
        for i in pois.within(b, pad):
            name, kind, value, oid, details, _ = pois.rows[i]
            extra = [details] if details else []
            g = pois.geoms[i]
            if g.geom_type == "Point":
                doc["p"].append([name, kind, value, oid, cell.point(g), None, *extra])
            elif rings := cell.rings(clip(g, b, pad * 1.1)):
                doc["p"].append([name, kind, value, oid, rings, round(float(pois.area_km2[i]), 6), *extra])
        for i in addrs.within(b, ADDRESS_M / M_PER_DEG):
            num, street, code, city, g = addrs.rows[i]
            doc["h"].append([num, street, code, city, *cell.point(g)])
        near = set(places.within(b, places.nearest_pad(b, PLACE_CAP_M)).tolist())
        rows = {places.rows[i][2]: places.rows[i] for i in near}
        rows |= {towns.rows[i][2]: towns.rows[i] for i in towns.within(b, towns.nearest_pad(b, PLACE_CAP_M))}
        doc["s"] = [[n, t, oid, *cell.point(g)] for n, t, oid, g in rows.values()]
        seen = set()
        for i in postcodes.within(b, postcodes.nearest_pad(b, POSTCODE_CAP_M)):
            row = (postcodes.rows[i][2], *cell.point(postcodes.geoms[i]))
            if row not in seen:
                seen.add(row)
                doc["z"].append(list(row))
        return json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()

    def descend(z, x, y, admin):
        b = bounds(z, x, y)
        mine = []
        for level, name, oid, g in admin:
            c = clip(g, b, 2e-5)
            if not c.is_empty and c.area > 0:
                mine.append((level, name, oid, c))
        # Level 2 is Malaysia itself. Below MIN_Z every child is written, so a missing file is a fault.
        if z <= MIN_Z and not any(a[0] == 2 for a in mine):
            return
        if z >= MIN_Z:
            if z == MIN_Z:
                roots.append(f"{x}/{y}")
            body = encode(z, x, y, mine)
            if len(body) <= MAX_BYTES or z == MAX_Z:
                os.makedirs(f"{out}/{z}/{x}", exist_ok=True)
                with open(f"{out}/{z}/{x}/{y}.json", "wb") as f:
                    f.write(body)
                sizes.append((len(body), f"{z}/{x}/{y}"))
                if len(sizes) % 2000 == 0:
                    print(f"  {len(sizes)} cells, {time.time()-t0:.0f}s", flush=True)
                return
            splits.append(f"{z}/{x}/{y}")
        for i in range(4):
            descend(z + 1, 2 * x + (i & 1), 2 * y + (i >> 1), mine)

    admin = [(2, "Malaysia", "relation/2108121", d["malaysia"]), *d["admin"]]
    for x in range(48, 56):
        for y in range(28, 34):
            descend(6, x, y, admin)

    # For points outside Malaysia, which have no cell: [name, type, lat, lon].
    town_list = [[n, t, round(g.y, 5), round(g.x, 5)] for n, t, _, g in towns.rows]
    with open(index_path, "w") as f:
        json.dump({"osm_timestamp": d["osm_timestamp"], "min_zoom": MIN_Z, "roots": roots, "splits": splits,
                   "towns": town_list}, f, ensure_ascii=False, separators=(",", ":"))
    sizes.sort(reverse=True)
    total = sum(s for s, _ in sizes)
    print(f"{len(sizes)} cells, {total/1e6:.0f} MB, {len(roots)} roots, {len(splits)} splits, "
          f"largest {sizes[:3]}, median {sizes[len(sizes)//2][0]} B, {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main(*sys.argv[1:4])
