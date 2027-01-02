// Your own areas: from a GeoJSON file to an answer, here and over the web.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fromGeoJSON } from "../scripts/geojson.mjs";
import { createAreas } from "../src/areas.js";
import worker from "../src/worker.js";

const example = JSON.parse(readFileSync(new URL("../examples/delivery-zones.geojson", import.meta.url)));
const build = (data, options) => {
  const { borders, names } = fromGeoJSON(data, options);
  return createAreas(borders, names);
};
const ids = (got) => [got.reason, ...got.areas.map((a) => a.id)];
const box = (w, s, e, n) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
const feature = (properties, coordinates, type = "Polygon") => ({ type: "Feature", properties, geometry: { type, coordinates } });
const collection = (...features) => ({ type: "FeatureCollection", features });

test("the example file", () => {
  const areaAt = build(example);
  assert.deepEqual(areaAt(3.15, 101.69), {
    sure: true,
    reason: "inside",
    message: "This point is in City centre (Kuala Lumpur).",
    region: "Kuala Lumpur",
    areas: [{ id: "KL-A", name: "City centre", region: "Kuala Lumpur", fee_rm: 5, same_day: true }],
  });
  assert.deepEqual(ids(areaAt(3.1425, 101.7025)), ["outside"]); // the hole
  assert.deepEqual(ids(areaAt(3.15, 101.7298)), ["border", "KL-A", "KL-B"]);
  assert.deepEqual(ids(areaAt(3.16, 101.765)), ["overlap", "KL-B", "KL-C"]);
  for (const lon of [101.62, 101.52]) assert.deepEqual(ids(areaAt(3.07, lon)), ["inside", "SG-A"]);
  assert.deepEqual(ids(areaAt(3.07, 101.57)), ["outside"]);
});

test("exactly on a shared border is the border, not an overlap", () => {
  const areaAt = build(example);
  const got = areaAt(3.15, 101.73);
  assert.deepEqual(ids(got), ["border", "KL-A", "KL-B"]);
  assert.equal(got.region, "Kuala Lumpur");
  assert.deepEqual(ids(areaAt(3.16, 101.76)), ["border", "KL-B", "KL-C"]); // in B, on or beside the edge of C
  assert.deepEqual(ids(areaAt(3.16, 101.7601)), ["overlap", "KL-B", "KL-C"]);
  const read = (file) => JSON.parse(readFileSync(new URL(`../areas/prayer-zones/${file}.json`, import.meta.url)));
  const corner = createAreas(read("borders"), read("names"))(3.12783, 101.64504);
  assert.equal(corner.reason, "border");
  assert.ok(corner.region);
});

test("tiny parts are left out, and an area cannot jump across the 180° line", () => {
  const tiny = [box(5, 5, 5.000001, 5.000001)];
  const { skipped, borders } = fromGeoJSON(collection(feature({ id: 1, name: "A" }, [[box(1, 1, 2, 2)], tiny, tiny], "MultiPolygon")));
  assert.deepEqual([skipped, borders.areas.length], [2, 1]);
  const jump = (...ring) => () => fromGeoJSON(collection(feature({ id: 1, name: "A" }, [ring])));
  assert.throws(jump([179, 1], [-179, 1], [-179, 2], [179, 2], [179, 1]), /180° line, split the area in two/);
  assert.throws(jump(...box(-180, -90, 180, 90)), /add a point in between/);
  const world = [[-180, -90], [0, -90], [180, -90], [180, 90], [0, 90], [-180, 90], [-180, -90]];
  assert.deepEqual(ids(build(collection(feature({ id: 1, name: "A" }, [world])))(3, 101)), ["inside", "1"]);
});

test("the distances can be changed", () => {
  assert.deepEqual(ids(build(example, { border: 0 })(3.15, 101.7298)), ["inside", "KL-A"]);
  const wide = build(example, { nearby: 5000 });
  assert.deepEqual(ids(wide(3.1425, 101.7025)), ["nearby", "KL-A"]);
  assert.equal(wide(3.07, 101.57).sure, false);
  assert.deepEqual(ids(wide(3.5, 101.57)), ["outside"]);
});

test("parts of one area that overlap do not cancel out, and features with one id are one area", () => {
  const both = [[box(1, 1, 2, 2)], [box(1.5, 1, 3, 2)]];
  assert.deepEqual(ids(build(collection(feature({ id: "a", name: "A" }, both, "MultiPolygon")))(1.5, 1.7)), ["inside", "a"]);
  const two = both.map((polygon) => feature({ id: 7, name: "A" }, polygon));
  for (const lon of [1.2, 1.7, 2.5]) assert.deepEqual(ids(build(collection(...two))(1.5, lon)), ["inside", "7"]);
});

