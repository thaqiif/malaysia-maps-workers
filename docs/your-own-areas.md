# Your own areas

Have borders of your own? Delivery zones, sales regions, school catchments, service areas: turn them into an address that
answers **"which one is this point in?"** They can be anywhere in the world, not only in Malaysia.

## 1. Get your borders as GeoJSON

GeoJSON is the usual file for shapes on a map. Draw them on [geojson.io](https://geojson.io), or export them from QGIS, Google
Earth (through a converter) or your own database. Each area needs a shape (`Polygon` or `MultiPolygon`) and two properties:

| Property | What it is |
|---|---|
| `id` | Your own code for it, such as `KL-A` |
| `name` | What to show to people |
| `region` | Optional: something larger it belongs to, such as the state |

Any other text, number or true/false property comes back in the answer, such as a delivery fee. So **leave out anything
people shouldn't see**.

There is an invented example to start with: [`examples/delivery-zones.geojson`](../examples/delivery-zones.geojson).

## 2. Add them

```sh
npm run add-areas examples/delivery-zones.geojson delivery-zones
```

`delivery-zones` is the name of your set: small letters, numbers and dashes. If your file calls the properties something
else, say so after a `--`:

```sh
npm run add-areas -- my-borders.geojson delivery-zones --id CODE --name LABEL --region STATE
```

If the file also has its own `id` or `name`, the one you chose takes its place and the other is left out. To keep it, rename
it in your file first.

## 3. Ask

```sh
npm run find delivery-zones 3.15,101.69
```

South of the equator, add `--` first: `npm run find -- my-set -16.5,179.5`.

```json
{
  "sure": true,
  "reason": "inside",
  "message": "This point is in City centre (Kuala Lumpur).",
  "region": "Kuala Lumpur",
  "areas": [
    {
      "id": "KL-A",
      "name": "City centre",
      "region": "Kuala Lumpur",
      "fee_rm": 5,
      "same_day": true
    }
  ]
}
```

## 4. Put it online, or in your app

**Online:** run `npm run deploy`. Every set in `areas/` goes along, with nothing else to change.

Did you use the Deploy button? Then Cloudflare deploys from your copy on GitHub, so commit the new folder there instead:

```sh
git add areas/delivery-zones
git commit -m "Add delivery zones"
git push
```

Then you can ask:

| Address | Answers |
|---|---|
| `/3.15,101.69/in/delivery-zones` | Which of my areas is this point in? |
| `/areas/delivery-zones` | Everything in the set |
| `/areas` | Which sets are there? |

**In your app**, so that the location is never sent anywhere: copy `src/areas.js` and the two files in
`areas/delivery-zones/`. Your project needs `"type": "module"` in its `package.json`.

```js
import { readFileSync } from "node:fs";
import { createAreas } from "./areas.js";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const areaAt = createAreas(read("borders.json"), read("names.json")); // once, when your app starts

const answer = areaAt(3.15, 101.69); // for every location
```

## What the answer means

`sure` is `true` only for `inside`. Otherwise, let the person choose from `areas`. The best guess is first.

| `reason` | What it means |
|---|---|
| `inside` | In one area, and not close to another |
| `border` | In the first area, but another is less than 50 m away. A phone's location can be off by that much |
| `overlap` | In more than one of your areas at once. They come in the order of your file |
| `nearby` | In none, but these are the closest. Only when you turn it on, see below |
| `outside` | In none. `areas` is empty |

Two distances can be changed, both in metres:

```sh
npm run add-areas -- my-borders.geojson delivery-zones --border 20 --nearby 1000 --replace
```

- `--border`: how close another area must be before it asks. `0` turns this off.
- `--nearby`: how far outside your areas to still offer the nearest ones. It is `0`, off, unless you set it.

## Good to know

- **Holes** in an area are respected: a point in the hole is not in the area.
- **Areas in several parts**, such as islands, work: use a `MultiPolygon`, or several features with the same `id` and
  properties.
- **Accuracy:** borders are kept to about 1 metre.
- **Changing them:** run the command again with `--replace`. To change only names or distances, edit
  `areas/delivery-zones/names.json`. It also has `title`, `about` and `credit` (shown with every answer over the web) for you
  to fill in.
- **Coordinates** must be longitude first, then latitude, in ordinary degrees (WGS84). That is the GeoJSON rule, and the
  command tells you when a file can't be right. When *asking*, latitude is first, as Google Maps copies it.
- **Across the 180° line**, near Fiji for example, split an area in two parts. The command refuses one that isn't.
- **Very detailed borders** make every answer slower, not only the first: with 400,000 points in one border, each took about
  12 ms in our test. Above 1.5 MB the command suggests simplifying them, and a set over 25 MB can't go online.
- **Tiny parts**, smaller than about a metre, are left out. The command says how many.
- **Whose borders are they?** If you didn't draw them yourself, check their licence and fill in `credit`.

A ready-made set to look at is [`prayer-zones`](prayer-zones.md).
