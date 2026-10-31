# Safety preflight for acceptance runs. Read-only except for activating the approved target.
# Refuses (exit 1) unless ALL of these hold:
#   - the ready file names a live process whose HWND is the approved test target
#   - the target window is visible and its title matches the test target
#   - every planned click point lies inside the target's window rectangle
#   - the top-most window at each click point IS the target (nothing foreign overlaps)
#   - after activation, the target is the foreground window
# CmdletBinding makes a misspelled parameter (-X instead of -ClickX) a hard error, so a
# typo can never fall back to checking some other point.
[CmdletBinding()]
param(
  [string]$ReadyFile = "keytarget.ready.json",
  [int[]]$ClickX = @(320),
  [int[]]$ClickY = @(300),
  # Client-relative points. When supplied, these are converted through the live
  # client-area origin and checked exactly like physical points. Use this for
  # window-relative scenarios so the gate can bind the intended client coordinate.
  [int[]]$ClientX = @(),
  [int[]]$ClientY = @(),
  # Derive the point from the target's current rectangle instead of a fixed coordinate.
  # Useful when a shared desktop can move the test window between commands.
  [switch]$ClickCenter
)

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Pf {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  public static string Title(IntPtr h) {
    StringBuilder sb = new StringBuilder(256);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }
}
"@

function Fail($msg) { Write-Output "PREFLIGHT FAILED: $msg"; exit 1 }

$readyPath = Join-Path $PSScriptRoot $ReadyFile
if (-not (Test-Path $readyPath)) { Fail "ready file '$ReadyFile' missing - target is not running" }
$ready = Get-Content $readyPath -Raw | ConvertFrom-Json

# 1. Process identity: must be a live powershell process running KeyTarget.ps1.
$proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ready.pid)" -ErrorAction SilentlyContinue
if (-not $proc -or $proc.CommandLine -notmatch 'KeyTarget\.ps1') { Fail "pid $($ready.pid) is not a live KeyTarget process" }

# 2. Window identity.
$hwnd = [IntPtr][int64]$ready.hwnd
if (-not [Pf]::IsWindowVisible($hwnd)) { Fail "target hwnd $hwnd is not visible" }
$title = [Pf]::Title($hwnd)
if ($title -ne "UDA Key Target (test)") { Fail "hwnd $hwnd title is '$title', expected the test target" }
$owner = 0; [Pf]::GetWindowThreadProcessId($hwnd, [ref]$owner) | Out-Null
if ($owner -ne [uint32]$ready.pid) { Fail "hwnd $hwnd belongs to process $owner, not pid $($ready.pid)" }

# 3. Geometry: every click point must lie inside the target's window rect.
$r = New-Object Pf+RECT
[Pf]::GetWindowRect($hwnd, [ref]$r) | Out-Null
$cr = New-Object Pf+RECT
[Pf]::GetClientRect($hwnd, [ref]$cr) | Out-Null
$origin = New-Object Pf+POINT
$origin.X = 0; $origin.Y = 0
[Pf]::ClientToScreen($hwnd, [ref]$origin) | Out-Null
$clientWidth = $cr.R - $cr.L
$clientHeight = $cr.B - $cr.T
if ($PSBoundParameters.ContainsKey("ClientX")) {
  if ($ClientX.Count -ne $ClientY.Count -or $ClientX.Count -eq 0) {
    Fail "ClientX and ClientY need the same non-zero number of points"
  }
  $screenX = @(); $screenY = @()
  for ($i = 0; $i -lt $ClientX.Count; $i++) {
    if ($ClientX[$i] -lt 0 -or $ClientX[$i] -ge $clientWidth -or
        $ClientY[$i] -lt 0 -or $ClientY[$i] -ge $clientHeight) {
      Fail "client point ($($ClientX[$i]),$($ClientY[$i])) is outside the ${clientWidth}x${clientHeight} client area"
    }
    $screenX += $origin.X + $ClientX[$i]
    $screenY += $origin.Y + $ClientY[$i]
  }
  $ClickX = $screenX
  $ClickY = $screenY
}
if ($ClickCenter) {
  $ClickX = @([int]($r.L + ($r.R - $r.L) / 2))
  $ClickY = @([int]($r.T + ($r.B - $r.T) / 2))
}
for ($i = 0; $i -lt $ClickX.Count; $i++) {
  $x = $ClickX[$i]; $y = $ClickY[$i]
  if ($x -lt $r.L -or $x -ge $r.R -or $y -lt $r.T -or $y -ge $r.B) {
    Fail "click ($x,$y) is outside target rect L=$($r.L) T=$($r.T) R=$($r.R) B=$($r.B)"
  }
}

