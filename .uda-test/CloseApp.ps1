Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CloseNative {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
}
"@
$p = Get-Process universal-desktop-automation -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Output "app not running"; exit 1 }
$requested = [DateTime]::UtcNow
Write-Output ("CLOSE REQUEST at {0:HH:mm:ss.fff}" -f $requested)
[CloseNative]::PostMessage($p.MainWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
for ($i = 0; $i -lt 50; $i++) {
  Start-Sleep -Milliseconds 100
  if (-not (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) {
    Write-Output "closed normally in $($i * 100) ms"
    exit 0
  }
}
Write-Output "still running after 5 s"
exit 1
