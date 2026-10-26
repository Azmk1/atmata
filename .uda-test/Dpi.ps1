# The app is a DPI-aware process, so its fixed coordinates are physical screen pixels.
# PowerShell starts DPI-unaware, which virtualises every coordinate by the display scale
# (here 125%, so 1536x864 reported instead of 1920x1080). Any script that positions a test
# window or sends a click must opt into the same physical coordinate space as the app.

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32Dpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@ -ErrorAction SilentlyContinue

function Enable-DpiAwareness {
  # PER_MONITOR_AWARE_V2 is -4; fall back to system DPI awareness on older Windows.
  $ok = $false
  try { $ok = [Win32Dpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { $ok = $false }
  if (-not $ok) { [Win32Dpi]::SetProcessDPIAware() | Out-Null }
}
