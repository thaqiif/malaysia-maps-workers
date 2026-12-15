"""Step 3: one set of files per place type, for "find nearby by type".

usage: build_types.py <malaysia.pickle> <assets dir> <types.json>

A type starts as a single file for all of Malaysia and is split into quarters while a file is too big, so
rare types stay in one file. Unlike the map cells there is no margin: the Worker reads every file in range.
"""
import json, math, os, pickle, shutil, sys

MAX_BYTES, MAX_Z = 64 * 1024, 16


def tile(lon, lat, z):
    n = 2 ** z
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return int((lon + 180) / 360 * n), int(y)


def main(src, assets, index_path):
    with open(src, "rb") as f:
        things = pickle.load(f)["things"]
    out = os.path.join(assets, "types")
    shutil.rmtree(out, ignore_errors=True)
    by_type = {}
    for name, types, oid, details, p in things:
        row = [name, oid, round(p.y, 5), round(p.x, 5), *([details] if details else [])]
        for t in types:
            by_type.setdefault(t, []).append(row)

    index, files = {}, 0
    for t, rows in sorted(by_type.items()):
        leaves, todo = [], [(0, 0, 0, rows)]
        while todo:
            z, x, y, group = todo.pop()
            body = json.dumps(group, ensure_ascii=False, separators=(",", ":")).encode()
            if len(body) > MAX_BYTES and z < MAX_Z:
                parts = {}
                for row in group:
                    parts.setdefault(tile(row[3], row[2], z + 1), []).append(row)
                todo += [(z + 1, *xy, g) for xy, g in parts.items()]
                continue
            os.makedirs(f"{out}/{t}/{z}/{x}", exist_ok=True)
            with open(f"{out}/{t}/{z}/{x}/{y}.json", "wb") as f:
                f.write(body)
            leaves.append([z, x, y])
        files += len(leaves)
        index[t] = {"count": len(rows), "files": sorted(leaves)}
    with open(index_path, "w") as f:
        json.dump(index, f, separators=(",", ":"))
    print(f"{len(things)} places, {len(index)} types, {files} files")
    print("most common:", sorted(((v["count"], k) for k, v in index.items()), reverse=True)[:25])


if __name__ == "__main__":
    main(*sys.argv[1:4])
