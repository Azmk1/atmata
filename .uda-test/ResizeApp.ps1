param(
  [Parameter(Mandatory = $true)][int]$Width,
  [Parameter(Mandatory = $true)][int]$Height
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ResizeNative {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
"@

$p = Get-Process universal-desktop-automation -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Output "app not running"; exit 1 }
# SWP_NOMOVE keeps the window where it is; SWP_NOZORDER keeps its stacking.
$SWP_NOMOVE = 0x0002
$SWP_NOZORDER = 0x0004
[ResizeNative]::SetWindowPos($p.MainWindowHandle, [IntPtr]::Zero, 0, 0, $Width, $Height, ($SWP_NOMOVE -bor $SWP_NOZORDER)) | Out-Null
Start-Sleep -Milliseconds 600
$r = New-Object ResizeNative+RECT
[ResizeNative]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
Write-Output "window requested ${Width}x${Height}, now $($r.R - $r.L)x$($r.B - $r.T)"
