// GeoJSON -> the two files src/areas.js reads. Used by add-areas.mjs.
const SCALE = 1e5;

/** A ring as [[box], "x,y,dx,dy,..."], or null when nothing is left of it after rounding to about a metre. */
function packRing(ring, where) {
  if (!Array.isArray(ring) || ring.length < 4) throw new Error(`${where}: a border needs at least 4 points`);
  const points = [];
  for (const [i, at] of ring.entries()) {
    const [lon, lat] = Array.isArray(at) ? at : [];
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error(`${where}: ${JSON.stringify(at)} is not a [longitude, latitude]`);
    if (Math.abs(lon) > 180 || Math.abs(lat) > 90)
      throw new Error(`${where}: [${lon}, ${lat}] is not a [longitude, latitude] in degrees. Longitude comes first, and the file must use WGS84 (EPSG:4326)`);
    if (i && Math.abs(lon - ring[i - 1][0]) > 180)
      throw new Error(`${where}: the border jumps from longitude ${ring[i - 1][0]} to ${lon}. If it crosses the 180° line, split the area in two there. If it really is that wide, add a point in between`);
    const point = [Math.round(lon * SCALE), Math.round(lat * SCALE)];
    const last = points.at(-1);
    if (point[0] !== last?.[0] || point[1] !== last?.[1]) points.push(point);
  }
  const [first, last] = [ring[0], ring.at(-1)];
  if (first[0] !== last[0] || first[1] !== last[1]) throw new Error(`${where}: the border is not closed (its last point must be its first)`);
  if (points.length < 4) return null;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const low = (values) => values.reduce((a, b) => Math.min(a, b));
  const high = (values) => values.reduce((a, b) => Math.max(a, b));
  const steps = points.map(([x, y], i) => (i ? [x - points[i - 1][0], y - points[i - 1][1]] : [x, y]));
  return [[low(xs), low(ys), high(xs), high(ys)], steps.join(",")];
}

/**
 * Options: id, name, region = the property to take each from; border, nearby = metres.
 * `skipped` counts the parts left out for being smaller than about a metre.
 * Every other text, number or true/false property is kept and comes back in the answers.
 */
export function fromGeoJSON(data, options = {}) {
  const { id: idKey = "id", name: nameKey = "name", region: regionKey = "region", border = 50, nearby = 0, title } = options;
  const features = data?.type === "Feature" ? [data] : data?.features;
  if (!Array.isArray(features) || !features.length) throw new Error("This is not GeoJSON with features in it");
  const crs = data.crs?.properties?.name;
  if (crs && !/CRS84|4326/.test(crs)) throw new Error(`The file uses ${crs}. Convert it to WGS84 (EPSG:4326) first`);

  const areas = {};
  const pieces = [];
  let skipped = 0;
  features.forEach((feature, i) => {
    const properties = feature?.properties ?? {};
    const pick = (key) => (Object.hasOwn(properties, key) ? properties[key] : undefined);
    const text = (value) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
    const has = `It has: ${Object.keys(properties).join(", ") || "no properties"}`;
    const id = text(pick(idKey) ?? (idKey === "id" ? feature?.id : undefined));
    if (!id) throw new Error(`Feature ${i + 1} has no "${idKey}". ${has}. Choose one with --id`);
    const name = text(pick(nameKey));
    if (!name) throw new Error(`Feature ${i + 1} (${id}) has no "${nameKey}". ${has}. Choose one with --name`);
    const region = text(pick(regionKey));

    const { type, coordinates } = feature.geometry ?? {};
    if (type !== "Polygon" && type !== "MultiPolygon") throw new Error(`Feature ${i + 1} (${id}) is a ${type ?? "feature without a shape"}. Only Polygon and MultiPolygon work`);
    if (!Array.isArray(coordinates) || !coordinates.length) throw new Error(`Feature ${i + 1} (${id}) has an empty shape`);

    const area = { name, ...(region && { region }) };
    for (const [key, value] of Object.entries(properties)) {
      if ([idKey, nameKey, regionKey, "id", "name", "region"].includes(key)) continue;
      if (["string", "number", "boolean"].includes(typeof value)) area[key] = value;
    }
    // One area can be several features, such as islands, but then they must agree.
    if (Object.hasOwn(areas, id) && JSON.stringify(areas[id]) !== JSON.stringify(area)) throw new Error(`Two different areas have the id "${id}"`);
    Object.defineProperty(areas, id, { value: area, enumerable: true, configurable: true, writable: true });

    // Each polygon apart, so that two that overlap do not cancel each other out.
    for (const polygon of type === "Polygon" ? [coordinates] : coordinates) {
      const where = `Feature ${i + 1} (${id})`;
      if (!Array.isArray(polygon) || !polygon.length) throw new Error(`${where} has an empty shape`);
      const [outer, ...holes] = polygon.map((ring) => packRing(ring, where));
      if (outer) pieces.push([[id], region ? [region] : [], [outer, ...holes.filter(Boolean)]]);
      else skipped++;
    }
  });
  const kept = new Set(pieces.map(([[id]]) => id));
  for (const id of Object.keys(areas)) if (!kept.has(id)) throw new Error(`The area "${id}" is smaller than a metre, so nothing is left of it`);
  return {
    skipped,
    borders: { areas: pieces },
    names: { title: title ?? "", about: "", credit: "", border_m: border, nearby_m: nearby, areas },
  };
}