# 4. Raise the verified target only (window management, no injected input), so the
#    click point can be proven to belong to it. A background fullscreen window can
#    otherwise cover the point even though the target is the intended destination.
# Invoke the running PowerShell by its install path. MCP clients launch this script
# with a minimal environment where PATH may not resolve a bare `powershell`, and
# Process.MainModule can be unavailable under some sandboxes.
$selfPowerShell = Join-Path $PSHOME "powershell.exe"
if (-not (Test-Path $selfPowerShell)) { $selfPowerShell = (Get-Process -Id $PID).Path }
# ProcessStartInfo rather than `&`: under a minimal MCP-launched environment the
# call operator can fail without setting LASTEXITCODE, hiding the real error.
$raiseInfo = New-Object System.Diagnostics.ProcessStartInfo
$raiseInfo.FileName = $selfPowerShell
$raiseInfo.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$PSScriptRoot\RaiseTarget.ps1`" -Hwnd $([int64]$ready.hwnd) -ReadyFile `"$ReadyFile`""
$raiseInfo.UseShellExecute = $false
$raiseInfo.RedirectStandardOutput = $true
$raiseInfo.RedirectStandardError = $true
$raiseProc = [System.Diagnostics.Process]::Start($raiseInfo)
$raiseOutput = $raiseProc.StandardOutput.ReadToEnd() + $raiseProc.StandardError.ReadToEnd()
$raiseProc.WaitForExit()
if ($raiseProc.ExitCode -ne 0) {
  Fail "could not raise the verified target (exit $($raiseProc.ExitCode)): $($raiseOutput.Trim())"
}

# 5. Ownership after raising: foreground, and the top-most window at every click point.
if ([Pf]::GetForegroundWindow() -ne $hwnd) { Fail "target does not hold the foreground after raising" }
for ($i = 0; $i -lt $ClickX.Count; $i++) {
  $pt = New-Object Pf+POINT; $pt.X = $ClickX[$i]; $pt.Y = $ClickY[$i]
  $top = [Pf]::WindowFromPoint($pt)
  if ($top -ne $hwnd) { Fail "click ($($ClickX[$i]),$($ClickY[$i])) is owned by foreign window hwnd=$top title='$([Pf]::Title($top))'" }
}

# 6. Geometry must not have changed while raising.
$r2 = New-Object Pf+RECT
[Pf]::GetWindowRect($hwnd, [ref]$r2) | Out-Null
if ($r2.L -ne $r.L -or $r2.T -ne $r.T -or $r2.R -ne $r.R -or $r2.B -ne $r.B) {
  Fail "target moved while raising (L$($r2.L) T$($r2.T) R$($r2.R) B$($r2.B))"
}

Write-Output ("PREFLIGHT OK hwnd={0} pid={1} title='{2}' rect=L{3} T{4} R{5} B{6} client=L{7} T{8} {9}x{10} clicks={11}" -f `
  $hwnd, $ready.pid, $title, $r.L, $r.T, $r.R, $r.B, $origin.X, $origin.Y, $clientWidth, $clientHeight, (($ClickX | ForEach-Object -Begin {$s=@()} -Process {$s += "$_"} -End {$s}) -join ';'))
