param(
  [string]$Version = "0.5.2",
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
      "新增「3D 平面」歌词显示模式（快捷键 V）：左置悬浮圆角封面与下方歌名/歌手，右置整齐排列的多行歌词与上下平滑渐隐遮罩，支持点击跳转与滚轮预览",
      "新增 3D 平面专属「律动横移」运镜（禁用单句穿梭运镜，支持切回固定居中）：统一 3D 平面随节拍轻柔左右横移并以纯 Y 轴联动透视倾斜"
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
