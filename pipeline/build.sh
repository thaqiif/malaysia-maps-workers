#!/usr/bin/env bash
# Download the latest OSM data, rebuild every cell, and regenerate the test truth table.
set -euo pipefail
cd "$(dirname "$0")/.."
export PIP_USER=0
[ -x .venv/bin/python ] || python3 -m venv .venv
.venv/bin/pip install -q -r pipeline/requirements.txt
mkdir -p data/boundaries
# The map servers are sometimes busy, so keep trying for a few minutes.
get() { curl -fsSL --connect-timeout 20 --retry 8 --retry-delay 30 --retry-all-errors -o "$1" "$2"; }
base=https://download.geofabrik.de/asia/malaysia-singapore-brunei
get data/msb.osm.pbf "$base-latest.osm.pbf"
# Malaysia and Sabah: the extract cuts off two of their border segments.
for rel in 2108121 3879783; do
  get "data/boundaries/$rel.osm" "https://api.openstreetmap.org/api/0.6/relation/$rel/full"
done
.venv/bin/python -I pipeline/extract.py data/msb.osm.pbf data/boundaries data/malaysia.pickle
.venv/bin/python -I pipeline/build_cells.py data/malaysia.pickle public src/index.json
.venv/bin/python -I pipeline/build_types.py data/malaysia.pickle public src/types.json
.venv/bin/python -I pipeline/export_search.py data/malaysia.pickle data/msb.osm.pbf data/search.jsonl
node --max-old-space-size=4000 pipeline/build_search.mjs data/search.jsonl public src/search.json
.venv/bin/python -I pipeline/make_truth.py data/malaysia.pickle test/truth.json
