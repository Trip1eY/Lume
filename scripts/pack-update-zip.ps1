param(
  [string]$Version = "0.5.0",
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
      "原生纯 Rust 接入 QQ 音乐：微信/QQ 扫码登录、云歌单、猜你喜欢 FM、新歌搜索与 QRC 毫秒级逐字歌词",
      "歌词末尾括号和声自动剥离并精准对齐为背景飘影回声，长英文回声自适应缩放",
      "新增 3 款全空间 3D 特效：「流光光栅」（长虹玻璃 + 左右声波涟漪）、「水镜涟漪」与柔滑护眼的「时空光廊」"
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
