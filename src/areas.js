// Which of your areas a coordinate is in: delivery zones, districts, school catchments, prayer-time zones...
// Pure: no I/O, no network, so an app can carry this file and its areas and never send a location anywhere.
// A set of areas is two files, made by `npm run add-areas`. See docs/your-own-areas.md.
//
// borders.json: areas = [[ids, regions, rings], ...], rings = [[box], "x,y,dx,dy,..."] in 1e-5 degrees, even-odd.
//   One id = that area; several = nobody knows which of them; none = water or other ground that belongs to no area.
//   The path is text on purpose: it is only read for rings near a point that somebody asks about.
// names.json: { title, about, credit, border_m, nearby_m, areas: { id: { name, region, ...anything else } } }
const SCALE = 1e5;
const ON_BORDER_M = 0.01; // rounding can put a point that is exactly on a border on either side of it

function segmentDistance(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** The answer in one plain sentence, for people reading logs or trying it out. */
function describe(reason, areas, borderM) {
  const names = areas.map(({ name, region }) => (region ? `${name} (${region})` : name));
  switch (reason) {
    case "inside":
      return `This point is in ${names[0]}.`;
    case "border":
      return `This point is in ${names[0]}, but less than ${borderM} m from ${names.slice(1).join("; and ")}. Ask which one applies.`;
    case "overlap":
      return `More than one area is possible here. Ask which one applies: ${names.join("; or ")}.`;
    case "nearby":
      return `This point is not in any area. Ask, starting with the nearest: ${names.join("; or ")}.`;
    default:
      return "This point is not in or near any of these areas.";
  }
}

/** Prepare a set's borders.json and names.json once; then `areaAt(lat, lon)` per point. */
export function createAreas(borders, names) {
  const borderM = names.border_m ?? 50;
  const nearbyM = names.nearby_m ?? 0;
  const details = new Map(Object.entries(names.areas).map(([id, area]) => [id, { id, ...area }]));
  const pieces = borders.areas.map(([ids, regions, rings]) => ({
    ids,
    regions,
    rings: rings.map(([box, text]) => ({ box, text, path: null })),
  }));
  for (const { ids } of pieces)
    for (const id of ids) if (!details.has(id)) throw new Error(`names.json has no area "${id}"`);
  // A set that maps the ground belonging to no area, such as the sea, is near an area only there. Others, everywhere.
  const mapsNobodys = pieces.some(({ ids }) => ids.length === 0);

  /** Metres to the piece: -1 inside it, 0 on its border, Infinity when further than `limit`. */
  function distance(piece, px, py, kx, ky, limit) {
    let best = Infinity;
    let inside = false;
    for (const ring of piece.rings) {
      const { box } = ring;
      if (py < box[1] - limit / ky || py > box[3] + limit / ky) continue;
      if (px < box[0] - limit / kx || px > box[2] + limit / kx) continue;
      ring.path ??= JSON.parse(`[${ring.text}]`);
      ring.text = null;
      const { path } = ring;
      let x = path[0];
      let y = path[1];
      for (let i = 2; i < path.length; i += 2) {
        const nx = x + path[i];
        const ny = y + path[i + 1];
        best = Math.min(best, segmentDistance((x - px) * kx, (y - py) * ky, (nx - px) * kx, (ny - py) * ky));
        if (y > py !== ny > py && px < ((nx - x) * (py - y)) / (ny - y) + x) inside = !inside;
        x = nx;
        y = ny;
      }
    }
    if (inside) return best < ON_BORDER_M ? 0 : -1;
    return best <= limit ? best : Infinity;
  }

  const answer = (reason, ids, region) => {
    const areas = ids.map((id) => details.get(id));
    return { sure: reason === "inside", reason, message: describe(reason, areas, borderM), region, areas };
  };

  /**
   * `areas` are the possible areas, best first. Only when `sure` is true may the first be used without asking.
   *  inside   in one area, and no other within border_m (the only `sure` one)
   *  border   in the first, but the others are within border_m
   *  overlap  in several at once, or on ground where nobody knows which of them it is
   *  nearby   in none, but these are the closest within nearby_m. Can be just one
   *  outside  in none, and none close: no areas
   */
  return function areaAt(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new TypeError("areaAt needs two numbers: latitude, longitude");
    const px = lon * SCALE;
    const py = lat * SCALE;
    const kx = (111320 * Math.cos((lat * Math.PI) / 180)) / SCALE; // metres per unit; within 1% anywhere on Earth
    const ky = 110574 / SCALE;
    const measure = (limit) =>
      pieces
        .map((piece) => ({ piece, d: distance(piece, px, py, kx, ky, limit) }))
        .filter(({ d }) => d <= limit)
        .sort((a, b) => Math.max(a.d, 0) - Math.max(b.d, 0));
    const unique = (list) => [...new Set(list.flatMap(({ piece }) => piece.ids))];

    const near = measure(borderM);
    const here = near.filter(({ d }) => d <= 0);
    const home = here.find(({ piece }) => piece.ids.length);
    if (home) {
      const ids = unique(near);
      // A point exactly on a border touches both sides, but that is not being inside both.
      const within = here.filter(({ d, piece }) => d < 0 && piece.ids.length);
      const overlap = within.length > 1 && unique(within).length > 1;
      const regions = [...new Set((overlap ? within : [home]).flatMap(({ piece }) => piece.regions))];
      const reason = overlap || home.piece.ids.length > 1 ? "overlap" : ids.length > 1 ? "border" : "inside";
      return answer(reason, ids, regions.length === 1 ? regions[0] : null);
    }

    if (!nearbyM || (mapsNobodys && !here.length)) return answer("outside", [], null);
    const region = here[0]?.piece.regions[0] ?? null;
    // The water can be one region's while the nearest land is another's: offer everything at least as near as its own.
    const close = measure(nearbyM).filter(({ piece }) => piece.ids.length);
    const own = close.find(({ piece }) => piece.regions.includes(region)) ?? close[0];
    if (!own) return answer("outside", [], region);
    return answer("nearby", unique(close.filter(({ d }) => d <= own.d + borderM)), region);
  };
}
