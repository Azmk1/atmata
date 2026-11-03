# Layer B: mock-only execution contract. This file has no native declaration and never knows how
# to send input. It receives a validated authorization and an explicitly injected mock
# adapter. If the authorization, target recheck, cancellation state or payload is wrong,
# it returns before touching the adapter. There is deliberately no input in cleanup code.
#
# Phase 4A.5-F removed the PowerShell native adapter. This module is retained as an
# input-free test of authorization/execution semantics; it cannot dispatch real input.

. "$PSScriptRoot\AcceptanceTicket.ps1"
. "$PSScriptRoot\AcceptanceAuthorization.ps1"

$script:AcceptanceExecutionStages = @(
  "AUTHORIZATION_REFUSED",
  "EXECUTION_REFUSED",
  "ADAPTER_REFUSED",
  "DISPATCH_ATTEMPTED",
  "ADAPTER_SUCCEEDED",
  "EXECUTION_EXCEPTION",
  "DELIVERY_VERIFIED"
)

function New-AcceptanceExecutionResult {
  param(
    [bool]$Dispatched = $false,
    [bool]$AdapterSucceeded = $false,
    [string]$Stage = "",
    [bool]$TargetDeliveryVerified = $false,
    [int]$ExitCode = 13,
    [string]$Code = "EXECUTION_REFUSED",
    [string]$Reason = "",
    $AdapterResult = $null
  )
  if (-not $PSBoundParameters.ContainsKey("AdapterSucceeded") -and
      $Dispatched -and $ExitCode -eq 0 -and $Code -eq "DISPATCHED") {
    $AdapterSucceeded = $true
  }
  if ([string]::IsNullOrWhiteSpace($Stage)) {
    if ($Dispatched) {
      $Stage = if ($AdapterSucceeded) { "ADAPTER_SUCCEEDED" } else { "DISPATCH_ATTEMPTED" }
    } else {
      $Stage = "EXECUTION_REFUSED"
    }
  }
  $reasonText = if ($Reason) {
    $Reason
  } elseif ($Dispatched -and $AdapterSucceeded) {
    ""
  } else {
    "execution refused"
  }
  $result = [pscustomobject][ordered]@{
    Kind = "UDA.AcceptanceExecution"
    Version = 2
    Stage = $Stage
    Dispatched = $Dispatched
    AdapterSucceeded = $AdapterSucceeded
    TargetDeliveryVerified = $TargetDeliveryVerified
    ExitCode = $ExitCode
    Code = $Code
    Reason = $reasonText
    AdapterResult = $AdapterResult
  }
  $result.PSObject.TypeNames.Insert(0, "UDA.AcceptanceExecution")
  return $result
}

function Test-AcceptanceExecutionResult {
  param($Result = $null)
  if ($null -eq $Result -or $Result -isnot [pscustomobject]) { return $false }
  if ($Result.PSObject.TypeNames -notcontains "UDA.AcceptanceExecution") { return $false }
  if ($Result.Kind -isnot [string] -or $Result.Kind -ne "UDA.AcceptanceExecution") { return $false }
  if ($Result.Version -isnot [int] -or $Result.Version -ne 2) { return $false }
  if ($Result.Stage -isnot [string] -or $Result.Stage -notin $script:AcceptanceExecutionStages) { return $false }
  if ($Result.Dispatched -isnot [bool]) { return $false }
  if ($Result.AdapterSucceeded -isnot [bool]) { return $false }
  if ($Result.TargetDeliveryVerified -isnot [bool]) { return $false }
  if ($Result.ExitCode -isnot [int]) { return $false }
  if ($Result.Code -isnot [string] -or [string]::IsNullOrWhiteSpace($Result.Code)) { return $false }
  if ($Result.TargetDeliveryVerified -and -not $Result.AdapterSucceeded) { return $false }

  if ($Result.Dispatched) {
    if ($Result.Stage -notin @("DISPATCH_ATTEMPTED", "ADAPTER_SUCCEEDED", "DELIVERY_VERIFIED")) {
      return $false
    }
    if ($Result.AdapterSucceeded) {
      return (
        $Result.ExitCode -eq 0 -and
        $Result.Code -eq "DISPATCHED" -and
        $Result.Stage -in @("ADAPTER_SUCCEEDED", "DELIVERY_VERIFIED")
      )
    }
    return (
      $Result.ExitCode -ne 0 -and
      $Result.Code -ne "DISPATCHED" -and
      $Result.Stage -eq "DISPATCH_ATTEMPTED"
    )
  }

  if ($Result.AdapterSucceeded) { return $false }
  if ($Result.Stage -notin @("AUTHORIZATION_REFUSED", "EXECUTION_REFUSED", "ADAPTER_REFUSED", "EXECUTION_EXCEPTION")) {
    return $false
  }
  return ($Result.ExitCode -ne 0 -and $Result.Code -ne "DISPATCHED")
}

