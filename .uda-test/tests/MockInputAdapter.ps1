# Dedicated mock-only input backend. This file contains no native declaration, no native
# module and no path to the production adapter. It records what execution would permit.
class MockInputAdapter {
  [System.Collections.Generic.List[object]]$Events
  [int]$Attempts
  [bool]$ThrowOnDispatch
  [bool]$Initialized

  MockInputAdapter() {
    $this.Events = [System.Collections.Generic.List[object]]::new()
    $this.Attempts = 0
    $this.ThrowOnDispatch = $false
    $this.Initialized = $true
  }

  [object] Dispatch([object]$Request) {
    $this.Attempts += 1
    if (-not $this.Initialized) { throw "mock adapter was not initialized" }
    if ($this.ThrowOnDispatch) { throw "mock dispatch failure" }
    $this.Events.Add([pscustomobject]@{
      Kind = "UDA.MockDeliveredEvent"
      AuthorizationId = $Request.authorizationId
      Scenario = $Request.scenario
      Action = $Request.action
      Target = $Request.target
      Coordinate = $Request.coordinate
      Payload = $Request.payload
    })
    return [pscustomobject]@{
      Ok = $true
      Simulated = $true
      DeliveredCount = 1
      Action = $Request.action
    }
  }
}

function New-MockInputAdapter {
  [MockInputAdapter]::new()
}
