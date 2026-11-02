# Focused tests for the canonical ticket state machine. No desktop input is sent.

$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root "AcceptanceTicket.ps1")

$script:passed = 0
$script:failed = 0
$script:temp = [System.Collections.Generic.List[string]]::new()

function Check([string]$name, [bool]$condition, [string]$detail = "") {
  if ($condition) {
    $script:passed += 1
    Write-Output "PASS $name"
  } else {
    $script:failed += 1
    Write-Output "FAIL $name $detail"
  }
}

function Invoke-Refused([scriptblock]$operation, [string]$contains) {
  try {
    & $operation
    return $false
  } catch {
    return $_.Exception.Message -match $contains
  }
}

$target = [pscustomobject]@{
  hwnd = 424242
  pid = 4242
  title = "UDA Key Target (test)"
  creationTime = 1700000000000
}
$otherTarget = [pscustomobject]@{
  hwnd = 424243
  pid = 4242
  title = "UDA Key Target (test)"
  creationTime = 1700000000000
}
$point = @{ mode = "window"; x = 100; y = 100 }

function New-TestGrant {
  param(
    [string]$Scenario = "positive-window-click",
    [string]$Action = "click",
    $Coord = $point
  )
  $minted = New-AcceptanceTicketGrant -Scenario $Scenario -Action $Action -Target $target -Coordinate $Coord
  $script:temp.Add($minted.Path)
  [pscustomobject]@{ Path = $minted.Path; Grant = (Read-AcceptanceTicketFile $minted.Path) }
}

$created = New-TestGrant
Check "ticket creation writes the canonical schema" (
  (Test-Path -LiteralPath $created.Path) -and
  $created.Grant.version -eq 1 -and
  $created.Grant.scenario -eq "positive-window-click" -and
  $created.Grant.action -eq "click" -and
  $created.Grant.target.creationTime -eq $target.creationTime -and
  $created.Grant.coordinate.x -eq 100
)

$valid = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "positive-window-click" -Target $target -Coordinate $point -RequirePoint
Check "a valid ticket is accepted" $valid.Ok $valid.Reason

$missingScenario = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "" -Target $target -Coordinate $point -RequirePoint
Check "a missing scenario is refused, never treated as a wildcard" ((-not $missingScenario.Ok) -and $missingScenario.Reason -match "scenario is missing")

$missingAction = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "" -Scenario "positive-window-click" -Target $target -Coordinate $point -RequirePoint
Check "a missing action is refused" ((-not $missingAction.Ok) -and $missingAction.Reason -match "action is missing")

$mismatchScenario = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "other-scenario" -Target $target -Coordinate $point -RequirePoint
Check "scenario binding is enforced" ((-not $mismatchScenario.Ok) -and $mismatchScenario.Reason -match "different scenario")

$mismatchAction = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "combo" -Scenario "positive-window-click" -Target $target
Check "action binding is enforced" ((-not $mismatchAction.Ok) -and $mismatchAction.Reason -match "not 'combo'")

$mismatchPoint = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "positive-window-click" -Target $target -Coordinate @{ mode = "window"; x = 101; y = 100 } -RequirePoint
Check "coordinate binding is enforced" ((-not $mismatchPoint.Ok) -and $mismatchPoint.Reason -match "coordinate")

$missingPoint = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "positive-window-click" -Target $target -RequirePoint
Check "a click without its point is refused" ((-not $missingPoint.Ok) -and $missingPoint.Reason -match "coordinate")

$mismatchHwnd = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "positive-window-click" -Target $otherTarget -Coordinate $point -RequirePoint
Check "target hwnd binding is enforced" ((-not $mismatchHwnd.Ok) -and $mismatchHwnd.Reason -match "hwnd")

$changedPid = [pscustomobject]@{ hwnd = $target.hwnd; pid = 4243; title = $target.title; creationTime = $target.creationTime }
$mismatchPid = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "positive-window-click" -Target $changedPid -Coordinate $point -RequirePoint
Check "target pid binding is enforced" ((-not $mismatchPid.Ok) -and $mismatchPid.Reason -match "pid")

$changedCreation = [pscustomobject]@{ hwnd = $target.hwnd; pid = $target.pid; title = $target.title; creationTime = 1700000000001 }
$mismatchCreation = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "positive-window-click" -Target $changedCreation -Coordinate $point -RequirePoint
Check "process creation identity binding is enforced" ((-not $mismatchCreation.Ok) -and $mismatchCreation.Reason -match "creationTime")

$changedTitle = [pscustomobject]@{ hwnd = $target.hwnd; pid = $target.pid; title = "Other (test)"; creationTime = $target.creationTime }
$mismatchTitle = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "positive-window-click" -Target $changedTitle -Coordinate $point -RequirePoint
Check "target title binding is enforced" ((-not $mismatchTitle.Ok) -and $mismatchTitle.Reason -match "title")

$expired = New-TestGrant
$now = Get-AcceptanceNowMs
$expired.Grant.issuedAt = $now - 10000
$expired.Grant.expiresAt = $now - 1
$expiredCheck = Test-AcceptanceTicketGrant -Grant $expired.Grant -Action "click" -Scenario "positive-window-click" -Target $target -Coordinate $point -RequirePoint
Check "expired authorization is refused" ((-not $expiredCheck.Ok) -and $expiredCheck.Reason -match "expired")

$future = New-TestGrant
$future.Grant.issuedAt = $now + 5000
$future.Grant.expiresAt = $now + 10000
$futureCheck = Test-AcceptanceTicketGrant -Grant $future.Grant -Action "click" -Scenario "positive-window-click" -Target $target -Coordinate $point -RequirePoint
Check "a ticket issued in the future is refused" ((-not $futureCheck.Ok) -and $futureCheck.Reason -match "future")

