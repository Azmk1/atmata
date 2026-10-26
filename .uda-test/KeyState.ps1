param([string[]]$Keys = @("Control", "Shift", "Menu", "K", "E", "H"))

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32KeyState {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
}
"@

function Vk([string]$name) {
  switch ($name) {
    "Control" { 0x11 }
    "Shift" { 0x10 }
    "Menu" { 0x12 }
    "LWin" { 0x5B }
    "Pause" { 0x13 }
    default {
      if ($name.Length -eq 1) { [int][char]([char]::ToUpper($name)) } else { -1 }
    }
  }
}

$result = [ordered]@{}
foreach ($k in $Keys) {
  $vk = Vk $k
  if ($vk -lt 0) { $result[$k] = "unknown"; continue }
  $state = [Win32KeyState]::GetAsyncKeyState($vk)
  $result[$k] = if (($state -band 0x8000) -ne 0) { "DOWN" } else { "up" }
}
($result | ConvertTo-Json -Compress)
