# Mock-only fail-closed suite. It never invokes a sender, the production entrypoint or
# the native adapter. Every "dispatch count" below is an in-memory mock event.

$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root "AcceptanceTicket.ps1")
. (Join-Path $root "AcceptanceAuthorization.ps1")
. (Join-Path $root "AcceptanceExecution.ps1")
. (Join-Path $PSScriptRoot "MockInputAdapter.ps1")

$script:passed = 0
$script:failed = 0
$script:target = [pscustomobject]@{
  hwnd = 424242
  pid = 4242
  title = "UDA Key Target (test)"
  creationTime = 1700000000000
}
$script:point = [pscustomobject]@{ mode = "window"; x = 100; y = 100 }

function Check([string]$name, [bool]$condition, [string]$detail = "") {
  if ($condition) {
    $script:passed += 1
    Write-Output "PASS $name"
  } else {
    $script:failed += 1
    Write-Output "FAIL $name $detail"
  }
}

function New-TestAuthorization {
  param(
    [string]$Outcome = "authorized",
    [bool]$Consumed = $true,
    [bool]$DispatchAttempted = $false,
    [long]$ExpiresAt = 0,
    [string]$Action = "click"
  )
  if ($ExpiresAt -le 0) { $ExpiresAt = (Get-AcceptanceNowMs) + 5000 }
  $coordinate = if ($Action -eq "click") { $script:point } else { $null }
  $auth = New-AcceptanceAuthorizationResult -Outcome $Outcome -Code $(if ($Outcome -eq "authorized") { "AUTHORIZED" } else { "REFUSED" }) `
    -Reason $(if ($Outcome -eq "authorized") { "authorized" } else { "test refusal" }) `
    -Scenario "mock-scenario" -Action $Action -ReadyFile "keytarget.ready.json" `
    -TicketPath (Join-Path $root ".tickets/ticket-$([Guid]::NewGuid().ToString('N')).json") `
    -Nonce ([Guid]::NewGuid().ToString("N")) -Target $script:target -Coordinate $coordinate `
    -Payload ([pscustomobject]@{ button = "left"; combo = "Ctrl+Alt+F2"; holdMs = 0; repeats = 1; mode = "stop"; logFile = "lock-keys.log"; timeoutMs = 1000 }) `
    -IssuedAt ((Get-AcceptanceNowMs) - 1000) -ExpiresAt $ExpiresAt -Consumed $Consumed
  $auth.DispatchAttempted = $DispatchAttempted
  $auth
}

