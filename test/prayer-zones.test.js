// The zones file against the map's own unsimplified borders, and against the official zone descriptions.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createAreas } from "../src/areas.js";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const names = read("../areas/prayer-zones/names.json");
const lookUp = createAreas(read("../areas/prayer-zones/borders.json"), names);
/** The answer with only the ids of its zones. */
const zoneAt = (lat, lon) => {
  const got = lookUp(lat, lon);
  return { sure: got.sure, reason: got.reason, state: got.region, zones: got.areas.map((z) => z.id) };
};
const table = read("../areas/prayer-zones/table.json");
const splits = Object.values(read("../areas/prayer-zones/splits.json").splits).flat();
const truth = read("./prayer-zones-truth.json");
const same = (a, b) => a.length === b.length && b.every((x) => a.includes(x));

test("every place, random point and border point gets the zone its district is in", () => {
  const seen = { inside: 0, border: 0, overlap: 0, nearby: 0, outside: 0 };
  let flipped = 0;
  for (const [name, lat, lon, codes, state] of truth) {
    const got = zoneAt(lat, lon);
    const at = `${name} ${lat},${lon}: ${JSON.stringify(got)} wanted ${codes}`;
    seen[got.reason]++;
    // "Safe to use" must never be wrong, however close the border is.
    if (got.reason === "inside" && codes?.length) assert.ok(same(got.zones, codes), at);
    // Everywhere else the right zone must be among the choices.
    else if (got.reason !== "outside" && codes?.length) assert.ok(codes.every((c) => got.zones.includes(c)), at);
    // Only a point on the very edge of the country or on the waterline may flip.
    else if (codes?.length || (codes === null && got.reason !== "outside") || got.reason === "inside") flipped++;
    if (got.state && state && got.reason !== "border") assert.equal(got.state, state, at);
  }
  console.log(seen, { flipped, points: truth.length });
  assert.ok(flipped < 40, `${flipped} points changed sides at the country's edge`);
});

test("every district in the table is reachable, and every zone is in the table", () => {
  const codes = new Set([...Object.values(table.states), ...Object.values(table.districts).flatMap(Object.values), ...splits.map((s) => s.codes)].flat());
  assert.equal(codes.size, 69);
  const districts = Object.values(table.districts).flatMap(Object.keys);
  const hit = new Set(truth.filter((t) => t[5]).map((t) => `${t[4]}/${t[5]}`));
  assert.equal(hit.size, districts.length);
});

test("known places", () => {
  const cases = [
    [3.0738, 101.5183, ["SGRPT"]], // Shah Alam, Seksyen 14
    [3.0449, 101.4456, ["SGR03"]], // Klang
    [2.9935, 101.7874, ["SGRHL"]], // Kajang
    [3.1579, 101.7116, ["WLY01"]], // KLCC
    [2.9264, 101.6964, ["WLY01"]], // Putrajaya
    [5.4141, 100.3288, ["PNG01"]], // George Town
    [1.5575, 110.3440, ["SWK08"]], // Kuching
    [3.4850, 102.3490, ["PHG03"]], // Mentakab
    [4.4210, 101.3870, ["PHG06"]], // Ringlet
    [5.9804, 116.0735, ["SBH07"]], // Kota Kinabalu
  ];
  for (const [lat, lon, want] of cases) assert.deepEqual(zoneAt(lat, lon).zones, want, `${lat},${lon}`);
});

test("places the official lists name, inside districts of another zone", () => {
  const cases = [
    [2.447, 104.521, "JHR01"], [2.58, 104.33, "JHR01"], [2.431, 103.84, "JHR02"], // Aur, Pemanggil; Mersing
    [2.819, 104.16, "PHG01"], [3.065, 103.081, "PHG02"], [2.899, 102.914, "PHG02"], [2.633, 103.03, "PHG02"], [2.664, 103.618, "PHG07"], [2.815, 103.487, "PHG07"], // Tioman, Muadzam Shah, Keratong, Kuala Rompin
    [5.431, 101.13, "PRK03"], [5.109, 100.968, "PRK03"], [5.706, 100.999, "PRK03"], [5.558, 101.415, "PRK04"], // Gerik, Lenggong, Pengkalan Hulu; Banun
    [4.93, 102.183, "KTN01"], [4.879, 101.965, "KTN02"], [4.632, 101.46, "KTN02"], // Chiku; Gua Musang, Lojing
    [5.787, 100.434, "KDH07"], [5.82, 100.477, "KDH02"], [5.795, 100.372, "KDH02"], // Jerai; Gurun, Yan
    [4.862, 100.793, "PRK07"], [4.855, 100.744, "PRK06"], // Bukit Larut; Taiping
    [6.075, 116.559, "SBH06"], [5.986, 116.574, "SBH07"], [5.951, 116.666, "SBH07"], // Kinabalu; Kundasang, Ranau
    [3.424, 101.793, "PHG06"], [3.717, 101.741, "PHG06"], [3.332, 101.858, "PHG05"], [3.351, 101.791, "PHG05"], [3.349, 101.821, "PHG05"], // highlands
    [3.52, 101.913, "PHG04"], [3.795, 101.856, "PHG04"], // Bentong, Raub
    [5.45, 119.121, "SBH03"], [5.51, 118.287, "SBH01"], [5.589, 117.847, "SBH01"], [5.42, 117.942, "SBH01"], [5.022, 118.328, "SBH03"], // Tambisan, Sukau; Lahad Datu
    [4.365, 118.104, "SBH04"], [4.418, 117.776, "SBH04"], // Balung, Merotai
    [3.748, 115.46, "SWKBR"], [3.978, 115.62, "SWKBR"], [4.957, 115.506, "SWK09"], [4.86, 115.408, "SWK01"], // Bario, Ba'kelalan, Merapok; Lawas
    [1.872, 114.314, "SWKBL"], [2.283, 113.126, "SWKKP"], [4.394, 113.988, "SWK02"], [4.487, 114.91, "SWK01"], [4.889, 115.208, "SWK01"], // Long Busang; Nanga Merit, Miri, Nanga Medamit, Sundar
    [1.66, 111.037, "SWK07"], [1.618, 111.293, "SWK06"], [2.821, 111.706, "SWK04"], [2.674, 111.534, "SWK05"], [1.14, 111.118, "SWK06"], // Maludam, Pusa, Igan, Matu, Pantu
  ];
  for (const [lat, lon, want] of cases) {
    const got = zoneAt(lat, lon);
    assert.ok(got.zones[0] === want && got.reason !== "overlap", `${lat},${lon} ${want}: ${JSON.stringify(got)}`);
  }
});

