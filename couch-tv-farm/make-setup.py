"""Pack the built app with a double-click installer for Windows: 
make-setup.py <couch-tv folder> <out.zip> <steps.txt>

The installer is Couch TV's own (samsung/setup/install-windows.ps1) with one step added: on the
household's computer it writes that computer's address, its helper's key and (when given) the calendar
link into its own copy of the app, and removes that copy again after installing.
"""
import os
import sys
import zipfile

up, out = sys.argv[1], sys.argv[2]
setup = os.path.join(up, "samsung", "setup")
STEP = r'''
# ---- the farm: this computer's address, the helper's key and the calendar, in this computer's own copy ----
function Set-FarmSettings($From, $To, $Bridge, $Key, $Link) {
  Copy-Item -Force $From $To
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::Open($To, [System.IO.Compression.ZipArchiveMode]::Update)
  try {
    $entry = $zip.GetEntry("settings.js")
    $reader = New-Object System.IO.StreamReader($entry.Open())
    $text = $reader.ReadToEnd(); $reader.Dispose()
    if ($text -notmatch '(?s)window\.COUCH_TIZEN\s*=\s*(\{.*\})') { throw "settings.js in CouchTV.wgt looks different" }
    $s = $Matches[1] | ConvertFrom-Json
    if ($Bridge) { $s.bridge = $Bridge }
    if ($Key) { $s.key = $Key }
    if ($Link) { $s | Add-Member -Force -NotePropertyName farm_link -NotePropertyValue $Link }
    $entry.Delete()
    $new = $zip.CreateEntry("settings.js")
    $writer = New-Object System.IO.StreamWriter($new.Open(), (New-Object System.Text.UTF8Encoding($false)))
    $writer.Write("window.COUCH_TIZEN=" + ($s | ConvertTo-Json -Compress) + ";"); $writer.Dispose()
  } finally { $zip.Dispose() }
}
$Port = 5400; $Key = ""
$HelperFile = Join-Path $env:APPDATA "couch-tv Setup\helper.json"
if (Test-Path $HelperFile) {
  try {
    $h = Get-Content -Raw -Encoding UTF8 $HelperFile | ConvertFrom-Json
    if ($h.port) { $Port = [int]$h.port }
    if ($h.pairing_key) { $Key = [string]$h.pairing_key }
  } catch {}
}
if (-not $Key) {
  Write-Host ""
  Write-Host "The Couch TV Helper was not found on this computer. The home works without it, only"
  Write-Host "Keep watching stays empty. Run this again on the computer with the Helper to add it."
}
Write-Host ""
Write-Host "The countdown reads your calendar. In Google Calendar on this computer: Settings, your calendar,"
Write-Host "Integrate calendar, Secret address in iCal format, Copy. Paste it here with a right click."
Write-Host "It only goes to your own TV. Or just press Enter to skip (a link the TV already has stays)."
$Link = ""
while ($true) {
  $Link = ([string](Read-Host "Calendar link")).Trim()
  if (-not $Link -or $Link -match '^https://[^\s"]+$') { break }
  Write-Host "That is not a calendar link: it starts with https://"
}
$Bridge = ""
if ($MyIp) { $Bridge = "http://" + $MyIp + ":" + $Port }
$Own = Join-Path $Tools "CouchTV-own.wgt"
Set-FarmSettings $Wgt $Own $Bridge $Key $Link
$Wgt = $Own

# ---- 4. install ----'''
with open(os.path.join(setup, "install-windows.ps1")) as f:
    ps = f.read()
for old, new in [("\n# ---- 4. install ----", STEP),
                 ("$Code = $LASTEXITCODE\nif ($Code -ne 0) {", "$Code = $LASTEXITCODE\nif ($Code -ne 0) {")]:
    if old in ps:
        assert ps.count(old) == 1
        ps = ps.replace(old, new)
end = "if ($Code -ne 0) {"
assert ps.count(end) == 1
ps = ps.replace(end, "if (Test-Path $Own) { Remove-Item -Force $Own }   # it held the key and the calendar link\n" + end)
with open(os.path.join(setup, "Install on Windows.cmd")) as f:
    cmd = f.read()
with open(sys.argv[3], encoding="utf-8") as f:   # the household's own short steps
    lees = f.read()
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    d = "Couch TV boerderij/"
    z.write(os.path.join(up, "build", "samsung", "CouchTV.wgt"), d + "CouchTV.wgt", zipfile.ZIP_STORED)
    for name, text in [("Install on Windows.cmd", cmd), ("install-windows.ps1", ps), ("LEES MIJ.txt", lees)]:
        z.writestr(d + name, text.replace("\n", "\r\n"))
print("made", out, os.path.getsize(out) // 1024, "KB")
