import index from "./index.json" with { type: "json" };
import types from "./types.json" with { type: "json" };
import names from "./search.json" with { type: "json" };
import { createAreas } from "./areas.js";
import { createGrid } from "./grid.js";
import { lookup } from "./lookup.js";
import { ALIASES, createTypeResolver, findNearby } from "./nearby.js";
import { rawWords, search } from "./search.js";

const findCell = createGrid(index);
const resolveType = createTypeResolver(types);

const QUERY_LENGTH = 100;
const BATCH_LIMIT = 100;
const BATCH_BYTES = 32 * 1024;
const HINT_M = 100_000; // how far outside Malaysia the nearest town is still worth naming
const BATCH_READERS = 4; // cells held in memory at once
const ABOUT = {
  data_date: index.osm_timestamp,
  attribution: "© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright",
};
const AREA_CACHE = { "cache-control": "public, max-age=3600" }; // your own areas may change more often than the map
const CACHE = { "cache-control": "public, max-age=86400" };

class BadRequest extends Error {}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", ...headers },
  });
}

/** A coordinate from a query string or a JSON body, or null. */
function parseCoordinate(value, max) {
  if (typeof value === "string" && !/^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/.test(value)) return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const n = Number(value);
  return Math.abs(n) <= max ? n : null;
}

/** Accepts "3.1579,101.7116" or an object with lat and lon. */
function parsePoint(raw) {
  if (typeof raw === "string") {
    const [lat, lon, ...extra] = raw.split(",");
    return extra.length ? null : parsePoint({ lat, lon });
  }
  if (!raw || typeof raw !== "object") return null;
  const { lat, lon, lng, long } = raw;
  const point = { lat: parseCoordinate(lat, 90), lon: parseCoordinate(lon ?? lng ?? long, 180) };
  return point.lat === null || point.lon === null ? null : point;
}

function requirePoint(q) {
  const point = parsePoint(Object.fromEntries(q));
  if (!point) throw new BadRequest("Use latitude,longitude in decimal degrees, e.g. /3.1579,101.7116");
  return point;
}

function parseInteger(q, key, fallback, max) {
  const raw = q.get(key);
  if (raw === null) return fallback;
  const n = /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
  if (n < 1 || n > max) throw new BadRequest(`${key} must be a whole number from 1 to ${max}`);
  return n;
}

/**
 * Every file the indexes point to is deployed with them, so a miss is our fault, not "no data". Right after a
 * deployment a file can fail briefly while it spreads across Cloudflare, so try again before giving up.
 */
async function readAsset(env, url, path) {
  let problem;
  for (const wait of [0, 100, 400]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      const file = await env.ASSETS.fetch(new URL(path, url));
      if (file.ok) return await file.json();
      problem = `status ${file.status}`;
      await file.body?.cancel();
    } catch (err) {
      problem = err;
    }
  }
  throw new Error(`Could not read ${path}: ${problem}`);
}

const cellPath = ({ z, x, y }) => `/cells/${z}/${x}/${y}.json`;

/** The answer for a point outside Malaysia, with a hint when it is just across the border. */
function outside(lat, lon) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  let nearest = null;
  for (const [name, type, tLat, tLon] of index.towns ?? []) {
    const d = Math.hypot((tLon - lon) * kx, (tLat - lat) * 110574);
    if (d <= HINT_M && !(d >= nearest?.distance_m)) nearest = { name, type, lat: tLat, lon: tLon, distance_m: d };
  }
  const error = "This location is outside Malaysia";
  if (!nearest) return { error, lat, lon };
  nearest.distance_m = Math.round(nearest.distance_m);
  const km = nearest.distance_m < 10000 ? (nearest.distance_m / 1000).toFixed(1) : Math.round(nearest.distance_m / 1000);
  return { error, hint: `The nearest Malaysian town is ${nearest.name}, ${km} km away`, lat, lon, nearest_town: nearest };
}

async function reverse(url, env) {
  const { lat, lon } = requirePoint(url.searchParams);
  const cell = findCell(lat, lon);
  const result = cell && lookup(await readAsset(env, url, cellPath(cell)), cell, lat, lon);
  if (!result) return json(outside(lat, lon), 404);
  return json({ lat, lon, ...result, ...ABOUT }, 200, CACHE);
}

async function readLimited(request, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new BadRequest(`The body must be under ${maxBytes / 1024} KB`);
    chunks.push(chunk);
  }
  return new Blob(chunks).text();
}

