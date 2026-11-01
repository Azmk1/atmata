param(
  [string]$Combo = "Ctrl+Alt+F2",
  [string]$Ticket = "",
  [string]$Scenario = "",
  [string]$ReadyFile = "keytarget.ready.json"
)
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\AcceptanceTicket.ps1"
Use-AcceptanceTicket -Ticket $Ticket -Action "combo" -Scenario $Scenario -ReadyFile $ReadyFile | Out-Null
if ($env:UDA_ACCEPTANCE_NEGATIVE_TEST -eq "1") { [Console]::Error.WriteLine("TICKET FAILED: negative-test interlock"); exit 23 }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32Combo {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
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

$parts = $Combo.Split("+") | ForEach-Object { $_.Trim() } | Where-Object { $_ }
$mods = @()
$key = $null
foreach ($p in $parts) {
  $vk = Vk $p
  if ($vk -lt 0) { Write-Output "ERROR: unknown key '$p'"; exit 2 }
  if ($p -match "^(ctrl|control|alt|shift|win|meta)$") { $mods += $vk } else { $key = $vk }
}
if (-not $key) { Write-Output "ERROR: no main key in '$Combo'"; exit 3 }

foreach ($m in $mods) { [Win32Combo]::keybd_event([byte]$m, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 25 }
[Win32Combo]::keybd_event([byte]$key, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 40
[Win32Combo]::keybd_event([byte]$key, 0, $KEYUP, [UIntPtr]::Zero)
foreach ($m in ($mods | Sort-Object -Descending)) { Start-Sleep -Milliseconds 25; [Win32Combo]::keybd_event([byte]$m, 0, $KEYUP, [UIntPtr]::Zero) }
Write-Output "sent $Combo"
