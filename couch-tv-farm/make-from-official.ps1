# Makes the farm's CouchTV.wgt on this computer from Couch TV's official Samsung package (0.13.45).
# It only writes in -Out, and stops when any file is not exactly the tested one. It installs nothing.
param([Parameter(Mandatory)]$Official, [Parameter(Mandatory)]$Patch, [Parameter(Mandatory)]$Config, [Parameter(Mandatory)]$Out)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$OfficialSha = "890ce38667a3623371aa79de6fc32d81127fd341fa96ebf7e452f31fb8b7f163"
if ((Get-FileHash -Algorithm SHA256 $Official).Hash.ToLower() -ne $OfficialSha) { throw "The official package is not Couch TV 0.13.45" }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Resolve-Path $Out).Path
$Wgt = Join-Path $Out "CouchTV.wgt"
function Read-Entry($e) { $s = $e.Open(); $m = New-Object System.IO.MemoryStream; $s.CopyTo($m); $s.Dispose(); , $m.ToArray() }
$o = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path $Official).Path)
try { [System.IO.File]::WriteAllBytes($Wgt, (Read-Entry ($o.Entries | Where-Object { $_.Name -eq "CouchTV.wgt" }))) } finally { $o.Dispose() }
$p = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path $Patch).Path)
$z = [System.IO.Compression.ZipFile]::Open($Wgt, [System.IO.Compression.ZipArchiveMode]::Update)
function Set-Entry($name, [byte[]]$data) {
  $old = $z.GetEntry($name); if ($old) { $old.Delete() }
  $s = $z.CreateEntry($name).Open(); $s.Write($data, 0, $data.Length); $s.Dispose()
}
try {
  $list = [System.Text.Encoding]::UTF8.GetString((Read-Entry $p.GetEntry("files.json"))) | ConvertFrom-Json
  foreach ($n in $list.remove) { $e = $z.GetEntry($n); if ($e) { $e.Delete() } }
  foreach ($e in $p.Entries) { if ($e.FullName -like "app/?*") { Set-Entry $e.FullName.Substring(4) (Read-Entry $e) } }
  Set-Entry "farm-config.js" ([System.IO.File]::ReadAllBytes((Resolve-Path $Config).Path))
  [System.IO.File]::WriteAllBytes((Join-Path $Out "install-windows.ps1"), (Read-Entry $p.GetEntry("install-windows.ps1")))
} finally { $z.Dispose(); $p.Dispose() }
# every file is the tested one, and nothing else is in it
$z = [System.IO.Compression.ZipFile]::OpenRead($Wgt)
$sha = [System.Security.Cryptography.SHA256]::Create()
try {
  $want = @{}; $list.sha256.PSObject.Properties | ForEach-Object { $want[$_.Name] = $_.Value }
  $seen = 0
  foreach ($e in $z.Entries) {
    if ($e.FullName -eq "farm-config.js" -or $e.FullName -eq "settings.js") { continue }
    $h = -join ($sha.ComputeHash([byte[]](Read-Entry $e)) | ForEach-Object { $_.ToString("x2") })
    if ($want[$e.FullName] -ne $h) { throw "Not the tested file: $($e.FullName)" }
    $seen++
  }
  if ($seen -ne $want.Count) { throw "Files are missing: $seen of $($want.Count)" }
} finally { $z.Dispose() }
Write-Host "Made and checked: $Wgt ($seen files)"
