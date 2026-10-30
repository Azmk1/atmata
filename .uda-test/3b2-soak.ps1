param([int]$IdleMs = 2500)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

function Sample {
  $p = Get-Process universal-desktop-automation -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if (-not $p) { throw "app not running" }
  $p.Refresh()
  [ordered]@{
    pid = $p.Id; threads = $p.Threads.Count; handles = $p.HandleCount
    privateMB = [math]::Round($p.PrivateMemorySize64 / 1MB, 2)
    workingSetMB = [math]::Round($p.WorkingSet64 / 1MB, 2)
  }
}

$before = Sample
$logBefore = @(Get-Content keys.log -ErrorAction SilentlyContinue).Count
$runs = & node cdp.mjs evalfile scripts/3b2-soak.js | ConvertFrom-Json
$afterBurst = Sample
Start-Sleep -Milliseconds $IdleMs
$afterIdle = Sample
$logAfter = @(Get-Content keys.log -ErrorAction SilentlyContinue).Count

[ordered]@{
  runs = $runs
  before = $before
  afterBurst = $afterBurst
  afterIdle = $afterIdle
  threadDelta = $afterIdle.threads - $before.threads
  privateDeltaMB = [math]::Round($afterIdle.privateMB - $before.privateMB, 2)
  workingSetDeltaMB = [math]::Round($afterIdle.workingSetMB - $before.workingSetMB, 2)
  handlesDelta = $afterIdle.handles - $before.handles
  inputLinesAdded = $logAfter - $logBefore
} | ConvertTo-Json -Depth 6
