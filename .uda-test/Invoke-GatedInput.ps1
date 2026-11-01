# The only supported entrypoint for low-level real-input acceptance.
# It runs the approved-target preflight, issues a one-use ticket, and invokes one
# allowlisted sender. Low-level senders refuse to run without that ticket.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Scenario,
  [Parameter(Mandatory)][ValidateSet("click", "combo", "shortcut", "hold", "barrierCancel", "emergency", "activate")]
  [string]$Action,
  [string]$ReadyFile = "keytarget.ready.json",
  [int]$ClientX = 100,
  [int]$ClientY = 100,
  [ValidateSet("left", "right", "middle")][string]$Button = "left",
  [string]$Combo = "Ctrl+Alt+F2",
  [int]$HoldMs = 700,
  [int]$Repeats = 1,
  [ValidateSet("stop", "emergency")][string]$Mode = "stop",
  [string]$LogFile = "lock-keys.log",
  [int]$TimeoutMs = 5000
)

$ErrorActionPreference = "Stop"
if ($Scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') {
  Write-Output "GATE FAILED: scenario id is invalid"
  exit 2
}
$ticketRoot = Join-Path $PSScriptRoot ".tickets"
New-Item -ItemType Directory -Path $ticketRoot -Force | Out-Null

$preflightArgs = @(
  "-NoProfile", "-ExecutionPolicy", "Bypass",
  "-File", (Join-Path $PSScriptRoot "Preflight.ps1"),
  "-ReadyFile", $ReadyFile
)
$coordinate = $null
if ($Action -eq "click") {
  $preflightArgs += @("-ClientX", "$ClientX", "-ClientY", "$ClientY")
  $coordinate = @{ mode = "window"; x = $ClientX; y = $ClientY }
} else {
  $preflightArgs += "-ClickCenter"
}
$preflight = & powershell @preflightArgs 2>&1 | Out-String
$preflight = $preflight.Trim()
if ($LASTEXITCODE -ne 0 -or -not $preflight.StartsWith("PREFLIGHT OK")) {
  Write-Output "GATE FAILED: $preflight"
  exit 1
}
$match = [regex]::Match($preflight, "hwnd=(\d+) pid=(\d+) title='([^']+)'")
if (-not $match.Success) {
  Write-Output "GATE FAILED: preflight did not return target identity"
  exit 1
}
$target = @{
  hwnd = [int64]$match.Groups[1].Value
  pid = [int64]$match.Groups[2].Value
  title = $match.Groups[3].Value
}

$nonce = [Guid]::NewGuid().ToString("N")
$ticketPath = Join-Path $ticketRoot "ticket-$nonce.json"
$grant = @{
  nonce = $nonce
  scenario = $Scenario
  action = $Action
  target = $target
  coordinate = $coordinate
  issuedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  expiresAt = [DateTimeOffset]::UtcNow.AddSeconds(15).ToUnixTimeMilliseconds()
}
[IO.File]::WriteAllText($ticketPath, ($grant | ConvertTo-Json -Depth 6 -Compress), [Text.UTF8Encoding]::new($false))

try {
  switch ($Action) {
    "click" {
      # Derive the physical point from the live client origin the preflight approved.
      # The clicks summary is a variable-length list and is not a reliable pair parser.
      $client = [regex]::Match($preflight, "client=L(-?\d+) T(-?\d+)")
      if (-not $client.Success) { throw "preflight did not return the client origin" }
      $screenX = [int]$client.Groups[1].Value + $ClientX
      $screenY = [int]$client.Groups[2].Value + $ClientY
      & (Join-Path $PSScriptRoot "SendClick.ps1") -X $screenX -Y $screenY -Button $Button -ClientX $ClientX -ClientY $ClientY -Ticket $ticketPath -ReadyFile $ReadyFile
    }
    "combo" {
      & (Join-Path $PSScriptRoot "SendCombo.ps1") -Combo $Combo -Ticket $ticketPath -ReadyFile $ReadyFile
    }
    "shortcut" {
      & (Join-Path $PSScriptRoot "SendShortcut.ps1") -Ticket $ticketPath -ReadyFile $ReadyFile
    }
    "hold" {
      & (Join-Path $PSScriptRoot "HoldShortcut.ps1") -Combo $Combo -HoldMs $HoldMs -Repeats $Repeats -Ticket $ticketPath -ReadyFile $ReadyFile
    }
    "barrierCancel" {
      & (Join-Path $PSScriptRoot "BarrierCancel.ps1") -Mode $Mode -Ticket $ticketPath -ReadyFile $ReadyFile
    }
    "emergency" {
      & (Join-Path $PSScriptRoot "EmergencyAfterHold.ps1") -LogFile $LogFile -TimeoutMs $TimeoutMs -Ticket $ticketPath -ReadyFile $ReadyFile
    }
    "activate" {
      & (Join-Path $PSScriptRoot "Activate.ps1") -ReadyFile (Join-Path $PSScriptRoot $ReadyFile) -Ticket $ticketPath
    }
  }
  $code = $LASTEXITCODE
} finally {
  if (Test-Path $ticketPath) { Remove-Item $ticketPath -Force -ErrorAction SilentlyContinue }
}
exit $code
