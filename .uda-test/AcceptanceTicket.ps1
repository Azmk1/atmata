# Canonical real-input authorization for the Windows acceptance harness.
#
# A successful preflight is evidence, not permission. Invoke-GatedInput.ps1 mints one
# short-lived ticket for one scenario, action and target identity. The low-level sender
# consumes that ticket atomically immediately before it calls the OS input API.
#
# This file is the only ticket implementation. Node helpers are thin adapters that call
# the PowerShell boundary; they do not reimplement these rules.

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class AcceptanceTicketNative {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity); return sb.ToString(); }
}
"@

$script:AcceptanceHarnessRoot = $PSScriptRoot
$script:AcceptanceActions = @(
  "click", "combo", "shortcut", "hold", "barrierCancel", "emergency", "activate"
)
$script:AcceptanceTicketRoot = Join-Path $PSScriptRoot ".tickets"
$script:AcceptanceCancelledFile = Join-Path $script:AcceptanceTicketRoot "CANCELLED"

function Get-AcceptanceNowMs {
  [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}

function Test-AcceptanceTicketPath {
  param([Parameter(Mandatory)][string]$Path)
  $root = [IO.Path]::GetFullPath($script:AcceptanceTicketRoot) + [IO.Path]::DirectorySeparatorChar
  $full = [IO.Path]::GetFullPath($Path)
  return $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)
}

function Test-AcceptanceCancelled {
  Test-Path -LiteralPath $script:AcceptanceCancelledFile
}

function Test-AcceptanceTicketGrant {
  param(
    [Parameter(Mandatory)]$Grant,
    [Parameter(Mandatory)][string]$Action,
    [string]$Scenario = "",
    $Target = $null,
    $Coordinate = $null,
    [switch]$RequirePoint,
    [long]$NowMs = 0,
    [bool]$Cancelled = $false
  )
  if ($NowMs -le 0) { $NowMs = Get-AcceptanceNowMs }
  if ($Cancelled) {
    return [pscustomobject]@{ Ok = $false; Reason = "real-input authorization is cancelled" }
  }
  if ($null -eq $Grant -or $Grant -isnot [pscustomobject]) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket is missing or malformed" }
  }
  if ($Grant.version -ne 1) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket version is unsupported" }
  }
  if ($Grant.nonce -notmatch '^[0-9a-fA-F]{32}$') {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket nonce is malformed" }
  }
  if ($Grant.action -notin $script:AcceptanceActions) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket action is not allowlisted" }
  }
  if ($Grant.action -ne $Action) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket is for action '$($Grant.action)', not '$Action'" }
  }
  if ([string]$Grant.scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket scenario is invalid" }
  }
  if ($Scenario -and [string]$Grant.scenario -ne $Scenario) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket belongs to a different scenario" }
  }
  $issuedAt = 0L
  $expiresAt = 0L
  if (-not [int64]::TryParse([string]$Grant.issuedAt, [ref]$issuedAt) -or
      -not [int64]::TryParse([string]$Grant.expiresAt, [ref]$expiresAt)) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket timestamps are malformed" }
  }
  if ($expiresAt -le $issuedAt -or $expiresAt - $issuedAt -gt 15000) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket lifetime is invalid" }
  }
  if ($NowMs -ge $expiresAt) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket has expired" }
  }
  if ($NowMs -lt $issuedAt - 1000) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket was issued in the future" }
  }

  if ($null -eq $Grant.target -or $null -eq $Target) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket target identity is missing" }
  }
  foreach ($field in @("hwnd", "pid", "creationTime")) {
    $grantValue = 0L
    $liveValue = 0L
    if (-not [int64]::TryParse([string]$Grant.target.$field, [ref]$grantValue) -or
        -not [int64]::TryParse([string]$Target.$field, [ref]$liveValue)) {
      return [pscustomobject]@{ Ok = $false; Reason = "ticket target $field is malformed" }
    }
    if ($grantValue -ne $liveValue) {
      return [pscustomobject]@{ Ok = $false; Reason = "target $field differs from the authorized target" }
    }
  }
  if ([string]::IsNullOrWhiteSpace([string]$Grant.target.title) -or
      [string]$Grant.target.title -ne [string]$Target.title) {
    return [pscustomobject]@{ Ok = $false; Reason = "target title differs from the authorized target" }
  }

  if ($RequirePoint) {
    if ($null -eq $Grant.coordinate -or [string]$Grant.coordinate.mode -ne "window") {
      return [pscustomobject]@{ Ok = $false; Reason = "ticket has no window coordinate" }
    }
    $gx = 0; $gy = 0; $cx = 0; $cy = 0
    if (-not [int]::TryParse([string]$Grant.coordinate.x, [ref]$gx) -or
        -not [int]::TryParse([string]$Grant.coordinate.y, [ref]$gy)) {
      return [pscustomobject]@{ Ok = $false; Reason = "ticket coordinate is malformed" }
    }
    if ($null -eq $Coordinate) {
      return [pscustomobject]@{ Ok = $false; Reason = "sender coordinate is missing" }
    }
    if (-not [int]::TryParse([string]$Coordinate.x, [ref]$cx) -or
        -not [int]::TryParse([string]$Coordinate.y, [ref]$cy)) {
      return [pscustomobject]@{ Ok = $false; Reason = "sender coordinate is malformed" }
    }
    if ([string]$Grant.coordinate.mode -ne [string]$Coordinate.mode -or $gx -ne $cx -or $gy -ne $cy) {
      return [pscustomobject]@{ Ok = $false; Reason = "coordinate differs from the authorized point" }
    }
  } elseif ($null -ne $Grant.coordinate) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket unexpectedly carries a coordinate" }
  }

  [pscustomobject]@{ Ok = $true; Reason = "" }
}

