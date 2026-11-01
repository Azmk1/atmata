# Read-only foreground and target diagnostic. It never activates, raises, moves,
# minimizes or injects input into any window, and never prints window contents.
[CmdletBinding()]
param(
  [string]$ReadyFile = "keytarget.ready.json",
  [int]$ClientX = 100,
  [int]$ClientY = 100,
  [switch]$Json
)

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class ForegroundDiagnostic {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  public static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity); return sb.ToString(); }
}
"@

function ProcessInfo([IntPtr]$handle) {
  if ($handle -eq [IntPtr]::Zero) {
    return [ordered]@{ hwnd = 0; pid = 0; name = ""; title = "" }
  }
  $pidValue = [uint32]0
  [ForegroundDiagnostic]::GetWindowThreadProcessId($handle, [ref]$pidValue) | Out-Null
  $name = try { (Get-Process -Id $pidValue -ErrorAction Stop).ProcessName } catch { "" }
  [ordered]@{
    hwnd = [int64]$handle
    pid = [int64]$pidValue
    name = $name
    title = [ForegroundDiagnostic]::Title($handle)
  }
}

$readyPath = if ([IO.Path]::IsPathRooted($ReadyFile)) { $ReadyFile } else { Join-Path $PSScriptRoot $ReadyFile }
$ready = $null
if (Test-Path -LiteralPath $readyPath) {
  try { $ready = Get-Content -LiteralPath $readyPath -Raw | ConvertFrom-Json } catch { $ready = $null }
}

$foreHandle = [ForegroundDiagnostic]::GetForegroundWindow()
$foreground = ProcessInfo $foreHandle
$target = [ordered]@{
  readyFile = $readyPath
  ready = ($null -ne $ready)
  exists = $false
  minimized = $false
  visible = $false
  hwnd = 0
  pid = 0
  title = ""
  sameProcess = $false
  foreground = $false
  clientWidth = 0
  clientHeight = 0
  point = @{ x = $ClientX; y = $ClientY }
  pointInBounds = $false
  identityLive = $false
  reason = ""
}

if (-not $ready) {
  $target.reason = "approved target ready file is missing or unreadable"
} else {
  $target.hwnd = [int64]$ready.hwnd
  $target.pid = [int64]$ready.pid
  $handle = [IntPtr][int64]$ready.hwnd
  $target.exists = [ForegroundDiagnostic]::IsWindow($handle)
  $target.visible = [ForegroundDiagnostic]::IsWindowVisible($handle)
  $target.minimized = [ForegroundDiagnostic]::IsIconic($handle)
  $target.title = [ForegroundDiagnostic]::Title($handle)
  $ownerPid = [uint32]0
  [ForegroundDiagnostic]::GetWindowThreadProcessId($handle, [ref]$ownerPid) | Out-Null
  $target.sameProcess = ($ownerPid -eq [int64]$ready.pid)
  $target.foreground = ($foreHandle -eq $handle)
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ready.pid)" -ErrorAction SilentlyContinue
  $target.identityLive = (
    $null -ne $proc -and
    $proc.CommandLine -match "KeyTarget\.ps1" -and
    $target.sameProcess
  )
  $cr = New-Object ForegroundDiagnostic+RECT
  [ForegroundDiagnostic]::GetClientRect($handle, [ref]$cr) | Out-Null
  $target.clientWidth = $cr.R - $cr.L
  $target.clientHeight = $cr.B - $cr.T
  $target.pointInBounds = (
    $ClientX -ge 0 -and $ClientX -lt $target.clientWidth -and
    $ClientY -ge 0 -and $ClientY -lt $target.clientHeight
  )
  if (-not $target.exists) {
    $target.reason = "approved target window no longer exists"
  } elseif (-not $target.identityLive) {
    $target.reason = "target window process identity no longer matches the approved KeyTarget"
  } elseif ($target.title -ne "UDA Key Target (test)") {
    $target.reason = "target title is not the approved test title"
  } elseif (-not $target.foreground) {
    $target.reason = "approved target is not foreground; foreground is $($foreground.name) '$($foreground.title)'"
  } elseif ($target.minimized) {
    $target.reason = "approved target is minimized"
  } elseif (-not $target.pointInBounds) {
    $target.reason = "client point ($ClientX,$ClientY) is outside the $($target.clientWidth)x$($target.clientHeight) client area"
  }
}

$result = [ordered]@{
  readOnly = $true
  at = [DateTime]::UtcNow.ToString("o")
  foreground = $foreground
  approvedTarget = $target
  targetMatchesForeground = ($target.foreground -and $foreground.hwnd -eq $target.hwnd)
  canPreflight = [string]::IsNullOrEmpty($target.reason)
  whyPreflightWouldRefuse = $target.reason
}

if ($Json) {
  $result | ConvertTo-Json -Depth 6 -Compress
} else {
  Write-Output ("foreground hwnd={0} pid={1} process='{2}' title='{3}'" -f $foreground.hwnd, $foreground.pid, $foreground.name, $foreground.title)
  Write-Output ("target ready={0} hwnd={1} pid={2} exists={3} minimized={4} foreground={5} client={6}x{7} pointInBounds={8}" -f `
    $target.ready, $target.hwnd, $target.pid, $target.exists, $target.minimized, $target.foreground, $target.clientWidth, $target.clientHeight, $target.pointInBounds)
  Write-Output ("canPreflight={0}" -f $result.canPreflight)
  if (-not $result.canPreflight) { Write-Output ("refusal: {0}" -f $target.reason) }
}

if (-not $result.canPreflight) { exit 20 }
