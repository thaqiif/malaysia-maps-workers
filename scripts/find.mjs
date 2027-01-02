// npm run find prayer-zones 3.0738,101.5183  ->  which area of that set is this? Reads only the files in areas/.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createAreas } from "../src/areas.js";

const root = new URL("../areas/", import.meta.url);
const [set = "", ...rest] = process.argv.slice(2);
const [lat, lon] = rest.join(",").split(/[\s,]+/).map(Number);
const known = /^[a-z0-9-]+$/.test(set) && existsSync(new URL(`${set}/borders.json`, root));
if (!known || !Number.isFinite(lat) || !Number.isFinite(lon)) {
  console.error("Usage: npm run find prayer-zones 3.0738,101.5183   (latitude first, as Google Maps copies it)");
  console.error("South of the equator, add -- first: npm run find -- my-set -16.5,179.5");
  console.error(`Sets: ${readdirSync(root).join(", ")}`);
  process.exit(1);
}
const read = (file) => JSON.parse(readFileSync(new URL(`${set}/${file}`, root)));
console.log(JSON.stringify(createAreas(read("borders.json"), read("names.json"))(lat, lon), null, 2));
