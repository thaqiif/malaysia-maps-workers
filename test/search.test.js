// Search by name: known places, then a comparison with a search through every name there is.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { editDistance, rank, rawWords, search, tokenize } from "../src/search.js";
import worker from "../src/worker.js";

const folder = new URL("../public/search/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("../src/search.json", import.meta.url)));
const env = { ASSETS: { fetch: async (url) => new Response(readFileSync(new URL(`../public${url.pathname}`, import.meta.url))) } };
const get = async (query) => {
  const res = await worker.fetch(new Request(`https://x.test/search?${query}`), env);
  return { status: res.status, body: await res.json() };
};
const find = async (q, more = "") => (await get(`q=${encodeURIComponent(q)}${more}`)).body;

for (const [q, name, area] of [
  ["suria klcc", /^Suria KLCC$/, /Kuala Lumpur/],
  ["SURIA KL", /^Suria KLCC$/, /Kuala Lumpur/],
  ["petronas twin towers", /^Menara Berkembar Petronas$/, /Kuala Lumpur/],
  ["jln ampang", /^Jalan Ampang$/, /Kuala Lumpur/],
  ["kg baru", /^Kampung Baru$/, /./],
  ["kota baru", /^Kota Bharu$/, /Kelantan/],
  ["penang", /^Pulau Pinang$/, null],
  ["7-eleven ipoh", /^7-Eleven$/, /Ipoh, Perak/],
  ["taman sri muda shah alam", /^Taman Sri Muda$/, /Shah Alam/],
  ["smk damansara jaya", /Damansara Jaya$/, /Petaling Jaya/],
  ["mount kinabalu", /^Gunung Kinabalu$/, /Sabah/],
  ["槟城", /./, /Pulau Pinang/],
]) {
  test(`"${q}" finds ${name}`, async () => {
    const [first] = (await find(q)).results;
    assert.match(first.name, name);
    if (area) assert.match(first.area, area);
  });
}

test("typos are corrected, and said to be", async () => {
  const typo = await find("sunway pyrmid");
  assert.equal(typo.corrected, "sunway pyramid");
  assert.equal(typo.results[0].name, "Sunway Pyramid");
  assert.equal((await find("sunway pyramid")).corrected, null);
});
test("one word too many still finds the place", async () => {
  const body = await find("hospital besar kuala lumpur");
  assert.equal(body.partial, true);
  assert.ok(body.results.some((r) => r.name === "Hospital Kuala Lumpur"));
});
test("closer places come first when the caller says where they are", async () => {
  for (const [lat, lon, area] of [[4.5975, 101.0901, /Ipoh/], [1.4655, 103.7578, /Johor/]]) {
    const { results } = await find("7-eleven", `&lat=${lat}&lon=${lon}`);
    assert.match(results[0].area, area);
    assert.ok(results[0].distance_m < 2000);
  }
});
test("no match is an empty list", async () => {
  assert.deepEqual((await find("zzzzqq")).results, []);
  assert.deepEqual((await find("constructor __proto__ hasOwnProperty")).results, []);
});
test("bad searches are a 400", async () => {
  for (const q of ["", "q=", "q=%20", "q=!!!", `q=${"a".repeat(101)}`, "q=klcc&lat=3", "q=klcc&lat=x&lon=1", "q=klcc&limit=21"])
    assert.equal((await get(q)).status, 400, q);
});
test("words are split the same way for every spelling", () => {
  assert.deepEqual(tokenize("Jln. Sri Ma'mur"), ["jalan", "seri", "mamur"]);
  assert.deepEqual(tokenize("Café 槟城"), ["cafe", "槟", "城"]);
  assert.deepEqual(tokenize("toString"), ["tostring"]);
});
test("edit distance", () => {
  assert.equal(editDistance("ampnag", "ampang", 2), 1);
  assert.equal(editDistance("petrnas", "petronas", 2), 1);
  assert.equal(editDistance("klang", "kajang", 1), 2);
});

test("searches match a search through every name", async () => {
  const cache = new Map();
  const read = (file) => {
    if (!cache.has(file)) cache.set(file, JSON.parse(readFileSync(new URL(`${file}.json`, folder))));
    return cache.get(file);
  };
  const spelling = new Set(Object.values(index.spelling));
  assert.equal(readdirSync(folder).length, index.files);
  const all = new Map();
  for (let file = 1; file <= index.files; file++) {
    if (spelling.has(file)) continue;
    const rows = read(file);
    for (const row of rows) if (!all.has(row[2])) all.set(row[2], row);
  }
  assert.equal(all.size, index.count);

  // Repeatable sampling.
  let seed = 20270102;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const rows = [...all.values()];
  const cases = [];
  while (cases.length < 120) {
    const row = rows[random(rows.length)];
    const words = rawWords(row[0]);
    if (words.length < 2) continue;
    const kind = ["name", "name and area", "half typed", "near"][cases.length % 4];
    let text = row[0];
    if (kind === "name and area") text += ` ${index.areas[row[5]].split(", ")[0]}`;
    if (kind === "half typed") text = text.slice(0, -1);
    if (tokenize(text).length > 8 || !rawWords(text).length) continue;
    cases.push({ kind, text, near: kind === "near" ? { lat: row[3] + 0.01, lon: row[4] } : null });
  }
  const misses = {};
  const shown = [];
  for (const { kind, text, near } of cases) {
    const got = await search({ index, text, near, limit: 5, readFile: async (f) => read(f) });
    const [want] = rank(index, rows, [...new Set(tokenize(text))], near, 1);
    // Equally good answers may come in either order, so compare how good they are.
    const ok = want && got.scores[0] >= want.score - 1e-9;
    if (!ok) {
      misses[kind] = (misses[kind] ?? 0) + 1;
      shown.push(`${kind}: ${text} -> ${got.results[0]?.name}, want ${want?.row[0]}`);
    }
  }
  console.log({ searches: cases.length, misses, shown });
  assert.deepEqual(shown, []);
});

test("the files leave room under the free plan's limit of 20,000", () => {
  const files = readdirSync(new URL("../public/", import.meta.url), { recursive: true }).filter((f) => f.endsWith(".json"));
  assert.ok(files.length <= 18000, `${files.length} files: make them bigger (MAX_BYTES in the pipeline) before this hits 20,000`);
});
