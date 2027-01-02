# Plan

Done: `/reverse`, `/batch`, `/nearby`, `/types`, place details, `/search` (static files, not D1: decided 2027-01-02), monthly
data refresh. Everything below is **not started**.
Costs and limits were read from Cloudflare's docs on 2026-12-15; check them again before building.

## 1. Map display

Our own Malaysia map for a website or app.

- One PMTiles file on **R2** (10 GB free, no egress fee), read in ranges by the Worker. It will not fit in
  static assets if it is over the 25 MiB per-file limit.
- Display with MapLibre GL. The map must show the OpenStreetMap credit.
- Decide: map style, and Malay or English labels.

## 2. Directions and turn-by-turn

- **Valhalla** in a **Cloudflare Container**, with the road network built locally and shipped in the image.
  The Worker checks requests, caches repeated routes and calls the container.
- Rough cost if always on, on top of the $5 plan and before CPU: 1 GB about $7/month, 4 GB about $28/month.
  Sleeping when idle costs less, but the next request waits for a cold start (often 1-3 s).
- Start with a local test: memory needed, speed, and route quality on known trips. Stop there if 4 GB is not enough.
- Limits: no live traffic, so rush-hour times will be optimistic. GPS tracking, voice and rerouting belong in a phone app.
- Decide: **cars, motorcycles or both**. Confirm: whether Valhalla has Malay instructions.

## Operations

- The monthly refresh publishes data but does not deploy. Deploying too needs a Cloudflare token in GitHub's secrets.
- Free plan room: 14,040 of 20,000 files used. Check this after adding data.
- No API key for the current endpoints (decided 2026-12-15): they are cheap to run. Add a key or rate limit
  when a costly feature arrives, directions above all.
