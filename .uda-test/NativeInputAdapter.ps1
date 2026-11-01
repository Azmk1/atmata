# Production input adapter. This is the only acceptance file allowed to call a native
# input API. It is never imported by a test, never sourced by authorization, and is
# loaded only inside the authorized execution block in Invoke-GatedInput.ps1.
#
# The adapter receives no scenario or command line policy of its own: an authorization
# envelope from Layer A has already fixed the action, target, coordinate and payload.

. "$PSScriptRoot\AcceptanceAuthorization.ps1"

if (-not ("NativeInputSink" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NativeInputSink {
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
}
"@
}

$script:NativeKeyUp = 0x0002
$script:NativeMouseLeftDown = 0x0002
$script:NativeMouseLeftUp = 0x0004
$script:NativeMouseRightDown = 0x0008
$script:NativeMouseRightUp = 0x0010
$script:NativeMouseMiddleDown = 0x0020
$script:NativeMouseMiddleUp = 0x0040
$script:NativeMouseAbsoluteMove = 0x8001

function Get-NativeVk {
  param([string]$Part = "")
  switch ($Part.ToLowerInvariant()) {
    "ctrl" { return 0x11 }
    "control" { return 0x11 }
    "alt" { return 0x12 }
    "shift" { return 0x10 }
    "win" { return 0x5B }
    "meta" { return 0x5B }
    "pause" { return 0x13 }
    "space" { return 0x20 }
    "enter" { return 0x0D }
    "tab" { return 0x09 }
    "esc" { return 0x1B }
    "escape" { return 0x1B }
    default {
      if ($Part -match '^[Ff]([1-9]|1[0-9]|2[0-4])$') { return 0x70 + [int]$Matches[1] - 1 }
      if ($Part.Length -eq 1) { return [int][char]([char]::ToUpperInvariant($Part)) }
      return -1
    }
  }
}

function Get-NativeCombo {
  param([string]$Combo = "")
  $parts = $Combo.Split("+") | ForEach-Object { $_.Trim() } | Where-Object { $_ }
  if ($parts.Count -eq 0) { throw "combo is empty" }
  $modifiers = [System.Collections.Generic.List[int]]::new()
  $key = -1
  foreach ($part in $parts) {
    $vk = Get-NativeVk $part
    if ($vk -lt 0) { throw "combo contains an unknown key" }
    if ($part -match '^(ctrl|control|alt|shift|win|meta)$') { $modifiers.Add($vk) } else { $key = $vk }
  }
  if ($key -lt 0) { throw "combo has no main key" }
  [pscustomobject]@{ Modifiers = $modifiers; Key = $key }
}

function Add-NativeEvent {
  param($Events = $null, [string]$Kind = "", [int]$Code = 0, [bool]$Up = $false)
  if ($null -ne $Events) {
    $Events.Add([pscustomobject]@{ kind = $Kind; code = $Code; up = $Up })
  }
}

function Assert-NativeTarget {
  param($Request = $null, [switch]$RequirePoint)
  if ($null -eq $Request -or $null -eq $Request.target) { throw "authorization target is missing" }
  $check = Get-AcceptanceWindowSafety -Target $Request.target -Coordinate $Request.coordinate -RequirePoint:$RequirePoint
  if (-not $check.Ok) { throw $check.Reason }
}

function Invoke-NativeClick {
  param($Request = $null)
  Assert-NativeTarget $Request -RequirePoint
  $width = 0; $height = 0; $originX = 0; $originY = 0
  $hwnd = [IntPtr][int64]$Request.target.hwnd
  if (-not [AcceptanceWindowFacts]::ClientSize($hwnd, [ref]$width, [ref]$height) -or
      -not [AcceptanceWindowFacts]::ClientOrigin($hwnd, [ref]$originX, [ref]$originY)) {
    throw "target client geometry could not be read"
  }
  $clientX = [int]$Request.coordinate.x
  $clientY = [int]$Request.coordinate.y
  $x = $originX + $clientX
  $y = $originY + $clientY
  $button = [string]$Request.payload.button
  $down = @{ left = $script:NativeMouseLeftDown; right = $script:NativeMouseRightDown; middle = $script:NativeMouseMiddleDown }[$button]
  $up = @{ left = $script:NativeMouseLeftUp; right = $script:NativeMouseRightUp; middle = $script:NativeMouseMiddleUp }[$button]
  if ($null -eq $down -or $null -eq $up) { throw "mouse button is invalid" }

  $screenWidth = [NativeInputSink]::GetSystemMetrics(0)
  $screenHeight = [NativeInputSink]::GetSystemMetrics(1)
  $nx = [int][math]::Round($x * 65535.0 / [math]::Max(1, $screenWidth - 1))
  $ny = [int][math]::Round($y * 65535.0 / [math]::Max(1, $screenHeight - 1))
  [NativeInputSink]::mouse_event($script:NativeMouseAbsoluteMove, $nx, $ny, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [NativeInputSink]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
  [NativeInputSink]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
  $events = [System.Collections.Generic.List[object]]::new()
  Add-NativeEvent $events "mouse" $down $false
  Add-NativeEvent $events "mouse" $up $true
  return [pscustomobject]@{ Ok = $true; Action = "click"; ClientX = $clientX; ClientY = $clientY; Events = $events.ToArray() }
}

function Invoke-NativeCombo {
  param($Request = $null)
  Assert-NativeTarget $Request
  $combo = Get-NativeCombo ([string]$Request.payload.combo)
  $events = [System.Collections.Generic.List[object]]::new()
  foreach ($modifier in $combo.Modifiers) {
    [NativeInputSink]::keybd_event([byte]$modifier, 0, 0, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $modifier $false
    Start-Sleep -Milliseconds 25
  }
  [NativeInputSink]::keybd_event([byte]$combo.Key, 0, 0, [UIntPtr]::Zero)
  Add-NativeEvent $events "key" $combo.Key $false
  Start-Sleep -Milliseconds 40
  [NativeInputSink]::keybd_event([byte]$combo.Key, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
  Add-NativeEvent $events "key" $combo.Key $true
  foreach ($modifier in ($combo.Modifiers | Sort-Object -Descending)) {
    Start-Sleep -Milliseconds 25
    [NativeInputSink]::keybd_event([byte]$modifier, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $modifier $true
  }
  return [pscustomobject]@{ Ok = $true; Action = "combo"; Events = $events.ToArray() }
}

function Invoke-NativeShortcut {
  param($Request = $null)
  Assert-NativeTarget $Request
  $events = [System.Collections.Generic.List[object]]::new()
  foreach ($key in @(0x11, 0x12, 0x10, 0x13)) {
    [NativeInputSink]::keybd_event([byte]$key, 0, 0, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $key $false
  }
  Start-Sleep -Milliseconds 50
  foreach ($key in @(0x13, 0x10, 0x12, 0x11)) {
    [NativeInputSink]::keybd_event([byte]$key, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $key $true
  }
  return [pscustomobject]@{ Ok = $true; Action = "shortcut"; Events = $events.ToArray() }
}

function Invoke-NativeHold {
  param($Request = $null)
  Assert-NativeTarget $Request
  $combo = Get-NativeCombo ([string]$Request.payload.combo)
  $holdMs = [int]$Request.payload.holdMs
  $repeats = [int]$Request.payload.repeats
  $events = [System.Collections.Generic.List[object]]::new()
  $started = [DateTime]::UtcNow
  foreach ($modifier in $combo.Modifiers) {
    [NativeInputSink]::keybd_event([byte]$modifier, 0, 0, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $modifier $false
    Start-Sleep -Milliseconds 25
  }
  [System.Threading.Thread]::Sleep(80)
  for ($i = 0; $i -lt $repeats; $i++) {
    [NativeInputSink]::keybd_event([byte]$combo.Key, 0, 0, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $combo.Key $false
    [System.Threading.Thread]::Sleep(40)
    [NativeInputSink]::keybd_event([byte]$combo.Key, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $combo.Key $true
    if ($i + 1 -lt $repeats) { [System.Threading.Thread]::Sleep(60) }
  }
  $remaining = $holdMs - ([DateTime]::UtcNow - $started).TotalMilliseconds
  if ($remaining -gt 0) { [System.Threading.Thread]::Sleep([int]$remaining) }
  foreach ($modifier in ($combo.Modifiers | Sort-Object -Descending)) {
    [NativeInputSink]::keybd_event([byte]$modifier, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $modifier $true
    Start-Sleep -Milliseconds 25
  }
  return [pscustomobject]@{ Ok = $true; Action = "hold"; Events = $events.ToArray() }
}

function Invoke-NativeBarrierCancel {
  param($Request = $null)
  Assert-NativeTarget $Request
  $events = [System.Collections.Generic.List[object]]::new()
  foreach ($key in @(0x11, 0x12)) {
    [NativeInputSink]::keybd_event([byte]$key, 0, 0, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $key $false
  }
  Start-Sleep -Milliseconds 70
  [NativeInputSink]::keybd_event(0x75, 0, 0, [UIntPtr]::Zero)
  Add-NativeEvent $events "key" 0x75 $false
  Start-Sleep -Milliseconds 40
  [NativeInputSink]::keybd_event(0x75, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
  Add-NativeEvent $events "key" 0x75 $true
  Start-Sleep -Milliseconds 160
  if ([string]$Request.payload.mode -eq "emergency") {
    foreach ($key in @(0x10, 0x13)) {
      [NativeInputSink]::keybd_event([byte]$key, 0, 0, [UIntPtr]::Zero)
      Add-NativeEvent $events "key" $key $false
      Start-Sleep -Milliseconds 30
    }
    [NativeInputSink]::keybd_event(0x13, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" 0x13 $true
    Start-Sleep -Milliseconds 30
    [NativeInputSink]::keybd_event(0x10, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" 0x10 $true
  } else {
    foreach ($key in @(0x76)) {
      [NativeInputSink]::keybd_event([byte]$key, 0, 0, [UIntPtr]::Zero)
      Add-NativeEvent $events "key" $key $false
      Start-Sleep -Milliseconds 40
      [NativeInputSink]::keybd_event([byte]$key, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
      Add-NativeEvent $events "key" $key $true
    }
  }
  Start-Sleep -Milliseconds 120
  foreach ($key in @(0x12, 0x11)) {
    [NativeInputSink]::keybd_event([byte]$key, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $key $true
  }
  return [pscustomobject]@{ Ok = $true; Action = "barrierCancel"; Events = $events.ToArray() }
}

function Invoke-NativeEmergency {
  param($Request = $null)
  Assert-NativeTarget $Request
  $logPath = Resolve-AcceptanceHarnessPath ([string]$Request.payload.logFile)
  $deadline = [DateTime]::UtcNow.AddMilliseconds([int]$Request.payload.timeoutMs)
  $trigger = $null
  while ([DateTime]::UtcNow -lt $deadline) {
    $line = Get-Content -LiteralPath $logPath -ErrorAction SilentlyContinue |
      Where-Object { $_ -match "DOWN\s+[EK]\s+" } | Select-Object -Last 1
    if ($line) { $trigger = $line; break }
    Start-Sleep -Milliseconds 5
  }
  if (-not $trigger) { throw "no held key was observed in the approved target log" }
  Assert-NativeTarget $Request
  $events = [System.Collections.Generic.List[object]]::new()
  foreach ($key in @(0x11, 0x12, 0x10, 0x13)) {
    [NativeInputSink]::keybd_event([byte]$key, 0, 0, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $key $false
    if ($key -ne 0x13) { Start-Sleep -Milliseconds 25 }
  }
  Start-Sleep -Milliseconds 40
  foreach ($key in @(0x13, 0x10, 0x12, 0x11)) {
    [NativeInputSink]::keybd_event([byte]$key, 0, $script:NativeKeyUp, [UIntPtr]::Zero)
    Add-NativeEvent $events "key" $key $true
  }
  return [pscustomobject]@{ Ok = $true; Action = "emergency"; Trigger = $trigger.Trim(); Events = $events.ToArray() }
}

function Invoke-NativeInputDispatch {
  param($Request = $null)
  if ($null -eq $Request) { throw "input request is missing" }
  switch ([string]$Request.action) {
    "click" { return Invoke-NativeClick $Request }
    "combo" { return Invoke-NativeCombo $Request }
    "shortcut" { return Invoke-NativeShortcut $Request }
    "hold" { return Invoke-NativeHold $Request }
    "barrierCancel" { return Invoke-NativeBarrierCancel $Request }
    "emergency" { return Invoke-NativeEmergency $Request }
    default { throw "action is not allowlisted" }
  }
}

function New-NativeInputAdapter {
  [pscustomobject]@{
    Kind = "UDA.NativeInputAdapter"
    Version = 1
    Dispatch = {
      param($Request)
      Invoke-NativeInputDispatch $Request
    }
  }
}
