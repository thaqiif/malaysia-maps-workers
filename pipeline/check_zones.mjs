// Used by check_zones.py: reads [lat, lon] doubles, writes [reason, zone bits 0-31, 32-63, 64-95] per point.
import { readFileSync, writeFileSync } from "node:fs";
import { createAreas } from "../src/areas.js";

const [, , input, output, codes] = process.argv;
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const zoneAt = createAreas(read("../areas/prayer-zones/borders.json"), read("../areas/prayer-zones/names.json"));
const bit = new Map(codes.split(",").map((code, i) => [code, i]));
const REASONS = { inside: 1, border: 2, overlap: 3, nearby: 4 };
const bytes = readFileSync(input);
const points = new Float64Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
const out = new Uint32Array(points.length * 2);
for (let i = 0; i < points.length / 2; i++) {
  const got = zoneAt(points[2 * i], points[2 * i + 1]);
  if (got.reason === "outside") continue;
  out[4 * i] = REASONS[got.reason];
  for (const { id } of got.areas) out[4 * i + 1 + (bit.get(id) >> 5)] |= 1 << (bit.get(id) & 31);
}
writeFileSync(output, out);
