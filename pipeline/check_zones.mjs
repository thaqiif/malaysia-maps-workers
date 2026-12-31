// Used by check_zones.py: reads [lat, lon] doubles, writes [reason, zone bits 0-31, 32-63, 64-95] per point.
import { readFileSync, writeFileSync } from "node:fs";
import { createZones } from "../src/zone.js";

const [, , input, output, codes] = process.argv;
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const zoneAt = createZones(read("../zones/zones.json"), read("../zones/names.json"));
const bit = new Map(codes.split(",").map((code, i) => [code, i]));
const REASONS = { inside: 1, border: 2, split: 3, offshore: 4 };
const bytes = readFileSync(input);
const points = new Float64Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
const out = new Uint32Array(points.length * 2);
for (let i = 0; i < points.length / 2; i++) {
  const got = zoneAt(points[2 * i], points[2 * i + 1]);
  if (got.reason === "outside") continue;
  out[4 * i] = REASONS[got.reason];
  for (const { code } of got.zones) out[4 * i + 1 + (bit.get(code) >> 5)] |= 1 << (bit.get(code) & 31);
}
writeFileSync(output, out);
