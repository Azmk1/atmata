param(
  [int]$X = 250,
  [int]$Y = 250,
  [string]$Button = "left"
)
. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NativeMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
}
"@
$down = @{ left = 0x0002; right = 0x0008; middle = 0x0020 }[$Button]
$up   = @{ left = 0x0004; right = 0x0010; middle = 0x0040 }[$Button]
[NativeMouse]::SetCursorPos($X, $Y) | Out-Null
Start-Sleep -Milliseconds 50
[NativeMouse]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
[NativeMouse]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
Write-Output "sent $Button click at $X,$Y"
