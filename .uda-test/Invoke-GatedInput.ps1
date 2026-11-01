# The only supported entrypoint for low-level real-input acceptance.
# It runs the approved-target preflight, mints one use of the canonical ticket, and
# invokes one allowlisted sender. Low-level senders refuse to run without that ticket.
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
. "$PSScriptRoot\AcceptanceTicket.ps1"

if ($Scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') {
  Write-Output "GATE FAILED: scenario id is invalid"
  exit 2
}
try {
  if (Test-AcceptanceCancelled) { throw "real-input authorization is cancelled" }
} catch {
  Write-Output "GATE FAILED: $($_.Exception.Message)"
  exit 1
}
$ticketRoot = Join-Path $PSScriptRoot ".tickets"
New-Item -ItemType Directory -Path $ticketRoot -Force | Out-Null

$preflightArgs = @(
  "-NoProfile", "-ExecutionPolicy", "Bypass",
  "-File", (Join-Path $PSScriptRoot "Preflight.ps1"),
  "-ReadyFile", $ReadyFile
)
if ($Action -eq "click") {
  $preflightArgs += @("-ClientX", "$ClientX", "-ClientY", "$ClientY")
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

try {
  $target = Get-AcceptanceTargetInfo $ReadyFile
  if ([int64]$target.hwnd -ne [int64]$match.Groups[1].Value -or
      [int64]$target.pid -ne [int64]$match.Groups[2].Value) {
    throw "target identity changed between preflight and authorization"
  }
  $coordinate = if ($Action -eq "click") { @{ mode = "window"; x = $ClientX; y = $ClientY } } else { $null }
  $minted = New-AcceptanceTicketGrant -Scenario $Scenario -Action $Action -Target $target -Coordinate $coordinate
  $ticketPath = $minted.Path
} catch {
  Write-Output "GATE FAILED: $($_.Exception.Message)"
  exit 1
}

try {
  switch ($Action) {
    "click" {
      # Derive the physical point from the live client origin the preflight approved.
      # The clicks summary is a variable-length list and is not a reliable pair parser.
      $client = [regex]::Match($preflight, "client=L(-?\d+) T(-?\d+)")
      if (-not $client.Success) { throw "preflight did not return the client origin" }
      $screenX = [int]$client.Groups[1].Value + $ClientX
      $screenY = [int]$client.Groups[2].Value + $ClientY
      & (Join-Path $PSScriptRoot "SendClick.ps1") -X $screenX -Y $screenY -Button $Button -ClientX $ClientX -ClientY $ClientY -Ticket $ticketPath -Scenario $Scenario -ReadyFile $ReadyFile
    }
    "combo" {
      & (Join-Path $PSScriptRoot "SendCombo.ps1") -Combo $Combo -Ticket $ticketPath -Scenario $Scenario -ReadyFile $ReadyFile
    }
    "shortcut" {
      & (Join-Path $PSScriptRoot "SendShortcut.ps1") -Ticket $ticketPath -Scenario $Scenario -ReadyFile $ReadyFile
    }
    "hold" {
      & (Join-Path $PSScriptRoot "HoldShortcut.ps1") -Combo $Combo -HoldMs $HoldMs -Repeats $Repeats -Ticket $ticketPath -Scenario $Scenario -ReadyFile $ReadyFile
    }
    "barrierCancel" {
      & (Join-Path $PSScriptRoot "BarrierCancel.ps1") -Mode $Mode -Ticket $ticketPath -Scenario $Scenario -ReadyFile $ReadyFile
    }
    "emergency" {
      & (Join-Path $PSScriptRoot "EmergencyAfterHold.ps1") -LogFile $LogFile -TimeoutMs $TimeoutMs -Ticket $ticketPath -Scenario $Scenario -ReadyFile $ReadyFile
    }
    "activate" {
      & (Join-Path $PSScriptRoot "Activate.ps1") -ReadyFile (Join-Path $PSScriptRoot $ReadyFile) -Ticket $ticketPath -Scenario $Scenario
    }
  }
  $code = $LASTEXITCODE
} finally {
  if ($ticketPath -and (Test-Path -LiteralPath $ticketPath)) { Remove-Item -LiteralPath $ticketPath -Force -ErrorAction SilentlyContinue }
}
exit $code
