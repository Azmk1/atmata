param(
  # Client size in logical pixels, the same units as tauri.conf.json's width/height.
  [int]$Width = 1120,
  [int]$Height = 740,
  # Top-left corner in physical pixels.
  [int]$X = 40,
  [int]$Y = 40
)

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32Resize {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
"@

$app = Get-Process universal-desktop-automation -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } |
  Select-Object -First 1
if (-not $app) { Write-Output "ERROR: the app is not running"; exit 2 }
$h = $app.MainWindowHandle

# Restore first: a maximized window ignores SetWindowPos sizing.
[Win32Resize]::ShowWindow($h, 9) | Out-Null
Start-Sleep -Milliseconds 200

$wr = New-Object Win32Resize+RECT
$cr = New-Object Win32Resize+RECT
[Win32Resize]::GetWindowRect($h, [ref]$wr) | Out-Null
[Win32Resize]::GetClientRect($h, [ref]$cr) | Out-Null
$frameW = ($wr.R - $wr.L) - ($cr.R - $cr.L)
$frameH = ($wr.B - $wr.T) - ($cr.B - $cr.T)
$scale = [Win32Resize]::GetDpiForWindow($h) / 96.0

$w = [int][math]::Round($Width * $scale) + $frameW
$ht = [int][math]::Round($Height * $scale) + $frameH
# SWP_NOZORDER (0x4) | SWP_NOACTIVATE (0x10): do not steal focus from a test target.
[Win32Resize]::SetWindowPos($h, [IntPtr]::Zero, $X, $Y, $w, $ht, 0x4 -bor 0x10) | Out-Null
Start-Sleep -Milliseconds 400

[Win32Resize]::GetClientRect($h, [ref]$cr) | Out-Null
$logicalW = [math]::Round(($cr.R - $cr.L) / $scale)
$logicalH = [math]::Round(($cr.B - $cr.T) / $scale)
Write-Output ("resized to {0}x{1} logical (scale {2})" -f $logicalW, $logicalH, $scale)