test("random points: the same as the textbook definition", () => {
  // Stars with a hole, anywhere on Earth, some overlapping.
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const star = (lon, lat, size) => {
    const ring = Array.from({ length: 40 }, (_, i) => {
      const r = size * (0.4 + 0.6 * random());
      return [lon + r * Math.cos((i * Math.PI) / 20), lat + r * Math.sin((i * Math.PI) / 20)];
    });
    return [...ring, ring[0]];
  };
  const inside = (ring, x, y) => {
    let hit = false;
    for (let i = 1; i < ring.length; i++) {
      const [[ax, ay], [bx, by]] = [ring[i - 1], ring[i]];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  };
  const seen = {};
  for (const [lon, lat] of [[101, 3], [-70, -33], [10, 60], [-120, 48]]) {
    const shapes = Array.from({ length: 6 }, () => {
      const at = [lon + random(), lat + random()];
      return [star(...at, 0.5), star(...at, 0.15)];
    });
    const areaAt = build(collection(...shapes.map((s, i) => feature({ id: `s${i}`, name: `S${i}` }, s))), { border: 0 });
    for (let n = 0; n < 2000; n++) {
      const [x, y] = [lon - 0.5 + 2 * random(), lat - 0.5 + 2 * random()];
      const want = shapes.flatMap(([outer, hole], i) => (inside(outer, x, y) && !inside(hole, x, y) ? [`s${i}`] : []));
      const got = areaAt(y, x);
      assert.deepEqual(got.areas.map((a) => a.id), want, `${y},${x}`);
      seen[got.reason] = (seen[got.reason] ?? 0) + 1;
    }
  }
  for (const reason of ["inside", "overlap", "outside"]) assert.ok(seen[reason] > 500, JSON.stringify(seen));
});

test("files that cannot work are refused, saying what is wrong", () => {
  const ok = [box(1, 1, 2, 2)];
  for (const [data, options, message] of [
    [{}, {}, /not GeoJSON/],
    [collection(), {}, /not GeoJSON/],
    [collection(feature({ KOD: 1, name: "A" }, ok)), {}, /Feature 1 has no "id". It has: KOD, name/],
    [collection(feature({ id: 1, NAMA: "A" }, ok)), {}, /no "name". It has: id, NAMA/],
    [collection(feature({ id: 1, name: "A" }, [1, 1], "Point")), {}, /is a Point/],
    [collection({ type: "Feature", properties: { id: 1, name: "A" }, geometry: null }), {}, /without a shape/],
    [collection(feature({ id: 1, name: "A" }, [])), {}, /empty shape/],
    [collection(feature({ id: 1, name: "A" }, [box(1, 1, 2, 2).slice(0, 4)])), {}, /not closed/],
    [collection(feature({ id: 1, name: "A" }, [[[1, 1], [2, 2], [1, 1]]])), {}, /at least 4 points/],
    [collection(feature({ id: 1, name: "A" }, [box(3.1, 101.1, 3.2, 101.2)])), {}, /Longitude comes first/],
    [collection(feature({ id: 1, name: "A" }, [box(410000, 340000, 411000, 341000)])), {}, /WGS84/],
    [collection(feature({ id: 1, name: "A" }, [box("1", 1, 2, 2)])), {}, /is not a \[longitude, latitude\]/],
    [collection(feature({ id: 1, name: "A" }, [box(1, 1, 1.000001, 1.000001)])), {}, /smaller than a metre, so nothing is left/],
    [collection(feature({ id: 1, name: "A" }, ok), feature({ id: "1", name: "B" }, ok)), {}, /Two different areas have the id "1"/],
    [{ ...collection(feature({ id: 1, name: "A" }, ok)), crs: { properties: { name: "urn:ogc:def:crs:EPSG::3168" } } }, {}, /EPSG::3168/],
  ])
    assert.throws(() => fromGeoJSON(data, options), message);
  const { names } = fromGeoJSON(collection(feature({ KOD: "x", NAMA: "A", NEGERI: "B", list: [1] }, ok)), { id: "KOD", name: "NAMA", region: "NEGERI" });
  assert.deepEqual(names.areas, { x: { name: "A", region: "B" } });
  assert.throws(() => createAreas({ areas: [[["y"], [], []]] }, names), /no area "y"/);
});

test("the command makes a set, and does not overwrite one unasked", (t) => {
  const set = "test-only-set";
  const folder = new URL(`../areas/${set}/`, import.meta.url);
  const notJson = join(tmpdir(), `not-json-${process.pid}.geojson`);
  t.after(() => {
    rmSync(folder, { recursive: true, force: true });
    rmSync(notJson, { force: true });
  });
  const root = new URL("..", import.meta.url);
  const run = (script, ...args) => spawnSync(process.execPath, [`scripts/${script}.mjs`, ...args], { cwd: root, encoding: "utf8" });
  const file = "examples/delivery-zones.geojson";
  assert.match(run("add-areas", file, set).stdout, /4 areas, 1 KB/);
  assert.match(run("find", set, "3.15,101.69").stdout, /"fee_rm": 5/);
  assert.match(run("add-areas", file, set, "--name", "my name").stderr, /exists already[^]*npm run add-areas -- examples\/delivery-zones.geojson test-only-set --name 'my name' --replace/);
  assert.match(run("add-areas", file, set, "--replace", "--id", "name").stdout, /Note: "name" is now the id, so the file's own "id" property is left out/);
  assert.equal(run("add-areas", file, set, "--replace", "--border", "0").status, 0);
  assert.match(run("find", set, "3.15,", "101.7298").stdout, /"inside"/);
  writeFileSync(notJson, "nope");
  for (const [args, message] of [[[], /Usage/], [[file, "../x"], /small letters/], [["nope.geojson", "x"], /no file/], [[notJson, "x"], /not JSON/], [[file, "x", "--border", "-5"], /border/]]) {
    const { status, stderr } = run("add-areas", ...args);
    assert.equal(status, 1);
    assert.match(stderr, message);
  }
  assert.ok(!existsSync(new URL("../areas/x/", import.meta.url)));
  assert.equal(run("find", "../src", "3,101").status, 1);
});

const reads = [];
const env = {
  ASSETS: {
    async fetch(url) {
      reads.push(url.pathname);
      const file = new URL(`../public${url.pathname}`, import.meta.url);
      return existsSync(file) ? new Response(readFileSync(file)) : new Response(null, { status: 404 });
    },
  },
};
const get = async (path, init) => {
  const res = await worker.fetch(new Request(`https://x.test${path}`, init), env);
  return { status: res.status, body: await res.json() };
};

test("over the web: which area, and the lists", async () => {
  const short = await get("/3.0738,101.5183/in/prayer-zones");
  assert.equal(short.status, 200);
  const { attribution, ...rest } = short.body;
  assert.match(attribution, /OpenStreetMap/);
  assert.deepEqual(rest, {
    lat: 3.0738,
    lon: 101.5183,
    set: "prayer-zones",
    sure: true,
    reason: "inside",
    message: "This point is in Petaling (Selangor).",
    region: "Selangor",
    areas: [{ id: "SGRPT", code: "SGR03", name: "Petaling", region: "Selangor" }],
  });
  reads.length = 0;
  assert.deepEqual(await get("/in?lat=3.0738&lon=101.5183&set=prayer-zones"), short);
  assert.deepEqual(reads, []); // kept in memory
  const singapore = await get("/1.436,103.786/in/prayer-zones/");
  assert.equal(singapore.status, 200);
  assert.equal(singapore.body.reason, "outside");

  const { body } = await get("/areas");
  const listed = body.sets.find((s) => s.set === "prayer-zones");
  assert.equal(listed.count, 69);
  assert.deepEqual((await get("/areas/")).body, body);
  const full = await get("/areas/prayer-zones");
  assert.equal(full.body.areas.length, 69);
  assert.deepEqual(full.body.areas.find((a) => a.id === "SGRPT"), rest.areas[0]);
});

test("over the web: bad requests", async () => {
  for (const path of ["/3.07,101.5/in/nope", "/3.07,101.5/in/constructor", "/3.07,101.5/in/../index", "/in?lat=3&lon=101", "/in?set=prayer-zones", "/x,101.5/in/prayer-zones", "/areas/nope", "/areas?set="])
    assert.ok([400, 404].includes((await get(path)).status), path);
  assert.equal((await get("/3.07,101.5/in/nope")).status, 400);
  assert.equal((await get("/in?lat=3&lon=101&set=prayer-zones", { method: "POST" })).status, 405);
});
