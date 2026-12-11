param(
  [string]$Version,
  [string]$Date = (Get-Date -Format "yyyy-MM-dd")
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Version) { $Version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version }
$exePath = Join-Path $root "src-tauri\target\release\lume-player.exe"
if (!(Test-Path $exePath)) {
  throw "Release executable not found: $exePath"
}
if ([System.Diagnostics.FileVersionInfo]::GetVersionInfo($exePath).ProductVersion -ne $Version) {
  throw "The release executable does not match version $Version. Rebuild it before packaging."
}
$notesPath = Join-Path $root "docs\releases\v$Version.md"
$notes = @(Get-Content -LiteralPath $notesPath -Encoding UTF8 | Where-Object { $_.StartsWith('- ') } | ForEach-Object {
  $_.Substring(2).Replace('**', '').Replace('`', '')
})
if ($notes.Count -eq 0) { throw "No release notes found in $notesPath" }

$outDir = Join-Path $root "release"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$stageDir = Join-Path $outDir (".lume-pack-" + [Guid]::NewGuid().ToString("N"))
$stagedZip = "$stageDir.zip"
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

try {
  Copy-Item -LiteralPath $exePath -Destination (Join-Path $stageDir "lume-player.exe") -Force

  $manifest = [ordered]@{
    app = "Lume"
    version = $Version
    date = $Date
    payload = "lume-player.exe"
    notes = $notes
  }

  $manifestJson = $manifest | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText((Join-Path $stageDir "manifest.json"), $manifestJson, [System.Text.UTF8Encoding]::new($false))

  $zipPath = Join-Path $outDir ("Lume-v{0}-update.zip" -f $Version)

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory(
    $stageDir,
    $stagedZip,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false
  )
  Move-Item -LiteralPath $stagedZip -Destination $zipPath -Force
  $zipFile = Get-Item $zipPath
  Write-Output ("UPDATE_ZIP: {0} ({1:N2} MB)" -f $zipFile.FullName, ($zipFile.Length / 1MB))
} finally {
  [System.IO.File]::Delete($stagedZip)
  [System.IO.File]::Delete((Join-Path $stageDir 'manifest.json'))
  [System.IO.File]::Delete((Join-Path $stageDir 'lume-player.exe'))
  [System.IO.Directory]::Delete($stageDir)
}
