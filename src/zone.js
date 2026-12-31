// Which prayer-time zone a coordinate is in, from zones/zones.json (pipeline/build_zones.py). Pure: no I/O, no network,
// so a bot can carry the file and never send a location anywhere.
const SCALE = 1e5;
/** Phone GPS and the map are both a little off, so this close to another zone the user should choose. */
export const NEAR_M = 300;
/** Jetties, water villages and boats: how far off a district the nearest one still answers. */
export const OFFSHORE_M = 5000;

function segmentDistance(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Prepare the file once; then `zoneAt(lat, lon)` per point. */
export function createZones(data) {
  const areas = data.areas.map(([codes, states, rings]) => ({
    codes,
    states,
    rings: rings.map((path) => {
      let x = path[0];
      let y = path[1];
      const box = [x, y, x, y];
      for (let i = 2; i < path.length; i += 2) {
        x += path[i];
        y += path[i + 1];
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
      return { path, box };
    }),
  }));

  /** Metres to the area, 0 when inside; Infinity when further than `limit`. */
  function distance(area, px, py, kx, ky, limit) {
    let best = Infinity;
    let inside = false;
    for (const { path, box } of area.rings) {
      if (py < box[1] - limit / ky || py > box[3] + limit / ky) continue;
      if (px < box[0] - limit / kx || px > box[2] + limit / kx) continue;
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
    if (inside) return 0;
    return best <= limit ? best : Infinity;
  }

  /**
   * Null outside Malaysia. Otherwise `zones`, nearest first, and why. Only `inside` may be used without asking:
   *  inside   one zone, and no other within NEAR_M
   *  border   inside the first, but the others are within NEAR_M
   *  split    no official source settles which of these it is
   *  offshore at sea: the zones of the nearest land. Can be one zone, or none further out than OFFSHORE_M
   */
  return function zoneAt(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const px = lon * SCALE;
    const py = lat * SCALE;
    const kx = (111320 * Math.cos((lat * Math.PI) / 180)) / SCALE;
    const ky = 110574 / SCALE;
    const measure = (limit) =>
      areas
        .map((area) => ({ area, d: distance(area, px, py, kx, ky, limit) }))
        .filter(({ d }) => d <= limit)
        .sort((a, b) => a.d - b.d);
    const near = measure(NEAR_M);
    const home = near.find(({ d }) => d === 0)?.area;
    if (!home) return null;
    const unique = (list) => [...new Set(list.flatMap(({ area }) => area.codes))];

    if (home.codes.length === 0) {
      const state = home.states[0] ?? null;
      // The waters are one state's, but the nearest land can be another's: offer everything at least as near as its own.
      const off = measure(OFFSHORE_M).filter(({ area }) => area.codes.length);
      const own = off.find(({ area }) => area.states.includes(state)) ?? off[0];
      const zones = unique(off.filter(({ d }) => d <= own.d + NEAR_M));
      return { zones, reason: "offshore", state };
    }
    const zones = unique([{ area: home }, ...near]);
    const reason = home.codes.length > 1 ? "split" : zones.length > 1 ? "border" : "inside";
    return { zones, reason, state: home.states.length === 1 ? home.states[0] : null };
  };
}
