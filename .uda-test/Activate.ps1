param(
  # Exact-ish window title pattern to activate.
  [string]$Title = "",
  # Explicit HWND, used when known (for example from keytarget.ready.json).
  [int64]$Hwnd = 0,
  # Optional ready-file written by the test target; supplies and verifies the HWND.
  [string]$ReadyFile = "",
  # Skip the click / ALT fallbacks, for diagnosis.
  [switch]$NoClick,
  [switch]$NoAlt,
  [int]$Tries = 6,
  [string]$Ticket = "",
  [string]$Scenario = ""
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness
. "$PSScriptRoot\AcceptanceTicket.ps1"

# A pure read-only diagnostic (both fallbacks disabled) needs no ticket. Any path
# that could inject must authenticate before it inspects or manipulates a window.
if (-not $NoClick -or -not $NoAlt) {
  Use-AcceptanceTicket -Ticket $Ticket -Action "activate" -Scenario $Scenario -ReadyFile $ReadyFile | Out-Null
  if ($env:UDA_ACCEPTANCE_NEGATIVE_TEST -eq "1") { [Console]::Error.WriteLine("TICKET FAILED: negative-test interlock"); exit 23 }
}

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class Win32Activate {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);

  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }

  public static string Title(IntPtr h) {
    int n = GetWindowTextLength(h);
    if (n == 0) return "";
    StringBuilder sb = new StringBuilder(n + 1);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }

  public static List<IntPtr> Find(string pattern) {
    List<IntPtr> hits = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr p) {
      string t = Title(h);
      if (t.Length > 0 && t.IndexOf(pattern, StringComparison.OrdinalIgnoreCase) >= 0 && IsWindowVisible(h)) hits.Add(h);
      return true;
    }, IntPtr.Zero);
    return hits;
  }

  public static string RectText(IntPtr h) {
    RECT r;
    if (!GetWindowRect(h, out r)) return "(no rect)";
    return string.Format("{0},{1} {2}x{3}", r.L, r.T, r.R - r.L, r.B - r.T);
  }

  public static int[] RectArray(IntPtr h) {
    RECT r;
    GetWindowRect(h, out r);
    return new int[] { r.L, r.T, r.R, r.B };
  }

  public static void AltTap() {
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(30);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
  }

  public static void ClickAt(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(60);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }

  public static void FocusViaAttach(IntPtr target) {
    IntPtr fore = GetForegroundWindow();
    uint pidIgnored;
    uint foreTid = GetWindowThreadProcessId(fore, out pidIgnored);
    uint myTid = GetCurrentThreadId();
    if (foreTid == 0 || foreTid == myTid) return;
    AttachThreadInput(myTid, foreTid, true);
    BringWindowToTop(target);
    SetForegroundWindow(target);
    AttachThreadInput(myTid, foreTid, false);
  }
}
"@

$target = [IntPtr]::Zero
$source = ""

if ($Hwnd -ne 0) {
  $target = [IntPtr]$Hwnd
  $source = "explicit hwnd"
} elseif ($ReadyFile -and (Test-Path $ReadyFile)) {
  $ready = Get-Content $ReadyFile -Raw | ConvertFrom-Json
  $target = [IntPtr][int64]$ready.hwnd
  $source = "ready file (pid $($ready.pid))"
} else {
  $hits = [Win32Activate]::Find($Title)
  if ($hits.Count -eq 0) { Write-Output "ERROR: no visible window matching '$Title'"; exit 2 }
  if ($hits.Count -gt 1) {
    Write-Output "ERROR: $($hits.Count) visible windows match '$Title' - activate by hwnd instead:"
    foreach ($h in $hits) { Write-Output ("  hwnd={0} rect={1}" -f $h, [Win32Activate]::RectText($h)) }
    exit 3
  }
  $target = $hits[0]
  $source = "title match"
}

$title = [Win32Activate]::Title($target)
if ($title.Length -eq 0) { Write-Output "ERROR: hwnd $target has no title (wrong or dead window)"; exit 4 }

if ([Win32Activate]::IsIconic($target)) { [Win32Activate]::ShowWindow($target, 9) | Out-Null }

$clicked = ""
$activated = $false
for ($i = 0; $i -lt $Tries; $i++) {
  if ([Win32Activate]::GetForegroundWindow() -eq $target) { $activated = $true; break }

  # 1. Try the polite request first.
  [Win32Activate]::BringWindowToTop($target) | Out-Null
  [Win32Activate]::SetForegroundWindow($target) | Out-Null
  Start-Sleep -Milliseconds 120
  if ([Win32Activate]::GetForegroundWindow() -eq $target) { $activated = $true; break }

  # 2. A click on the window's own centre is an ordinary user interaction, which Windows
  #    always allows to change the foreground window. The point is computed from the
  #    target's own rectangle, so it can never land in an unrelated application.
  if (-not $NoClick) {
    $r = [Win32Activate]::RectArray($target)
    $cx = [int](($r[0] + $r[2]) / 2)
    $cy = [int](($r[1] + $r[3]) / 2)
    [Win32Activate]::ClickAt($cx, $cy)
    $clicked = "$cx,$cy"
    Start-Sleep -Milliseconds 250
    if ([Win32Activate]::GetForegroundWindow() -eq $target) { $activated = $true; break }
  }

  # 3. Last resort: an ALT tap makes this process the source of the last input event, and
  #    attaching to the foreground thread bypasses the foreground lock.
  if (-not $NoAlt) {
    [Win32Activate]::AltTap()
    [Win32Activate]::SetForegroundWindow($target) | Out-Null
    Start-Sleep -Milliseconds 120
    if ([Win32Activate]::GetForegroundWindow() -eq $target) { $activated = $true; break }

    [Win32Activate]::FocusViaAttach($target)
    Start-Sleep -Milliseconds 120
    if ([Win32Activate]::GetForegroundWindow() -eq $target) { $activated = $true; break }
  }
  Start-Sleep -Milliseconds 200
}

$fore = [Win32Activate]::GetForegroundWindow()
Write-Output ("activate source={0} hwnd={1} title=""{2}"" rect={3}" -f $source, $target, $title, [Win32Activate]::RectText($target))
Write-Output ("foreground hwnd={0} title=""{1}"" clicked={2}" -f $fore, [Win32Activate]::Title($fore), $(if ($clicked) { $clicked } else { "none" }))
Write-Output ("ACTIVATED=" + $activated.ToString().ToUpper())
if (-not $activated) { exit 5 }
