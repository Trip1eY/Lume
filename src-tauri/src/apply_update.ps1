# The launcher supplies pidToWait, src, dst and the staged SHA-256 digest.
$ErrorActionPreference = 'Stop'
$stage = [System.IO.Path]::GetDirectoryName($src)
$suffix = [Guid]::NewGuid().ToString('N')
$candidate = "$dst.$suffix.new"
$backup = "$dst.$suffix.bak"
$original = $null

function Get-LumeDigest([string]$Path) {
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $sha = [System.Security.Cryptography.SHA256]::Create()
        try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
        finally { $sha.Dispose() }
    } finally { $stream.Dispose() }
}

function Start-LumePlayer {
    $player = Start-Process -FilePath $dst -PassThru -ErrorAction Stop
    if ($player.WaitForExit(1800)) { throw 'The updated application exited during startup.' }
}

try {
    $old = Get-Process -Id $pidToWait -ErrorAction SilentlyContinue
    if ($old -and -not $old.WaitForExit(12000)) { throw 'The old application is still running.' }
    $original = Get-LumeDigest $dst
    if (-not $original) { throw 'Could not verify the installed application.' }

    # Copy onto the destination volume before a single atomic swap. Retrying
    # a locked destination must never overwrite a previously created backup.
    Copy-Item -LiteralPath $src -Destination $candidate -ErrorAction Stop
    if ((Get-LumeDigest $candidate) -ne $expected) { throw 'Staging checksum mismatch.' }
    for ($attempt = 1; ; $attempt++) {
        try {
            [System.IO.File]::Replace($candidate, $dst, $backup)
            break
        } catch {
            if ($attempt -ge 30 -or [System.IO.File]::Exists($backup)) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
    if ((Get-LumeDigest $dst) -ne $expected) { throw 'Replacement checksum mismatch.' }
    Start-LumePlayer
} catch {
    $reason = $_.Exception.Message
    try {
        if ($original -and [System.IO.File]::Exists($backup)) {
            if ((Get-LumeDigest $backup) -ne $original) { throw 'Backup checksum mismatch.' }
            Copy-Item -LiteralPath $backup -Destination $dst -Force -ErrorAction Stop
        }
        if ($original -and (Get-LumeDigest $dst) -eq $original) { Start-LumePlayer }
    } catch {
        $reason += " Recovery failed. " + $_.Exception.Message
    }
    Set-Content -LiteralPath (Join-Path $stage 'update-error.log') -Value "$reason Backup path $backup" -Encoding UTF8
    exit 1
} finally {
    Remove-Item -LiteralPath $candidate -Force -ErrorAction SilentlyContinue
}

# Cleanup failures cannot turn a successful launch into a rollback.
Remove-Item -LiteralPath $backup, $src, $PSCommandPath -Force -ErrorAction SilentlyContinue
try { [System.IO.Directory]::Delete($stage, $false) } catch {}
