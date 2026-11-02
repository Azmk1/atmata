# Layer B: execution. This file has no DllImport and never knows how to send input.
# It receives a validated authorization and an adapter object explicitly. If the
# authorization, target recheck, cancellation state or adapter envelope is wrong, it
# returns before touching the adapter. There is deliberately no input in cleanup code.

. "$PSScriptRoot\AcceptanceTicket.ps1"
. "$PSScriptRoot\AcceptanceAuthorization.ps1"

function New-AcceptanceExecutionResult {
  param(
    [bool]$Dispatched = $false,
    [int]$ExitCode = 13,
    [string]$Code = "EXECUTION_REFUSED",
    [string]$Reason = "",
    $AdapterResult = $null
  )
  $result = [pscustomobject][ordered]@{
    Kind = "UDA.AcceptanceExecution"
    Version = 1
    Dispatched = $Dispatched
    ExitCode = $ExitCode
    Code = $Code
    Reason = $(if ($Reason) { $Reason } else { "execution refused" })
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
  if ($Result.Version -isnot [int] -or $Result.Version -ne 1) { return $false }
  if ($Result.Dispatched -isnot [bool]) { return $false }
  if ($Result.ExitCode -isnot [int]) { return $false }
  if ($Result.Code -isnot [string] -or [string]::IsNullOrWhiteSpace($Result.Code)) { return $false }
  if ($Result.Dispatched) {
    return (
      ($Result.ExitCode -eq 0 -and $Result.Code -eq "DISPATCHED") -or
      ($Result.ExitCode -ne 0 -and $Result.Code -ne "DISPATCHED")
    )
  }
  return ($Result.ExitCode -ne 0 -and $Result.Code -ne "DISPATCHED")
}

function Test-AcceptanceDispatchSucceeded {
  param($Result = $null)
  (Test-AcceptanceExecutionResult $Result) -and
    $Result.Dispatched -eq $true -and
    $Result.ExitCode -eq 0 -and
    $Result.Code -eq "DISPATCHED"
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
    return New-AcceptanceExecutionResult -Dispatched $false -ExitCode 13 -Code "INCOMPLETE_AUTHORIZATION" `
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
    return New-AcceptanceExecutionResult -ExitCode 14 -Code "ADAPTER_UNAVAILABLE" `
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
    $result = [pscustomobject][ordered]@{
      Kind = "UDA.AcceptanceExecution"
      Version = 1
      Dispatched = $true
      ExitCode = 0
      Code = "DISPATCHED"
      Reason = ""
      AdapterResult = $adapterResult
    }
    $result.PSObject.TypeNames.Insert(0, "UDA.AcceptanceExecution")
    return $result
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
    return New-AcceptanceExecutionResult -ExitCode 13 -Code "GATE_NOT_WIRED" `
      -Reason "authorization and execution must both be wired explicitly"
  }
  $authorization = $null
  try {
    $authorization = & $Authorize
  } catch {
    return New-AcceptanceExecutionResult -ExitCode 12 -Code "AUTHORIZATION_EXCEPTION" `
      -Reason "authorization failed: $($_.Exception.Message)"
  }
  if (-not (Test-AcceptanceAuthorizedResult $authorization)) {
    $reason = if (Test-AcceptanceAuthorizationEnvelope $authorization) {
      $authorization.Reason
    } else {
      "authorization returned no valid authorization object"
    }
    return New-AcceptanceExecutionResult -ExitCode 12 -Code "AUTHORIZATION_REFUSED" -Reason $reason
  }
  try {
    $result = & $Execute $authorization
    if (-not (Test-AcceptanceExecutionResult $result)) {
      return New-AcceptanceExecutionResult -Dispatched $false -ExitCode 14 -Code "EXECUTION_RESULT_INVALID" `
        -Reason "execution returned no valid execution result"
    }
    return $result
  } catch {
    return New-AcceptanceExecutionResult -Dispatched $true -ExitCode 14 -Code "EXECUTION_EXCEPTION" `
      -Reason "execution failed: $($_.Exception.Message)"
  }
}
