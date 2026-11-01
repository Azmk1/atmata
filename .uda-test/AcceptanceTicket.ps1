# Shared one-use authorization check for low-level input senders.
# Senders refuse to inject unless a gate-issued ticket names their action and the
# approved target, still matches the live target/focus, and has not expired.

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class AcceptanceTicketNative {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity); return sb.ToString(); }
}
"@

$script:AcceptanceHarnessRoot = $PSScriptRoot

function Use-AcceptanceTicket {
  param(
    [string]$Ticket,
    [Parameter(Mandatory)][string]$Action,
    [string]$ReadyFile = "keytarget.ready.json",
    [int]$ClientX = 0,
    [int]$ClientY = 0,
    [switch]$RequirePoint
  )
  function Refuse([string]$message) {
    Write-Output "TICKET FAILED: $message"
    exit 11
  }
  if (-not $Ticket) { Refuse "direct sender invocation is disabled; use Invoke-GatedInput.ps1" }
  $ticketRoot = [IO.Path]::GetFullPath((Join-Path $script:AcceptanceHarnessRoot ".tickets")) + [IO.Path]::DirectorySeparatorChar
  $ticketPath = [IO.Path]::GetFullPath($Ticket)
  if (-not $ticketPath.StartsWith($ticketRoot, [StringComparison]::OrdinalIgnoreCase)) {
    Refuse "ticket is outside the harness ticket directory"
  }
  if (-not (Test-Path $ticketPath)) { Refuse "ticket is missing, stale, or already used" }
  try { $grant = Get-Content $ticketPath -Raw | ConvertFrom-Json } catch { Refuse "ticket is unreadable" }
  if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge [long]$grant.expiresAt) {
    Remove-Item $ticketPath -Force -ErrorAction SilentlyContinue
    Refuse "ticket has expired"
  }
  if ($grant.action -ne $Action) { Refuse "ticket is for action '$($grant.action)', not '$Action'" }
  if ($grant.scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') { Refuse "ticket scenario is invalid" }

  if ([IO.Path]::IsPathRooted($ReadyFile)) { $readyPath = $ReadyFile }
  else { $readyPath = Join-Path $script:AcceptanceHarnessRoot $ReadyFile }
  if (-not (Test-Path $readyPath)) { Refuse "ready file is missing" }
  $ready = Get-Content $readyPath -Raw | ConvertFrom-Json
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ready.pid)" -ErrorAction SilentlyContinue
  if (-not $proc -or $proc.CommandLine -notmatch 'KeyTarget\.ps1') { Refuse "target process is gone or is not KeyTarget" }
  if ([int64]$grant.target.hwnd -ne [int64]$ready.hwnd -or [int64]$grant.target.pid -ne [int64]$ready.pid) {
    Refuse "target identity differs from the authorized target"
  }
  $fore = [AcceptanceTicketNative]::GetForegroundWindow()
  if ($fore -ne [IntPtr][int64]$ready.hwnd) { Refuse "target is not foreground" }
  if ([AcceptanceTicketNative]::Title($fore) -ne "UDA Key Target (test)") { Refuse "foreground title is not the approved target" }
  if ([int64]$grant.target.hwnd -ne [int64]$fore) { Refuse "foreground window differs from the authorized target" }
  if ($RequirePoint) {
    if ($null -eq $grant.coordinate -or $grant.coordinate.mode -ne "window") { Refuse "ticket has no window coordinate" }
    if ([int]$grant.coordinate.x -ne $ClientX -or [int]$grant.coordinate.y -ne $ClientY) {
      Refuse "coordinate differs from the authorized point"
    }
  }

  # Consume before any input. A failure after this point cannot reuse the ticket.
  Remove-Item $ticketPath -Force
  return $grant
}