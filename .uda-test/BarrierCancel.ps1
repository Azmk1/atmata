# Cancels a pending hotkey start with the Key Presser Stop chord while the start
# chord's Ctrl+Alt are still physically held. Used to prove Stop at the barrier does
# not leave a stale pending entry and never injects the automated key.
#
# Safety: refuses unless the approved KeyTarget is already the foreground window.
# It never activates or targets any other application.
[CmdletBinding()]
param(
  [string]$ReadyFile = "keytarget.ready.json",
  [ValidateSet("stop", "emergency")][string]$Mode = "stop",
  [string]$Ticket = "",
  [string]$Scenario = ""
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness
. "$PSScriptRoot\AcceptanceTicket.ps1"

# Authenticate before any target inspection. Direct use is always refused.
Use-AcceptanceTicket -Ticket $Ticket -Action "barrierCancel" -Scenario $Scenario -ReadyFile $ReadyFile | Out-Null
if ($env:UDA_ACCEPTANCE_NEGATIVE_TEST -eq "1") { [Console]::Error.WriteLine("TICKET FAILED: negative-test interlock"); exit 23 }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class BarrierCancelNative {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity); return sb.ToString(); }
}
"@

$KEYUP = 0x0002
$VK_CONTROL = 0x11
$VK_MENU = 0x12
$VK_SHIFT = 0x10
$VK_F6 = 0x75
$VK_F7 = 0x76
$VK_PAUSE = 0x13

$readyPath = Join-Path $PSScriptRoot $ReadyFile
if (-not (Test-Path $readyPath)) { Write-Output "CANCEL FAILED: ready file missing"; exit 1 }
$ready = Get-Content $readyPath -Raw | ConvertFrom-Json
$proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ready.pid)" -ErrorAction SilentlyContinue
if (-not $proc -or $proc.CommandLine -notmatch 'KeyTarget\.ps1') {
  Write-Output "CANCEL FAILED: target process is gone or is not KeyTarget"; exit 2
}
$fore = [BarrierCancelNative]::GetForegroundWindow()
if ($fore -ne [IntPtr][int64]$ready.hwnd) {
  Write-Output ("CANCEL FAILED: target hwnd {0} is not foreground (foreground {1})" -f $ready.hwnd, $fore); exit 3
}
if ([BarrierCancelNative]::Title($fore) -ne "UDA Key Target (test)") {
  Write-Output "CANCEL FAILED: unexpected foreground title"; exit 4
}

[BarrierCancelNative]::keybd_event($VK_CONTROL, 0, 0, [UIntPtr]::Zero)
[BarrierCancelNative]::keybd_event($VK_MENU, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 70
[BarrierCancelNative]::keybd_event($VK_F6, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 40
[BarrierCancelNative]::keybd_event($VK_F6, 0, $KEYUP, [UIntPtr]::Zero)
Write-Output ("START CHORD SENT at {0:HH:mm:ss.fff}; Ctrl+Alt still held" -f [DateTime]::UtcNow)
Start-Sleep -Milliseconds 160
if ($Mode -eq "emergency") {
  [BarrierCancelNative]::keybd_event($VK_SHIFT, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 30
  [BarrierCancelNative]::keybd_event($VK_PAUSE, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [BarrierCancelNative]::keybd_event($VK_PAUSE, 0, $KEYUP, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 30
  [BarrierCancelNative]::keybd_event($VK_SHIFT, 0, $KEYUP, [UIntPtr]::Zero)
} else {
  [BarrierCancelNative]::keybd_event($VK_F7, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [BarrierCancelNative]::keybd_event($VK_F7, 0, $KEYUP, [UIntPtr]::Zero)
}
Write-Output ("{0} CHORD SENT at {1:HH:mm:ss.fff}; Ctrl+Alt still held" -f $Mode.ToUpper(), [DateTime]::UtcNow)
Start-Sleep -Milliseconds 120
[BarrierCancelNative]::keybd_event($VK_MENU, 0, $KEYUP, [UIntPtr]::Zero)
[BarrierCancelNative]::keybd_event($VK_CONTROL, 0, $KEYUP, [UIntPtr]::Zero)
Write-Output ("MODIFIERS RELEASED at {0:HH:mm:ss.fff}" -f [DateTime]::UtcNow)
Start-Sleep -Milliseconds 2200
Write-Output "DONE"
