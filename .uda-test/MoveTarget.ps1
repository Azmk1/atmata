# Moves or resizes the approved KeyTarget with window management only.
# SWP_NOACTIVATE keeps the user's foreground window unchanged; the caller can then
# verify that the target still holds focus before sending input.
[CmdletBinding()]
param(
  [string]$ReadyFile = "keytarget.ready.json",
  [int]$Dx = 0,
  [int]$Dy = 0,
  [int]$Width = 0,
  [int]$Height = 0
)

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MoveApproved {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  public static string Title(IntPtr h) { StringBuilder s = new StringBuilder(256); GetWindowText(h, s, s.Capacity); return s.ToString(); }
}
"@

$path = Join-Path $PSScriptRoot $ReadyFile
if (-not (Test-Path $path)) { Write-Output "MOVE FAILED: ready file missing"; exit 1 }
$ready = Get-Content $path -Raw | ConvertFrom-Json
$hwnd = [IntPtr][int64]$ready.hwnd
$owner = 0
[MoveApproved]::GetWindowThreadProcessId($hwnd, [ref]$owner) | Out-Null
if ($owner -ne [uint32]$ready.pid) { Write-Output "MOVE FAILED: hwnd not owned by approved pid"; exit 2 }
if ([MoveApproved]::Title($hwnd) -ne "UDA Key Target (test)") { Write-Output "MOVE FAILED: unexpected title"; exit 3 }

$before = New-Object MoveApproved+RECT
[MoveApproved]::GetWindowRect($hwnd, [ref]$before) | Out-Null
$width = if ($Width -gt 0) { $Width } else { $before.R - $before.L }
$height = if ($Height -gt 0) { $Height } else { $before.B - $before.T }
$left = $before.L + $Dx
$top = $before.T + $Dy
$started = [DateTime]::UtcNow
$SWP_NOZORDER = 0x0004
$SWP_NOACTIVATE = 0x0010
if (-not [MoveApproved]::SetWindowPos($hwnd, [IntPtr]::Zero, $left, $top, $width, $height,
    ($SWP_NOZORDER -bor $SWP_NOACTIVATE))) {
  Write-Output "MOVE FAILED: SetWindowPos returned false"
  exit 4
}

$after = New-Object MoveApproved+RECT
[MoveApproved]::GetWindowRect($hwnd, [ref]$after) | Out-Null
$client = New-Object MoveApproved+RECT
[MoveApproved]::GetClientRect($hwnd, [ref]$client) | Out-Null
$origin = New-Object MoveApproved+POINT
$origin.X = 0; $origin.Y = 0
[MoveApproved]::ClientToScreen($hwnd, [ref]$origin) | Out-Null
$foreground = [MoveApproved]::GetForegroundWindow() -eq $hwnd
$elapsed = ([DateTime]::UtcNow - $started).TotalMilliseconds
Write-Output ("MOVE OK requested=L{0} T{1} {2}x{3} observed=L{4} T{5} {6}x{7} client=L{8} T{9} {10}x{11} foreground={12} elapsedMs={13:N1}" -f `
  $left, $top, $width, $height, $after.L, $after.T, ($after.R - $after.L), ($after.B - $after.T), `
  $origin.X, $origin.Y, ($client.R - $client.L), ($client.B - $client.T), $foreground, $elapsed)
if (-not $foreground) { exit 5 }
