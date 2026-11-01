# Sends the fixed emergency-stop chord repeatedly while the application window owns the
# foreground. Refuses any other foreground window, so the burst cannot leak modifiers or
# Pause into a target or an unrelated application. Used for hotkey-lifecycle soak.
param(
  [int]$Count = 100,
  [int]$GapMs = 45
)

# Phase 4A.3: this legacy helper targets the application window rather than the
# approved KeyTarget and has no ticket binding. Disable its injection path instead of
# maintaining a second authorization policy. Use Invoke-GatedInput.ps1 -Action emergency.
Write-Output "GATE FAILED: EmergencyBurst.ps1 is retired; use Invoke-GatedInput.ps1 -Action emergency"
exit 11

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class EmergencyBurst {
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

$fore = [EmergencyBurst]::GetForegroundWindow()
$title = [EmergencyBurst]::Title($fore)
if ($title -ne "Universal Desktop Automation") {
  Write-Output "BURST FAILED: foreground is '$title', not the application window"
  exit 1
}

$started = [DateTime]::UtcNow
for ($i = 0; $i -lt $Count; $i++) {
  [EmergencyBurst]::keybd_event($VK_CONTROL, 0, 0, [UIntPtr]::Zero)
  [EmergencyBurst]::keybd_event($VK_MENU, 0, 0, [UIntPtr]::Zero)
  [EmergencyBurst]::keybd_event($VK_SHIFT, 0, 0, [UIntPtr]::Zero)
  [EmergencyBurst]::keybd_event($VK_PAUSE, 0, 0, [UIntPtr]::Zero)
  [EmergencyBurst]::keybd_event($VK_PAUSE, 0, $KEYUP, [UIntPtr]::Zero)
  [EmergencyBurst]::keybd_event($VK_SHIFT, 0, $KEYUP, [UIntPtr]::Zero)
  [EmergencyBurst]::keybd_event($VK_MENU, 0, $KEYUP, [UIntPtr]::Zero)
  [EmergencyBurst]::keybd_event($VK_CONTROL, 0, $KEYUP, [UIntPtr]::Zero)
  if ($GapMs -gt 0) { Start-Sleep -Milliseconds $GapMs }
}
$elapsed = ([DateTime]::UtcNow - $started).TotalMilliseconds
Write-Output ("BURST OK count={0} elapsedMs={1:N0} gapMs={2} foreground='{3}'" -f $Count, $elapsed, $GapMs, $title)
