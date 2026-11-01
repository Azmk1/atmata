# Held-key safety measurement.
#
# Starts a workflow whose Key Press node holds E for 3000 ms, waits until the target
# logs the DOWN, then triggers either the global emergency-stop hotkey or a graceful
# window close. The target's own UTC timestamps measure the release, so the result does
# not depend on the app reporting its own success.
#
# Usage: HeldKeyTest.ps1 -Case emergency|close -StartScript scripts/start-hold.js
param(
  [Parameter(Mandatory = $true)][ValidateSet("emergency", "close")][string]$Case,
  [string]$StartScript = "scripts/start-hold.js",
  [string]$LogPath = "keys.log",
  [int]$TimeoutMs = 8000
)

# Phase 4A.3: this legacy orchestration starts a real workflow directly through CDP and
# injects an emergency chord without a ticket. Its input paths are retired. Use the
# gated single-click scenario and Invoke-GatedInput.ps1 for the remaining matrix.
Write-Output "GATE FAILED: HeldKeyTest.ps1 is retired; it has no shared ticket binding"
exit 11

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$LogPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot $LogPath))

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HeldKeyNative {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
}
"@

$KEYUP = 0x0002
$VK = @{ Control = 0x11; Menu = 0x12; Shift = 0x10; Pause = 0x13; E = 0x45; Q = 0x51 }

function Send-EmergencyShortcut {
  [HeldKeyNative]::keybd_event($VK.Control, 0, 0, [UIntPtr]::Zero)
  [HeldKeyNative]::keybd_event($VK.Menu, 0, 0, [UIntPtr]::Zero)
  [HeldKeyNative]::keybd_event($VK.Shift, 0, 0, [UIntPtr]::Zero)
  [HeldKeyNative]::keybd_event($VK.Pause, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [HeldKeyNative]::keybd_event($VK.Pause, 0, $KEYUP, [UIntPtr]::Zero)
  [HeldKeyNative]::keybd_event($VK.Shift, 0, $KEYUP, [UIntPtr]::Zero)
  [HeldKeyNative]::keybd_event($VK.Menu, 0, $KEYUP, [UIntPtr]::Zero)
  [HeldKeyNative]::keybd_event($VK.Control, 0, $KEYUP, [UIntPtr]::Zero)
}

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

function Wait-Line([int]$since, [string]$needle, [DateTime]$deadline) {
  while ([DateTime]::UtcNow -lt $deadline) {
    foreach ($line in (New-Lines $since)) {
      if ($line.Contains($needle)) { return $line }
    }
    Start-Sleep -Milliseconds 15
  }
  return $null
}

$app = Get-Process universal-desktop-automation -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $app) { throw "the app is not running" }
$appHwnd = $app.MainWindowHandle

$baseline = @(Get-Content -Path $LogPath -ErrorAction SilentlyContinue).Count
$deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)

# Start the workflow through the backend, exactly as the editor does.
$startOut = & node cdp.mjs evalfile $StartScript
if ($LASTEXITCODE -ne 0) { throw "workflow start failed: $startOut" }

$needle = if ($StartScript -match "macro") { "`tDOWN`tQ`t" } else { "`tDOWN`tE`t" }
$downLine = Wait-Line $baseline $needle $deadline
if (-not $downLine) { throw "target never logged the held key DOWN (start output: $startOut)" }
$downAt = LogTime $downLine

$sendAt = [DateTime]::UtcNow
if ($Case -eq "emergency") {
  Send-EmergencyShortcut
} else {
  [HeldKeyNative]::PostMessage($appHwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
}

$upNeedle = if ($needle -match "`tQ") { "`tUP`tQ`t" } else { "`tUP`tE`t" }
$upLine = Wait-Line $baseline $upNeedle ([DateTime]::UtcNow.AddMilliseconds($TimeoutMs))
if (-not $upLine) { throw "target never logged the held key UP after $Case" }
$upAt = LogTime $upLine

# Let the app finish unwinding, then read its final state.
Start-Sleep -Milliseconds 700
$exited = -not (Get-Process -Id $app.Id -ErrorAction SilentlyContinue)
$status = $null
$leaseFree = $null
if (-not $exited) {
  $status = & node cdp.mjs eval "(async () => { const i = (c, a = {}) => window.__TAURI_INTERNALS__.invoke(c, a); const s = await i('workflow_status'); let trial = 'accepted'; try { await i('recorder_start', { recordKeys: false }); await i('recorder_stop'); } catch (e) { trial = 'rejected: ' + (e.message || e); } return JSON.stringify({ state: s.state, message: s.message, leaseTrial: trial }); })()"
}

$keyUp = ([HeldKeyNative]::GetAsyncKeyState($VK.E) -band 0x8000) -eq 0
$qUp = ([HeldKeyNative]::GetAsyncKeyState($VK.Q) -band 0x8000) -eq 0
$modsUp = (@(
  [HeldKeyNative]::GetAsyncKeyState($VK.Control),
  [HeldKeyNative]::GetAsyncKeyState($VK.Menu),
  [HeldKeyNative]::GetAsyncKeyState($VK.Shift)
) | Where-Object { ($_ -band 0x8000) -ne 0 }).Count -eq 0

[ordered]@{
  case           = $Case
  downLine       = $downLine.TrimEnd()
  upLine         = $upLine.TrimEnd()
  downAt         = $downAt.ToString("HH:mm:ss.fff")
  triggerAt      = $sendAt.ToString("HH:mm:ss.fff")
  upAt           = $upAt.ToString("HH:mm:ss.fff")
  holdObservedMs = [int]($upAt - $downAt).TotalMilliseconds
  releaseAfterTriggerMs = [int]($upAt - $sendAt).TotalMilliseconds
  appExited      = $exited
  appState       = $status
  osState        = [ordered]@{ E = $keyUp; Q = $qUp; modifiers = $modsUp }
} | ConvertTo-Json -Depth 4
