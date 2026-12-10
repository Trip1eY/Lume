param(
  [string]$Version = "0.5.1",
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
      "修复酷狗音乐 VIP 账号仍触发 30 秒试听的问题（补齐 v5/url 的 vip_token、vip_type 与主版 Cookie 鉴权）",
      "支持启动时为已登录的酷狗旧会话自动静默刷新主版 VIP 凭证，无需重新扫码"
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