async function batch(request, url, env) {
  const text = await readLimited(request, BATCH_BYTES);
  let points;
  try {
    points = JSON.parse(text)?.points;
  } catch {
    // Reported below.
  }
  if (!Array.isArray(points) || points.length < 1 || points.length > BATCH_LIMIT) {
    throw new BadRequest(`Send {"points": ["3.1579,101.7116", ...]} with 1 to ${BATCH_LIMIT} points`);
  }

  // Points in the same cell share one read.
  const results = new Array(points.length);
  const groups = new Map();
  points.forEach((raw, i) => {
    const point = parsePoint(raw);
    if (!point) return (results[i] = { error: "Use latitude,longitude in decimal degrees" });
    const cell = findCell(point.lat, point.lon);
    if (!cell) return (results[i] = outside(point.lat, point.lon));
    const path = cellPath(cell);
    if (!groups.has(path)) groups.set(path, { cell, path, members: [] });
    groups.get(path).members.push({ i, ...point });
  });

  const queue = [...groups.values()];
  const reader = async () => {
    for (let group = queue.pop(); group; group = queue.pop()) {
      const doc = await readAsset(env, url, group.path);
      for (const { i, lat, lon } of group.members) {
        const result = lookup(doc, group.cell, lat, lon);
        results[i] = result ? { lat, lon, ...result } : outside(lat, lon);
      }
    }
  };
  await Promise.all(Array.from({ length: BATCH_READERS }, reader));
  return json({ results, ...ABOUT });
}

async function nearby(url, env) {
  const q = url.searchParams;
  const { lat, lon } = requirePoint(q);
  const radius = parseInteger(q, "radius", 2000, 50000);
  const limit = parseInteger(q, "limit", 20, 50);
  const words = (q.get("type") ?? "").split(",").filter((w) => w.trim());
  if (words.length < 1 || words.length > 5) throw new BadRequest("Give 1 to 5 types, e.g. /3.1579,101.7116/petrol or /3.1579,101.7116/atm,bank");
  const keys = new Set();
  for (const word of words) {
    const matches = resolveType(word);
    if (!matches.length) throw new BadRequest(`Unknown type "${word.trim().slice(0, 50)}". See /types for the list`);
    for (const key of matches) keys.add(key);
  }
  const results = await findNearby({
    types,
    keys: [...keys],
    lat,
    lon,
    radius,
    limit,
    readFile: (path) => readAsset(env, url, path),
  });
  return json({ lat, lon, types: [...keys], radius_m: radius, count: results.length, results, ...ABOUT }, 200, CACHE);
}

async function searchByName(url, env) {
  const q = url.searchParams;
  const text = (q.get("q") ?? "").trim();
  if (text.length > QUERY_LENGTH || !rawWords(text).length) {
    throw new BadRequest(`Give a name of up to ${QUERY_LENGTH} characters, e.g. /search?q=suria+klcc`);
  }
  const near = ["lat", "lon", "lng", "long"].some((k) => q.has(k)) ? requirePoint(q) : null;
  const limit = parseInteger(q, "limit", 10, 20);
  const { corrected, partial, results } = await search({
    index: names,
    text,
    near,
    limit,
    readFile: (file) => readAsset(env, url, `/search/${file}.json`),
  });
  return json({ query: text, corrected, partial, count: results.length, results, ...ABOUT }, 200, CACHE);
}

const setIndex = (env, url) => readAsset(env, url, "/areas/index.json");

async function requireSet(env, url) {
  const set = url.searchParams.get("set") ?? "";
  if (!Object.hasOwn(await setIndex(env, url), set)) throw new BadRequest(`Unknown set "${set.slice(0, 50)}". See /areas for the list`);
  return set;
}

/** A set is read when somebody first asks about it, then kept for as long as this copy of the Worker lives. */
const openSets = new Map();
async function openSet(env, url, set) {
  const open = openSets.get(set);
  if (open) return open;
  const [borders, names] = await Promise.all(["borders", "names"].map((file) => readAsset(env, url, `/areas/${set}/${file}.json`)));
  const opened = { areaAt: createAreas(borders, names), credit: names.credit };
  openSets.set(set, opened);
  return opened;
}

/** The point's area in one of the sets in areas/. Outside all of them is an answer too, not an error. */
async function inSet(url, env) {
  const { lat, lon } = requirePoint(url.searchParams);
  const set = url.searchParams.get("set");
  const { areaAt, credit } = await openSet(env, url, openSets.has(set) ? set : await requireSet(env, url));
  return json({ lat, lon, set, ...areaAt(lat, lon), ...(credit && { attribution: credit }) }, 200, AREA_CACHE);
}

