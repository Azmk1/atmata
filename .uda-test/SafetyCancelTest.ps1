# Cancellation measurements.
#
# - cancelmacro: workflow runs a macro that holds Q for 2.5 s; it is stopped 900 ms in.
#   The target log proves when Q was released relative to the stop request.
# - delaystop: a 15 s Delay node is stopped 1 s in; the state transition is measured and
#   the target log must gain no input at all.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidateSet("cancelmacro", "delaystop")][string]$Case,
  [string]$LogPath = "keys.log"
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$LogPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot $LogPath))

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CancelNative {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
}
"@

function New-Lines([int]$since) {
  $all = @(Get-Content -Path $LogPath -ErrorAction SilentlyContinue)
  if ($all.Count -le $since) { return @() }
  return @($all[$since..($all.Count - 1)])
}
function LogTime([string]$line) {
  $stamp = ($line -split "`t")[0]
  $today = [DateTime]::UtcNow.ToString("yyyy-MM-dd")
  return [DateTime]::ParseExact("$today $stamp", "yyyy-MM-dd HH:mm:ss.fff", [System.Globalization.CultureInfo]::InvariantCulture)
}

$baseline = @(Get-Content -Path $LogPath -ErrorAction SilentlyContinue).Count

if ($Case -eq "cancelmacro") {
  $out = & node cdp.mjs evalfile scripts/cancel-macro.js | ConvertFrom-Json
  $stopAt = [DateTime]::Parse($out.stopIssued).ToUniversalTime()
  $deadline = [DateTime]::UtcNow.AddMilliseconds(4000)
  $upLine = $null
  while (-not $upLine -and [DateTime]::UtcNow -lt $deadline) {
    foreach ($line in (New-Lines $baseline)) {
      if ($line.Contains("`tUP`tQ`t")) { $upLine = $line; break }
    }
    if (-not $upLine) { Start-Sleep -Milliseconds 15 }
  }
  $downLine = (New-Lines $baseline | Where-Object { $_.Contains("`tDOWN`tQ`t") } | Select-Object -First 1)
  $upAt = if ($upLine) { LogTime $upLine } else { $null }
  [ordered]@{
    case = $Case
    downLine = if ($downLine) { $downLine.TrimEnd() } else { $null }
    upLine = if ($upLine) { $upLine.TrimEnd() } else { $null }
    stopIssued = $out.stopIssued
    state = $out.state
    message = $out.message
    releaseAfterStopMs = if ($upAt) { [int]($upAt - $stopAt).TotalMilliseconds } else { $null }
    qUpInOs = (([CancelNative]::GetAsyncKeyState(0x51) -band 0x8000) -eq 0)
    newLogLines = @(New-Lines $baseline).Count
  } | ConvertTo-Json -Depth 4
} else {
  $leaseDoc = & node cdp.mjs eval "(async () => { const i = (c, a = {}) => window.__TAURI_INTERNALS__.invoke(c, a); const d = await i('workflow_load', { id: 'w-accept-lease' }); await i('workflow_run', { document: d }); return 'started'; })()"
  Start-Sleep -Milliseconds 1000
  $stopAt = [DateTime]::UtcNow
  $stopOut = & node cdp.mjs eval "(async () => { const i = (c, a = {}) => window.__TAURI_INTERNALS__.invoke(c, a); await i('workflow_stop', {}); const t = Date.now(); let s = await i('workflow_status'); while (['running','stopping'].includes(s.state) && Date.now() - t < 3000) { await new Promise(r => setTimeout(r, 10)); s = await i('workflow_status'); } return JSON.stringify({ state: s.state, waitMs: Date.now() - t }); })()" | ConvertFrom-Json
  $newLines = @(New-Lines $baseline)
  [ordered]@{
    case = $Case
    start = $leaseDoc
    stopIssued = $stopAt.ToString("HH:mm:ss.fff")
    state = $stopOut.state
    stateWaitMs = $stopOut.waitMs
    inputLinesDuringRun = $newLines.Count
    eUpInOs = (([CancelNative]::GetAsyncKeyState(0x45) -band 0x8000) -eq 0)
  } | ConvertTo-Json -Depth 4
}
