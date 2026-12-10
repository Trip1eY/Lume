param(
  [string]$Version = "0.5.0",
  [string]$Owner = "Trip1eY",
  [string]$Repo = "Lume"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = Split-Path -Parent $PSScriptRoot
$tag = "v$Version"
$zipPath = Join-Path $root ("release\Lume-v{0}-update.zip" -f $Version)
$setupPath = Join-Path $root ("src-tauri\target\release\bundle\nsis\Lume_{0}_x64-setup.exe" -f $Version)

if (!(Test-Path $zipPath)) { throw "Update ZIP not found: $zipPath (run scripts/pack-update-zip.ps1 first)" }
if (!(Test-Path $setupPath)) { throw "NSIS Setup not found: $setupPath (run npx tauri bundle --bundles nsis first)" }

# Obtain GitHub token from Windows Git Credential Manager (never hardcoded!)
$env:GCM_INTERACTIVE = "never"
$env:GIT_TERMINAL_PROMPT = "0"
$credOut = "protocol=https`nhost=github.com`n`n" | git credential fill
$tokenLine = $credOut | Where-Object { $_ -like "password=*" } | Select-Object -First 1
if (-not $tokenLine) { throw "No saved GitHub credential found in git credential manager." }
$token = $tokenLine.Substring("password=".Length).Trim()

$headers = @{
  Authorization = "token $token"
  Accept = "application/vnd.github+json"
  "User-Agent" = "Lume-Release-Publisher"
}

# Read release notes from manifest.json inside the ZIP
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  $m = $z.GetEntry("manifest.json")
  $sr = New-Object System.IO.StreamReader($m.Open(), [System.Text.Encoding]::UTF8)
  $manifest = $sr.ReadToEnd() | ConvertFrom-Json
  $sr.Close()
} finally {
  $z.Dispose()
}

$bullets = ($manifest.notes | ForEach-Object { "- $_" }) -join "`n"
$bodyMd = @"
## Lume $tag 更新内容

$bullets

---

### 下载说明
- **首次安装 / 覆盖安装**：下载 ``Lume_${Version}_x64-setup.exe`` 双击安装。
- **自动更新 / 离线更新包**：``Lume-v${Version}-update.zip``（Lume ``v0.4.0+`` 启动时会自动下载此文件升级；旧版也可直接拖进窗口一键升级）。
"@

# Create or reuse release for $tag
$release = $null
try {
  $release = Invoke-RestMethod -Method Get -Uri "https://api.github.com/repos/$Owner/$Repo/releases/tags/$tag" -Headers $headers
  Write-Output "Reusing existing release: $($release.html_url)"
} catch {
  $payload = @{
    tag_name = $tag
    name = "Lume $tag"
    body = $bodyMd
    draft = $false
    prerelease = $false
  } | ConvertTo-Json -Depth 4
  $payloadBytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
  $release = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$Owner/$Repo/releases" -Headers $headers -ContentType "application/json; charset=utf-8" -Body $payloadBytes
  Write-Output "Created release: $($release.html_url)"
}

$uploadBase = "https://uploads.github.com/repos/$Owner/$Repo/releases/$($release.id)/assets"

foreach ($filePath in @($zipPath, $setupPath)) {
  $fileName = Split-Path -Leaf $filePath
  # Delete existing asset with same name if re-uploading
  $existing = $release.assets | Where-Object { $_.name -eq $fileName } | Select-Object -First 1
  if ($existing) {
    Invoke-RestMethod -Method Delete -Uri "https://api.github.com/repos/$Owner/$Repo/releases/assets/$($existing.id)" -Headers $headers | Out-Null
  }
  $mime = if ($fileName.EndsWith(".zip")) { "application/zip" } else { "application/octet-stream" }
  $uploadUrl = "${uploadBase}?name=$([Uri]::EscapeDataString($fileName))"
  $uploaded = Invoke-RestMethod -Method Post -Uri $uploadUrl -Headers $headers -ContentType $mime -InFile $filePath
  Write-Output ("UPLOADED: {0} ({1:N2} MB) -> {2}" -f $uploaded.name, ($uploaded.size / 1MB), $uploaded.browser_download_url)
}

Write-Output "RELEASE_URL: $($release.html_url)"