$cancelledCheck = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "positive-window-click" -Target $target -Coordinate $point -RequirePoint -Cancelled $true
Check "cancellation state is enforced" ((-not $cancelledCheck.Ok) -and $cancelledCheck.Reason -match "cancelled")

$missingGrant = Test-AcceptanceTicketGrant -Grant $null -Action "click" -Scenario "positive-window-click" -Target $target
Check "a missing ticket object is refused" ((-not $missingGrant.Ok) -and $missingGrant.Reason -match "missing")

$malformed = [pscustomobject]@{ version = 99 }
$malformedCheck = Test-AcceptanceTicketGrant -Grant $malformed -Action "click" -Scenario "positive-window-click" -Target $target -Coordinate $point -RequirePoint
Check "malformed and unsupported tickets are refused" ((-not $malformedCheck.Ok) -and $malformedCheck.Reason -match "version")

$badNonce = Read-AcceptanceTicketFile $created.Path
$badNonce.nonce = "../../escape"
$badNonceCheck = Test-AcceptanceTicketGrant -Grant $badNonce -Action "click" -Scenario "positive-window-click" -Target $target -Coordinate $point -RequirePoint
Check "a malformed nonce is refused" ((-not $badNonceCheck.Ok) -and $badNonceCheck.Reason -match "nonce")

Check "click creation requires a window point" (Invoke-Refused {
  New-AcceptanceTicketGrant -Scenario "bad" -Action "click" -Target $target -Coordinate $null
} "requires a window coordinate")

Check "non-click creation rejects a coordinate" (Invoke-Refused {
  New-AcceptanceTicketGrant -Scenario "bad" -Action "combo" -Target $target -Coordinate $point
} "only a click ticket")

Check "an invalid action cannot be minted" (Invoke-Refused {
  New-AcceptanceTicketGrant -Scenario "bad" -Action "shell" -Target $target -Coordinate $null
} "not allowlisted")

$consumed = New-TestGrant
$firstConsume = Consume-AcceptanceTicketFile $consumed.Path
$secondConsume = Consume-AcceptanceTicketFile $consumed.Path
Check "one-use consumption succeeds exactly once" ($firstConsume -and -not $secondConsume)
Check "a consumed ticket cannot be read again" (Invoke-Refused {
  Read-AcceptanceTicketFile $consumed.Path
} "missing")

$outside = Join-Path $env:TEMP "uda-outside-$([Guid]::NewGuid().ToString('N')).json"
[IO.File]::WriteAllText($outside, '{"version":1}')
Check "a ticket outside the harness root is refused" (-not (Consume-AcceptanceTicketFile $outside))
Remove-Item -LiteralPath $outside -Force -ErrorAction SilentlyContinue

$nonCanonical = Join-Path $script:AcceptanceTicketRoot "ticket-$([Guid]::NewGuid().ToString('N')).json.consumed.deadbeef"
[IO.File]::WriteAllText($nonCanonical, '{"version":1}')
Check "a consumed-name file is not a fresh ticket" (
  -not (Test-AcceptanceTicketPath $nonCanonical) -and
  -not (Consume-AcceptanceTicketFile $nonCanonical)
)
Remove-Item -LiteralPath $nonCanonical -Force -ErrorAction SilentlyContinue

$concurrent = New-TestGrant
$jobs = @(
  Start-Job -ScriptBlock {
    param($harness, $path)
    . (Join-Path $harness "AcceptanceTicket.ps1")
    Consume-AcceptanceTicketFile $path
  } -ArgumentList $root, $concurrent.Path
  Start-Job -ScriptBlock {
    param($harness, $path)
    . (Join-Path $harness "AcceptanceTicket.ps1")
    Consume-AcceptanceTicketFile $path
  } -ArgumentList $root, $concurrent.Path
)
$null = Wait-Job -Job $jobs -Timeout 20
$wins = @($jobs | Receive-Job | Where-Object { $_ -eq $true }).Count
$jobs | Remove-Job -Force -ErrorAction SilentlyContinue
Check "concurrent consumers produce exactly one winner" ($wins -eq 1) "winners=$wins"

$cancelledFilePath = $script:AcceptanceCancelledFile
try {
  [IO.File]::WriteAllText($cancelledFilePath, "cancelled")
  $actualCancelled = Test-AcceptanceTicketGrant -Grant $created.Grant -Action "click" -Scenario "positive-window-click" -Target $target -Coordinate $point -RequirePoint -Cancelled:(Test-AcceptanceCancelled)
  Check "the cancellation file blocks authorization" ((-not $actualCancelled.Ok) -and $actualCancelled.Reason -match "cancelled")
  Check "ticket creation is refused while cancelled" (Invoke-Refused {
    New-AcceptanceTicketGrant -Scenario "positive" -Action "combo" -Target $target -Coordinate $null
  } "cancelled")
} finally {
  Remove-Item -LiteralPath $cancelledFilePath -Force -ErrorAction SilentlyContinue
}

foreach ($path in $script:temp) {
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
}
Get-ChildItem -LiteralPath $script:AcceptanceTicketRoot -Filter "*.consumed.*" -ErrorAction SilentlyContinue |
  Remove-Item -Force -ErrorAction SilentlyContinue

Write-Output "AUTHORIZATION TESTS: $script:passed passed, $script:failed failed"
if ($script:failed -ne 0) { exit 1 }
