// Downloads the ready-made map data so nobody has to build it. Does nothing when the data is already here.
// `npm run data` builds it from OpenStreetMap instead. It copies the sets of areas too, in this script and not after it in
// package.json, because npm gives --force only to the last command.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const needed = ["public/cells", "public/types", "public/search", "src/index.json", "src/types.json", "src/search.json"];
if (needed.every((p) => existsSync(join(root, p))) && !process.argv.includes("--force")) {
  console.log("Map data is already here. To replace it with the latest release: npm run build -- --force");
  await import("./copy-areas.mjs");
  process.exit(0);
}

const url = process.env.MAP_DATA_URL || JSON.parse(readFileSync(join(root, "package.json"), "utf8")).config.dataUrl;
console.log(`Downloading map data from ${url}`);
const res = await fetch(url);
if (!res.ok) throw new Error(`The download failed with status ${res.status}`);
const archive = join(root, "map-data.tar.gz");
writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
rmSync(join(root, "public"), { recursive: true, force: true });
mkdirSync(join(root, "public"));
const { status } = spawnSync("tar", ["-xzf", "map-data.tar.gz"], { cwd: root, stdio: "inherit" });
rmSync(archive);
if (status !== 0) throw new Error("Could not unpack the map data");
for (const p of needed) if (!existsSync(join(root, p))) throw new Error(`The map data has no ${p}`);
console.log(`Ready: OpenStreetMap data from ${JSON.parse(readFileSync(join(root, "src/index.json"), "utf8")).osm_timestamp}`);
await import("./copy-areas.mjs");
