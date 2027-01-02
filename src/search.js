// Search by name over the files written by pipeline/build_search.mjs, which splits words with tokenize() below.
//
// A word leads to one small file: the index maps its first letters to a file number. A positive number is a file with
// every match, a negative one is a file with only the most important matches. Words too common for one file
// ("jalan") are also filed by the other words around them ("jalan" + "ampang") and by location.
import { osmUrl } from "./lookup.js";

export const MAX_WORDS = 8;
const OSM = { n: "node", w: "way", r: "relation" };
const GEO_FILES = 2; // files read around the caller for a very common word

// Spellings that mean the same. Applied to names and searches alike, so either form finds the other.
const SAME = {
  jln: "jalan", jl: "jalan", lrg: "lorong", lrng: "lorong", tmn: "taman", kg: "kampung", kpg: "kampung", kampong: "kampung",
  bkt: "bukit", sg: "sungai", sgi: "sungai", bdr: "bandar", tg: "tanjung", tjg: "tanjung", tanjong: "tanjung",
  sri: "seri", bahru: "baru", bharu: "baru", baharu: "baru", malacca: "melaka", penang: "pulau pinang",
  kl: "kuala lumpur", jb: "johor baru", pj: "petaling jaya", kk: "kota kinabalu",
  sk: "sekolah kebangsaan", smk: "sekolah menengah kebangsaan", sjk: "sekolah jenis kebangsaan",
  sjkc: "sekolah jenis kebangsaan c", sjkt: "sekolah jenis kebangsaan t", "7eleven": "7 eleven",
};
const WORD = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}])+/gu;

/** The words as typed: lower case, without accents. Chinese has no spaces, so each character is a word. */
export function rawWords(text) {
  let s = text.toLowerCase();
  if (/[^\x00-\x7f]/.test(s)) s = s.normalize("NFKD").replace(/[\u0300-\u036f\u2018\u2019\u02bc]/g, "").normalize("NFC");
  s = s.replace(/['`]/g, "");
  return s.match(WORD) ?? [];
}
const expand = (words) => words.flatMap((w) => (Object.hasOwn(SAME, w) ? SAME[w].split(" ") : w));
export const tokenize = (text) => expand(rawWords(text));
/** Everything a name is filed under. The raw words let "penan" find Penang while it is being typed. */
export const indexWords = (text) => {
  const raw = rawWords(text);
  return [...new Set([...expand(raw), ...raw])];
};

/** Where to look for a word: its file, whether that holds every match, and whether the word is complete. */
function resolve(tree, word) {
  for (let i = 1; i <= word.length; i++) {
    const file = tree[word.slice(0, i)];
    if (!file) return null;
    if (file > 0) return { files: [file], complete: true };
  }
  const exact = tree[`${word}-`];
  const files = [Math.abs(tree[word])];
  if (exact) files.push(Math.abs(exact));
  return { files, complete: false, exact: exact > 0 ? exact : null };
}

function closestTiles(tiles, { lat, lon }) {
  const kx = Math.cos((lat * Math.PI) / 180);
  return tiles
    .map(([west, south, east, north, file]) => ({
      file,
      d: Math.hypot(Math.max(west / 100 - lon, 0, lon - east / 100) * kx, Math.max(south / 100 - lat, 0, lat - north / 100)),
    }))
    .sort((a, b) => a.d - b.d)
    .slice(0, GEO_FILES)
    .map((t) => t.file);
}

/** The files that together hold the matches for all the words, or [] when a word leads nowhere. */
export function plan(index, words, near) {
  const files = new Set();
  const found = words.map((w) => resolve(index.words, w));
  // A match has at least one of the words in its name. Find it through that word, whichever it is.
  words.forEach((word, i) => {
    const at = found[i];
    if (!at) return;
    if (at.complete) return files.add(at.files[0]);
    const common = Object.hasOwn(index.common, word) ? index.common[word] : null;
    const others = words.filter((w) => w !== word);
    if (!common) {
      // The start of several words, such as "pet". Its list of matches is cut short, but the whole word's is not.
      if (at.exact) files.add(at.exact);
      if (!others.length || i === words.length - 1) for (const f of at.files) files.add(f);
      return;
    }
    const pairs = others.map((w) => resolve(common.with, w));
    if (pairs.some((p) => !p)) return; // No name has both.
    const whole = pairs.find((p) => p.complete || p.exact);
    if (whole) files.add(whole.exact ?? whole.files[0]);
    else for (const f of (pairs.length ? pairs : [at]).flatMap((p) => p.files)) files.add(f);
    if (near && (!whole || whole.exact)) for (const f of closestTiles(common.tiles, near)) files.add(f);
  });
  return [...files];
}

/**
 * A quick test that rules out most names before the careful one: does the text hold some spelling of the word?
 * Words found in the area do not count as missing.
 */
function createFilter(words) {
  const spellings = words.map((w) => [
    w,
    ...Object.keys(SAME).filter((k) => SAME[k].split(" ").some((full) => full.startsWith(w))),
  ]);
  return (name, inArea, allowed) => {
      if (/[^\x00-\x7f]|['`]/.test(name)) return true;
    const text = name.toLowerCase();
    let missing = 0;
    for (let i = 0; i < words.length; i++) {
      if (!inArea[i] && !spellings[i].some((s) => text.includes(s)) && ++missing > allowed) return false;
    }
    return true;
  };
}

/** How well a name fits, or 0 when more words than allowed are missing from both the name and its area. */
function fit(words, name, area, allowed) {
  const own = tokenize(name);
  let sum = 0;
  let used = 0;
  let missing = 0;
  let inOrder = true;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    let best = 0;
    for (const o of own) {
      if (o === w) {
        best = 1;
        break;
      }
      if (o.startsWith(w)) best = 0.7;
    }
    if (best) used++;
    else {
      if (area.some((a) => a === w)) best = 0.5;
      else if (area.some((a) => a.startsWith(w))) best = 0.4;
      else if (rawWords(name).some((r) => r.startsWith(w))) {
        best = 0.7;
        used++;
      } else if (++missing > allowed) return 0;
    }
    if (own[i] !== w && !(i === words.length - 1 && own[i]?.startsWith(w))) inOrder = false;
    sum += best;
  }
  if (!used || (missing && used < 2)) return 0;
  const whole = inOrder && own.length === words.length && own[own.length - 1] === words[words.length - 1];
  return (4 * sum) / words.length + 3 * Math.min(1, used / own.length) + (whole ? 3 : inOrder ? 1 : 0);
}

export function rank(index, rows, words, near, limit, allowed = 0) {
  const possible = createFilter(words);
  const kx = near && 111320 * Math.cos((near.lat * Math.PI) / 180);
  const areas = new Map();
  const out = [];
  for (const row of rows) {
    const [name, , , lat, lon, area, importance, others] = row;
    if (!areas.has(area)) {
      const list = indexWords(index.areas[area]);
      areas.set(area, { list, has: words.map((w) => list.some((a) => a.startsWith(w))) });
    }
    const { list, has } = areas.get(area);
    let score = possible(name, has, allowed) ? fit(words, name, list, allowed) : 0;
    for (const other of others ?? []) {
      if (possible(other, has, allowed)) score = Math.max(score, fit(words, other, list, allowed) * 0.9);
    }
    if (!score) continue;
    const d = near ? Math.hypot((lon - near.lon) * kx, (lat - near.lat) * 110574) : null;
    score += importance * 0.5;
    if (near) score += Math.max(0, 6 - 2.5 * Math.log10(1 + d / 1000));
    out.push({ row, score, d });
  }
  return out
    .sort((a, b) => b.score - a.score || a.row[0].length - b.row[0].length || (a.row[2] < b.row[2] ? -1 : 1))
    .slice(0, limit);
}

/** Edits between two words, counting swapped neighbours as one. Gives up above max. */
export function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1);
      row.push(v);
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    before = last;
    last = row;
  }
  return last[b.length];
}

