# Closes the approved KeyTarget window normally (WM_CLOSE), never force-terminates it.
param([string]$ReadyFile = "keytarget.ready.json")

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CloseTargetNative {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
}
"@

$path = Join-Path $PSScriptRoot $ReadyFile
if (-not (Test-Path $path)) { Write-Output "CLOSE FAILED: ready file missing"; exit 1 }
$ready = Get-Content $path -Raw | ConvertFrom-Json
$hwnd = [IntPtr][int64]$ready.hwnd
if (-not [CloseTargetNative]::IsWindow($hwnd)) { Write-Output "CLOSE FAILED: window already gone"; exit 2 }

[CloseTargetNative]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
$requested = [DateTime]::UtcNow
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 50
  if (-not [CloseTargetNative]::IsWindow($hwnd)) {
    Write-Output ("TARGET CLOSED at {0:HH:mm:ss.fff} requested {1:HH:mm:ss.fff}" -f [DateTime]::UtcNow, $requested)
    exit 0
  }
}
Write-Output "TARGET STILL OPEN after 2 s"
exit 3