test("where nobody has settled the line it asks; neighbours and bad input get nothing", () => {
  const asks = [
    [3.399, 101.77, ["PHG05", "PHG06", "PHG04"]], // Gohtong Jaya
    [6.0053, 116.5425, ["SBH07", "SBH06"]], // Kinabalu Park headquarters
    [1.428, 110.326, ["SWK08", "SWK07"]], // Kota Padawan
    [1.25, 111.04, ["SWK06", "SWK07"]], // Ulu Sebuyau
    [5.202, 118.05, ["SBH01", "SBH02"]], // the interior south of the Kinabatangan
    [4.946, 102.401, ["KTN01", "KTN02"]], // FELDA Aring
    [2.876, 103.26, ["PHG07", "PHG02"]], // between Keratong and Kuala Rompin
    [5.475, 101.202, ["PRK03", "PRK04"]], // Felda Bersia
    [3.708, 101.722, ["SGRHS", "PHG06"]], // the Selangor side of Bukit Fraser
    [4.8905, 115.35, ["SWK01", "SWK09"]], // Punang
    [4.5537, 115.4877, ["SWK01", "SWK09", "SWKBR"]], // Long Sukang
    [4.25, 115.583, ["SWK01", "SWKBR"]], // Long Semado
    [3.7375, 115.5087, ["SWKBR", "SWK02"]], // Pa Umor, near Bario
    [3.95, 115.3, ["SWK01", "SWKBR"]], // the south of Limbang
    [1.5717, 114.4202, ["SWKKP", "SWKBL"]], // Long Singut
  ];
  for (const [lat, lon, zones] of asks) {
    const got = zoneAt(lat, lon);
    assert.ok(got.reason === "overlap" && zones.every((z) => got.zones.includes(z)), `${lat},${lon}: ${JSON.stringify(got)}`);
  }
  // The nearest land is another state's: both are offered.
  const at = (lat, lon) => {
    const { zones, reason, state } = zoneAt(lat, lon);
    return { zones, reason, state };
  };
  assert.deepEqual(at(5.34, 115.3369), { zones: ["WLY02", "SBH09"], reason: "nearby", state: "Sabah" });
  assert.deepEqual(zoneAt(4.9912, 115.4409).zones.toSorted(), ["SBH09", "SWK01", "SWK09"]);
  assert.deepEqual(at(5.91, 102.74), { zones: ["TRG02"], reason: "nearby", state: null }); // off Pulau Perhentian
  const outside = { zones: [], reason: "outside", state: null };
  assert.deepEqual(at(1.4360, 103.7860), outside); // Woodlands, Singapore
  assert.deepEqual(at(6.0220, 101.9640), outside); // Su-ngai Kolok, Thailand
  assert.deepEqual(at(4.9031, 114.9398), outside); // Bandar Seri Begawan
  assert.deepEqual(at(0, 0), outside);
  assert.throws(() => zoneAt(Number.NaN, 101), TypeError);
  assert.throws(() => zoneAt("3.07", "101.5"), TypeError);
  assert.ok(names.border_m >= 200);
});

test("the answer explains itself", () => {
  assert.deepEqual(lookUp(3.0738, 101.5183), {
    sure: true,
    reason: "inside",
    message: "This point is in Petaling (Selangor).",
    region: "Selangor",
    areas: [{ id: "SGRPT", code: "SGR03", name: "Petaling", region: "Selangor" }],
  });
  for (const [name, lat, lon] of truth) {
    const got = lookUp(lat, lon);
    assert.equal(got.sure, got.reason === "inside", name);
    assert.ok(!got.sure || got.areas.length === 1, name);
    assert.ok(got.areas.every((z) => z?.name && z.region && got.message.includes(z.name)), `${name}: ${got.message}`);
    assert.ok(!/undefined|null/.test(got.message), got.message);
  }
});

test("every zone has a name, and the guide lists it", () => {
  const codes = new Set(read("../areas/prayer-zones/borders.json").areas.flatMap(([c]) => c));
  assert.deepEqual(Object.keys(names.areas).toSorted(), [...codes].toSorted());
  const official = Object.values(names.areas).map((z) => z.code);
  assert.equal(new Set(official).size, 69);
  for (const code of official) assert.match(code, /^[A-Z]{3}\d\d$/);
  const guide = readFileSync(new URL("../docs/prayer-zones.md", import.meta.url), "utf8");
  for (const [id, z] of Object.entries(names.areas)) {
    const row = `| \`${z.code}\` | ${z.name} | \`${id}\` |`;
    assert.ok(guide.includes(row), `docs/prayer-zones.md needs the row: ${row}`);
  }
});