function New-AcceptanceTicketGrant {
  param(
    [Parameter(Mandatory)][string]$Scenario,
    [Parameter(Mandatory)][string]$Action,
    [Parameter(Mandatory)]$Target,
    $Coordinate = $null,
    [long]$TtlMs = 15000
  )
  if ($Scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') {
    throw "scenario id is invalid"
  }
  if ($Action -notin $script:AcceptanceActions) {
    throw "action is not allowlisted"
  }
  if ($TtlMs -le 0 -or $TtlMs -gt 15000) {
    throw "ticket lifetime must be between 1 and 15000 ms"
  }
  if (Test-AcceptanceCancelled) {
    throw "real-input authorization is cancelled"
  }
  foreach ($field in @("hwnd", "pid", "creationTime")) {
    $value = 0L
    if (-not [int64]::TryParse([string]$Target.$field, [ref]$value) -or $value -le 0) {
      throw "target $field is invalid"
    }
  }
  if ([string]::IsNullOrWhiteSpace([string]$Target.title)) {
    throw "target title is missing"
  }
  if ($Action -eq "click") {
    if ($null -eq $Coordinate -or $Coordinate.mode -ne "window") {
      throw "a click ticket requires a window coordinate"
    }
  } elseif ($null -ne $Coordinate) {
    throw "only a click ticket may carry a coordinate"
  }

  New-Item -ItemType Directory -Path $script:AcceptanceTicketRoot -Force | Out-Null
  $nonce = [Guid]::NewGuid().ToString("N")
  $path = Join-Path $script:AcceptanceTicketRoot "ticket-$nonce.json"
  $issuedAt = Get-AcceptanceNowMs
  $grant = @{
    version = 1
    nonce = $nonce
    scenario = $Scenario
    action = $Action
    target = @{
      hwnd = [int64]$Target.hwnd
      pid = [int64]$Target.pid
      title = [string]$Target.title
      creationTime = [int64]$Target.creationTime
    }
    coordinate = $Coordinate
    issuedAt = $issuedAt
    expiresAt = $issuedAt + $TtlMs
  }
  [IO.File]::WriteAllText($path, ($grant | ConvertTo-Json -Depth 6 -Compress), [Text.UTF8Encoding]::new($false))
  [pscustomobject]@{ Path = $path; Grant = $grant }
}

function Read-AcceptanceTicketFile {
  param([Parameter(Mandatory)][string]$Path)
  if (-not (Test-AcceptanceTicketPath $Path)) { throw "ticket is outside the harness ticket directory" }
  if (-not (Test-Path -LiteralPath $Path)) { throw "ticket is missing, stale, or already used" }
  try { Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json } catch { throw "ticket is unreadable" }
}

function Consume-AcceptanceTicketFile {
  param([Parameter(Mandatory)][string]$Path)
  if (-not (Test-AcceptanceTicketPath $Path)) { return $false }
  $consumed = "$Path.consumed.$([Guid]::NewGuid().ToString('N'))"
  try {
    # Rename is atomic on one volume: exactly one caller can win a concurrent consume.
    [IO.File]::Move($Path, $consumed)
  } catch {
    return $false
  }
  Remove-Item -LiteralPath $consumed -Force -ErrorAction SilentlyContinue
  return $true
}

