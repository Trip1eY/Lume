param(
  [string]$Version = "0.4.0",
  [string]$Date = (Get-Date -Format "yyyy-MM-dd")
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$root = Split-Path -Parent $PSScriptRoot
$exePath = Join-Path $root "src-tauri\target\release\lume-player.exe"
if (!(Test-Path $exePath)) {
  throw "Release executable not found: $exePath"
}

$outDir = Join-Path $root "release"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$stageDir = Join-Path $outDir (".lume-pack-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

try {
  Copy-Item -LiteralPath $exePath -Destination (Join-Path $stageDir "lume-player.exe") -Force

  $manifest = [ordered]@{
    app = "Lume"
    version = $Version
    date = $Date
    payload = "lume-player.exe"
    notes = @(
      "新增启动自动检查更新：每次打开自动核对 GitHub Releases（Trip1eY/Lume）最新版本号",
      "版本落后时自动下载最新更新包并展示进度与日志，校验通过后自动无感重启升级",
      "保留「检查更新」手动入口与离线拖入 .zip 压缩包双通道，保留全部登录态与参数"
    )
  }

  $manifestJson = $manifest | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText((Join-Path $stageDir "manifest.json"), $manifestJson, [System.Text.UTF8Encoding]::new($false))

  $zipPath = Join-Path $outDir ("Lume-v{0}-update.zip" -f $Version)
  if (Test-Path $zipPath) { Remove-Item -Force $zipPath }

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory(
    $stageDir,
    $zipPath,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false
  )
  $zipFile = Get-Item $zipPath
  Write-Output ("UPDATE_ZIP: {0} ({1:N2} MB)" -f $zipFile.FullName, ($zipFile.Length / 1MB))
} finally {
  Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
}
