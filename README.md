# malaysia-maps-workers

Turn coordinates into places, and find what is nearby, anywhere in Malaysia. It runs on **one Cloudflare Worker**:
no database, no map API key, no server.

![Map of Malaysia drawn from the 216,194 searchable places](docs/malaysia.png)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/thaqiif/malaysia-maps-workers)

## Put it on your Cloudflare account

**With the button:** click it, sign in, and Cloudflare copies this repo to your GitHub and deploys it.

**From your computer** (Node.js 22 or newer):

```sh
git clone https://github.com/thaqiif/malaysia-maps-workers
cd malaysia-maps-workers
npm install
npx wrangler login
npm run deploy
```

The map data (about 140 MB) is downloaded ready-made, so there is nothing to build. For the first few minutes after a
deployment some requests can be slow or fail while the files spread across Cloudflare's network.

## Try it

Replace the address with your own, or run `npm run dev` and use `http://localhost:8787`.

| Endpoint | Answers |
|---|---|
| `/3.1579,101.7116` | What is at this point? |
| `/3.1579,101.7116/petrol` | What is the closest petrol station? |
| `/search?q=suria+klcc` | Where is the place with this name? |
| `/types` | Which types can I search for? |
| `POST /batch` | What is at each of these points (up to 100)? |

It is latitude first, then longitude: the order Google Maps copies them in.

### What is at this point?

```sh
curl "https://YOUR-WORKER.workers.dev/5.4141,100.3288"
```

```jsonc
// shortened
{
  "display_name": "Jalan Magazine, George Town, Timur Laut, Pulau Pinang, Malaysia",
  "state": "Pulau Pinang",
  "district": "Timur Laut",
  "road": {
    "name": "Jalan Magazine",
    "ref": null,
    "type": "primary",
    "distance_m": 9,
    "osm": "https://www.openstreetmap.org/way/756622100"
  },
  "nearest_postcode": {
    "postcode": "10300",
    "distance_m": 34
  },
  "nearest_town": {
    "name": "George Town",
    "type": "city",
    "distance_m": 9
  }
}
```

You also get the state, district, nearest postcode, address, town and places, the areas you are inside, and everything
named within 300 m.

### What is nearby?

![Food, mosques and train stations within 1.5 km of KLCC](docs/nearby.png)

```sh
curl "https://YOUR-WORKER.workers.dev/3.1579,101.7116/petrol?limit=1"
```

```jsonc
// shortened
{
  "count": 1,
  "results": [
    {
      "name": "Caltex",
      "type": "amenity/fuel",
      "distance_m": 987,
      "lat": 3.15726,
      "lon": 101.72046,
      "osm": "https://www.openstreetmap.org/way/469717886",
      "details": {
        "brand": "Caltex",
        "address": "203 Jalan Tun Razak"
      }
    }
  ]
}
```

- The type is an everyday word (`petrol`, `masjid`, `food`, `grocery`, `train`, `bus`, ...) or any of the 819 OpenStreetMap
  types listed by `/types`. Combine up to 5: `/3.1579,101.7116/atm,bank`.
- `?radius=`: metres, default 2000, up to 50000.
- `?limit=`: default 20, up to 50.

### Where is it?

```sh
curl "https://YOUR-WORKER.workers.dev/search?q=suria+klcc&limit=1"
```

```jsonc
// shortened
{
  "count": 1,
  "results": [
    {
      "name": "Suria KLCC",
      "type": "shop/mall",
      "area": "Kuala Lumpur",
      "lat": 3.15738,
      "lon": 101.71238
    }
  ]
}
```

- It covers places, roads, towns, districts and states, and works while someone is still typing (`suria kl`).
- Add a town to narrow it down (`7-eleven ipoh`), or `&lat=` and `&lon=` to put closer places first.
- Short forms and other spellings work: `jln`, `tmn`, `kg`, `smk`, `kl`, `penang`, `kota baru`.
- A small typo is corrected, and `corrected` says what was searched instead. `partial: true` means one of your words
  was not found.
- `?limit=`: default 10, up to 20.

### Many points at once

```sh
curl -X POST "https://YOUR-WORKER.workers.dev/batch" \
  -d '{"points": ["1.4655,103.7578", "5.9804,116.0735"]}'
```

### From JavaScript

```js
const { display_name } = await fetch(`${API}/${lat},${lon}`).then((r) => r.json());
```

Browsers can call it from any site (CORS is open). Bad input is a 400. A point outside Malaysia is a 404, or an
`error` on that one result from `/batch`. Within 100 km of a Malaysian town it also names the nearest one.

The long forms work too: `/reverse?lat=3.1579&lon=101.7116` and `/nearby?lat=3.1579&lon=101.7116&type=petrol`. `/batch`
also takes `{"lat": 3.1579, "lon": 101.7116}`.

## What it costs

A lookup uses about 1-3 ms of CPU and reads one small file. A search by name reads a few, and the slowest take longer.

| Plan | Good for |
|---|---|
| Workers Free | Trying it out. The 14,040 files fit (the limit is 20,000), but a large `/batch` or an unusual search can exceed the 10 ms CPU limit |
| Workers Paid ($5/month) | 10 million requests a month included, then roughly $0.32 per million lookups |

**Your deployment is open to anyone who knows its address.** Put a rate limit or a key in front if that worries you.

## How it works

```mermaid
flowchart LR
  subgraph once["Once, on a computer"]
    OSM[OpenStreetMap] --> clip[Clip to Malaysia] --> cut[Cut into small files]
  end
  subgraph every["Every request, on Cloudflare"]
    Q["lat, lon"] --> calc[Calculate the file name] --> read[Read one file] --> answer[JSON answer]
  end
  cut -- deployed with the Worker --> read
```

The country is cut into a grid, and busy areas are split until every file is small. The file name *is* the location,
so the Worker calculates which file to read instead of searching for it. Place types have their own files, read from the
closest outwards until nothing closer is left.

Names are filed by the first letters of each word, so a search goes straight to the few files that can hold a match. Very
common words, such as "jalan", are also filed by the other words in the name and by location.

`npm test` compares the answers with a brute-force search of the whole dataset: 2,600 points and 900 nearby searches,
including cell edges and borders, and 120 searches by name.

## Good to know

- Coverage depends on OpenStreetMap volunteers. It is better in cities, and house numbers are patchy. Missing details
  are `null`. If something is wrong, [fix it on the map](https://www.openstreetmap.org/fixthemap) for everyone.
- `nearest_*` values are the closest known ones, with their distance. The nearest postcode (up to 1 km away) can belong
  to the neighbouring area.
- A search by type measures to a place's centre. `nearby` in a point's answer measures to its edge.
- Kuala Lumpur, Putrajaya, Labuan and Perlis have no `district` in the data. `division` is for Sabah and Sarawak.

## Updating the map

New data is built, tested and published every month by [a GitHub Action](.github/workflows/refresh-data.yml).

Get the latest published data and redeploy:

```sh
npm run build -- --force && npm run deploy
```

Or build it yourself from today's OpenStreetMap. This needs Python 3, about 4 GB of free memory, and about 3 minutes plus
a 255 MB download:

```sh
npm run data && npm test && npm run deploy
```

Ideas for later are in [PLAN.md](PLAN.md).

## Licence

- **Code:** [MIT](LICENSE).
- **Map data:** © OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright), via
  [Geofabrik](https://download.geofabrik.de/). Show "© OpenStreetMap contributors" wherever you use the results. If you
  publish a changed version of the database, it must stay under the ODbL.

Not affiliated with Cloudflare or OpenStreetMap.
