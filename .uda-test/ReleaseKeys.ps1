# Emergency recovery remains deliberately narrow.
#
# This is the only non-adapter script allowed to call keybd_event. It offers no parameters
# and sends only key-up events for the fixed keys that the acceptance harness can leave
# down after a forced termination. It never sends a key-down, shortcut, pointer event,
# custom payload or target-directed input. Windows has no safe way to recover a physically
# stuck key without a global release, so this exception is intentional and documented in
# .uda-test/README.md and .uda-test/LIVE_ACCEPTANCE.md.
# Import-safe: dot-sourcing this file defines the fixed recovery function but sends
# nothing. Only direct execution performs the release.
function Invoke-FixedReleaseKeys {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32Release {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
"@

  $KEYUP = 0x0002
  foreach ($vk in 0x11, 0x10, 0x12, 0x5B, 0x45, 0x48, 0x4B) {
    [Win32Release]::keybd_event([byte]$vk, 0, $KEYUP, [UIntPtr]::Zero)
  }
  Write-Output "released Control, Shift, Alt, LWin, E, H, K"
}

if ($MyInvocation.InvocationName -ne ".") {
  Invoke-FixedReleaseKeys
}
