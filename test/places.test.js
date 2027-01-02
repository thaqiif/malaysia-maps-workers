// Known places, as a person would check them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import worker from "../src/worker.js";

const env = {
  ASSETS: {
    async fetch(url) {
      try {
        return new Response(readFileSync(new URL(`../public${url.pathname}`, import.meta.url)));
      } catch {
        return new Response(null, { status: 404 });
      }
    },
  },
};
const get = async (path, init) => {
  const res = await worker.fetch(new Request(`https://x.test${path}`, init), env);
  return { status: res.status, body: await res.json() };
};
const at = (lat, lon) => get(`/reverse?lat=${lat}&lon=${lon}`);

for (const [label, lat, lon, state] of [
  ["Petronas Towers", 3.1579, 101.7116, "Kuala Lumpur"],
  ["Putra Mosque", 2.9361, 101.6893, "Putrajaya"],
  ["Johor Bahru city", 1.4655, 103.7578, "Johor"],
  ["George Town", 5.4141, 100.3288, "Pulau Pinang"],
  ["Langkawi", 6.3265, 99.8432, "Kedah"],
  ["Kota Bharu", 6.1254, 102.2386, "Kelantan"],
  ["Kuching", 1.5574, 110.344, "Sarawak"],
  ["Miri, beside Brunei", 4.3995, 113.9914, "Sarawak"],
  ["Limbang, between two parts of Brunei", 4.75, 115.0, "Sarawak"],
  ["Kota Kinabalu", 5.9804, 116.0735, "Sabah"],
  ["Tawau, beside Indonesia", 4.2448, 117.8912, "Sabah"],
  ["Labuan", 5.2831, 115.2308, "Labuan"],
]) {
  test(`${label} is in ${state}`, async () => {
    const { status, body } = await at(lat, lon);
    assert.equal(status, 200);
    assert.equal(body.state, state);
  });
}

for (const [label, lat, lon] of [
  ["Woodlands, Singapore", 1.4382, 103.789],
  ["Bandar Seri Begawan", 4.8903, 114.9401],
  ["Hat Yai, Thailand", 7.0086, 100.4747],
  ["Batam, Indonesia", 1.1301, 104.0529],
  ["London", 51.5, -0.12],
  ["the pole", 90, 0],
  ["the date line", 0, 180],
]) {
  test(`${label} is outside`, async () => assert.equal((await at(lat, lon)).status, 404));
}

test("bad input is a 400", async () => {
  for (const q of ["", "?lat=3", "?lat=&lon=", "?lat=abc&lon=101", "?lat=91&lon=101", "?lat=3&lon=181", "?lat=1e1&lon=101"])
    assert.equal((await get(`/reverse${q}`)).status, 400, q);
});
test("lng and long are accepted", async () => {
  for (const k of ["lng", "long"]) assert.equal((await get(`/reverse?lat=3.1579&${k}=101.7116`)).status, 200);
});
test("a missing cell is a 500, not 'outside'", async () => {
  const broken = { ASSETS: { fetch: async () => new Response(null, { status: 404 }) } };
  const res = await worker.fetch(new Request("https://x.test/reverse?lat=3.1579&lon=101.7116"), broken);
  assert.equal(res.status, 500);
});
test("/try is a page that only talks to this Worker", async () => {
  const res = await worker.fetch(new Request("https://x.test/try"), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /^text\/html/);
  assert.match(res.headers.get("content-security-policy"), /connect-src 'self'/);
  assert.match(await res.text(), /<title>Malaysia maps tester/);
});
test("other paths and methods", async () => {
  assert.equal((await get("/nope")).status, 404);
  assert.equal((await get("/reverse", { method: "POST" })).status, 405);
});
test("display_name names the city, not the island", async () => {
  assert.match((await at(5.4141, 100.3288)).body.display_name, /George Town.*Pulau Pinang, Malaysia$/);
});

