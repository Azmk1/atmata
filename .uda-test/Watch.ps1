# Samples window ownership while a workflow injects input. Read-only: it never
# activates, clicks or types. Reports any sample where the point is owned by a
# foreign window or the target is not foreground, so a run can be discarded.
param(
  [string]$ReadyFile = "keytarget.ready.json",
  [int]$PointX = 470,
  [int]$PointY = 400,
  [int]$Seconds = 10,
  [int]$IntervalMs = 40
)

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class W {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  public static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity); return sb.ToString(); }
}
"@

$ready = Get-Content (Join-Path $PSScriptRoot $ReadyFile) -Raw | ConvertFrom-Json
$hwnd = [IntPtr][int64]$ready.hwnd
$start = [DateTime]::UtcNow
$deadline = $start.AddSeconds($Seconds)
$samples = 0
$violations = @()
while ([DateTime]::UtcNow -lt $deadline) {
  $fore = [W]::GetForegroundWindow()
  $pt = New-Object W+POINT
  $pt.X = $PointX
  $pt.Y = $PointY
  $top = [W]::WindowFromPoint($pt)
  $samples++
  if ($fore -ne $hwnd -or $top -ne $hwnd) {
    $elapsed = [int]([DateTime]::UtcNow - $start).TotalMilliseconds
    $violations += ("{0} ms: foreground={1} pointOwner={2} ('{3}')" -f $elapsed, $fore, $top, [W]::Title($top))
    # Report the first few, then stop sampling; the run is already suspect.
    if ($violations.Count -ge 5) { break }
  }
  Start-Sleep -Milliseconds $IntervalMs
}
if ($violations.Count -eq 0) {
  Write-Output ("WATCH OK samples={0} durationMs={1}" -f $samples, [int]([DateTime]::UtcNow - $start).TotalMilliseconds)
  exit 0
}
Write-Output ("WATCH VIOLATIONS {0} of {1} samples" -f $violations.Count, $samples)
$violations | ForEach-Object { Write-Output $_ }
exit 1
