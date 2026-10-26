param([string]$Match = "")

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class Diag {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint tid, ref GUITHREADINFO g);

  public delegate bool EnumProc(IntPtr h, IntPtr p);

  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }

  [StructLayout(LayoutKind.Sequential)]
  public struct GUITHREADINFO {
    public int cbSize; public int flags;
    public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret;
    public RECT rcCaret;
  }

  public static string Title(IntPtr h) {
    int n = GetWindowTextLength(h);
    if (n == 0) return "";
    StringBuilder sb = new StringBuilder(n + 1);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }

  public static List<IntPtr> Top() {
    List<IntPtr> list = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr p) { list.Add(h); return true; }, IntPtr.Zero);
    return list;
  }

  public static string Rect(IntPtr h) {
    RECT r;
    if (!GetWindowRect(h, out r)) return "(no rect)";
    return string.Format("{0},{1} {2}x{3}", r.L, r.T, r.R - r.L, r.B - r.T);
  }

  public static string ClientRect(IntPtr h) {
    RECT r;
    if (!GetClientRect(h, out r)) return "(no client rect)";
    return string.Format("{0}x{1}", r.R - r.L, r.B - r.T);
  }

  public static bool TopMost(IntPtr h) {
    return (GetWindowLong(h, -20) & 0x00000008) != 0;
  }

  public static string Focused(IntPtr h) {
    uint pid;
    uint tid = GetWindowThreadProcessId(h, out pid);
    GUITHREADINFO g = new GUITHREADINFO();
    g.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    if (!GetGUIThreadInfo(tid, ref g)) return "(no gui thread info)";
    return string.Format("active={0} focus={1} \"{2}\"", g.hwndActive, g.hwndFocus, Title(g.hwndFocus));
  }
}
"@

$fore = [Diag]::GetForegroundWindow()
Write-Output ("foreground: hwnd={0} title=""{1}"" {2}" -f $fore, [Diag]::Title($fore), [Diag]::Focused($fore))
Write-Output ""
Write-Output "top-level windows:"
foreach ($h in [Diag]::Top()) {
  $title = [Diag]::Title($h)
  if (-not $title) { continue }
  if ($Match -and $title -notmatch $Match) { continue }
  $pid2 = 0
  [Diag]::GetWindowThreadProcessId($h, [ref]$pid2) | Out-Null
  $proc = (Get-Process -Id $pid2 -ErrorAction SilentlyContinue).ProcessName
  Write-Output ("hwnd={0,-10} pid={1,-7} {2,-28} visible={3,-5} enabled={4,-5} iconic={5,-5} topmost={6,-5} rect={7} client={8} title=""{9}""" -f `
    $h, $pid2, $proc, [Diag]::IsWindowVisible($h), [Diag]::IsWindowEnabled($h), [Diag]::IsIconic($h), [Diag]::TopMost($h), [Diag]::Rect($h), [Diag]::ClientRect($h), $title)
}
