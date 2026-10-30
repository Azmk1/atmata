# Reports the current physical rectangle and foreground state of an approved KeyTarget.
# Read-only apart from DPI awareness; used to choose a click point that Preflight.ps1 can
# then verify. It never activates or moves a window.
param([string]$ReadyFile = "keytarget.ready.json")

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class RectRead {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
"@

$path = Join-Path $PSScriptRoot $ReadyFile
if (-not (Test-Path $path)) { Write-Output "ERROR: ready file missing: $ReadyFile"; exit 2 }
$ready = Get-Content $path -Raw | ConvertFrom-Json
$proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ready.pid)" -ErrorAction SilentlyContinue
if (-not $proc -or $proc.CommandLine -notmatch 'KeyTarget\.ps1') {
  Write-Output "ERROR: pid $($ready.pid) is not a live KeyTarget"
  exit 3
}
$hwnd = [IntPtr][int64]$ready.hwnd
$rect = New-Object RectRead+RECT
if (-not [RectRead]::GetWindowRect($hwnd, [ref]$rect)) {
  Write-Output "ERROR: could not read the target rectangle"
  exit 4
}

[ordered]@{
  pid = [int]$ready.pid
  hwnd = [int64]$ready.hwnd
  left = $rect.L
  top = $rect.T
  right = $rect.R
  bottom = $rect.B
  width = $rect.R - $rect.L
  height = $rect.B - $rect.T
  visible = [bool][RectRead]::IsWindowVisible($hwnd)
  foreground = ([RectRead]::GetForegroundWindow() -eq $hwnd)
} | ConvertTo-Json -Compress
