#!/usr/bin/env bash
# For the maintainer: publish the data built by `npm run data`, which is what `npm run build` downloads.
# The tag is the data format. Use a new one (and update package.json) if a change would break older code.
set -euo pipefail
cd "$(dirname "$0")/.."
tag=data-v1
npm test
mkdir -p data
tar --sort=name --owner=0 --group=0 --numeric-owner -czf data/map-data.tar.gz \
  public/cells public/types public/search src/index.json src/types.json src/search.json test/truth.json
notes="Map data for the Worker, built from OpenStreetMap as of $(node -p 'require("./src/index.json").osm_timestamp').

© OpenStreetMap contributors. This database is available under the Open Database License (ODbL) 1.0: https://opendatacommons.org/licenses/odbl/1-0/"
if gh release view "$tag" >/dev/null 2>&1; then
  gh release upload "$tag" data/map-data.tar.gz --clobber
  gh release edit "$tag" --notes "$notes"
else
  gh release create "$tag" data/map-data.tar.gz --title "Map data" --notes "$notes"
fi
