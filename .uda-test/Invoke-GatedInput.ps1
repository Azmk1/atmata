# The only supported production entrypoint for low-level real input.
#
# Wiring is explicit and ordered:
#   1. Invoke-AcceptanceAuthorization (Layer A) inspects the approved target, mints and
#      consumes one ticket, and returns a structurally validated authorization.
#   2. Invoke-AcceptanceGate refuses unless that result is complete.
#   3. Only inside the authorized execution block is the native adapter sourced.
#
# There are no mandatory parameters that can fail binding before validation, and no
# input in a finally/cleanup block. Nothing in this file is exercised by the test suite.
[CmdletBinding()]
param(
  [string]$Scenario = "",
  [string]$Action = "",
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
. "$PSScriptRoot\AcceptanceAuthorization.ps1"
. "$PSScriptRoot\AcceptanceExecution.ps1"

$payload = [pscustomobject]@{
  button = $Button
  combo = $Combo
  holdMs = $HoldMs
  repeats = $Repeats
  mode = $Mode
  logFile = $LogFile
  timeoutMs = $TimeoutMs
}

$gate = Invoke-AcceptanceGate -Authorize {
  Invoke-AcceptanceAuthorization -Scenario $Scenario -Action $Action -ReadyFile $ReadyFile `
    -ClientX $ClientX -ClientY $ClientY -Payload $payload
} -Execute {
  param($Authorization)
  . "$PSScriptRoot\NativeInputAdapter.ps1"
  $adapter = New-NativeInputAdapter
  Invoke-AcceptanceExecution -Authorization $Authorization -Adapter $adapter `
    -TargetVerifier { param($auth) Get-AcceptanceExecutionSafety $auth } `
    -CancellationProvider { Test-AcceptanceCancelled }
}

$code = if ($gate -and $gate.ExitCode -is [int] -and $gate.ExitCode -ne 0) { [int]$gate.ExitCode } else { 14 }
if (Test-AcceptanceDispatchSucceeded $gate) {
  Write-Output "DISPATCHED action=$Action scenario=$Scenario"
  exit 0
}
if ($gate -and $gate.Dispatched -eq $true) {
  Write-Output "DISPATCH FAILED: $($gate.Reason)"
  exit $code
}
$reason = if ($gate) { [string]$gate.Reason } else { "gate returned no result" }
Write-Output "GATE REFUSED: $reason"
exit $code
