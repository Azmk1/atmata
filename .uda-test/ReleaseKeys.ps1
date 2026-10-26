Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32Release {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
"@

$KEYUP = 0x0002
# Control, Shift, Alt, LWin plus the letter keys the acceptance cases press:
# any of these may be left down by an interrupted automation.
foreach ($vk in 0x11, 0x10, 0x12, 0x5B, 0x45, 0x48, 0x4B) {
  [Win32Release]::keybd_event([byte]$vk, 0, $KEYUP, [UIntPtr]::Zero)
}
Write-Output "released Control, Shift, Alt, LWin, E, H, K"
