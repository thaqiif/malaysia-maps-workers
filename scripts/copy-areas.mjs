// Puts every set in areas/ where the Worker can read it. Runs before each deployment and test.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createAreas } from "../src/areas.js";

const from = new URL("../areas/", import.meta.url);
const to = new URL("../public/areas/", import.meta.url);
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
const sets = readdirSync(from, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort();
const index = {};
for (const set of sets) {
  if (!/^[a-z0-9-]+$/.test(set)) throw new Error(`areas/${set}: a set's name can only have small letters, numbers and dashes`);
  const read = (file) => JSON.parse(readFileSync(new URL(`${set}/${file}`, from)));
  const names = read("names.json");
  createAreas(read("borders.json"), names); // a broken set should stop the deployment, not the Worker
  mkdirSync(new URL(`${set}/`, to));
  for (const file of ["borders.json", "names.json"]) copyFileSync(new URL(`${set}/${file}`, from), new URL(`${set}/${file}`, to));
  index[set] = { title: names.title, about: names.about, count: Object.keys(names.areas).length };
}
writeFileSync(new URL("index.json", to), JSON.stringify(index));
console.log(`Sets of areas: ${sets.join(", ") || "none"}`);