/** Every set, or with ?set= everything in one: what to show when a person should choose from the full list. */
async function listAreas(url, env) {
  if (!url.searchParams.has("set")) {
    const sets = Object.entries(await setIndex(env, url)).map(([set, about]) => ({ set, ...about }));
    return json({ sets }, 200, AREA_CACHE);
  }
  const set = await requireSet(env, url);
  const { areas, credit, border_m, nearby_m, ...about } = await readAsset(env, url, `/areas/${set}/names.json`);
  const list = Object.entries(areas).map(([id, area]) => ({ id, ...area }));
  return json({ set, ...about, areas: list, ...(credit && { attribution: credit }) }, 200, AREA_CACHE);
}

function listTypes() {
  const counts = Object.entries(types)
    .map(([type, { count }]) => ({ type, count }))
    .sort((a, b) => b.count - a.count);
  return json({ aliases: ALIASES, types: counts, ...ABOUT }, 200, CACHE);
}

const usage = () =>
  json({
    endpoints: {
      "GET /3.1579,101.7116": "What is at this location",
      "POST /batch": `The same for up to ${BATCH_LIMIT} points: {"points": ["3.1579,101.7116"]}`,
      "GET /3.1579,101.7116/petrol?radius=2000&limit=20": "Closest places of a type",
      "GET /search?q=suria+klcc": "Find a place by name. Add &lat= and &lon= to prefer closer ones",
      "GET /types": "Every type you can search for",
      "GET /3.1579,101.7116/in/prayer-zones": "Which area of a set this location is in",
      "GET /try": "A page to try all of this in a browser",
      "GET /areas": "Every set of areas, and /areas/prayer-zones for all that is in one",
    },
    ...ABOUT,
  });

// Map data is written by strangers, so the page may only run its own script and only talk to this Worker.
const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "public, max-age=3600",
  "content-security-policy":
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
};

/** A page to try every endpoint from a browser. */
async function tryPage(url, env) {
  const file = await env.ASSETS.fetch(new URL("/try.html", url));
  if (!file.ok) throw new Error(`Could not read /try.html: status ${file.status}`);
  return new Response(file.body, { headers: PAGE_HEADERS });
}

const ROUTES = {
  "/": { GET: usage },
  "/reverse": { GET: (request, url, env) => reverse(url, env) },
  "/nearby": { GET: (request, url, env) => nearby(url, env) },
  "/search": { GET: (request, url, env) => searchByName(url, env) },
  "/types": { GET: listTypes },
  "/in": { GET: (request, url, env) => inSet(url, env) },
  "/try": { GET: (request, url, env) => tryPage(url, env) },
  "/areas": { GET: (request, url, env) => listAreas(url, env) },
  "/batch": { POST: batch },
};

/**
 * Short addresses: /3.1579,101.7116 is /reverse, /3.1579,101.7116/petrol is /nearby, /3.1579,101.7116/in/prayer-zones
 * is /in and /areas/prayer-zones is /areas?set=prayer-zones.
 * Returns the URL the long form would have had, or the same URL when it is not a short address.
 */
function expandShortAddress(url) {
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return url;
  }
  if (path === "/areas/") return new URL(`/areas${url.search}`, url);
  const list = /^\/areas\/([^/]+)\/?$/.exec(path);
  if (list) return new URL(`/areas?set=${encodeURIComponent(list[1])}`, url);
  const match = /^\/([^/,]*),([^/]*)(?:\/(.*?))?\/?$/.exec(path);
  if (!match) return url;
  const [, lat, lon, type] = match;
  const set = /^in\/(.+)$/.exec(type ?? "")?.[1];
  const long = new URL(set ? "/in" : type ? "/nearby" : "/reverse", url);
  long.search = url.search;
  for (const key of ["lng", "long"]) long.searchParams.delete(key);
  long.searchParams.set("lat", lat);
  long.searchParams.set("lon", lon);
  if (set) long.searchParams.set("set", set);
  else if (type) long.searchParams.set("type", type);
  return long;
}

export default {
  async fetch(request, env) {
    const url = expandShortAddress(new URL(request.url));
    const route = Object.hasOwn(ROUTES, url.pathname) ? ROUTES[url.pathname] : null;
    if (!route) return json({ error: "Not found" }, 404);
    const allow = [...Object.keys(route), ...(route.GET ? ["HEAD"] : []), "OPTIONS"].join(", ");
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": allow,
          "access-control-allow-headers": "content-type",
        },
      });
    }
    const handler = route[request.method === "HEAD" ? "GET" : request.method];
    if (!handler) return json({ error: `Use ${Object.keys(route)[0]}` }, 405, { allow });
    try {
      return await handler(request, url, env);
    } catch (err) {
      if (err instanceof BadRequest) return json({ error: err.message }, 400);
      console.error(err);
      return json({ error: "Internal error" }, 500);
    }
  },
};
