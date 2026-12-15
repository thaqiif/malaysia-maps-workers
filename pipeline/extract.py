"""Step 1: read the OSM extract, keep only what the API needs, and drop everything outside Malaysia.

usage: extract.py <input.osm.pbf> <boundaries dir> <output.pickle>

The boundaries dir holds Malaysia and Sabah straight from the OSM API (<relation id>.osm). Geofabrik's
extract cuts off two border segments, so neither can be assembled from the extract alone.
"""
import pickle, re, sys, time
from collections import Counter

import numpy as np
import osmium
import shapely

MALAYSIA, SABAH = 2108121, 3879783  # OSM relation ids
ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
         "living_street", "service", "road", "pedestrian", "track",
         "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}
SETTLEMENTS = {"city", "town", "suburb", "quarter", "neighbourhood", "village", "hamlet"}
# First match wins, so the most descriptive keys come first.
KINDS = ["amenity", "shop", "tourism", "healthcare", "leisure", "aeroway", "railway", "public_transport",
         "office", "historic", "craft", "natural", "man_made", "place", "boundary", "landuse", "building"]
# Kinds searchable through /nearby. These count even without a name: an unnamed ATM is still an ATM.
SEARCHABLE = ["amenity", "shop", "tourism", "healthcare", "leisure", "aeroway", "railway", "public_transport",
              "office", "historic", "craft", "highway"]
ONLY = {"railway": {"station", "halt", "tram_stop", "subway_entrance"}, "highway": {"bus_stop"}}
WORSHIP = {"muslim": "mosque", "christian": "church", "hindu": "hindu_temple", "buddhist": "buddhist_temple",
           "taoist": "taoist_temple", "sikh": "gurdwara"}
TYPE = re.compile(r"[a-z0-9_]+")
ARABIC = re.compile(r"[؀-ۿ]")


def pick_name(t):
    name = t.get("name")
    if name and ARABIC.search(name):  # Jawi signage, e.g. "باچوق / Bachok"
        latin = [p.strip() for p in name.split("/") if p.strip() and not ARABIC.search(p)]
        name = t.get("name:ms") or t.get("name:en") or (latin[0] if latin else name)
    return name or t.get("name:ms") or t.get("name:en")


def kind_of(t):
    for k in KINDS:
        v = t.get(k)
        if v and v != "no" and not (k == "boundary" and v not in ("protected_area", "national_park")):
            return k, v
    return None


def types_of(t):
    """Every searchable "kind/type" of a feature; "a;b" lists count as both."""
    out = []
    for k in SEARCHABLE:
        for v in (t.get(k) or "").split(";"):
            v = v.strip()
            if v not in ("no", "yes") and TYPE.fullmatch(v) and (k not in ONLY or v in ONLY[k]):
                out.append(f"{k}/{v}")
    if t.get("amenity") == "place_of_worship" and t.get("religion") in WORSHIP:
        out.append(f"worship/{WORSHIP[t['religion']]}")
    return list(dict.fromkeys(out))


def details_of(t):
    website = (t.get("website") or t.get("contact:website") or "").split(";")[0].strip()
    if website and "://" not in website and ":" not in website:
        website = "https://" + website
    street = " ".join(filter(None, (t.get("addr:housenumber"), t.get("addr:street"))))
    d = {
        "brand": t.get("brand"),
        "operator": t.get("operator"),
        "opening_hours": t.get("opening_hours"),
        "phone": t.get("phone") or t.get("contact:phone"),
        # Anyone can edit OSM, so only web links get through.
        "website": website if re.match(r"https?://", website) else None,
        "cuisine": t.get("cuisine"),
        "wheelchair": t.get("wheelchair"),
        "address": ", ".join(filter(None, (street, t.get("addr:postcode"), t.get("addr:city")))),
    }
    return {k: v for k, v in d.items() if v}


def read_boundary(folder, rel):
    wkb = osmium.geom.WKBFactory()
    for o in osmium.FileProcessor(f"{folder}/{rel}.osm").with_areas():
        if o.is_area() and not o.from_way() and o.orig_id() == rel:
            geom = shapely.make_valid(shapely.from_wkb(wkb.create_multipolygon(o)))
            return int(o.tags["admin_level"]), pick_name(o.tags), f"relation/{rel}", geom
    sys.exit(f"boundary {rel} is incomplete")


