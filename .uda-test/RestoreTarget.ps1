param(
  [string]$ReadyFile = "keytarget.ready.json",
  [int]$Left = 300,
  [int]$Top = 250,
  [int]$Width = 420,
  [int]$Height = 260
)

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class RestoreNative {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
}
"@

$readyPath = Join-Path $PSScriptRoot $ReadyFile
if (-not (Test-Path $readyPath)) { Write-Output "ready file missing"; exit 1 }
$ready = Get-Content $readyPath -Raw | ConvertFrom-Json
$proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ready.pid)" -ErrorAction SilentlyContinue
if (-not $proc -or $proc.CommandLine -notmatch 'KeyTarget\.ps1') {
  Write-Output "pid $($ready.pid) is not the test target"; exit 1
}
# SWP_NOACTIVATE keeps focus with whatever the user is doing; preflight raises it later.
$SWP_NOZORDER = 0x0004
$SWP_NOACTIVATE = 0x0010
$ok = [RestoreNative]::SetWindowPos([IntPtr][int64]$ready.hwnd, [IntPtr]::Zero, $Left, $Top, $Width, $Height, ($SWP_NOZORDER -bor $SWP_NOACTIVATE))
if (-not $ok) { Write-Output "SetWindowPos failed"; exit 1 }
Write-Output "target moved to L$Left T$Top ${Width}x${Height}"
