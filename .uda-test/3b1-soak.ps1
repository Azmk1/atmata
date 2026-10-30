$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

function Sample {
  $p = Get-Process universal-desktop-automation -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if (-not $p) { throw "app not running" }
  $p.Refresh()
  [ordered]@{
    pid          = $p.Id
    threads      = $p.Threads.Count
    handles      = $p.HandleCount
    privateMB    = [math]::Round($p.PrivateMemorySize64 / 1MB, 2)
    workingSetMB = [math]::Round($p.WorkingSet64 / 1MB, 2)
  }
}

$before = Sample
$runs = & node cdp.mjs evalfile scripts/3b1-soak.js | ConvertFrom-Json
$afterBurst = Sample
Start-Sleep -Milliseconds 2500
$afterIdle = Sample

# A free lease after the burst proves the workflow released input ownership.
$probe = & node cdp.mjs eval "(async () => { const i = (c, a = {}) => window.__TAURI_INTERNALS__.invoke(c, a); let lease = 'accepted'; try { await i('recorder_start', { recordKeys: false }); await i('recorder_stop'); } catch (e) { lease = 'rejected: ' + (e.message || e); } const w = await i('workflow_status'); return JSON.stringify({ lease, state: w.state }); })()"

[ordered]@{
  runs              = $runs
  before            = $before
  afterBurst        = $afterBurst
  afterIdle         = $afterIdle
  threadDelta       = $afterIdle.threads - $before.threads
  privateDeltaMB    = [math]::Round($afterIdle.privateMB - $before.privateMB, 2)
  workingSetDeltaMB = [math]::Round($afterIdle.workingSetMB - $before.workingSetMB, 2)
  handlesDelta      = $afterIdle.handles - $before.handles
  leaseProbe        = $probe
} | ConvertTo-Json -Depth 5