const post = (body) => get("/batch", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

test("batch answers in order and matches single lookups", async () => {
  const points = [[1.4655, 103.7578], [51.5, -0.12], [5.4141, 100.3288], [1.4655, 103.7578], [1.4382, 103.789]]
    .map(([lat, lon]) => ({ lat, lon }));
  const { status, body } = await post({ points: [...points, { lat: "x", lon: 1 }, null] });
  assert.equal(status, 200);
  assert.equal(body.results.length, 7);
  for (const i of [0, 2, 3]) {
    const { data_date, attribution, ...single } = (await at(points[i].lat, points[i].lon)).body;
    assert.deepEqual(body.results[i], single);
  }
  for (const i of [1, 4]) assert.match(body.results[i].error, /outside Malaysia/);
  for (const i of [5, 6]) assert.match(body.results[i].error, /decimal degrees/);
});
test("batch rejects bad bodies", async () => {
  const p = { lat: 3, lon: 101 };
  for (const b of ["", "nope", "null", {}, { points: [] }, { points: p }, { points: Array(101).fill(p) }, "x".repeat(40000)])
    assert.equal((await post(b)).status, 400);
  assert.equal((await post({ points: Array(100).fill(p) })).status, 200);
  assert.equal((await get("/batch")).status, 405);
});
test("nearby understands aliases, plain names and full names", async () => {
  const find = async (type) => (await get(`/nearby?lat=3.1579&lon=101.7116&radius=5000&type=${type}`)).body;
  const petrol = await find("petrol");
  assert.ok(petrol.count > 3);
  // A plain word covers that type under every kind, e.g. amenity/bank and office/bank.
  assert.deepEqual((await find("amenity/fuel")).results, petrol.results);
  const { types } = await find("atm,bank");
  for (const t of ["amenity/atm", "amenity/bank"]) assert.ok(types.includes(t));
  assert.ok(types.every((t) => /\/(atm|bank)$/.test(t)));
  assert.ok((await find("mosque")).count > 3);
});
test("nearby rejects bad input", async () => {
  for (const q of ["", "&type=", "&type=unicorn", "&type=constructor", "&type=a,b,c,d,e,f", "&type=atm&radius=0",
    "&type=atm&radius=50001", "&type=atm&limit=51", "&type=atm&limit=x"])
    assert.equal((await get(`/nearby?lat=3.1579&lon=101.7116${q}`)).status, 400, q);
  assert.equal((await get("/nearby?type=atm")).status, 400);
});
test("every alias points to real types", async () => {
  const { body } = await get("/types");
  const known = new Set(body.types.map((t) => t.type));
  for (const [alias, keys] of Object.entries(body.aliases)) for (const k of keys) assert.ok(known.has(k), `${alias}: ${k}`);
});
test("place details are included, with web links only", async () => {
  const { body } = await get("/nearby?lat=3.1579&lon=101.7116&type=food&limit=50");
  assert.ok(body.results.some((r) => r.details?.opening_hours));
  for (const r of body.results) if (r.details?.website) assert.match(r.details.website, /^https?:\/\//);
});
test("a file that fails at first is retried", async () => {
  let calls = 0;
  const flaky = {
    ASSETS: {
      fetch: async (url) => {
        calls++;
        if (calls === 1) throw new Error("network");
        return calls === 2 ? new Response("busy", { status: 503 }) : env.ASSETS.fetch(url);
      },
    },
  };
  const res = await worker.fetch(new Request("https://x.test/reverse?lat=3.1579&lon=101.7116"), flaky);
  assert.equal(res.status, 200);
  assert.equal(calls, 3);
});

test("short addresses give the same answers as long ones", async () => {
  const same = async (short, long) => {
    const [a, b] = [await get(short), await get(long)];
    assert.equal(a.status, 200, short);
    assert.deepEqual(a, b, short);
  };
  const point = "lat=3.1579&lon=101.7116";
  for (const p of ["/3.1579,101.7116", "/3.1579,%20101.7116", "/3.1579%2C101.7116", "/3.1579,101.7116/"])
    await same(p, `/reverse?${point}`);
  await same("/3.1579,101.7116/petrol", `/nearby?${point}&type=petrol`);
  await same("/3.1579,101.7116/amenity/fuel", `/nearby?${point}&type=amenity/fuel`);
  await same("/3.1579,101.7116/atm,bank?radius=500&limit=3", `/nearby?${point}&type=atm,bank&radius=500&limit=3`);
});
test("bad short addresses are refused", async () => {
  for (const p of ["/3.1579,", "/,101.7", "/a,b", "/101.7116,3.1579", "/3,101,5", "/3.1579,101.7116/unicorn"])
    assert.equal((await get(p)).status, 400, p);
  for (const p of ["/3.1579", "/%E0%A4%A,1"]) assert.equal((await get(p)).status, 404, p);
  assert.equal((await get("/1.4382,103.789")).status, 404);
});
test("batch takes comma-separated points", async () => {
  const { body } = await post({ points: ["1.4655,103.7578", "5.4141, 100.3288", "nope", "1,2,3"] });
  assert.equal(body.results[0].state, "Johor");
  assert.equal(body.results[1].state, "Pulau Pinang");
  for (const i of [2, 3]) assert.ok(body.results[i].error);
});

test("a point just across the border names the nearest Malaysian town", async () => {
  const golok = await get("/6.0171607,101.9109893");
  assert.equal(golok.status, 404);
  assert.equal(golok.body.nearest_town.name, "Rantau Panjang");
  assert.match(golok.body.hint, /Rantau Panjang, \d+(\.\d)? km away$/);
  const { data_date, attribution, results } = (await post({ points: ["6.0171607,101.9109893"] })).body;
  assert.deepEqual(results[0], golok.body);
  assert.equal((await get("/51.5,-0.12")).body.hint, undefined);
});