function Invoke-MockExecution {
  param($Authorization, $Adapter, [scriptblock]$Verifier = $null, [scriptblock]$Cancellation = $null)
  if ($null -eq $Verifier) {
    $Verifier = { param($auth) [pscustomobject]@{ Ok = $true; Reason = ""; Target = $script:target } }
  }
  if ($null -eq $Cancellation) { $Cancellation = { $false } }
  Invoke-AcceptanceExecution -Authorization $Authorization -Adapter $Adapter `
    -TargetVerifier $Verifier -CancellationProvider $Cancellation
}

# ---------------------------------------------------------------- success path
$mock = New-MockInputAdapter
$auth = New-TestAuthorization
$result = Invoke-MockExecution $auth $mock
Check "a complete authorization dispatches exactly once" (
  $result.Dispatched -and $result.ExitCode -eq 0 -and $mock.Attempts -eq 1 -and $mock.Events.Count -eq 1
) "dispatched=$($result.Dispatched) attempts=$($mock.Attempts) reason=$($result.Reason)"
Check "the mock records the bound action, target and coordinate" (
  $mock.Events[0].Action -eq "click" -and
  $mock.Events[0].Target.hwnd -eq 424242 -and
  $mock.Events[0].Coordinate.x -eq 100
)

$replay = Invoke-MockExecution $auth $mock
Check "the same authorization object cannot dispatch twice" (
  (-not $replay.Dispatched) -and $mock.Attempts -eq 1
) "dispatched=$($replay.Dispatched) attempts=$($mock.Attempts)"

# ------------------------------------------------------- authorization failures
$cases = @(
  @{ Name = "a refusal result"; Auth = (New-TestAuthorization -Outcome "refused") },
  @{ Name = "a null authorization"; Auth = $null },
  @{ Name = "a malformed string authorization"; Auth = "authorized" },
  @{ Name = "an unconsumed authorization"; Auth = (New-TestAuthorization -Consumed $false) },
  @{ Name = "an expired authorization"; Auth = (New-TestAuthorization -ExpiresAt ((Get-AcceptanceNowMs) - 1)) },
  @{ Name = "an authorization already marked dispatched"; Auth = (New-TestAuthorization -DispatchAttempted $true) }
)
foreach ($case in $cases) {
  $caseMock = New-MockInputAdapter
  $caseResult = Invoke-MockExecution $case.Auth $caseMock
  Check "$($case.Name) dispatches nothing" (
    (-not $caseResult.Dispatched) -and $caseMock.Attempts -eq 0
  ) "dispatched=$($caseResult.Dispatched) attempts=$($caseMock.Attempts) reason=$($caseResult.Reason)"
}

$cancelMock = New-MockInputAdapter
$cancelResult = Invoke-MockExecution (New-TestAuthorization) $cancelMock -Cancellation { $true }
Check "cancellation after authorization prevents dispatch" (
  (-not $cancelResult.Dispatched) -and $cancelMock.Attempts -eq 0 -and $cancelResult.Code -eq "CANCELLED"
)

$throwMock = New-MockInputAdapter
$throwResult = Invoke-MockExecution (New-TestAuthorization) $throwMock -Verifier { throw "target helper failed" }
Check "a target verifier exception prevents dispatch" (
  (-not $throwResult.Dispatched) -and $throwMock.Attempts -eq 0
) "attempts=$($throwMock.Attempts)"

$nullVerifierMock = New-MockInputAdapter
$nullVerifierResult = Invoke-MockExecution (New-TestAuthorization) $nullVerifierMock -Verifier { $null }
Check "a target verifier returning nothing prevents dispatch" (
  (-not $nullVerifierResult.Dispatched) -and $nullVerifierMock.Attempts -eq 0
)

$changedTarget = [pscustomobject]@{ hwnd = 424242; pid = 4242; title = $script:target.title; creationTime = 1700000000001 }
$mismatchMock = New-MockInputAdapter
$mismatchResult = Invoke-MockExecution (New-TestAuthorization) $mismatchMock -Verifier {
  param($auth) [pscustomobject]@{ Ok = $true; Reason = ""; Target = $changedTarget }
}
Check "a changed process creation identity prevents dispatch" (
  (-not $mismatchResult.Dispatched) -and $mismatchMock.Attempts -eq 0 -and $mismatchResult.Code -eq "TARGET_CHANGED"
)

$adapterNullMock = New-MockInputAdapter
$adapterNullResult = Invoke-MockExecution (New-TestAuthorization) $null
Check "an unavailable input adapter prevents dispatch" (
  (-not $adapterNullResult.Dispatched) -and $adapterNullResult.Code -eq "ADAPTER_UNAVAILABLE" -and
  $adapterNullMock.Attempts -eq 0
)

$ticketDir = Join-Path $root ".tickets"
New-Item -ItemType Directory -Path $ticketDir -Force | Out-Null
$presentTicket = Join-Path $ticketDir "ticket-$([Guid]::NewGuid().ToString('N')).json"
[IO.File]::WriteAllText($presentTicket, "{}")
$presentAuth = New-TestAuthorization
$presentAuth.TicketPath = $presentTicket
$presentMock = New-MockInputAdapter
$presentResult = Invoke-MockExecution $presentAuth $presentMock
Remove-Item -LiteralPath $presentTicket -Force -ErrorAction SilentlyContinue
Check "an unconsumed ticket file prevents dispatch" (
  (-not $presentResult.Dispatched) -and $presentMock.Attempts -eq 0 -and $presentResult.Code -eq "INCOMPLETE_AUTHORIZATION"
)

$badPayloadAuth = New-TestAuthorization
$badPayloadAuth.Payload.button = "fourth"
$badPayloadMock = New-MockInputAdapter
$badPayloadResult = Invoke-MockExecution $badPayloadAuth $badPayloadMock
Check "an invalid payload prevents dispatch" (
  (-not $badPayloadResult.Dispatched) -and $badPayloadMock.Attempts -eq 0 -and $badPayloadResult.Code -eq "INCOMPLETE_AUTHORIZATION"
)

$truthyConsumed = New-TestAuthorization
$truthyConsumed.Consumed = "yes"
$truthyConsumedMock = New-MockInputAdapter
$truthyConsumedResult = Invoke-MockExecution $truthyConsumed $truthyConsumedMock
Check "a truthy non-boolean Consumed field is refused" (
  (-not $truthyConsumedResult.Dispatched) -and $truthyConsumedMock.Attempts -eq 0
)

$truthyAttempted = New-TestAuthorization
$truthyAttempted.DispatchAttempted = "no"
$truthyAttemptedMock = New-MockInputAdapter
$truthyAttemptedResult = Invoke-MockExecution $truthyAttempted $truthyAttemptedMock
Check "a truthy non-boolean DispatchAttempted field is refused" (
  (-not $truthyAttemptedResult.Dispatched) -and $truthyAttemptedMock.Attempts -eq 0
)

$missingId = New-TestAuthorization
$missingId.AuthorizationId = ""
$missingIdMock = New-MockInputAdapter
$missingIdResult = Invoke-MockExecution $missingId $missingIdMock
Check "an authorization without a canonical id is refused" (
  (-not $missingIdResult.Dispatched) -and $missingIdMock.Attempts -eq 0
)

$malformedHold = Test-AcceptancePayload -Action "hold" -Payload ([pscustomobject]@{
  combo = "Ctrl+Alt+F2"; holdMs = "not-a-number"; repeats = 1
})
Check "a malformed numeric payload returns a refusal instead of throwing" (
  $malformedHold -eq "hold duration is invalid"
) "result=$malformedHold"

$validExecution = New-AcceptanceExecutionResult -Dispatched $true -ExitCode 0 -Code "DISPATCHED" `
  -AdapterResult ([pscustomobject]@{ Ok = $true; Action = "click"; DeliveredCount = 1; Simulated = $true })
Check "a dispatched execution result is typed and successful" (
  (Test-AcceptanceExecutionResult $validExecution) -and (Test-AcceptanceDispatchSucceeded $validExecution)
)

$failedExecution = New-AcceptanceExecutionResult -Dispatched $true -ExitCode 14 -Code "ADAPTER_EXCEPTION"
Check "a failed adapter result is not reported as success" (
  (Test-AcceptanceExecutionResult $failedExecution) -and -not (Test-AcceptanceDispatchSucceeded $failedExecution)
)

$contradictoryExecution = New-AcceptanceExecutionResult -Dispatched $true -ExitCode 14 -Code "DISPATCHED"
Check "a contradictory execution result is rejected" (
  -not (Test-AcceptanceExecutionResult $contradictoryExecution)
)

$invalidExecution = [pscustomobject]@{ Dispatched = $true; ExitCode = 0; Code = "DISPATCHED" }
$invalidGate = Invoke-AcceptanceGate -Authorize { New-TestAuthorization } -Execute { $invalidExecution }
Check "an untyped execution result is refused by the gate" (
  (-not $invalidGate.Dispatched) -and $invalidGate.Code -eq "EXECUTION_RESULT_INVALID"
)

$throwOnDispatch = New-MockInputAdapter
$throwOnDispatch.ThrowOnDispatch = $true
$throwOnDispatchAuth = New-TestAuthorization
$throwOnDispatchResult = Invoke-MockExecution $throwOnDispatchAuth $throwOnDispatch
Check "an adapter exception is reported as attempted, not successful" (
  $throwOnDispatchResult.Dispatched -eq $true -and
  $throwOnDispatchResult.Code -eq "ADAPTER_EXCEPTION" -and
  -not (Test-AcceptanceDispatchSucceeded $throwOnDispatchResult) -and
  $throwOnDispatch.Attempts -eq 1
)

# ---------------------------------------------------------------- gate failures
$never = { $script:gateExecuted = $true; [pscustomobject]@{ Dispatched = $true } }

$script:gateExecuted = $false
$gateRefusal = Invoke-AcceptanceGate -Authorize { New-AcceptanceRefusal "TEST" "refused" } -Execute $never
Check "a refusal result never invokes the execution block" (
  (-not $gateRefusal.Dispatched) -and -not $script:gateExecuted
)

$script:gateExecuted = $false
$gateThrow = Invoke-AcceptanceGate -Authorize { throw "authorization exploded" } -Execute $never
Check "a terminating authorization exception never invokes execution" (
  (-not $gateThrow.Dispatched) -and -not $script:gateExecuted
)

$script:gateExecuted = $false
$gateNull = Invoke-AcceptanceGate -Authorize { $null } -Execute $never
Check "missing authorization output never invokes execution" (
  (-not $gateNull.Dispatched) -and -not $script:gateExecuted
)

$script:gateExecuted = $false
$gateString = Invoke-AcceptanceGate -Authorize { "OK" } -Execute $never
Check "unexpected string output is not authorization" (
  (-not $gateString.Dispatched) -and -not $script:gateExecuted
)

$script:gateExecuted = $false
$oldEap = $ErrorActionPreference
try {
  $ErrorActionPreference = "Continue"
  $Error.Clear()
  $gateNonTerminating = Invoke-AcceptanceGate -Authorize {
    Write-Error "a non-terminating helper error"
    $null
  } -Execute $never
  $nonTerminatingSeen = @($Error | Where-Object { $_.Exception.Message -match "non-terminating helper error" }).Count -gt 0
} finally {
  $ErrorActionPreference = $oldEap
}
Check "a non-terminating authorization error never invokes execution" (
  (-not $gateNonTerminating.Dispatched) -and -not $script:gateExecuted -and $nonTerminatingSeen
)

# This reproduces the exact Phase 4A.3 shape: a mandatory [string] parameter receives an
# empty scenario and the gate receives no authorization object. Depending on PowerShell's
# invocation scope the binder error can be terminating or non-terminating; both are tested
# here and in the preceding Write-Error case. Either way execution must not run.
$script:gateExecuted = $false
$oldEap = $ErrorActionPreference
try {
  $ErrorActionPreference = "Continue"
  $Error.Clear()
  $bindingRegression = Invoke-AcceptanceGate -Authorize {
    function Invoke-LegacyMandatoryGate {
      param(
        [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$Scenario,
        [string]$Action = "combo"
      )
      [pscustomobject]@{ Kind = "LegacyGrant"; Scenario = $Scenario; Action = $Action }
    }
    Invoke-LegacyMandatoryGate -Scenario "" -Action "combo"
  } -Execute {
    param($auth)
    $script:gateExecuted = $true
    $mock.Dispatch($null)
    [pscustomobject]@{ Dispatched = $true }
  }
  $bindingErrorSeen = @($Error | Where-Object {
      $_.FullyQualifiedErrorId -match "ParameterArgumentValidationErrorEmptyStringNotAllowed"
    }).Count -gt 0
  $binderRefused = $bindingErrorSeen -or
    $bindingRegression.Code -eq "AUTHORIZATION_EXCEPTION" -and
    $bindingRegression.Reason -match "Cannot validate argument|Cannot bind argument|empty string"
} finally {
  $ErrorActionPreference = $oldEap
}
Check "the exact 4A.3 mandatory-binding failure cannot reach dispatch" (
  (-not $bindingRegression.Dispatched) -and -not $script:gateExecuted -and $binderRefused
) "dispatched=$($bindingRegression.Dispatched) execution=$($script:gateExecuted) bindingError=$($bindingErrorSeen) code=$($bindingRegression.Code) reason=$($bindingRegression.Reason)"

$script:gateExecuted = $false
$gateMissingExecute = Invoke-AcceptanceGate -Authorize { New-TestAuthorization }
Check "a missing execution block is refused" (
  (-not $gateMissingExecute.Dispatched) -and $gateMissingExecute.Code -eq "GATE_NOT_WIRED"
)

$emptyScenario = Invoke-AcceptanceAuthorization -Scenario "" -Action "click" -Payload ([pscustomobject]@{ button = "left" })
Check "the production authorizer refuses an empty scenario before target access" (
  (Test-AcceptanceAuthorizationRefused $emptyScenario) -and $emptyScenario.Code -eq "INVALID_SCENARIO"
)

$emptyAction = Invoke-AcceptanceAuthorization -Scenario "mock-scenario" -Action "" -Payload ([pscustomobject]@{ button = "left" })
Check "the production authorizer refuses a missing action before target access" (
  (Test-AcceptanceAuthorizationRefused $emptyAction) -and $emptyAction.Code -eq "INVALID_ACTION"
)

$badCoordinate = Invoke-AcceptanceAuthorization -Scenario "mock-scenario" -Action "click" -Payload ([pscustomobject]@{ button = "left" })
$coordinateCheck = Test-AcceptanceAuthorizedResult $badCoordinate
Check "an authorization without dispatch safety is not accepted" (-not $coordinateCheck)

# ------------------------------------------------ scalar type and payload closure
$arrayScenario = New-TestAuthorization
$arrayScenario.Scenario = @("mock-scenario")
Check "an array-valued scenario is refused" (-not (Test-AcceptanceAuthorizedResult $arrayScenario))

$arrayAction = New-TestAuthorization
$arrayAction.Action = @("click")
Check "an array-valued action is refused" (-not (Test-AcceptanceAuthorizedResult $arrayAction))

$arrayNonce = New-TestAuthorization
$arrayNonce.Nonce = @($arrayNonce.Nonce)
Check "an array-valued nonce is refused" (-not (Test-AcceptanceAuthorizedResult $arrayNonce))

$arrayReadyFile = New-TestAuthorization
$arrayReadyFile.ReadyFile = @("keytarget.ready.json")
Check "an array-valued ready path is refused" (-not (Test-AcceptanceAuthorizedResult $arrayReadyFile))

$arrayTitle = New-TestAuthorization
$arrayTitle.Target = [pscustomobject]@{
  hwnd = 424242
  pid = 4242
  title = "UDA Key Target (test)"
  creationTime = 1700000000000
}
$arrayTitle.Target.title = @("UDA Key Target (test)")
Check "an array-valued target title is refused" (-not (Test-AcceptanceAuthorizedResult $arrayTitle))

$arrayPoint = New-TestAuthorization
$arrayPoint.Coordinate = [pscustomobject]@{ mode = "window"; x = 100; y = 100 }
$arrayPoint.Coordinate.x = @(100)
Check "an array-valued coordinate is refused" (-not (Test-AcceptanceAuthorizedResult $arrayPoint))

$arrayButton = New-TestAuthorization
$arrayButton.Payload.button = @("left")
Check "an array-valued payload field is refused" (-not (Test-AcceptanceAuthorizedResult $arrayButton))

foreach ($combo in @("Win+L", "Alt+F4", "Ctrl+Esc", "Alt+Tab", "Win+R")) {
  $comboError = Test-AcceptancePayload -Action "combo" -Payload ([pscustomobject]@{ combo = $combo })
  Check "dangerous shortcut '$combo' is refused" ($comboError -match "approved acceptance shortcut") "result=$comboError"
}
$approvedComboError = Test-AcceptancePayload -Action "combo" -Payload ([pscustomobject]@{ combo = "Ctrl+Alt+F2" })
Check "an approved acceptance shortcut remains valid" ($approvedComboError -eq "") "result=$approvedComboError"

$script:nullAdapterAttempts = 0
$nullAdapter = [pscustomobject]@{ Dispatch = { param($request) $script:nullAdapterAttempts += 1; $null } }
$nullAdapterResult = Invoke-MockExecution (New-TestAuthorization) $nullAdapter
Check "a null adapter result is attempted but not successful" (
  $nullAdapterResult.Dispatched -eq $true -and
  $nullAdapterResult.AdapterSucceeded -eq $false -and
  $nullAdapterResult.Code -eq "ADAPTER_REJECTED" -and
  -not (Test-AcceptanceDispatchSucceeded $nullAdapterResult) -and
  $script:nullAdapterAttempts -eq 1
) "code=$($nullAdapterResult.Code) attempts=$script:nullAdapterAttempts"

$falseAdapter = [pscustomobject]@{ Dispatch = { param($request) [pscustomobject]@{ Ok = $false; Action = $request.action; DeliveredCount = 1 } } }
$falseAdapterResult = Invoke-MockExecution (New-TestAuthorization) $falseAdapter
Check "Ok=false is not a successful dispatch" (
  $falseAdapterResult.Dispatched -eq $true -and
  $falseAdapterResult.AdapterSucceeded -eq $false -and
  -not (Test-AcceptanceDispatchSucceeded $falseAdapterResult)
)

$wrongActionAdapter = [pscustomobject]@{ Dispatch = { param($request) [pscustomobject]@{ Ok = $true; Action = "combo"; DeliveredCount = 1 } } }
$wrongActionResult = Invoke-MockExecution (New-TestAuthorization) $wrongActionAdapter
Check "a wrong-action adapter result is rejected" (
  $wrongActionResult.Dispatched -eq $true -and
  $wrongActionResult.AdapterSucceeded -eq $false -and
  $wrongActionResult.Code -eq "ADAPTER_REJECTED"
)

$preDispatch = Invoke-AcceptanceGate -Authorize { New-TestAuthorization } -Execute {
  throw "fails before the adapter is called"
}
Check "a pre-adapter execution failure is not reported as an attempt" (
  $preDispatch.Dispatched -eq $false -and
  $preDispatch.Stage -eq "EXECUTION_EXCEPTION" -and
  $preDispatch.Code -eq "EXECUTION_EXCEPTION"
) "dispatched=$($preDispatch.Dispatched) stage=$($preDispatch.Stage)"

Write-Output "FAIL-CLOSED TESTS: $script:passed passed, $script:failed failed"
if ($script:failed -ne 0) { exit 1 }