def main(src, boundaries, dst):
    t0 = time.time()
    wkb = osmium.geom.WKBFactory()
    admin, roads, pois, things, addrs, places = [], [], [], [], [], []
    skipped = Counter()
    state_ids = set()
    keys = osmium.filter.KeyFilter("name", "name:ms", "name:en", "ref", "addr:housenumber", "addr:postcode",
                                   "admin_level", *SEARCHABLE)
    for o in osmium.FileProcessor(src).with_areas().with_filter(keys):
        if o.is_relation():
            continue  # multipolygons and boundaries arrive as areas
        t = o.tags
        is_road = o.is_way() and t.get("highway") in ROADS
        if o.is_way() and not is_road:
            continue  # closed ways arrive as areas
        if is_road and not (t.get("name") or t.get("ref")):
            continue
        try:
            if o.is_node():
                oid, geom = f"node/{o.id}", shapely.Point(o.location.lon, o.location.lat)
            elif is_road:
                oid, geom = f"way/{o.id}", shapely.from_wkb(wkb.create_linestring(o))
            else:
                oid = f"{'way' if o.from_way() else 'relation'}/{o.orig_id()}"
                if t.get("highway"):
                    continue
                geom = shapely.from_wkb(wkb.create_multipolygon(o))
        except (RuntimeError, osmium.InvalidLocationError, shapely.errors.GEOSException):
            skipped["way" if is_road else "other"] += 1
            continue
        name = pick_name(t)
        if is_road:
            roads.append((name, t.get("ref"), t.get("highway"), oid, geom))
            continue
        lvl = t.get("admin_level", "")
        # Closed ways at high levels are islands tagged with their state's level, not divisions.
        if t.get("boundary") == "administrative" and not (
                o.is_area() and o.from_way() and lvl.isdigit() and int(lvl) < 7):
            if o.is_area() and lvl.isdigit() and name:
                admin.append((int(lvl), name, oid, geom))
                if t.get("ISO3166-2", "").startswith("MY-"):
                    state_ids.add(oid)
            continue
        if t.get("addr:housenumber") or t.get("addr:postcode"):
            addrs.append((t.get("addr:housenumber"), t.get("addr:street") or t.get("addr:place"),
                          t.get("addr:postcode"), t.get("addr:city"), geom.representative_point()))
        if types := types_of(t):
            things.append((name, types, oid, details_of(t), geom.representative_point()))
        if not name:
            continue
        if t.get("place") in SETTLEMENTS:
            places.append((name, t["place"], oid, geom.representative_point()))
            if o.is_node():
                continue
        k = kind_of(t)
        if k and not (k[0] == "place" and o.is_node()):
            pois.append((name, k[0], k[1], oid, details_of(t), geom))
    print(f"read in {time.time()-t0:.0f}s; unusable geometries: {dict(skipped)}")

    patch = read_boundary(boundaries, SABAH)
    admin = [a for a in admin if a[2] != patch[2]] + [patch]
    # Foreign states assemble too (Brunei's districts), so select ours by ISO code.
    states = [shapely.make_valid(a[3]) for a in admin if a[2] in state_ids | {patch[2]}]
    if len(states) != 16:
        sys.exit(f"expected 16 states and federal territories, got {len(states)}")
    my = shapely.make_valid(shapely.union_all(states + [read_boundary(boundaries, MALAYSIA)[3]]))
    shapely.prepare(my)

    def inside(rows):
        g = np.array([r[-1] for r in rows], dtype=object)
        return [rows[i] for i in np.flatnonzero(shapely.intersects(my, g))]

    out = {"malaysia": my}
    for key, rows in (("roads", roads), ("pois", pois), ("things", things), ("addrs", addrs), ("places", places)):
        out[key] = inside(rows)
        print(f"{key}: {len(rows)} -> {len(out[key])} in Malaysia")
    # A neighbour's boundary touches ours, so test a point well inside it instead.
    out["admin"] = [(l, n, i, shapely.make_valid(g)) for l, n, i, g in admin
                    if l > 2 and my.contains(g.representative_point())]
    print("admin:", dict(sorted(Counter(a[0] for a in out["admin"]).items())))
    print("states:", sorted(a[1] for a in out["admin"] if a[0] == 4))
    out["osm_timestamp"] = osmium.io.Reader(src).header().get("osmosis_replication_timestamp")
    with open(dst, "wb") as f:
        pickle.dump(out, f, protocol=5)
    print(f"done in {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main(*sys.argv[1:4])
