# Prayer-time zones

Give it a location, get the prayer-time zone (*zon waktu solat*). It covers all 69 zones of Malaysia as of 1 January 2027,
including Selangor's 9 districts, Rompin, and Sarawak's 12 zones, with the codes e-Solat uses.

It gives the **zone**, not the prayer times. It is not an official source.

![Map of the 69 prayer-time zones](prayer-zones.png)

This is one of the ready-made sets of areas in this project. To make a set from your own borders, see
[Your own areas](your-own-areas.md).

## Try it

You need Node.js 22 or newer. There is nothing to install or download first.

```sh
git clone https://github.com/thaqiif/malaysia-maps-workers
cd malaysia-maps-workers
npm run find prayer-zones 3.0738,101.5183
```

```json
{
  "sure": true,
  "reason": "inside",
  "message": "This point is in Petaling (Selangor).",
  "region": "Selangor",
  "areas": [
    {
      "id": "SGRPT",
      "code": "SGR03",
      "name": "Petaling",
      "region": "Selangor"
    }
  ]
}
```

Latitude comes first, then longitude, the same order Google Maps copies them in.

## Use it

**Over the web**, from your own deployment of this project:

```sh
curl "https://YOUR-WORKER.workers.dev/3.0738,101.5183/in/prayer-zones"
curl "https://YOUR-WORKER.workers.dev/areas/prayer-zones"   # all 69 zones
```

**Inside your app**, so that the location is never sent anywhere. Copy `src/areas.js`, and `borders.json` and `names.json`
from `areas/prayer-zones/`, into one folder. Your project needs `"type": "module"` in its `package.json`. Then:

```js
import { readFileSync } from "node:fs";
import { createAreas } from "./areas.js";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const zoneAt = createAreas(read("borders.json"), read("names.json")); // once, when your app starts

const answer = zoneAt(3.0738, 101.5183); // for every location
if (answer.sure) {
  // One zone: answer.areas[0].code is what e-Solat calls it
} else if (answer.areas.length > 0) {
  // Show answer.areas as buttons and let the person choose
} else {
  // Outside Malaysia or far out at sea: let the person pick from the full list
}
```

`zoneAt` needs two numbers, and throws a `TypeError` for anything else (such as the text `"3.07"`).

## What the answer means

| Field | Meaning |
|---|---|
| `sure` | `true`: use the zone. `false`: **ask the person**, never pick for them |
| `reason` | Why, in one word (see below) |
| `message` | The same in a sentence, for logs and testing. Write your own text for your users |
| `region` | The state the location is in, or `null` when it isn't clear |
| `areas` | The possible zones, best first. Empty when there is none |

Each zone has:

| Field | Meaning |
|---|---|
| `code` | **The code to use with e-Solat (JAKIM).** In Sarawak it has the zone's official number: `SWK03` is Zon 3 |
| `name`, `region` | The official name and the state, to show to people |
| `id` | This project's own name for the zone. It never changes, even when e-Solat gives the zone another code |

> **Saving someone's zone?** Save the `id`. e-Solat renumbered Selangor and Sarawak for 2027, so a saved `code` can come to
> mean another place. If you only need today's zone, use `code` and ignore `id`. Don't mix them up: some look alike but are
> different places, such as the `code` `SGR01` (Hulu Selangor) and the `id` `SGR01` (Gombak).

### The five reasons

| `reason` | `sure` | What it means | What to do |
|---|---|---|---|
| `inside` | yes | In one zone on our map, and no other within 300 m | Use it |
| `border` | no | In the first zone, but another is less than 300 m away. GPS can be off by that much | Ask, first zone on top |
| `overlap` | no | No official source says exactly where the line is here (striped on the map) | Ask |
| `nearby` | no | At sea, up to 5 km from land: the zones of the nearest land | Ask, even when there is only one |
| `outside` | no | Not in Malaysia, or further out at sea. Check that latitude is first | Show the full list |

Examples to try with `npm run find prayer-zones`:

| Location | `reason` | `code` of the zones |
|---|---|---|
| Shah Alam: `3.0738,101.5183` | `inside` | `SGR03` |
| Edge of Kuala Lumpur: `3.11,101.66` | `border` | `WLY01`, `SGR03` |
| Gohtong Jaya, near Genting: `3.399,101.77` | `overlap` | `PHG05`, `PHG06`, `PHG04`, `SGR01` |
| Sea by Labuan: `5.34,115.3369` | `nearby` | `WLY02`, `SBH09` |
| Woodlands, Singapore: `1.436,103.786` | `outside` | none |

## How far to trust it

- **District borders** come from OpenStreetMap. Where the Department of Statistics Malaysia puts a place in a district of a
  different zone, the answer is `overlap`, not a guess.
- **Zones that are only part of a district**, such as Pulau Tioman, Genting Highlands or Bario, are harder. Official lists
  name the places but seldom draw the lines. Named places get their zone, and unclear ground around them is `overlap`.