function Test-AcceptanceAdapterResult {
  param($Result = $null, [string]$ExpectedAction = "")
  if ($null -eq $Result -or $Result -isnot [pscustomobject]) { return $false }
  if ($Result.Ok -isnot [bool] -or -not $Result.Ok) { return $false }
  if ($Result.Action -isnot [string] -or [string]::IsNullOrWhiteSpace($Result.Action)) { return $false }
  if ($ExpectedAction -and $Result.Action -ne $ExpectedAction) { return $false }
  if ($Result.DeliveredCount -isnot [int] -or $Result.DeliveredCount -lt 1) { return $false }
  if ($null -ne $Result.PSObject.Properties["Simulated"] -and $Result.Simulated -isnot [bool]) { return $false }
  return $true
}

function Test-AcceptanceDispatchSucceeded {
  param($Result = $null)
  (Test-AcceptanceExecutionResult $Result) -and
    $Result.Dispatched -eq $true -and
    $Result.AdapterSucceeded -eq $true -and
    $Result.ExitCode -eq 0 -and
    $Result.Code -eq "DISPATCHED" -and
    $Result.Stage -in @("ADAPTER_SUCCEEDED", "DELIVERY_VERIFIED") -and
    $null -ne $Result.AdapterResult
}

function Test-AcceptanceAdapter {
  param($Adapter = $null)
  if ($null -eq $Adapter) { return $false }
  $method = $Adapter.PSObject.Methods["Dispatch"]
  if ($null -ne $method) { return $true }
  $property = $Adapter.PSObject.Properties["Dispatch"]
  return ($null -ne $property -and $property.Value -is [scriptblock])
}

function Invoke-AcceptanceDispatch {
  param(
    $Adapter = $null,
    $Request = $null
  )
  $method = $Adapter.PSObject.Methods["Dispatch"]
  if ($null -ne $method) { return $Adapter.Dispatch($Request) }
  $property = $Adapter.PSObject.Properties["Dispatch"]
  return & $property.Value $Request
}

