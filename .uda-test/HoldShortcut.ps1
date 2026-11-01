# Sends a global shortcut while physically holding its modifiers for -HoldMs, so the
# application's shortcut-release barrier can be measured from the target's event log.
#
# Safety: refuses unless the approved KeyTarget ready file names the foreground window.
# It never activates a window and never sends a key into anything except that target.
[CmdletBinding()]
param(
  [string]$Combo = "Ctrl+Alt+F6",
  [int]$HoldMs = 700,
  [int]$Repeats = 1,
  [string]$ReadyFile = "keytarget.ready.json",
  [string]$Ticket = "",
  [string]$Scenario = ""
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness
. "$PSScriptRoot\AcceptanceTicket.ps1"

# Authenticate before any target inspection. Direct use is always refused.
Use-AcceptanceTicket -Ticket $Ticket -Action "hold" -Scenario $Scenario -ReadyFile $ReadyFile | Out-Null
if ($env:UDA_ACCEPTANCE_NEGATIVE_TEST -eq "1") { [Console]::Error.WriteLine("TICKET FAILED: negative-test interlock"); exit 23 }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class HoldCombo {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity); return sb.ToString(); }
}
"@

$KEYUP = 0x0002

function Vk([string]$part) {
  switch ($part.ToLower()) {
    "ctrl" { 0x11 }
    "control" { 0x11 }
    "alt" { 0x12 }
    "shift" { 0x10 }
    "win" { 0x5B }
    "meta" { 0x5B }
    "pause" { 0x13 }
    "space" { 0x20 }
    "enter" { 0x0D }
    "tab" { 0x09 }
    "esc" { 0x1B }
    "escape" { 0x1B }
    default {
      if ($part -match "^[Ff]([1-9]|1[0-9]|2[0-4])$") { 0x70 + [int]$Matches[1] - 1 }
      elseif ($part.Length -eq 1) { [int][char]([char]::ToUpper($part)) }
      else { -1 }
    }
  }
}

# 1. Ready file must name a live KeyTarget process.
$readyPath = Join-Path $PSScriptRoot $ReadyFile
if (-not (Test-Path $readyPath)) { Write-Output "HOLD FAILED: ready file missing"; exit 1 }
$ready = Get-Content $readyPath -Raw | ConvertFrom-Json
$proc = Get-Process -Id $ready.pid -ErrorAction SilentlyContinue
if (-not $proc) { Write-Output "HOLD FAILED: target process $($ready.pid) is gone"; exit 2 }

# 2. The target window must be the foreground. Do not activate it here.
$fore = [HoldCombo]::GetForegroundWindow()
if ($fore -ne [IntPtr][int64]$ready.hwnd) {
  Write-Output ("HOLD FAILED: target hwnd {0} is not foreground (foreground {1} '{2}')" -f $ready.hwnd, $fore, [HoldCombo]::Title($fore))
  exit 3
}
if ([HoldCombo]::Title($fore) -ne "UDA Key Target (test)") { Write-Output "HOLD FAILED: unexpected foreground title"; exit 4 }

$parts = $Combo.Split("+") | ForEach-Object { $_.Trim() } | Where-Object { $_ }
$mods = @()
$key = $null
foreach ($p in $parts) {
  $vk = Vk $p
  if ($vk -lt 0) { Write-Output "HOLD FAILED: unknown key '$p'"; exit 5 }
  if ($p -match "^(ctrl|control|alt|shift|win|meta)$") { $mods += $vk } else { $key = $vk }
}
if (-not $key) { Write-Output "HOLD FAILED: no main key in '$Combo'"; exit 6 }

$started = [DateTime]::UtcNow
foreach ($m in $mods) { [HoldCombo]::keybd_event([byte]$m, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 25 }
[System.Threading.Thread]::Sleep(80)
for ($i = 0; $i -lt $Repeats; $i++) {
  [HoldCombo]::keybd_event([byte]$key, 0, 0, [UIntPtr]::Zero)
  [System.Threading.Thread]::Sleep(40)
  [HoldCombo]::keybd_event([byte]$key, 0, $KEYUP, [UIntPtr]::Zero)
  if ($i + 1 -lt $Repeats) { [System.Threading.Thread]::Sleep(60) }
}
$fireAt = [DateTime]::UtcNow
Write-Output ("SHORTCUT FIRED {0} time(s) at {1:HH:mm:ss.fff} combo={2} modsHeldMs={3}" -f $Repeats, $fireAt, $Combo, $HoldMs)

$remaining = $HoldMs - ([DateTime]::UtcNow - $started).TotalMilliseconds
if ($remaining -gt 0) { [System.Threading.Thread]::Sleep([int]$remaining) }
foreach ($m in ($mods | Sort-Object -Descending)) {
  [HoldCombo]::keybd_event([byte]$m, 0, $KEYUP, [UIntPtr]::Zero)
  [System.Threading.Thread]::Sleep(25)
}
Write-Output ("MODIFIERS RELEASED at {0:HH:mm:ss.fff}" -f [DateTime]::UtcNow)
