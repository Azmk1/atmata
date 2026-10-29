# Raises an approved UDA test target above other windows WITHOUT sending any input.
# Only window-management calls are used: SetWindowPos, ShowWindow, AttachThreadInput,
# BringWindowToTop, SetForegroundWindow. No key or mouse events are injected.
param([int64]$Hwnd = 0, [string]$ReadyFile = "keytarget.ready.json")

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Raise {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static readonly IntPtr TOPMOST = new IntPtr(-1);
  public static readonly int SW_RESTORE = 9;
  public static readonly uint SWP_NOMOVE = 0x2, SWP_NOSIZE = 0x1, SWP_NOACTIVATE = 0x10;
  public static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity); return sb.ToString(); }
  public static void Focus(IntPtr target) {
    ShowWindow(target, SW_RESTORE);
    SetWindowPos(target, TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
    IntPtr fore = GetForegroundWindow();
    if (fore == target) return;
    uint ignored; uint foreTid = GetWindowThreadProcessId(fore, out ignored);
    uint myTid = GetCurrentThreadId();
    if (foreTid != 0 && foreTid != myTid) {
      AttachThreadInput(myTid, foreTid, true);
      BringWindowToTop(target);
      SetForegroundWindow(target);
      AttachThreadInput(myTid, foreTid, false);
    }
    BringWindowToTop(target);
    SetForegroundWindow(target);
  }
}
"@

$readyPath = Join-Path $PSScriptRoot $ReadyFile
if (-not (Test-Path $readyPath)) { Write-Output "RAISE FAILED: no ready file"; exit 1 }
$ready = Get-Content $readyPath -Raw | ConvertFrom-Json
if ($Hwnd -eq 0) { $Hwnd = [int64]$ready.hwnd }

# Refuse to raise anything that is not the recorded test target.
$owningPid = 0
[Raise]::GetWindowThreadProcessId([IntPtr]$Hwnd, [ref]$owningPid) | Out-Null
if ($owningPid -ne [int64]$ready.pid) { Write-Output "RAISE FAILED: hwnd $Hwnd is not pid $($ready.pid)"; exit 2 }
if ([Raise]::Title([IntPtr]$Hwnd) -ne "UDA Key Target (test)") { Write-Output "RAISE FAILED: unexpected title"; exit 3 }

[Raise]::Focus([IntPtr]$Hwnd)
Start-Sleep -Milliseconds 120
$fore = [Raise]::GetForegroundWindow()
$title = [Raise]::Title($fore)
Write-Output ("RAISED hwnd={0} foreground={1} title='{2}'" -f $Hwnd, $fore, $title)
if ($fore -ne [IntPtr]$Hwnd) { Write-Output "RAISE FAILED: target is not foreground"; exit 4 }