function Get-AcceptanceTargetInfo {
  param([Parameter(Mandatory)][string]$ReadyFile)
  if ([IO.Path]::IsPathRooted($ReadyFile)) { $readyPath = $ReadyFile }
  else { $readyPath = Join-Path $script:AcceptanceHarnessRoot $ReadyFile }
  if (-not (Test-Path -LiteralPath $readyPath)) { throw "ready file is missing" }
  $ready = Get-Content -LiteralPath $readyPath -Raw | ConvertFrom-Json
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ready.pid)" -ErrorAction SilentlyContinue
  if (-not $proc -or $proc.CommandLine -notmatch 'KeyTarget\.ps1') {
    throw "target process is gone or is not KeyTarget"
  }
  [pscustomobject]@{
    hwnd = [int64]$ready.hwnd
    pid = [int64]$ready.pid
    title = [string]([AcceptanceTicketNative]::Title([IntPtr][int64]$ready.hwnd))
    creationTime = ([DateTimeOffset]$proc.CreationDate).ToUnixTimeMilliseconds()
    logPath = [string]$ready.logPath
  }
}

function Assert-AcceptanceTargetLive {
  param([Parameter(Mandatory)]$Target)
  $fore = [AcceptanceTicketNative]::GetForegroundWindow()
  if ($fore -ne [IntPtr][int64]$Target.hwnd) {
    throw "target is not foreground (foreground $fore)"
  }
  if ([AcceptanceTicketNative]::Title($fore) -ne "UDA Key Target (test)") {
    throw "foreground title is not the approved target"
  }
  if ([AcceptanceTicketNative]::Title([IntPtr][int64]$Target.hwnd) -ne $Target.title) {
    throw "target title changed after authorization"
  }
}

function Assert-AcceptanceTicket {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][string]$Action,
    [string]$Scenario = "",
    [Parameter(Mandatory)]$Target,
    $Coordinate = $null,
    [switch]$RequirePoint
  )
  $grant = Read-AcceptanceTicketFile $Path
  Assert-AcceptanceTargetLive $Target
  $check = Test-AcceptanceTicketGrant -Grant $grant -Action $Action -Scenario $Scenario `
    -Target $Target -Coordinate $Coordinate -RequirePoint:$RequirePoint `
    -Cancelled:(Test-AcceptanceCancelled)
  if (-not $check.Ok) { throw $check.Reason }
  return $grant
}

function Use-AcceptanceTicket {
  param(
    [string]$Ticket,
    [Parameter(Mandatory)][string]$Action,
    [string]$Scenario = "",
    [string]$ReadyFile = "keytarget.ready.json",
    [int]$ClientX = 0,
    [int]$ClientY = 0,
    [switch]$RequirePoint
  )
  function Refuse([string]$message) {
    [Console]::Error.WriteLine("TICKET FAILED: $message")
    [Console]::Error.Flush()
    exit 11
  }
  if (-not $Ticket) { Refuse "direct sender invocation is disabled; use Invoke-GatedInput.ps1" }
  if ($Scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') { Refuse "scenario id is invalid" }
  $grant = $null
  try {
    $grant = Read-AcceptanceTicketFile $Ticket
    $target = Get-AcceptanceTargetInfo $ReadyFile
    $coordinate = if ($RequirePoint) { @{ mode = "window"; x = $ClientX; y = $ClientY } } else { $null }
    Assert-AcceptanceTargetLive $target
    $check = Test-AcceptanceTicketGrant -Grant $grant -Action $Action -Scenario $Scenario -Target $target `
      -Coordinate $coordinate -RequirePoint:$RequirePoint `
      -Cancelled:(Test-AcceptanceCancelled)
    if (-not $check.Ok) {
      if ($check.Reason -eq "ticket has expired") { Consume-AcceptanceTicketFile $Ticket | Out-Null }
      Refuse $check.Reason
    }
  } catch {
    Refuse $_.Exception.Message
  }

  # Consume before any input. A failure after this point cannot reuse the ticket.
  if (-not (Consume-AcceptanceTicketFile $Ticket)) {
    Refuse "ticket is missing, stale, or already used"
  }
  return $grant
}
