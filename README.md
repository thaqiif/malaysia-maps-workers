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

The map data (about 65 MB) is downloaded ready-made, so there is nothing to build. For the first few minutes after a
deployment some requests can be slow or fail while the files spread across Cloudflare's network.

## Try it

Replace the address with your own, or run `npm run dev` and use `http://localhost:8787`.

| Endpoint | Answers |
|---|---|
| `/3.1579,101.7116` | What is at this point? |
| `/3.1579,101.7116/petrol` | What is the closest petrol station? |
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

A lookup uses about 1-3 ms of CPU and reads one small file.

| Plan | Good for |
|---|---|
| Workers Free | Trying it out. The 8,274 files fit, but a large `/batch` can exceed the 10 ms CPU limit |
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

`npm test` compares the answers with a brute-force search of the whole dataset: 2,600 points and 900 nearby searches,
including cell edges and borders.

## Good to know

- Coverage depends on OpenStreetMap volunteers. It is better in cities, and house numbers are patchy. Missing details
  are `null`. If something is wrong, [fix it on the map](https://www.openstreetmap.org/fixthemap) for everyone.
- `nearest_*` values are the closest known ones, with their distance. The nearest postcode (up to 1 km away) can belong
  to the neighbouring area.
- A search by type measures to a place's centre. `nearby` in a point's answer measures to its edge.
- Kuala Lumpur, Putrajaya, Labuan and Perlis have no `district` in the data. `division` is for Sabah and Sarawak.

## Prayer-time zones

Find the prayer-time zone (*zon waktu solat*) of a location, for all 69 zones of 2027. It runs inside your own app, so the
location is never sent anywhere. It is separate from the Worker, which has no address for it.

```sh
npm run zone 3.0738,101.5183
```

```jsonc
// shortened
{
  "sure": true,
  "message": "This point is in Petaling (Selangor).",
  "zones": [{ "code": "SGRPT", "name": "Petaling", "state": "Selangor", "esolat": "SGR03" }]
}
```

When `sure` is `false`, for example near a border, `zones` lists the choices to show the person.

**[Read the guide](docs/prayer-zones.md)**: a map, how to use it in your app, what each answer means, how far to trust it, and
all 69 zones with their e-Solat codes.

## Updating the map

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

- **Code:** [MIT](LICENSE). It does not cover the map data, nor the files made from it in this repository:
  `zones/zones.json` and `test/zones-truth.json` are under the ODbL.
- **Map data:** © OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright), via
  [Geofabrik](https://download.geofabrik.de/). Show "© OpenStreetMap contributors" wherever you use the results. If you
  publish a changed version of the database, it must stay under the ODbL.
- **Prayer-time zones:** the map data above, with district and constituency borders from the Department of Statistics
  Malaysia ([licence](https://github.com/dosm-malaysia/data-open/blob/main/LICENSE.md)) and heights from
  [Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md): global GMTED2010 and SRTM terrain data
  courtesy of the U.S. Geological Survey; global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration.
  `zones/splits.json` lists the sources of each line. The geoBoundaries sub-district map (MYS ADM3), whose licence is
  unclear, was only compared with; nothing here comes from it.

Not affiliated with Cloudflare or OpenStreetMap, and not an official source of prayer times or zones.
