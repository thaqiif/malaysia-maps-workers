# Plan

Done: `/reverse`, `/batch`, `/nearby`, `/types`, place details. Everything below is **not started**.
Costs and limits were read from Cloudflare's docs on 2026-12-15; check them again before building.

## 1. Search by name

"Suria KLCC" -> coordinates, with autocomplete.

- Runs on **D1** with its FTS5 text search. Workers Paid includes 5 GB of storage and 25 billion rows read a month.
- Load places, settlements and roads (merge the segments of one road into one result).
- Rank by text match, then importance (city > town > shop), then distance when the caller sends lat/lon.
- Decide: how to treat short forms (Jln/Jalan, Tmn/Taman, Kg/Kampung) and misspellings.
- A refresh must load a new set of tables and then switch, so searches never see half-loaded data.

## 2. Map display

Our own Malaysia map for a website or app.

- One PMTiles file on **R2** (10 GB free, no egress fee), read in ranges by the Worker. It will not fit in
  static assets if it is over the 25 MiB per-file limit.
- Display with MapLibre GL. The map must show the OpenStreetMap credit.
- Decide: map style, and Malay or English labels.

## 3. Directions and turn-by-turn

- **Valhalla** in a **Cloudflare Container**, with the road network built locally and shipped in the image.
  The Worker checks requests, caches repeated routes and calls the container.
- Rough cost if always on, on top of the $5 plan and before CPU: 1 GB about $7/month, 4 GB about $28/month.
  Sleeping when idle costs less, but the next request waits for a cold start (often 1-3 s).
- Start with a local test: memory needed, speed, and route quality on known trips. Stop there if 4 GB is not enough.
- Limits: no live traffic, so rush-hour times will be optimistic. GPS tracking, voice and rerouting belong in a phone app.
- Decide: **cars, motorcycles or both**. Confirm: whether Valhalla has Malay instructions.

## Operations

- Monthly refresh in GitHub Actions that deploys only when the tests pass.
- No API key for the current endpoints (decided 2026-12-15): they are cheap to run. Add a key or rate limit
  when a costly feature arrives, directions above all.
