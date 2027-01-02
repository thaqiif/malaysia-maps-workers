// npm run add-areas my-borders.geojson delivery-zones  ->  areas/delivery-zones/, ready to ask. See docs/your-own-areas.md.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createAreas } from "../src/areas.js";
import { fromGeoJSON } from "./geojson.mjs";

const USAGE = `Usage: npm run add-areas my-borders.geojson delivery-zones

Options, after a --, such as: npm run add-areas -- my-borders.geojson delivery-zones --id CODE
  --id CODE       the property with each area's own code   (default: id)
  --name LABEL    the property with its name               (default: name)
  --region STATE  the property with a larger region        (default: region, may be missing)
  --border 50     ask when another area is this close, in metres
  --nearby 0      outside every area, offer the nearest within this many metres
  --replace       overwrite a set that exists, including changes made to its names.json`;

const metres = (value, flag) => {
  if (!/^\d{1,6}$/.test(value)) throw new Error(`--${flag} must be a whole number of metres`);
  return Number(value);
};

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      id: { type: "string" }, name: { type: "string" }, region: { type: "string" },
      border: { type: "string", default: "50" }, nearby: { type: "string", default: "0" }, replace: { type: "boolean" },
    },
  });
  const [file, set, ...extra] = positionals;
  if (!file || !set || extra.length) throw new Error(USAGE);
  if (!/^[a-z0-9-]{1,50}$/.test(set)) throw new Error(`"${set}" can only have small letters, numbers and dashes`);
  const folder = new URL(`../areas/${set}/`, import.meta.url);
  if (existsSync(folder) && !values.replace) throw new Error(`areas/${set} exists already. Add --replace to overwrite it`);

  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (err) {
    throw new Error(err.code === "ENOENT" ? `There is no file ${file}` : `${file} is not JSON: ${err.message}`);
  }
  const { id, name, region } = values;
  const border = metres(values.border, "border");
  const { borders, names } = fromGeoJSON(data, { id, name, region, border, nearby: metres(values.nearby, "nearby"), title: set });
  createAreas(borders, names);
  mkdirSync(folder, { recursive: true });
  const text = JSON.stringify(borders);
  writeFileSync(new URL("borders.json", folder), text);
  writeFileSync(new URL("names.json", folder), `${JSON.stringify(names, null, 2)}\n`);
  const kb = Math.ceil(Buffer.byteLength(text) / 1024);
  console.log(`areas/${set}: ${Object.keys(names.areas).length} areas, ${kb} KB. Try: npm run find ${set} LATITUDE,LONGITUDE`);
  if (kb > 5000) console.log("That is large. Simplify the borders first, for example at https://mapshaper.org, to keep answers fast");
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