- Some of those lines are our own judgement, for example how far around a named town its zone reaches. **There, even a
  `sure` answer rests on our judgement**, and is most likely to be wrong near the edge. Every such line is listed in
  [`splits.json`](../areas/prayer-zones/splits.json) with its source, the reason, and how sure it is (`high`, `medium` or
  `open`).
- **It can still be wrong**, because no complete official zone map is published. Let people change their zone, and follow
  your state's religious authority if it says otherwise.
- **Zones change.** This is the list from 1 January 2027. Don't use it for earlier dates in Selangor, Rompin or Sarawak.

Found a mistake? [Open an issue](https://github.com/thaqiif/malaysia-maps-workers/issues) with the location, the zone you
expected, and an official source if you have one.

## All 69 zones

Names and codes are e-Solat's own, read on 1 January 2027, with spelling and capitals tidied. In Sarawak they match Jabatan
Mufti Negeri Sarawak's 12 zones. e-Solat can renumber again, so check its list if times look wrong.

### Johor

| `code` | `name` | `id` |
|---|---|---|
| `JHR01` | Pulau Aur dan Pulau Pemanggil | `JHR01` |
| `JHR02` | Johor Bahru, Kota Tinggi, Mersing, Kulai | `JHR02` |
| `JHR03` | Kluang, Pontian | `JHR03` |
| `JHR04` | Batu Pahat, Muar, Segamat, Gemas Johor, Tangkak | `JHR04` |

### Kedah

| `code` | `name` | `id` |
|---|---|---|
| `KDH01` | Kota Setar, Kubang Pasu, Pokok Sena (Daerah Kecil) | `KDH01` |
| `KDH02` | Kuala Muda, Yan, Pendang | `KDH02` |
| `KDH03` | Padang Terap, Sik | `KDH03` |
| `KDH04` | Baling | `KDH04` |
| `KDH05` | Bandar Baharu, Kulim | `KDH05` |
| `KDH06` | Langkawi | `KDH06` |
| `KDH07` | Puncak Gunung Jerai | `KDH07` |

### Kelantan

| `code` | `name` | `id` |
|---|---|---|
| `KTN01` | Bachok, Kota Bharu, Machang, Pasir Mas, Pasir Puteh, Tanah Merah, Tumpat, Kuala Krai, Mukim Chiku | `KTN01` |
| `KTN02` | Gua Musang (Daerah Galas Dan Bertam), Jeli, Jajahan Kecil Lojing | `KTN02` |

### Melaka

| `code` | `name` | `id` |
|---|---|---|
| `MLK01` | Seluruh Negeri Melaka | `MLK01` |

### Negeri Sembilan

| `code` | `name` | `id` |
|---|---|---|
| `NGS01` | Tampin, Jempol | `NGS01` |
| `NGS02` | Jelebu, Kuala Pilah, Rembau | `NGS02` |
| `NGS03` | Port Dickson, Seremban | `NGS03` |

### Pahang

| `code` | `name` | `id` |
|---|---|---|
| `PHG01` | Pulau Tioman | `PHG01` |
| `PHG02` | Kuantan, Pekan, Muadzam Shah | `PHG02` |
| `PHG03` | Jerantut, Temerloh, Maran, Bera, Chenor, Jengka | `PHG03` |
| `PHG04` | Bentong, Lipis, Raub | `PHG04` |
| `PHG05` | Genting Sempah, Janda Baik, Bukit Tinggi | `PHG05` |
| `PHG06` | Cameron Highlands, Genting Highlands, Bukit Fraser | `PHG06` |
| `PHG07` | Daerah Rompin, (Mukim Rompin, Mukim Endau, Mukim Pontian) | `PHG07` |

### Perak

| `code` | `name` | `id` |
|---|---|---|
| `PRK01` | Tapah, Slim River, Tanjung Malim | `PRK01` |
| `PRK02` | Kuala Kangsar, Sg. Siput, Ipoh, Batu Gajah, Kampar | `PRK02` |
| `PRK03` | Lenggong, Pengkalan Hulu, Grik | `PRK03` |
| `PRK04` | Temengor, Belum | `PRK04` |
| `PRK05` | Kg Gajah, Teluk Intan, Bagan Datuk, Seri Iskandar, Beruas, Parit, Lumut, Sitiawan, Pulau Pangkor | `PRK05` |
| `PRK06` | Selama, Taiping, Bagan Serai, Parit Buntar | `PRK06` |
| `PRK07` | Bukit Larut | `PRK07` |

### Perlis

| `code` | `name` | `id` |
|---|---|---|
| `PLS01` | Kangar, Padang Besar, Arau | `PLS01` |

### Pulau Pinang

| `code` | `name` | `id` |
|---|---|---|
| `PNG01` | Seluruh Negeri Pulau Pinang | `PNG01` |

### Sabah

| `code` | `name` | `id` |
|---|---|---|
| `SBH01` | Bahagian Sandakan (Timur), Tomanggong, Sukau, Bandar Sandakan, Samawang, Kota Kinabatangan, Bukit Garam | `SBH01` |
| `SBH02` | Bahagian Sandakan (Barat), Terusan, Beluran, Kuamut, Jambongan, Paitan, Telupid, Tongod, Pinangah | `SBH02` |
| `SBH03` | Bahagian Tawau (Timur), Tambisan, Sahabat, Tungku, Semporna, Silabukan, Kunak, Lahad Datu | `SBH03` |
| `SBH04` | Bahagian Tawau (Barat), Balung, Bandar Tawau, Pulau Sebatik, Merotai, Kalabakan | `SBH04` |
| `SBH05` | Bahagian Kudat, Pulau Banggi, Pitas, Kota Marudu, Matunggong, Kudat | `SBH05` |
| `SBH06` | Gunung Kinabalu Ketinggian 4,101 m | `SBH06` |
| `SBH07` | Bahagian Pantai Barat, Ranau, Kota Belud, Tuaran, Tamparuli, Kota Kinabalu, Putatan, Penampang, Papar | `SBH07` |
| `SBH08` | Bahagian Pendalaman (Atas), Pensiangan, Nabawan, Sook, Sepulut, Tambunan, Keningau | `SBH08` |
| `SBH09` | Bahagian Pendalaman (Bawah), Tenom, Long Pa Sia, Membakut, Beaufort, Kuala Penyu, Weston, Menumbok, Sipitang | `SBH09` |

### Sarawak

| `code` | `name` | `id` |
|---|---|---|
| `SWK01` | Bario, Ba'kelalan | `SWKBR` |
| `SWK02` | Merapok | `SWK09` |
| `SWK03` | Lawas, Sundar, Trusan, Limbang, Nanga Mendamit | `SWK01` |
| `SWK04` | Sungai Asap, Long Murum, Long Busang, Belaga | `SWKBL` |
| `SWK05` | Miri, Bekenu, Sibuti, Marudi, Mulu, Subis, Beluru, Tinjar, Telang Usan, Long Lama, Long Bedian, Niah, Suai | `SWK02` |
| `SWK06` | Sebauh, Pandan, Bintulu, Tatau | `SWK03` |
| `SWK07` | Bukit Mabong, Nanga Merit, Kapit, Song | `SWKKP` |
| `SWK08` | Balingian, Mukah, Oya, Dalat, Igan, Selangau, Kanowit, Sibu | `SWK04` |
| `SWK09` | Matu, Daro, Julau, Bintangor, Pakan, Meradong, Sarikei, Tanjung Manis, Belawai, Rajang | `SWK05` |
| `SWK10` | Kabong, Roban, Saratok, Nanga Budu, Pusa, Debak, Spaoh, Betong, Lubok Antu, Engkilili, Sri Aman, Lingga, Pantu | `SWK06` |
| `SWK11` | Maludam, Sebuyau, Simunjan, Gedong, Tebedu, Balai Ringin, Serian, Sadong Jaya, Asajaya, Samarahan | `SWK07` |
| `SWK12` | Siburan, Padawan, Bau, Kuching, Lundu, Sematan | `SWK08` |

### Selangor

| `code` | `name` | `id` |
|---|---|---|
| `SGR01` | Hulu Selangor | `SGRHS` |
| `SGR02` | Gombak | `SGR01` |
| `SGR03` | Petaling | `SGRPT` |
| `SGR04` | Hulu Langat | `SGRHL` |
| `SGR05` | Sepang | `SGRSP` |
| `SGR06` | Sabak Bernam | `SGRSB` |
| `SGR07` | Kuala Selangor | `SGR02` |
| `SGR08` | Klang | `SGR03` |
| `SGR09` | Kuala Langat | `SGRKL` |

### Terengganu

| `code` | `name` | `id` |
|---|---|---|
| `TRG01` | Kuala Terengganu, Marang, Kuala Nerus | `TRG01` |
| `TRG02` | Besut, Setiu | `TRG02` |
| `TRG03` | Hulu Terengganu | `TRG03` |
| `TRG04` | Dungun, Kemaman | `TRG04` |

### Wilayah Persekutuan

| `code` | `name` | `id` |
|---|---|---|
| `WLY01` | Kuala Lumpur, Putrajaya | `WLY01` |
| `WLY02` | Labuan | `WLY02` |

## For maintainers

| File | What it is |
|---|---|
| `table.json` | The zone of each district. Edit by hand |
| `splits.json` | The lines inside districts with more than one zone, with sources. Edit by hand |
| `names.json` | Names and official codes. Edit by hand, and update the table above |
| `borders.json` | The borders. **Built, don't edit** |

They are in `areas/prayer-zones/`, and all use the `id`. When e-Solat only renumbers, change `code` in `names.json` and the
table above: nothing needs rebuilding.

After a change to `table.json` or `splits.json`, rebuild and check. This needs `npm run data` first (see the
[README](../README.md#updating-the-map)) and the Python packages in `pipeline/requirements.txt`:

```sh
npm run zones && npm run check-zones && npm test
```

`check-zones` asks about millions of points and compares the answers with the original borders. It finds faults in the file
and the lookup. It can't tell whether a line in `splits.json` is right: only its source can.

Licences and credits are in the [README](../README.md#licence). Show "© OpenStreetMap contributors" where you use this.
