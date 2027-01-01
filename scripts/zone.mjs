// npm run zone 3.0738,101.5183  ->  which prayer-time zone is this? Reads only the files in zones/.
import { readFileSync } from "node:fs";
import { createZones } from "../src/zone.js";

const [lat, lon] = process.argv.slice(2).join(",").split(/[\s,]+/).map(Number);
if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
  console.error("Usage: npm run zone 3.0738,101.5183   (latitude first, as Google Maps copies it)");
  process.exit(1);
}
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
console.log(JSON.stringify(createZones(read("../zones/zones.json"), read("../zones/names.json"))(lat, lon), null, 2));