function Invoke-AcceptanceExecution {
  param(
    $Authorization = $null,
    $Adapter = $null,
    [scriptblock]$TargetVerifier = $null,
    [scriptblock]$CancellationProvider = $null
  )
  if (-not (Test-AcceptanceAuthorizedResult $Authorization)) {
    return New-AcceptanceExecutionResult -Stage "AUTHORIZATION_REFUSED" -ExitCode 13 -Code "INCOMPLETE_AUTHORIZATION" `
      -Reason "execution requires a complete, consumed, unexpired authorization"
  }
  if ($null -eq $CancellationProvider) {
    return New-AcceptanceExecutionResult -ExitCode 13 -Code "CANCELLATION_UNAVAILABLE" `
      -Reason "execution requires an explicit cancellation provider"
  }
  if ($null -eq $TargetVerifier) {
    return New-AcceptanceExecutionResult -ExitCode 13 -Code "TARGET_VERIFIER_UNAVAILABLE" `
      -Reason "execution requires an explicit target recheck"
  }
  if (Test-Path -LiteralPath $Authorization.TicketPath) {
    return New-AcceptanceExecutionResult -ExitCode 13 -Code "TICKET_NOT_CONSUMED" `
      -Reason "authorization ticket is still present"
  }
  try {
    if (& $CancellationProvider) {
      return New-AcceptanceExecutionResult -ExitCode 13 -Code "CANCELLED" `
        -Reason "real-input authorization is cancelled"
    }
  } catch {
    return New-AcceptanceExecutionResult -ExitCode 13 -Code "CANCELLATION_EXCEPTION" `
      -Reason "cancellation state could not be read"
  }
  $live = $null
  try {
    $live = & $TargetVerifier $Authorization
  } catch {
    return New-AcceptanceExecutionResult -ExitCode 13 -Code "TARGET_RECHECK_EXCEPTION" `
      -Reason "target recheck failed: $($_.Exception.Message)"
  }
  if ($null -eq $live -or $live.Ok -ne $true) {
    $reason = if ($live) { [string]$live.Reason } else { "target recheck returned no result" }
    return New-AcceptanceExecutionResult -ExitCode 13 -Code "TARGET_RECHECK_REFUSED" -Reason $reason
  }
  $binding = Test-AcceptanceTargetBinding $Authorization $live.Target
  if (-not $binding.Ok) {
    return New-AcceptanceExecutionResult -ExitCode 13 -Code "TARGET_CHANGED" -Reason $binding.Reason
  }
  if (-not (Test-AcceptanceAdapter $Adapter)) {
    return New-AcceptanceExecutionResult -Stage "ADAPTER_REFUSED" -ExitCode 14 -Code "ADAPTER_UNAVAILABLE" `
      -Reason "input adapter could not be initialized"
  }
  $payloadError = Test-AcceptancePayload -Action $Authorization.Action -Payload $Authorization.Payload
  if ($payloadError) {
    return New-AcceptanceExecutionResult -ExitCode 13 -Code "PAYLOAD_REFUSED" -Reason $payloadError
  }

  # One dispatch attempt only. The ticket is already consumed; this flag prevents the
  # same in-memory authorization object from being replayed after a successful call.
  $Authorization.DispatchAttempted = $true
  $request = [pscustomobject]@{
    authorizationId = $Authorization.AuthorizationId
    scenario = $Authorization.Scenario
    action = $Authorization.Action
    target = $Authorization.Target
    coordinate = $Authorization.Coordinate
    payload = $Authorization.Payload
  }
  try {
    $adapterResult = Invoke-AcceptanceDispatch -Adapter $Adapter -Request $request
    if (-not (Test-AcceptanceAdapterResult -Result $adapterResult -ExpectedAction $Authorization.Action)) {
      return New-AcceptanceExecutionResult -Dispatched $true -Stage "DISPATCH_ATTEMPTED" -ExitCode 14 `
        -Code "ADAPTER_REJECTED" -Reason "input adapter returned no typed success result" `
        -AdapterResult $adapterResult
    }
    return New-AcceptanceExecutionResult -Dispatched $true -AdapterSucceeded $true `
      -Stage "ADAPTER_SUCCEEDED" -ExitCode 0 -Code "DISPATCHED" -Reason "" `
      -AdapterResult $adapterResult
  } catch {
    return New-AcceptanceExecutionResult -Dispatched $true -ExitCode 14 -Code "ADAPTER_EXCEPTION" `
      -Reason "input adapter failed after the permission point: $($_.Exception.Message)"
  }
}

function Invoke-AcceptanceGate {
  param(
    [scriptblock]$Authorize = $null,
    [scriptblock]$Execute = $null
  )
  if ($null -eq $Authorize -or $null -eq $Execute) {
    return New-AcceptanceExecutionResult -Stage "AUTHORIZATION_REFUSED" -ExitCode 13 -Code "GATE_NOT_WIRED" `
      -Reason "authorization and execution must both be wired explicitly"
  }
  $authorization = $null
  try {
    $authorization = & $Authorize
  } catch {
    return New-AcceptanceExecutionResult -Stage "AUTHORIZATION_REFUSED" -ExitCode 12 -Code "AUTHORIZATION_EXCEPTION" `
      -Reason "authorization failed: $($_.Exception.Message)"
  }
  if (-not (Test-AcceptanceAuthorizedResult $authorization)) {
    $reason = if (Test-AcceptanceAuthorizationEnvelope $authorization) {
      $authorization.Reason
    } else {
      "authorization returned no valid authorization object"
    }
    return New-AcceptanceExecutionResult -Stage "AUTHORIZATION_REFUSED" -ExitCode 12 -Code "AUTHORIZATION_REFUSED" -Reason $reason
  }
  try {
    $result = & $Execute $authorization
    if (-not (Test-AcceptanceExecutionResult $result)) {
      return New-AcceptanceExecutionResult -Stage "EXECUTION_REFUSED" -ExitCode 14 -Code "EXECUTION_RESULT_INVALID" `
        -Reason "execution returned no valid execution result"
    }
    return $result
  } catch {
    $attempted = ($authorization -and $authorization.DispatchAttempted -eq $true)
    $stage = if ($attempted) { "DISPATCH_ATTEMPTED" } else { "EXECUTION_EXCEPTION" }
    return New-AcceptanceExecutionResult -Dispatched $attempted -Stage $stage -ExitCode 14 -Code "EXECUTION_EXCEPTION" `
      -Reason "execution failed: $($_.Exception.Message)"
  }
}