/** The closest known word with the same first letter, or the word itself. */
async function correct(index, word, readFile) {
  const file = index.spelling[word[0]];
  if (!file || word.length < 4 || /\d/.test(word)) return word;
  const known = await readFile(file);
  const max = word.length < 8 ? 1 : 2;
  const own = known.find(([w]) => w === word)?.[1] ?? 0;
  let best = null;
  for (const [w, count] of known) {
    if (w === word || w.length < 4 || Math.abs(w.length - word.length) > max) continue;
    if (own && count < own * 20) continue; // A real word, unless it is itself a rare typo of a common one.
    const d = editDistance(word, w, best ? best.d : max);
    if (d <= max && (!best || d < best.d || (d === best.d && count > best.count))) best = { w, d, count };
  }
  return best?.w ?? word;
}

export async function search({ index, text, near, limit, readFile }) {
  let firstRows = null;
  const attempt = async (words) => {
    const files = await Promise.all(plan(index, words, near).map(readFile));
    const rows = new Map();
    for (const file of files) for (const row of file) rows.set(row[2], row);
    if (!firstRows) firstRows = rows;
    return rank(index, rows.values(), words, near, limit);
  };
  const unique = (words) => [...new Set(words)].slice(0, MAX_WORDS);
  const raw = unique(rawWords(text));
  const words = unique(tokenize(text));
  let corrected = null;
  let hits = await attempt(words);
  // "suria kl": not Kuala Lumpur, but KLCC half typed.
  if (!hits.length && raw.join() !== words.join()) hits = await attempt(raw);
  if (!hits.length) {
    const fixed = [];
    for (const w of words) fixed.push(await correct(index, w, readFile));
    if (fixed.join() !== words.join()) {
      hits = await attempt(unique(fixed));
      if (hits.length) corrected = fixed.join(" ");
    }
  }
  // "hospital besar kuala lumpur" is mapped as "Hospital Kuala Lumpur": let one word of several go.
  const partial = !hits.length && words.length > 2;
  if (partial) hits = rank(index, firstRows.values(), words, near, limit, 1);
  return {
    corrected,
    partial: partial && hits.length > 0,
    scores: hits.map((h) => h.score),
    results: hits.map(({ row: [name, type, id, lat, lon, area], d }) => ({
      name,
      type: index.types[type],
      area: index.areas[area] || null,
      lat,
      lon,
      ...(near && { distance_m: Math.round(d) }),
      osm: osmUrl(`${OSM[id[0]]}/${id.slice(1)}`),
    })),
  };
}
