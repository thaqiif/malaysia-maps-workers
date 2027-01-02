// Step 5: the files for search by name. See src/search.js for how they are read.
//
// usage: node build_search.mjs <search.jsonl> <assets dir> <index.json>
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { indexWords, tokenize } from "../src/search.js";

const MAX_BYTES = 48 * 1024;
// For the lists that are cut short.
const TOP_BYTES = 8 * 1024;
const PAIR_TOP_BYTES = 3 * 1024;

const [src, assets, indexPath] = process.argv.slice(2);
const out = `${assets}/search`;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Types and areas repeat endlessly, so rows hold their number in these lists.
const types = new Map();
const areas = new Map();
const numberIn = (list, value) => {
  if (!list.has(value)) list.set(value, list.size);
  return list.get(value);
};

const entries = readFileSync(src, "utf8").trimEnd().split("\n").map((line) => {
  const [name, type, id, lat, lon, area, importance, others] = JSON.parse(line);
  const shortId = id[0] + id.split("/")[1];
  const row = [name, numberIn(types, type), shortId, lat, lon, numberIn(areas, area), importance];
  if (others.length) row.push(others);
  const text = JSON.stringify(row);
  return {
    text,
    size: Buffer.byteLength(text) + 1,
    lat,
    lon,
    own: tokenize(name),
    importance,
    length: name.length,
    words: [...new Set([name, ...others].flatMap(indexWords))],
    area: indexWords(area),
  };
}).filter((e) => e.words.length); // a few names are only symbols, such as "?"

let files = 0;
let bytes = 0;
function write(text, number = ++files) {
  bytes += Buffer.byteLength(text);
  writeFileSync(`${out}/${number}.json`, text);
  return number;
}
const writeRows = (rows, number) => write(`[${Array.from(rows, (e) => e.text).join()}]`, number);

// Small groups share a file, which keeps the number of files down. Readers ignore what they did not ask for.
let shared = null;
function flush() {
  if (shared) writeRows(shared.rows, shared.number);
  shared = null;
}
function pack(rows) {
  let extra = 0;
  for (const e of rows) if (!shared?.rows.has(e)) extra += e.size;
  if (shared && shared.size + extra > MAX_BYTES) {
    flush();
    extra = sizeOf(rows);
  }
  shared ??= { number: ++files, rows: new Set(), size: 0 };
  for (const e of rows) shared.rows.add(e);
  shared.size += extra;
  return shared.number;
}
const sizeOf = (rows) => {
  let n = 0;
  for (const e of rows) n += e.size;
  return n;
};

/** The most important entries, those starting with the searched letters first. */
function packTop(rows, prefix, maxBytes) {
  // Close to how src/search.js ranks: short names and names starting with the word do well.
  const score = (e) => {
    const starts = e.own[0]?.startsWith(prefix);
    return e.importance / 2 + 3 / (e.own.length || 1) + (starts ? 1 : 0) + (starts && e.own.length === 1 ? 2 : 0) - e.length / 1000;
  };
  const top = [];
  let size = 0;
  for (const e of [...rows].sort((a, b) => score(b) - score(a))) {
    if ((size += e.size) > maxBytes) break;
    top.push(e);
  }
  return pack(top);
}

/** Maps first letters to files, splitting by one more letter while a group is too big. */
function buildTree(byWord, topBytes, onCommon) {
  const tree = {};
  const split = (prefix, words) => {
    const children = new Map();
    for (const w of words) {
      const key = w.length === prefix.length ? `${prefix}-` : w.slice(0, prefix.length + 1);
      if (!children.has(key)) children.set(key, []);
      children.get(key).push(w);
    }
    for (const [key, group] of [...children].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const rows = new Set(group.flatMap((w) => byWord.get(w)));
      const size = sizeOf(rows);
      if (size > MAX_BYTES) {
        tree[key] = -packTop(rows, key.replace("-", ""), topBytes);
        if (key.endsWith("-")) onCommon?.(group[0], rows);
        else split(key, group);
        continue;
      }
      tree[key] = pack(rows);
    }
  };
  split("", [...byWord.keys()]);
  return tree;
}

function group(rows, wordsOf) {
  const byWord = new Map();
  for (const e of rows) {
    for (const w of wordsOf(e)) {
      if (!byWord.has(w)) byWord.set(w, []);
      byWord.get(w).push(e);
    }
  }
  return byWord;
}

/** Cuts a group into full files by location: [west, south, east, north, file] in hundredths of a degree. */
function buildTiles(rows) {
  const tiles = [];
  const cut = (part, parts) => {
    const lats = part.map((e) => e.lat);
    const lons = part.map((e) => e.lon);
    const box = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
    if (parts === 1) {
      tiles.push([...box.map((v, i) => (i < 2 ? Math.floor(v * 100) : Math.ceil(v * 100))), pack(part)]);
      return;
    }
    const axis = box[2] - box[0] > box[3] - box[1] ? "lon" : "lat";
    part.sort((a, b) => a[axis] - b[axis]);
    const half = parts >> 1;
    const at = Math.round((part.length * half) / parts);
    cut(part.slice(0, at), half);
    cut(part.slice(at), parts - half);
  };
  cut([...rows], Math.ceil((sizeOf(rows) * 1.1) / MAX_BYTES));
  return tiles;
}

const byWord = group(entries, (e) => e.words);
const commonRows = [];
const words = buildTree(byWord, TOP_BYTES, (word, rows) => {
  // Searches never use the other spellings, such as "sri": they ask for "seri".
  if (tokenize(word)[0] === word) commonRows.push([word, rows]);
});
flush();
const wordFiles = files;
const common = {};
const used = { pairs: 0 };
for (const [word, rows] of commonRows) {
  const others = group(rows, (e) => new Set([...e.words, ...e.area].filter((w) => w !== word && tokenize(w)[0] === w)));
  const before = files;
  const pairs = buildTree(others, PAIR_TOP_BYTES);
  used.pairs += files - before;
  common[word] = { with: pairs, tiles: buildTiles(rows) };
}

const spelling = {};
const letters = new Map();
for (const [w, rows] of byWord) {
  if (!/^[a-z]{4,}$/.test(w)) continue;
  if (!letters.has(w[0])) letters.set(w[0], []);
  letters.get(w[0]).push([w, rows.length]);
}
for (const [letter, list] of letters) spelling[letter] = write(JSON.stringify(list));

flush();
const index = JSON.stringify({ count: entries.length, files, types: [...types.keys()], areas: [...areas.keys()], words, common, spelling });
writeFileSync(indexPath, index);
console.log(
  `${entries.length} names, ${byWord.size} words, ${commonRows.length} very common; ${files} files ` +
    `(${wordFiles} by word, ${used.pairs} by pair), ${(bytes / 1e6).toFixed(0)} MB, index ${(index.length / 1024).toFixed(0)} KB`,
);
