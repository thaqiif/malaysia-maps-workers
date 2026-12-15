// Checks every answer against a brute-force search of the whole dataset (pipeline/make_truth.py).
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { createGrid } from "../src/grid.js";
import { lookup } from "../src/lookup.js";
import { findNearby } from "../src/nearby.js";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const index = read("../src/index.json");
const truth = read("./truth.json").points;
const findCell = createGrid(index);
const TOLERANCE_M = 4; // 1-2 m of simplification, 1 m of rounding, 1 m of reporting
const CAPS = { road: 5000, place: 50000, town: 50000, address: 100, postcode: 1000 };

function answer(lat, lon) {
  const cell = findCell(lat, lon);
  return cell && lookup(read(`../public/cells/${cell.z}/${cell.x}/${cell.y}.json`), cell, lat, lon);
}
const id = (f) => f.osm.replace("https://www.openstreetmap.org/", "");

test("the index and the deployed cells agree", () => {
  const splits = new Set(index.splits);
  let leaves = 0;
  const visit = (z, x, y) => {
    if (!splits.has(`${z}/${x}/${y}`)) {
      leaves++;
      return assert.ok(existsSync(new URL(`../public/cells/${z}/${x}/${y}.json`, import.meta.url)), `${z}/${x}/${y}`);
    }
    for (const i of [0, 1, 2, 3]) visit(z + 1, 2 * x + (i & 1), 2 * y + (i >> 1));
  };
  for (const root of index.roots) visit(index.min_zoom, ...root.split("/").map(Number));
  const files = readdirSync(new URL("../public/cells/", import.meta.url), { recursive: true });
  assert.equal(files.filter((f) => f.endsWith(".json")).length, leaves);
});

test(`${truth.length} points match brute force`, () => {
  const bad = [];
  let skipped = 0;
  const distances = {};
  for (const t of truth) {
    const where = `${t.lat},${t.lon}`;
    if (t.border_m < 3) {
      skipped++;
      continue;
    }
    const got = answer(t.lat, t.lon);
    if (!!got !== t.malaysia) {
      bad.push(`${where}: in Malaysia should be ${t.malaysia}`);
      continue;
    }
    if (!got) continue;
    const edge = new Set(t.admin_edge);
    const clear = (ids) => ids.filter((i) => !edge.has(i)).sort().join();
    const admin = clear(got.boundaries.filter((b) => b.level > 2).map(id));
    if (admin !== clear(t.admin)) bad.push(`${where}: boundaries ${admin} != ${clear(t.admin)}`);
    for (const [key, cap] of Object.entries(CAPS)) {
      const d = got[key === "road" ? key : `nearest_${key}`]?.distance_m;
      if (d === undefined ? t[key] < cap - TOLERANCE_M : Math.abs(d - t[key]) > TOLERANCE_M)
        bad.push(`${where}: ${key} ${d} m != ${t[key]} m`);
      distances[key] = (distances[key] ?? 0) + (d !== undefined);
    }
    // Nearby is limited to 10, so compare sorted distances; inside is compared exactly, bar edges.
    const inside = new Set(got.inside.map(id));
    for (const [d, i] of t.poi) if (d === 0 && !inside.has(i)) {
      if (!got.nearby.some((n) => id(n) === i && n.distance_m <= TOLERANCE_M)) bad.push(`${where}: not inside ${i}`);
    }
    const all = new Map(t.poi.map(([d, i]) => [i, d]));
    for (const i of inside) if (!(all.get(i) <= TOLERANCE_M)) bad.push(`${where}: wrongly inside ${i}`);
    const want = t.poi.filter(([d, i]) => d <= 300 - TOLERANCE_M && !inside.has(i)).slice(0, 10);
    if (got.nearby.length < want.length) bad.push(`${where}: ${got.nearby.length} nearby, want ${want.length}`);
    want.forEach(([d], n) => {
      if (got.nearby[n] && Math.abs(got.nearby[n].distance_m - d) > TOLERANCE_M)
        bad.push(`${where}: nearby #${n} ${got.nearby[n].distance_m} m != ${d} m`);
    });
  }
  console.log({ points: truth.length, skipped_on_border: skipped, answered: distances });
  assert.deepEqual(bad.slice(0, 20), [], `${bad.length} mismatches`);
});

test("nearby searches match brute force", async () => {
  const types = read("../src/types.json");
  const bad = [];
  let hits = 0;
  let reads = 0;
  let most = 0;
  const cases = read("./truth.json").nearby;
  for (const t of cases) {
    let n = 0;
    const got = await findNearby({
      types, keys: [t.type], lat: t.lat, lon: t.lon, radius: t.radius, limit: 20,
      readFile: async (path) => (n++, read(`../public${path}`)),
    });
    reads += n;
    most = Math.max(most, n);
    hits += got.length;
    const where = `${t.type} within ${t.radius} of ${t.lat},${t.lon}`;
    // Matches right on the radius may fall either way.
    const sure = t.distances.filter((d) => d < t.radius - 2).length;
    if (got.length < sure || got.length > t.distances.length) bad.push(`${where}: ${got.length}, want ${sure}`);
    got.forEach((g, i) => {
      if (Math.abs(g.distance_m - t.distances[i]) > 2) bad.push(`${where}: #${i} ${g.distance_m} != ${t.distances[i]}`);
    });
  }
  console.log({ searches: cases.length, hits, files_read_mean: (reads / cases.length).toFixed(1), files_read_max: most });
  assert.ok(hits > 1000);
  assert.deepEqual(bad.slice(0, 20), [], `${bad.length} mismatches`);
});
