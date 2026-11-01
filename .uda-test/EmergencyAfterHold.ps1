# Waits for a held E in the approved target log, then sends the configured global
# emergency-stop chord and records its own timestamps. The target must be foreground at
# both the trigger and the moment of sending; otherwise it aborts without input.
[CmdletBinding()]
param(
  [string]$ReadyFile = "keytarget.ready.json",
  [string]$LogFile = "lock-keys.log",
  [string]$Key = "E",
  [int]$TimeoutMs = 5000,
  [string]$Ticket = "",
  [string]$Scenario = ""
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness
. "$PSScriptRoot\AcceptanceTicket.ps1"

# Authenticate before any target inspection. Direct use is always refused.
Use-AcceptanceTicket -Ticket $Ticket -Action "emergency" -Scenario $Scenario -ReadyFile $ReadyFile | Out-Null
if ($env:UDA_ACCEPTANCE_NEGATIVE_TEST -eq "1") { [Console]::Error.WriteLine("TICKET FAILED: negative-test interlock"); exit 23 }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class EmergencyHold {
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
$VK_PAUSE = 0x13

$readyPath = Join-Path $PSScriptRoot $ReadyFile
$logPath = Join-Path $PSScriptRoot $LogFile
if (-not (Test-Path $readyPath)) { Write-Output "EMERGENCY TEST FAILED: ready file missing"; exit 1 }
$ready = Get-Content $readyPath -Raw | ConvertFrom-Json
$proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ready.pid)" -ErrorAction SilentlyContinue
if (-not $proc -or $proc.CommandLine -notmatch 'KeyTarget\.ps1') { Write-Output "EMERGENCY TEST FAILED: target process missing"; exit 2 }
$hwnd = [IntPtr][int64]$ready.hwnd
function TargetIsForeground {
  $fore = [EmergencyHold]::GetForegroundWindow()
  return ($fore -eq $hwnd -and [EmergencyHold]::Title($fore) -eq "UDA Key Target (test)")
}
if (-not (TargetIsForeground)) { Write-Output "EMERGENCY TEST FAILED: target is not foreground"; exit 3 }

$pattern = "DOWN\s+$([regex]::Escape($Key))\s+"
$deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
$trigger = $null
while ([DateTime]::UtcNow -lt $deadline) {
  $line = Get-Content $logPath -ErrorAction SilentlyContinue |
    Where-Object { $_ -match $pattern } | Select-Object -Last 1
  if ($line) { $trigger = $line; break }
  Start-Sleep -Milliseconds 2
}
if (-not $trigger) { Write-Output "EMERGENCY TEST FAILED: no $Key hold observed"; exit 4 }
Write-Output "TRIGGER SEEN: $trigger"
if (-not (TargetIsForeground)) { Write-Output "EMERGENCY TEST FAILED: focus changed before sending"; exit 5 }

[EmergencyHold]::keybd_event($VK_CONTROL, 0, 0, [UIntPtr]::Zero)
[EmergencyHold]::keybd_event($VK_MENU, 0, 0, [UIntPtr]::Zero)
[EmergencyHold]::keybd_event($VK_SHIFT, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 25
[EmergencyHold]::keybd_event($VK_PAUSE, 0, 0, [UIntPtr]::Zero)
Write-Output ("EMERGENCY DOWN at {0:HH:mm:ss.fff}" -f [DateTime]::UtcNow)
Start-Sleep -Milliseconds 40
[EmergencyHold]::keybd_event($VK_PAUSE, 0, $KEYUP, [UIntPtr]::Zero)
[EmergencyHold]::keybd_event($VK_SHIFT, 0, $KEYUP, [UIntPtr]::Zero)
[EmergencyHold]::keybd_event($VK_MENU, 0, $KEYUP, [UIntPtr]::Zero)
[EmergencyHold]::keybd_event($VK_CONTROL, 0, $KEYUP, [UIntPtr]::Zero)
Write-Output ("EMERGENCY RELEASED at {0:HH:mm:ss.fff}" -f [DateTime]::UtcNow)
