# Copy a stopped application profile to a separate store, or copy it back.
#
# This is deliberately not a sync tool: it never deletes files in the live profile,
# and it refuses to run while Universal Desktop Automation is open. The previous
# acceptance run moved files in and out of the live workflow folder while the app
# was running; an observer at that moment saw a partial library. A copy-only
# backup taken with the app stopped avoids that class of false alarm and cannot
# erase a user file.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .uda-test\Profile.ps1 `
#     -Action Backup -Profile "$env:APPDATA\dev.uda.desktop" -Store .uda-test\profile-backup
#   powershell -NoProfile -ExecutionPolicy Bypass -File .uda-test\Profile.ps1 `
#     -Action Restore -Profile "$env:APPDATA\dev.uda.desktop" -Store .uda-test\profile-backup
#
# A synthetic profile under .uda-test is allowed, so lifecycle tests do not need
# the real profile. `Verify` is read-only and may run while the app is open.

[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [ValidateSet("Backup", "Restore", "Verify")]
  [string]$Action,

  [string]$Profile = (Join-Path $env:APPDATA "dev.uda.desktop"),

  [string]$Store = (Join-Path $PSScriptRoot "profile-backup")
)

$ErrorActionPreference = "Stop"

function Fail([string]$Message) {
  Write-Output "PROFILE FAILED: $Message"
  exit 1
}

function Get-RelativeFiles([string]$Root) {
  $rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\', '/')
  Get-ChildItem -LiteralPath $rootFull -Recurse -File -Force | ForEach-Object {
    $relative = $_.FullName.Substring($rootFull.Length + 1).Replace('\', '/')
    [pscustomobject]@{
      Path = $relative
      Bytes = $_.Length
      Sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
    }
  } | Sort-Object Path
}

function Write-Manifest([string]$Root, [string]$Path) {
  $files = @(Get-RelativeFiles $Root)
  $manifest = [ordered]@{
    schemaVersion = 1
    createdAtUtc = [DateTime]::UtcNow.ToString("o")
    fileCount = $files.Count
    files = $files
  }
  $json = $manifest | ConvertTo-Json -Depth 4
  Set-Content -LiteralPath $Path -Value $json -Encoding UTF8
  return $files.Count
}

function Read-Manifest([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { Fail "manifest not found: $Path" }
  $m = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
  if ($m.schemaVersion -ne 1) { Fail "unsupported manifest schema $($m.schemaVersion)" }
  return $m
}

$profileFull = [IO.Path]::GetFullPath($Profile).TrimEnd('\', '/')
$storeFull = [IO.Path]::GetFullPath($Store).TrimEnd('\', '/')
$realProfile = [IO.Path]::GetFullPath((Join-Path $env:APPDATA "dev.uda.desktop")).TrimEnd('\', '/')
$harnessRoot = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\', '/')

if (-not (Test-Path -LiteralPath $profileFull -PathType Container)) {
  Fail "profile does not exist: $profileFull"
}
if ($profileFull -ne $realProfile -and
    -not $profileFull.StartsWith($harnessRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
  Fail "profile must be the real profile or a synthetic profile under $harnessRoot"
}
if ($storeFull -eq $profileFull -or
    $storeFull.StartsWith($profileFull + '\', [StringComparison]::OrdinalIgnoreCase) -or
    $profileFull.StartsWith($storeFull + '\', [StringComparison]::OrdinalIgnoreCase)) {
  Fail "store and profile must not contain each other"
}

$running = Get-Process universal-desktop-automation -ErrorAction SilentlyContinue
if ($running -and $Action -ne "Verify") {
  Fail "Universal Desktop Automation is running (PID $(($running | Select-Object -ExpandProperty Id) -join ',')); close it first"
}

switch ($Action) {
  "Verify" {
    $manifestPath = Join-Path $storeFull "manifest.json"
    $manifest = Read-Manifest $manifestPath
    $current = @(Get-RelativeFiles $profileFull)
    if ($current.Count -ne [int]$manifest.fileCount) {
      Fail "profile has $($current.Count) files, manifest has $($manifest.fileCount)"
    }
    $wanted = @{}
    foreach ($f in $manifest.files) { $wanted[$f.Path] = $f.Sha256 }
    $bad = @()
    foreach ($f in $current) {
      if (-not $wanted.ContainsKey($f.Path) -or $wanted[$f.Path] -ne $f.Sha256) {
        $bad += $f.Path
      }
    }
    if ($bad.Count -gt 0) { Fail "hash mismatch: $($bad -join ', ')" }
    Write-Output "PROFILE VERIFIED $($current.Count) files match $manifestPath"
  }

  "Backup" {
    if (Test-Path -LiteralPath $storeFull) {
      Fail "store already exists, refusing to replace it: $storeFull"
    }
    New-Item -ItemType Directory -Path $storeFull | Out-Null
    Get-ChildItem -LiteralPath $profileFull -Force | ForEach-Object {
      Copy-Item -LiteralPath $_.FullName -Destination $storeFull -Recurse -Force
    }
    $count = Write-Manifest $storeFull (Join-Path $storeFull "manifest.json")
    # The manifest is itself written after the copy, so it is not part of its own list.
    Write-Output "PROFILE BACKED UP $count files from $profileFull to $storeFull"
  }

  "Restore" {
    $manifestPath = Join-Path $storeFull "manifest.json"
    $manifest = Read-Manifest $manifestPath
    # Copy only files named by the manifest. Existing unrelated files stay put.
    foreach ($f in $manifest.files) {
      $source = Join-Path $storeFull $f.Path
      $target = Join-Path $profileFull $f.Path
      if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        Fail "manifest file missing from store: $($f.Path)"
      }
      $parent = Split-Path -Parent $target
      if (-not (Test-Path -LiteralPath $parent)) {
        New-Item -ItemType Directory -Path $parent | Out-Null
      }
      Copy-Item -LiteralPath $source -Destination $target -Force
    }
    $current = @(Get-RelativeFiles $profileFull)
    $byPath = @{}
    foreach ($f in $current) { $byPath[$f.Path] = $f.Sha256 }
    $bad = @()
    foreach ($f in $manifest.files) {
      if (-not $byPath.ContainsKey($f.Path) -or $byPath[$f.Path] -ne $f.Sha256) {
        $bad += $f.Path
      }
    }
    if ($bad.Count -gt 0) { Fail "restore hash mismatch: $($bad -join ', ')" }
    Write-Output "PROFILE RESTORED $($manifest.fileCount) files from $storeFull; no files were deleted"
  }
}
