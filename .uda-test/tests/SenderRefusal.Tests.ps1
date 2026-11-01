# Direct sender refusal tests. These invoke the real sender files but deliberately stop
# at authorization, before any target lookup or OS input primitive is compiled.

$root = Split-Path -Parent $PSScriptRoot
$powershell = Join-Path $PSHOME "powershell.exe"
if (-not (Test-Path $powershell)) { $powershell = "powershell" }
$script:passed = 0
$script:failed = 0
$previousInterlock = $env:UDA_ACCEPTANCE_NEGATIVE_TEST
$env:UDA_ACCEPTANCE_NEGATIVE_TEST = "1"

function Check([string]$name, [bool]$condition, [string]$detail = "") {
  if ($condition) {
    $script:passed += 1
    Write-Output "PASS $name"
  } else {
    $script:failed += 1
    Write-Output "FAIL $name $detail"
  }
}

$senders = @(
  @{ Name = "SendClick"; File = "SendClick.ps1"; Args = @() },
  @{ Name = "SendCombo"; File = "SendCombo.ps1"; Args = @() },
  @{ Name = "SendShortcut"; File = "SendShortcut.ps1"; Args = @() },
  @{ Name = "HoldShortcut"; File = "HoldShortcut.ps1"; Args = @() },
  @{ Name = "BarrierCancel"; File = "BarrierCancel.ps1"; Args = @() },
  @{ Name = "EmergencyAfterHold"; File = "EmergencyAfterHold.ps1"; Args = @() },
  @{ Name = "Activate"; File = "Activate.ps1"; Args = @() }
)

foreach ($sender in $senders) {
  $output = & $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root $sender.File) @($sender.Args) 2>&1 | Out-String
  $code = $LASTEXITCODE
  Check "$($sender.Name) refuses a missing ticket" (
    $code -eq 11 -and $output -match "TICKET FAILED" -and $output -notmatch "sent |SHORTCUT FIRED|EMERGENCY DOWN|ACTIVATED=TRUE"
  ) "exit=$code output=$($output.Trim())"
}

$ticketRoot = Join-Path $root ".tickets"
New-Item -ItemType Directory -Path $ticketRoot -Force | Out-Null
$bad = Join-Path $ticketRoot "bad-$([Guid]::NewGuid().ToString('N')).txt"
[IO.File]::WriteAllText($bad, "{not valid json")
$badOutput = & $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "SendClick.ps1") -Ticket $bad 2>&1 | Out-String
$badCode = $LASTEXITCODE
Check "a malformed ticket is refused before input" (
  $badCode -eq 11 -and $badOutput -match "unreadable|malformed|TICKET FAILED"
) "exit=$badCode output=$($badOutput.Trim())"
Remove-Item -LiteralPath $bad -Force -ErrorAction SilentlyContinue

$outside = Join-Path $env:TEMP "uda-sender-$([Guid]::NewGuid().ToString('N')).json"
[IO.File]::WriteAllText($outside, '{"version":1}')
$outsideOutput = & $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "SendCombo.ps1") -Ticket $outside -Scenario "outside-path-test" 2>&1 | Out-String
$outsideCode = $LASTEXITCODE
Check "a ticket outside the ticket directory is refused" (
  $outsideCode -eq 11 -and $outsideOutput -match "outside"
) "exit=$outsideCode output=$($outsideOutput.Trim())"
Remove-Item -LiteralPath $outside -Force -ErrorAction SilentlyContinue

$retiredBurst = & $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "EmergencyBurst.ps1") 2>&1 | Out-String
$burstCode = $LASTEXITCODE
Check "the legacy emergency burst cannot inject" ($burstCode -eq 11 -and $retiredBurst -match "retired") "exit=$burstCode"

$retiredHeld = & $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "HeldKeyTest.ps1") -Case emergency 2>&1 | Out-String
$heldCode = $LASTEXITCODE
Check "the legacy held-key orchestrator cannot inject" ($heldCode -eq 11 -and $retiredHeld -match "retired") "exit=$heldCode"

Write-Output "SENDER REFUSAL TESTS: $script:passed passed, $script:failed failed"
$env:UDA_ACCEPTANCE_NEGATIVE_TEST = $previousInterlock
if ($script:failed -ne 0) { exit 1 }
