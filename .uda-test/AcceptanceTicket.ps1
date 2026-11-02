# Layer A ticket state machine. This file contains no input dispatch and no window
# activation. Every validator takes ordinary optional parameters and returns a refusal;
# an absent scenario or action is never treated as "match anything".
#
# The Phase 4A.3 incident used a mandatory parameter that failed binding with a
# non-terminating error. No caller may rely on $ErrorActionPreference to stop execution:
# callers must inspect an explicit result before doing anything else.

$script:AcceptanceHarnessRoot = $PSScriptRoot
$script:AcceptanceActions = @(
  "click", "combo", "shortcut", "hold", "barrierCancel", "emergency"
)
$script:AcceptanceTicketRoot = Join-Path $PSScriptRoot ".tickets"
$script:AcceptanceCancelledFile = Join-Path $script:AcceptanceTicketRoot "CANCELLED"
$script:AcceptanceTicketNamePattern = '^ticket-[0-9a-f]{32}\.json$'

function Get-AcceptanceNowMs {
  [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}

function Resolve-AcceptanceHarnessPath {
  param([string]$Path = "")
  if ([string]::IsNullOrWhiteSpace($Path)) { throw "path is missing" }
  $root = [IO.Path]::GetFullPath($script:AcceptanceHarnessRoot) + [IO.Path]::DirectorySeparatorChar
  $full = if ([IO.Path]::IsPathRooted($Path)) {
    [IO.Path]::GetFullPath($Path)
  } else {
    [IO.Path]::GetFullPath((Join-Path $script:AcceptanceHarnessRoot $Path))
  }
  if (-not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
    throw "path is outside the acceptance harness"
  }
  return $full
}

function Test-AcceptanceTicketPath {
  param([string]$Path = "")
  if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
  try {
    $root = [IO.Path]::GetFullPath($script:AcceptanceTicketRoot) + [IO.Path]::DirectorySeparatorChar
    $full = [IO.Path]::GetFullPath($Path)
    if (-not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { return $false }
    # Only the canonical minted name is a ticket. Consumed files carry a different
    # suffix after the atomic rename and must never be readable as a fresh ticket.
    return ([IO.Path]::GetFileName($full) -match $script:AcceptanceTicketNamePattern)
  } catch {
    return $false
  }
}

function Test-AcceptanceRegularTicketFile {
  param([string]$Path = "")
  try {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    return (-not $item.PSIsContainer -and -not $item.LinkType)
  } catch {
    return $false
  }
}

function Test-AcceptanceCancelled {
  Test-Path -LiteralPath $script:AcceptanceCancelledFile
}

function Test-AcceptanceTicketGrant {
  param(
    $Grant = $null,
    [string]$Action = "",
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
  if ([string]::IsNullOrWhiteSpace($Action) -or $Action -notin $script:AcceptanceActions) {
    return [pscustomobject]@{ Ok = $false; Reason = "action is missing or not allowlisted" }
  }
  if ([string]::IsNullOrWhiteSpace($Scenario)) {
    return [pscustomobject]@{ Ok = $false; Reason = "scenario is missing" }
  }
  if ($Scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') {
    return [pscustomobject]@{ Ok = $false; Reason = "scenario id is invalid" }
  }
  if ($null -eq $Grant -or $Grant -isnot [pscustomobject]) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket is missing or malformed" }
  }
  $grantVersion = 0L
  if (($Grant.version -isnot [int] -and $Grant.version -isnot [long]) -or
      -not [int64]::TryParse([string]$Grant.version, [ref]$grantVersion) -or
      $grantVersion -ne 1) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket version is unsupported" }
  }
  if ($Grant.nonce -isnot [string] -or $Grant.nonce -notmatch '^[0-9a-fA-F]{32}$') {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket nonce is malformed" }
  }
  if ($Grant.action -isnot [string] -or $Grant.action -notin $script:AcceptanceActions) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket action is not allowlisted" }
  }
  if ($Grant.action -ne $Action) {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket is for action '$($Grant.action)', not '$Action'" }
  }
  if ($Grant.scenario -isnot [string] -or
      [string]$Grant.scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') {
    return [pscustomobject]@{ Ok = $false; Reason = "ticket scenario is invalid" }
  }
  if ([string]$Grant.scenario -ne $Scenario) {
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

  if ($null -eq $Grant.target -or $Grant.target -isnot [pscustomobject] -or $null -eq $Target) {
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
    if ($null -eq $Grant.coordinate -or $Grant.coordinate -isnot [pscustomobject] -or
        [string]$Grant.coordinate.mode -ne "window") {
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
    [string]$Scenario = "",
    [string]$Action = "",
    $Target = $null,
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
  if ($null -eq $Target) { throw "target is missing" }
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

  if (Test-Path -LiteralPath $script:AcceptanceTicketRoot) {
    $rootItem = Get-Item -LiteralPath $script:AcceptanceTicketRoot -Force
    if (-not $rootItem.PSIsContainer -or $rootItem.LinkType) {
      throw "ticket root is not a regular directory"
    }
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
  param([string]$Path = "")
  if (-not (Test-AcceptanceTicketPath $Path)) { throw "ticket path is not a canonical harness ticket" }
  if (-not (Test-AcceptanceRegularTicketFile $Path)) { throw "ticket is missing, stale, linked, or already used" }
  try { Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json } catch { throw "ticket is unreadable" }
}

function Consume-AcceptanceTicketFile {
  param([string]$Path = "")
  if (-not (Test-AcceptanceTicketPath $Path)) { return $false }
  if (-not (Test-AcceptanceRegularTicketFile $Path)) { return $false }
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
