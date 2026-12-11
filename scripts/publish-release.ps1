param(
  [string]$Version,
  [string]$Owner = "Trip1eY",
  [string]$Repo = "Lume",
  [switch]$UpdateOnly
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = Split-Path -Parent $PSScriptRoot
if (-not $Version) { $Version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version }
$tag = "v$Version"
$zipPath = Join-Path $root ("release\Lume-v{0}-update.zip" -f $Version)
$setupPath = Join-Path $root ("src-tauri\target\release\bundle\nsis\Lume_{0}_x64-setup.exe" -f $Version)

if (!(Test-Path $zipPath)) { throw "Update ZIP not found: $zipPath (run scripts/pack-update-zip.ps1 first)" }
$assetsToUpload = @($zipPath)
if (-not $UpdateOnly -and (Test-Path -LiteralPath $setupPath)) { $assetsToUpload += $setupPath }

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

if ($manifest.version -ne $Version) { throw "The ZIP manifest does not match version $Version." }
$notesPath = Join-Path $root "docs\releases\$tag.md"
if (Test-Path -LiteralPath $notesPath) {
  $bodyMd = (Get-Content -LiteralPath $notesPath -Encoding UTF8 -Raw).Trim()
} else {
  $bullets = ($manifest.notes | ForEach-Object { "- $_" }) -join "`n"
  $bodyMd = "## Lume $tag 更新日志`n`n$bullets`n`n可在应用内检查更新，或将更新包拖入播放器升级。"
}
if ($assetsToUpload -contains $setupPath) {
  $bodyMd += "`n`n首次安装可下载 ``$(Split-Path -Leaf $setupPath)``。"
}

# Create or reuse release for $tag
$release = $null
try {
  $release = Invoke-RestMethod -Method Get -Uri "https://api.github.com/repos/$Owner/$Repo/releases/tags/$tag" -Headers $headers
  Write-Output "Reusing existing release: $($release.html_url)"
} catch {
  if ([int]$_.Exception.Response.StatusCode -ne 404) { throw }
  # Drafts may only be visible in the authenticated release list.
  $release = (Invoke-RestMethod -Uri "https://api.github.com/repos/$Owner/$Repo/releases?per_page=100" -Headers $headers) |
    Where-Object { $_.tag_name -eq $tag } | Select-Object -First 1
}
if (-not $release) {
  $payload = @{
    tag_name = $tag
    name = "Lume $tag"
    body = $bodyMd
    draft = $true
    prerelease = $false
  } | ConvertTo-Json -Depth 4
  $payloadBytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
  $release = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$Owner/$Repo/releases" -Headers $headers -ContentType "application/json; charset=utf-8" -Body $payloadBytes
  Write-Output "Created draft: $($release.html_url)"
}

if ($UpdateOnly -and @($release.assets | Where-Object { $_.name -ne (Split-Path -Leaf $zipPath) }).Count -gt 0) {
  throw "This release already has assets outside the update-only selection."
}
$uploadBase = "https://uploads.github.com/repos/$Owner/$Repo/releases/$($release.id)/assets"

foreach ($filePath in $assetsToUpload) {
  $fileName = Split-Path -Leaf $filePath
  $fileLength = (Get-Item -LiteralPath $filePath).Length
  $digest = "sha256:$((Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash.ToLowerInvariant())"
  $existing = $release.assets | Where-Object { $_.name -eq $fileName } | Select-Object -First 1
  if ($existing) {
    if ($existing.state -eq 'uploaded' -and $existing.size -eq $fileLength -and $existing.digest -eq $digest) { continue }
    if ($UpdateOnly -and -not $release.draft) { throw "The published asset $fileName differs from the local file." }
    Invoke-RestMethod -Method Delete -Uri "https://api.github.com/repos/$Owner/$Repo/releases/assets/$($existing.id)" -Headers $headers | Out-Null
  }
  $mime = if ($fileName.EndsWith(".zip")) { "application/zip" } else { "application/octet-stream" }
  $uploadUrl = "${uploadBase}?name=$([Uri]::EscapeDataString($fileName))"
  $uploaded = Invoke-RestMethod -Method Post -Uri $uploadUrl -Headers $headers -ContentType $mime -InFile $filePath
  if ($uploaded.state -ne 'uploaded' -or $uploaded.size -ne $fileLength -or ($uploaded.digest -and $uploaded.digest -ne $digest)) {
    throw "Upload verification failed for $fileName."
  }
  Write-Output ("UPLOADED: {0} ({1:N2} MB) -> {2}" -f $uploaded.name, ($uploaded.size / 1MB), $uploaded.browser_download_url)
}

if ($release.draft) {
  $publish = @{ draft = $false; prerelease = $false; make_latest = "true"; body = $bodyMd } | ConvertTo-Json
  $release = Invoke-RestMethod -Method Patch -Uri $release.url -Headers $headers -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($publish))
}
Write-Output "RELEASE_URL: $($release.html_url)"
