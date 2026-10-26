param(
  [int]$X = 250,
  [int]$Y = 250,
  [string]$Button = "left"
)
. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class NativeMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  public struct POINT { public int X, Y; }
  /// Title of the top-level window under a point, so a click can be aimed safely.
  public static string TitleAt(int x, int y) {
    POINT p; p.X = x; p.Y = y;
    IntPtr h = GetAncestor(WindowFromPoint(p), 2);
    int n = GetWindowTextLength(h);
    if (n == 0) return "";
    StringBuilder sb = new StringBuilder(n + 1);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }
}
"@

# Refuse to click anything that is not one of this harness's own test windows. A typo in a
# coordinate must not become a click in someone's editor, browser or game. Uses the window
# actually under the point, not an argument, so it cannot be bypassed by a wrong guess.
$title = [NativeMouse]::TitleAt($X, $Y)
if ($title -notmatch "UDA .*Target \(test\)") {
  Write-Output "ERROR: refusing to click at $X,$Y - the window there is \"$title\", not a UDA test target."
  exit 6
}

$down = @{ left = 0x0002; right = 0x0008; middle = 0x0020 }[$Button]
$up   = @{ left = 0x0004; right = 0x0010; middle = 0x0040 }[$Button]
[NativeMouse]::SetCursorPos($X, $Y) | Out-Null
Start-Sleep -Milliseconds 50
[NativeMouse]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
[NativeMouse]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
Write-Output "sent $Button click at $X,$Y"
