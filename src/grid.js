// Which cell file holds a coordinate. Must match bounds() in pipeline/build_cells.py.

export function cellAt(lat, lon, z) {
  const n = 2 ** z;
  const rad = (lat * Math.PI) / 180;
  return {
    z,
    x: Math.floor(((lon + 180) / 360) * n),
    y: Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n),
  };
}

/** South-west corner of a cell, the origin of its stored coordinates. */
export function cellOrigin({ z, x, y }) {
  const n = 2 ** z;
  return {
    west: (x / n) * 360 - 180,
    south: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI,
  };
}

export function createGrid(index) {
  const roots = new Set(index.roots);
  const splits = new Set(index.splits);
  /** The cell to read, or null when the coordinate is nowhere near Malaysia. */
  return function findCell(lat, lon) {
    let cell = cellAt(lat, lon, index.min_zoom);
    if (!roots.has(`${cell.x}/${cell.y}`)) return null;
    while (splits.has(`${cell.z}/${cell.x}/${cell.y}`)) cell = cellAt(lat, lon, cell.z + 1);
    return cell;
  };
}
