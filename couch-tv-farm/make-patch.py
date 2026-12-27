"""What the farm adds to Couch TV's official Samsung package, without the household's own files.

make-patch.py <official couch-tv-samsung-setup.zip> <setup zip from make-setup.py> <out.zip>
farm-config.js and settings.js are left out: those belong to one home.
"""
import hashlib
import io
import json
import sys
import zipfile

OWN = {"farm-config.js", "settings.js"}
def wgt(path):
    z = zipfile.ZipFile(path)
    name = [n for n in z.namelist() if n.endswith("CouchTV.wgt")][0]
    return z, zipfile.ZipFile(io.BytesIO(z.read(name)))
_, a = wgt(sys.argv[1])
setup, b = wgt(sys.argv[2])
A, B = set(a.namelist()), set(b.namelist())
files = [n for n in sorted(B) if n not in OWN and (n not in A or a.read(n) != b.read(n))]
want = {n: hashlib.sha256(b.read(n)).hexdigest() for n in sorted(B) if n not in OWN}
with zipfile.ZipFile(sys.argv[3], "w", zipfile.ZIP_DEFLATED) as z:
    def put(n, data):
        i = zipfile.ZipInfo(n, (2026, 1, 1, 0, 0, 0))
        i.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(i, data)
    for n in files:
        put("app/" + n, b.read(n))
    put("install-windows.ps1", [setup.read(n) for n in setup.namelist() if n.endswith(".ps1")][0])
    put("files.json", json.dumps({"remove": sorted(A - B), "sha256": want}, indent=0))
print(len(files), "files; removed", sorted(A - B))
