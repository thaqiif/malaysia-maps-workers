# Prayer-time zones

Give it a location, get the prayer-time zone (*zon waktu solat*). It covers all 69 zones of Malaysia as of 1 January 2027,
including Selangor's 9 districts, Rompin, and Sarawak's 12 zones.

It gives the **zone**, not the prayer times. It is not an official source. Nothing is sent over the internet: the borders
are in a file, and the location never leaves your app.

![Map of the 69 prayer-time zones](prayer-zones.png)

## Try it

You need Node.js 22 or newer. There is nothing to install or download first.

```sh
git clone https://github.com/thaqiif/malaysia-maps-workers
cd malaysia-maps-workers
npm run zone 3.0738,101.5183
```

```json
{
  "sure": true,
  "reason": "inside",
  "message": "This point is in Petaling (Selangor).",
  "state": "Selangor",
  "zones": [
    {
      "code": "SGRPT",
      "name": "Petaling",
      "state": "Selangor",
      "esolat": "SGR03"
    }
  ]
}
```

Latitude comes first, then longitude, the same order Google Maps copies them in.

## Use it in your app

Copy `src/zone.js`, `zones/zones.json` and `zones/names.json` into one folder. Your project needs `"type": "module"` in
its `package.json`. Then:

```js
import { readFileSync } from "node:fs";
import { createZones } from "./zone.js";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const zoneAt = createZones(read("zones.json"), read("names.json")); // once, when your app starts

const answer = zoneAt(3.0738, 101.5183); // for every location
if (answer.sure) {
  // One zone: answer.zones[0]
} else if (answer.zones.length > 0) {
  // Show answer.zones as buttons and let the person choose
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
| `state` | The state the location is in, or `null` when it isn't clear |
| `zones` | The possible zones, best first. Empty when there is none |

Each zone has:

| Field | Meaning |
|---|---|
| `code` | The code in this project. It stays the same when e-Solat renumbers |
| `name`, `state` | The official name, to show to people |
| `esolat` | The code to use with e-Solat (JAKIM). In Sarawak it has the zone's official number: `SWK03` is Zon 3 |

> **Don't mix up `code` and `esolat` in Selangor and Sarawak.** Here `SGR01` is Gombak, but e-Solat's `SGR01` is Hulu
> Selangor. Here `SWK01` is Lawas and Limbang, but e-Solat's `SWK01` is Bario. To get times from e-Solat, always use
> `esolat`.

### The five reasons

| `reason` | `sure` | What it means | What to do |
|---|---|---|---|
| `inside` | yes | In one zone on our map, and no other within 300 m | Use it |
| `border` | no | In the first zone, but another is less than 300 m away. GPS can be off by that much | Ask, first zone on top |
| `split` | no | No official source says exactly where the line is here (striped on the map) | Ask |
| `offshore` | no | At sea, up to 5 km from land: the zones of the nearest land. Further out, `zones` is empty | Ask, even when there is only one |
| `outside` | no | Not in Malaysia. Check that latitude is first | Show the full list |

Examples to try with `npm run zone`:

| Location | `reason` | `zones` |
|---|---|---|
| Shah Alam: `3.0738,101.5183` | `inside` | `SGRPT` |
| Edge of Kuala Lumpur: `3.11,101.66` | `border` | `WLY01`, `SGRPT` |
| Gohtong Jaya, near Genting: `3.399,101.77` | `split` | `PHG05`, `PHG06`, `PHG04`, `SGRHS` |
| Sea by Labuan: `5.34,115.3369` | `offshore` | `WLY02`, `SBH09` |
| Woodlands, Singapore: `1.436,103.786` | `outside` | none |

## How far to trust it

- **District borders** come from OpenStreetMap. Where the Department of Statistics Malaysia puts a place in a district of a
  different zone, the answer is `split`, not a guess.
- **Zones that are only part of a district**, such as Pulau Tioman, Genting Highlands or Bario, are harder. Official lists
  name the places but seldom draw the lines. Named places get their zone, and unclear ground around them is `split`.
- Some of those lines are our own judgement, for example how far around a named town its zone reaches. **There, even a
  `sure` answer rests on our judgement**, and is most likely to be wrong near the edge. Every such line is listed in
  [`zones/splits.json`](../zones/splits.json) with its source, the reason, and how sure it is (`high`, `medium` or
  `open`).
- **It can still be wrong**, because no complete official zone map is published. Let people change their zone, and follow
  your state's religious authority if it says otherwise.
- **Zones change.** This is the list from 1 January 2027. Don't use it for earlier dates in Selangor, Rompin or Sarawak.

Found a mistake? [Open an issue](https://github.com/thaqiif/malaysia-maps-workers/issues) with the location, the zone you
expected, and an official source if you have one.

## All 69 zones

Names and `esolat` codes are e-Solat's own, read on 1 January 2027. In Sarawak they match Jabatan Mufti Negeri Sarawak's
12 zones. e-Solat renumbered Selangor and Sarawak for 2027, so check its list again if times look wrong.

### Johor

| `code` | `esolat` | `name` |
|---|---|---|
| `JHR01` | `JHR01` | Pulau Aur dan Pulau Pemanggil |
| `JHR02` | `JHR02` | Johor Bahru, Kota Tinggi, Mersing, Kulai |
| `JHR03` | `JHR03` | Kluang, Pontian |
| `JHR04` | `JHR04` | Batu Pahat, Muar, Segamat, Gemas Johor, Tangkak |

### Kedah

| `code` | `esolat` | `name` |
|---|---|---|
| `KDH01` | `KDH01` | Kota Setar, Kubang Pasu, Pokok Sena (Daerah Kecil) |
| `KDH02` | `KDH02` | Kuala Muda, Yan, Pendang |
| `KDH03` | `KDH03` | Padang Terap, Sik |
| `KDH04` | `KDH04` | Baling |
| `KDH05` | `KDH05` | Bandar Baharu, Kulim |
| `KDH06` | `KDH06` | Langkawi |
| `KDH07` | `KDH07` | Puncak Gunung Jerai |

### Kelantan

| `code` | `esolat` | `name` |
|---|---|---|
| `KTN01` | `KTN01` | Bachok, Kota Bharu, Machang, Pasir Mas, Pasir Puteh, Tanah Merah, Tumpat, Kuala Krai, Mukim Chiku |
| `KTN02` | `KTN02` | Gua Musang (Daerah Galas Dan Bertam), Jeli, Jajahan Kecil Lojing |

### Melaka

| `code` | `esolat` | `name` |
|---|---|---|
| `MLK01` | `MLK01` | Seluruh Negeri Melaka |

### Negeri Sembilan

| `code` | `esolat` | `name` |
|---|---|---|
| `NGS01` | `NGS01` | Tampin, Jempol |
| `NGS02` | `NGS02` | Jelebu, Kuala Pilah, Rembau |
| `NGS03` | `NGS03` | Port Dickson, Seremban |

### Pahang

| `code` | `esolat` | `name` |
|---|---|---|
| `PHG01` | `PHG01` | Pulau Tioman |
| `PHG02` | `PHG02` | Kuantan, Pekan, Muadzam Shah |
| `PHG03` | `PHG03` | Jerantut, Temerloh, Maran, Bera, Chenor, Jengka |
| `PHG04` | `PHG04` | Bentong, Lipis, Raub |
| `PHG05` | `PHG05` | Genting Sempah, Janda Baik, Bukit Tinggi |
| `PHG06` | `PHG06` | Cameron Highlands, Genting Highlands, Bukit Fraser |
| `PHG07` | `PHG07` | Daerah Rompin, (Mukim Rompin, Mukim Endau, Mukim Pontian) |

### Perlis

| `code` | `esolat` | `name` |
|---|---|---|
| `PLS01` | `PLS01` | Kangar, Padang Besar, Arau |

### Pulau Pinang

| `code` | `esolat` | `name` |
|---|---|---|
| `PNG01` | `PNG01` | Seluruh Negeri Pulau Pinang |

### Perak

| `code` | `esolat` | `name` |
|---|---|---|
| `PRK01` | `PRK01` | Tapah, Slim River, Tanjung Malim |
| `PRK02` | `PRK02` | Kuala Kangsar, Sg. Siput, Ipoh, Batu Gajah, Kampar |
| `PRK03` | `PRK03` | Lenggong, Pengkalan Hulu, Grik |
| `PRK04` | `PRK04` | Temengor, Belum |
| `PRK05` | `PRK05` | Kg Gajah, Teluk Intan, Bagan Datuk, Seri Iskandar, Beruas, Parit, Lumut, Sitiawan, Pulau Pangkor |
| `PRK06` | `PRK06` | Selama, Taiping, Bagan Serai, Parit Buntar |
| `PRK07` | `PRK07` | Bukit Larut |

### Sabah

| `code` | `esolat` | `name` |
|---|---|---|
| `SBH01` | `SBH01` | Bahagian Sandakan (Timur), Tomanggong, Sukau, Bandar Sandakan, Samawang, Kota Kinabatangan, Bukit Garam |
| `SBH02` | `SBH02` | Bahagian Sandakan (Barat), Terusan, Beluran, Kuamut, Jambongan, Paitan, Telupid, Tongod, Pinangah |
| `SBH03` | `SBH03` | Bahagian Tawau (Timur), Tambisan, Sahabat, Tungku, Semporna, Silabukan, Kunak, Lahad Datu |
| `SBH04` | `SBH04` | Bahagian Tawau (Barat), Balung, Bandar Tawau, Pulau Sebatik, Merotai, Kalabakan |
| `SBH05` | `SBH05` | Bahagian Kudat, Pulau Banggi, Pitas, Kota Marudu, Matunggong, Kudat |
| `SBH06` | `SBH06` | Gunung Kinabalu Ketinggian 4,101 m |
| `SBH07` | `SBH07` | Bahagian Pantai Barat, Ranau, Kota Belud, Tuaran, Tamparuli, Kota Kinabalu, Putatan, Penampang, Papar |
| `SBH08` | `SBH08` | Bahagian Pendalaman (Atas), Pensiangan, Nabawan, Sook, Sepulut, Tambunan, Keningau |
| `SBH09` | `SBH09` | Bahagian Pendalaman (Bawah), Tenom, Long Pa Sia, Membakut, Beaufort, Kuala Penyu, Weston, Menumbok, Sipitang |

### Selangor

| `code` | `esolat` | `name` |
|---|---|---|
| `SGRHS` | `SGR01` | Hulu Selangor |
| `SGR01` | `SGR02` | Gombak |
| `SGRPT` | `SGR03` | Petaling |
| `SGRHL` | `SGR04` | Hulu Langat |
| `SGRSP` | `SGR05` | Sepang |
| `SGRSB` | `SGR06` | Sabak Bernam |
| `SGR02` | `SGR07` | Kuala Selangor |
| `SGR03` | `SGR08` | Klang |
| `SGRKL` | `SGR09` | Kuala Langat |

### Sarawak

| `code` | `esolat` | `name` |
|---|---|---|
| `SWKBR` | `SWK01` | Bario, Ba'kelalan |
| `SWK09` | `SWK02` | Merapok |
| `SWK01` | `SWK03` | Lawas, Sundar, Trusan, Limbang, Nanga Mendamit |
| `SWKBL` | `SWK04` | Sungai Asap, Long Murum, Long Busang, Belaga |
| `SWK02` | `SWK05` | Miri, Bekenu, Sibuti, Marudi, Mulu, Subis, Beluru, Tinjar, Telang Usan, Long Lama, Long Bedian, Niah, Suai |
| `SWK03` | `SWK06` | Sebauh, Pandan, Bintulu, Tatau |
| `SWKKP` | `SWK07` | Bukit Mabong, Nanga Merit, Kapit, Song |
| `SWK04` | `SWK08` | Balingian, Mukah, Oya, Dalat, Igan, Selangau, Kanowit, Sibu |
| `SWK05` | `SWK09` | Matu, Daro, Julau, Bintangor, Pakan, Meradong, Sarikei, Tanjung Manis, Belawai, Rajang |
| `SWK06` | `SWK10` | Kabong, Roban, Saratok, Nanga Budu, Pusa, Debak, Spaoh, Betong, Lubok Antu, Engkilili, Sri Aman, Lingga, Pantu |
| `SWK07` | `SWK11` | Maludam, Sebuyau, Simunjan, Gedong, Tebedu, Balai Ringin, Serian, Sadong Jaya, Asajaya, Samarahan |
| `SWK08` | `SWK12` | Siburan, Padawan, Bau, Kuching, Lundu, Sematan |

### Terengganu

| `code` | `esolat` | `name` |
|---|---|---|
| `TRG01` | `TRG01` | Kuala Terengganu, Marang, Kuala Nerus |
| `TRG02` | `TRG02` | Besut, Setiu |
| `TRG03` | `TRG03` | Hulu Terengganu |
| `TRG04` | `TRG04` | Dungun, Kemaman |

### Wilayah Persekutuan

| `code` | `esolat` | `name` |
|---|---|---|
| `WLY01` | `WLY01` | Kuala Lumpur, Putrajaya |
| `WLY02` | `WLY02` | Labuan |

## For maintainers

| File | What it is |
|---|---|
| `zones/table.json` | The zone of each district. Edit by hand |
| `zones/splits.json` | The lines inside districts with more than one zone, with sources. Edit by hand |
| `zones/names.json` | Names and official codes. Edit by hand, and update the table above |
| `zones/zones.json` | The borders. **Built, don't edit** |
| `src/zone.js` | The lookup |

After a change to `table.json` or `splits.json`, rebuild and check. This needs `npm run data` first (see the
[README](../README.md#updating-the-map)) and the Python packages in `pipeline/requirements.txt`:

```sh
npm run zones && npm run check-zones && npm test
```

`check-zones` asks about millions of points and compares the answers with the original borders. It finds faults in the file
and the lookup. It can't tell whether a line in `splits.json` is right: only its source can.

Licences and credits are in the [README](../README.md#licence). Show "© OpenStreetMap contributors" where you use this.
