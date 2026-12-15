// Answers one coordinate from one cell document. Pure: no I/O.
import { cellOrigin } from "./grid.js";

const SCALE = 1e5;
// These must not exceed the matching distances in pipeline/build_cells.py.
const NEARBY_M = 300;
const ADDRESS_M = 100;
const ROAD_M = 5000;
const PLACE_M = 50000;
const POSTCODE_M = 1000;
const NEARBY_LIMIT = 10;

// Kinds that describe an area you are in, not a thing you are at.
const AREA_KINDS = new Set(["landuse", "boundary", "place", "natural"]);

/** Distance in metres from the origin to segment a-b, all in local metres. */
function segmentDistance(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function createProjection(cell, lat, lon) {
  const { west, south } = cellOrigin(cell);
  const kx = (111320 * Math.cos((lat * Math.PI) / 180)) / SCALE;
  const ky = 110574 / SCALE;
  const px = (lon - west) * SCALE;
  const py = (lat - south) * SCALE;

  const point = (x, y) => Math.hypot((x - px) * kx, (y - py) * ky);

  /** Walk a delta-encoded path: distance to it, and whether a ray from the point crosses it an odd number of times. */
  function walk(path) {
    let x = path[0];
    let y = path[1];
    let distance = path.length === 2 ? point(x, y) : Infinity;
    let odd = false;
    for (let i = 2; i < path.length; i += 2) {
      const nx = x + path[i];
      const ny = y + path[i + 1];
      distance = Math.min(
        distance,
        segmentDistance((x - px) * kx, (y - py) * ky, (nx - px) * kx, (ny - py) * ky),
      );
      if (y > py !== ny > py && px < ((nx - x) * (py - y)) / (ny - y) + x) odd = !odd;
      x = nx;
      y = ny;
    }
    return { distance, odd };
  }

  const line = (parts) => Math.min(...parts.map((p) => walk(p).distance));

  /** 0 when inside. Holes are just more rings under the even-odd rule. */
  function polygon(rings) {
    let distance = Infinity;
    let inside = false;
    for (const ring of rings) {
      const r = walk(ring);
      distance = Math.min(distance, r.distance);
      if (r.odd) inside = !inside;
    }
    return inside ? 0 : distance;
  }

  return { point, line, polygon };
}

function nearest(rows, measure, limit) {
  let best = null;
  let distance = limit;
  for (const row of rows) {
    const d = measure(row);
    if (d <= distance) {
      best = row;
      distance = d;
    }
  }
  return best && { row: best, distance_m: Math.round(distance) };
}

export const osmUrl = (id) => `https://www.openstreetmap.org/${id}`;

/** Returns null when the coordinate is outside Malaysia. */
export function lookup(doc, cell, lat, lon) {
  const geo = createProjection(cell, lat, lon);

  const boundaries = doc.a
    .filter(([, , , rings]) => rings === 1 || geo.polygon(rings) === 0)
    .map(([level, name, id]) => ({ level, name, osm: osmUrl(id) }))
    .sort((a, b) => a.level - b.level);
  if (boundaries[0]?.level !== 2) return null;
  const boundary = (level) => boundaries.find((b) => b.level === level)?.name ?? null;
  const state = boundary(4);
  const division = state === "Sabah" || state === "Sarawak" ? boundary(5) : null;
  const district = boundary(6);

  const inside = [];
  const nearby = [];
  for (const [name, kind, type, id, shape, area, details] of doc.p) {
    const d = area === null ? geo.point(shape[0], shape[1]) : geo.polygon(shape);
    const feature = { name, kind, type, osm: osmUrl(id), ...(details && { details }) };
    if (area !== null && d === 0) inside.push({ area, feature });
    else if (d <= NEARBY_M) nearby.push({ d, feature });
  }
  inside.sort((a, b) => a.area - b.area);
  nearby.sort((a, b) => a.d - b.d);

  const road = nearest(doc.r, (r) => geo.line(r[4]), ROAD_M);
  const house = nearest(doc.h, (h) => geo.point(h[4], h[5]), ADDRESS_M);
  const place = nearest(doc.s, (s) => geo.point(s[3], s[4]), PLACE_M);
  const town = nearest(
    doc.s.filter((s) => s[1] === "city" || s[1] === "town"),
    (s) => geo.point(s[3], s[4]),
    PLACE_M,
  );
  const postcode = nearest(doc.z, (z) => geo.point(z[1], z[2]), POSTCODE_M);

  const at = inside.find(({ feature }) => !AREA_KINDS.has(feature.kind))?.feature.name;
  const area = inside.find(
    ({ feature: { kind, type } }) =>
      // An island says less than the nearest town: George Town, not Pulau Pinang.
      (kind === "place" && type !== "island" && type !== "islet") || (kind === "landuse" && type === "residential"),
  )?.feature.name;
  const parts = [
    at,
    road && road.distance_m <= 100 ? (road.row[0] ?? road.row[1]) : null,
    area ?? (place && place.distance_m <= 3000 ? place.row[0] : null),
    district,
    state,
    "Malaysia",
  ];

  return {
    display_name: [...new Set(parts.filter(Boolean))].join(", "),
    country: "Malaysia",
    state,
    division,
    district,
    road: road && {
      name: road.row[0],
      ref: road.row[1],
      type: road.row[2],
      distance_m: road.distance_m,
      osm: osmUrl(road.row[3]),
    },
    nearest_address: house && {
      house_number: house.row[0],
      street: house.row[1],
      postcode: house.row[2],
      city: house.row[3],
      distance_m: house.distance_m,
    },
    nearest_postcode: postcode && { postcode: postcode.row[0], distance_m: postcode.distance_m },
    nearest_place: place && { name: place.row[0], type: place.row[1], distance_m: place.distance_m },
    nearest_town: town && { name: town.row[0], type: town.row[1], distance_m: town.distance_m },
    inside: inside.map((i) => i.feature),
    nearby: nearby.slice(0, NEARBY_LIMIT).map(({ d, feature }) => ({ ...feature, distance_m: Math.round(d) })),
    boundaries,
  };
}
