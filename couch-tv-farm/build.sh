#!/bin/bash
# build.sh <couch-tv folder> [bridge address]: the Samsung app with the farm layer in it
set -e
here=$(cd "$(dirname "$0")" && pwd); up=$(cd "$1" && pwd)
cp "$here/farm.js" "$up/tv-home/web/farm.js"
mkdir -p "$up/tv-home/web/backgrounds/mine"
cp "$here"/art/scene-* "$up/tv-home/web/backgrounds/mine/"
cp "$here/art/ps5x.svg" "$up/tv-home/web/app-icons/"
[ -f "$up/tv-home/web/farm-config.js" ] || { echo "make tv-home/web/farm-config.js first (see farm-config.example.js)"; exit 1; }
python3 "$here/apply.py" "$up"
(cd "$up" && python3 samsung/build.py ${2:+--bridge "$2"})
node "$here/slim.mjs" "$up"
cd "$up/build/samsung" && rm -f CouchTV.wgt && python3 - <<'PY'
import os, zipfile
with zipfile.ZipFile("CouchTV.wgt", "w", zipfile.ZIP_DEFLATED) as z:
    for d, _, names in os.walk("app"):
        for n in sorted(names):
            f = os.path.join(d, n)
            z.write(f, os.path.relpath(f, "app"))
print("CouchTV.wgt", os.path.getsize("CouchTV.wgt") // 1024, "KB")
PY
