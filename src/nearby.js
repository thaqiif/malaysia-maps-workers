// "Find nearby by type" over the per-type files written by pipeline/build_types.py.
import { osmUrl } from "./lookup.js";

// Everyday words for OSM's vocabulary. Anything else is matched against OSM type names.
export const ALIASES = {
  petrol: ["amenity/fuel"],
  petrol_station: ["amenity/fuel"],
  ev_charger: ["amenity/charging_station"],
  mosque: ["worship/mosque"],
  masjid: ["worship/mosque"],
  surau: ["worship/mosque"],
  church: ["worship/church"],
  temple: ["worship/hindu_temple", "worship/buddhist_temple", "worship/taoist_temple"],
  food: ["amenity/restaurant", "amenity/cafe", "amenity/fast_food", "amenity/food_court"],
  grocery: ["shop/supermarket", "shop/convenience", "shop/grocery"],
  train: ["railway/station", "railway/halt"],
  bus: ["highway/bus_stop", "amenity/bus_station"],
};

/** "fuel", "amenity/fuel" or "petrol" -> the matching index keys, or [] when unknown. */
export function createTypeResolver(types) {
  const byValue = new Map();
  for (const key of Object.keys(types)) {
    const value = key.split("/")[1];
    byValue.set(value, [...(byValue.get(value) ?? []), key]);
  }
  return (word) => {
    const w = word.trim().toLowerCase().replace(/[\s-]+/g, "_");
    const alias = Object.hasOwn(ALIASES, w) ? ALIASES[w] : byValue.get(w);
    return (alias ?? [w]).filter((k) => Object.hasOwn(types, k));
  };
}

function tileBounds([z, x, y]) {
  const n = 2 ** z;
  const lat = (row) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return { west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180, south: lat(y + 1), north: lat(y) };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Reads files from the closest outwards and stops once no unread file can hold a closer match. */
export async function findNearby({ types, keys, lat, lon, radius, limit, readFile }) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const metres = (a, o) => Math.hypot((o - lon) * kx, (a - lat) * 110574);

  const files = keys
    .flatMap((key) =>
      types[key].files.map((tile) => {
        const b = tileBounds(tile);
        const distance = metres(clamp(lat, b.south, b.north), clamp(lon, b.west, b.east));
        return { key, distance, path: `/types/${key}/${tile.join("/")}.json` };
      }),
    )
    .filter((f) => f.distance <= radius)
    .sort((a, b) => a.distance - b.distance);

  const found = new Map();
  let best = [];
  for (const file of files) {
    // 2 m of slack for coordinates rounded across a file's edge.
    if (best.length === limit && best[limit - 1].d < file.distance - 2) break;
    for (const [name, id, pLat, pLon, details] of await readFile(file.path)) {
      const d = metres(pLat, pLon);
      // One feature can match several of the requested types.
      if (d <= radius && !found.has(id)) found.set(id, { d, name, id, pLat, pLon, details, type: file.key });
    }
    best = [...found.values()].sort((a, b) => a.d - b.d).slice(0, limit);
  }
  return best.map(({ d, name, id, pLat, pLon, details, type }) => ({
    name: name ?? details?.brand ?? details?.operator ?? null,
    type,
    distance_m: Math.round(d),
    lat: pLat,
    lon: pLon,
    osm: osmUrl(id),
    ...(details && { details }),
  }));
}
