param(
  [string]$Ticket = "",
  [string]$Scenario = "",
  [string]$ReadyFile = "keytarget.ready.json"
)
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\AcceptanceTicket.ps1"
Use-AcceptanceTicket -Ticket $Ticket -Action "shortcut" -Scenario $Scenario -ReadyFile $ReadyFile | Out-Null
if ($env:UDA_ACCEPTANCE_NEGATIVE_TEST -eq "1") { [Console]::Error.WriteLine("TICKET FAILED: negative-test interlock"); exit 23 }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NativeKeys {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
"@
$KEYUP = 0x0002
$VK_CONTROL = 0x11; $VK_MENU = 0x12; $VK_SHIFT = 0x10; $VK_PAUSE = 0x13
[NativeKeys]::keybd_event($VK_CONTROL, 0, 0, [UIntPtr]::Zero)
[NativeKeys]::keybd_event($VK_MENU, 0, 0, [UIntPtr]::Zero)
[NativeKeys]::keybd_event($VK_SHIFT, 0, 0, [UIntPtr]::Zero)
[NativeKeys]::keybd_event($VK_PAUSE, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 50
[NativeKeys]::keybd_event($VK_PAUSE, 0, $KEYUP, [UIntPtr]::Zero)
[NativeKeys]::keybd_event($VK_SHIFT, 0, $KEYUP, [UIntPtr]::Zero)
[NativeKeys]::keybd_event($VK_MENU, 0, $KEYUP, [UIntPtr]::Zero)
[NativeKeys]::keybd_event($VK_CONTROL, 0, $KEYUP, [UIntPtr]::Zero)
Write-Output "sent Ctrl+Alt+Shift+Pause"
