# Layer A: authorization only. This file may inspect windows and processes, but it
# never declares an OS input API and never activates, raises or moves a window.
#
# A result is a structurally validated object. Callers must check Outcome and the full
# envelope; no caller may infer success from empty output or an absent error.

. "$PSScriptRoot\AcceptanceTicket.ps1"
. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

if (-not ("AcceptanceWindowFacts" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class AcceptanceWindowFacts {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  public static string Title(IntPtr h) {
    StringBuilder sb = new StringBuilder(256);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }
  public static bool ClientSize(IntPtr h, out int width, out int height) {
    RECT r;
    width = 0; height = 0;
    if (!GetClientRect(h, out r)) return false;
    width = r.R - r.L; height = r.B - r.T;
    return width > 0 && height > 0;
  }
  public static bool ClientOrigin(IntPtr h, out int x, out int y) {
    POINT p; p.X = 0; p.Y = 0;
    if (!ClientToScreen(h, ref p)) { x = 0; y = 0; return false; }
    x = p.X; y = p.Y;
    return true;
  }
  public static IntPtr PointOwner(int x, int y) {
    POINT p; p.X = x; p.Y = y;
    IntPtr h = WindowFromPoint(p);
    if (h == IntPtr.Zero) return h;
    IntPtr root = GetAncestor(h, 2);
    return root == IntPtr.Zero ? h : root;
  }
}
"@
}

$script:AcceptanceCombos = @(
  "Ctrl+Alt+F1", "Ctrl+Alt+F2", "Ctrl+Alt+F3", "Ctrl+Alt+F4",
  "Ctrl+Shift+H", "Ctrl+Shift+K", "Ctrl+Alt+Shift+Pause",
  "E", "H", "K", "Q"
)

function Test-AcceptanceInteger {
  param($Value = $null)
  return ($Value -is [int] -or $Value -is [long])
}

function New-AcceptanceAuthorizationResult {
  param(
    [string]$Outcome = "refused",
    [string]$Code = "REFUSED",
    [string]$Reason = "",
    [string]$Scenario = "",
    [string]$Action = "",
    [string]$ReadyFile = "",
    [string]$TicketPath = "",
    [string]$Nonce = "",
    $Target = $null,
    $Coordinate = $null,
    $Payload = $null,
    [long]$IssuedAt = 0,
    [long]$ExpiresAt = 0,
    [bool]$Consumed = $false,
    [string]$AuthorizationId = ""
  )
  if (-not $AuthorizationId) { $AuthorizationId = [Guid]::NewGuid().ToString("N") }
  $value = [pscustomobject][ordered]@{
    Kind = "UDA.AcceptanceAuthorization"
    Version = 2
    Outcome = $Outcome
    Code = $Code
    Reason = $Reason
    AuthorizationId = $AuthorizationId
    Scenario = $Scenario
    Action = $Action
    ReadyFile = $ReadyFile
    TicketPath = $TicketPath
    Nonce = $Nonce
    Target = $Target
    Coordinate = $Coordinate
    Payload = $Payload
    IssuedAt = $IssuedAt
    ExpiresAt = $ExpiresAt
    Consumed = $Consumed
    DispatchAttempted = $false
  }
  $value.PSObject.TypeNames.Insert(0, "UDA.AcceptanceAuthorization")
  return $value
}

function New-AcceptanceRefusal {
  param([string]$Code = "REFUSED", [string]$Reason = "authorization refused")
  New-AcceptanceAuthorizationResult -Outcome "refused" -Code $Code -Reason $Reason
}

function Test-AcceptanceAuthorizationEnvelope {
  param($Authorization = $null)
  if ($null -eq $Authorization -or $Authorization -isnot [pscustomobject]) { return $false }
  if ($Authorization.PSObject.TypeNames -notcontains "UDA.AcceptanceAuthorization") { return $false }
  if ($Authorization.Kind -isnot [string] -or $Authorization.Kind -ne "UDA.AcceptanceAuthorization") { return $false }
  if ($Authorization.Version -isnot [int] -or $Authorization.Version -ne 2) { return $false }
  foreach ($field in @("Outcome", "Code", "Reason", "AuthorizationId", "Scenario", "Action", "ReadyFile", "TicketPath", "Nonce")) {
    if ($Authorization.$field -isnot [string]) { return $false }
  }
  if ($Authorization.Outcome -notin @("authorized", "refused")) { return $false }
  if ([string]::IsNullOrWhiteSpace($Authorization.Code)) { return $false }
  if ([string]::IsNullOrWhiteSpace($Authorization.Reason) -and $Authorization.Outcome -eq "refused") { return $false }
  if ($Authorization.Consumed -isnot [bool] -or $Authorization.DispatchAttempted -isnot [bool]) { return $false }
  if ($Authorization.IssuedAt -isnot [long] -or $Authorization.ExpiresAt -isnot [long]) { return $false }
  if ($null -ne $Authorization.Payload -and $Authorization.Payload -isnot [pscustomobject]) { return $false }
  if ($null -ne $Authorization.Target) {
    if ($Authorization.Target -isnot [pscustomobject]) { return $false }
    foreach ($field in @("hwnd", "pid", "creationTime")) {
      if (-not (Test-AcceptanceInteger $Authorization.Target.$field)) { return $false }
    }
    if ($Authorization.Target.title -isnot [string]) { return $false }
  }
  if ($null -ne $Authorization.Coordinate) {
    if ($Authorization.Coordinate -isnot [pscustomobject]) { return $false }
    if ($Authorization.Coordinate.mode -isnot [string]) { return $false }
    if (-not (Test-AcceptanceInteger $Authorization.Coordinate.x) -or
        -not (Test-AcceptanceInteger $Authorization.Coordinate.y)) { return $false }
  }
  return $true
}

function Test-AcceptanceAuthorizationRefused {
  param($Authorization = $null)
  (Test-AcceptanceAuthorizationEnvelope $Authorization) -and $Authorization.Outcome -eq "refused"
}

function Test-AcceptanceAuthorizedResult {
  param($Authorization = $null)
  if (-not (Test-AcceptanceAuthorizationEnvelope $Authorization)) { return $false }
  if ($Authorization.Outcome -ne "authorized" -or $Authorization.Code -ne "AUTHORIZED") { return $false }
  if ($Authorization.Consumed -isnot [bool] -or -not $Authorization.Consumed) { return $false }
  if ($Authorization.DispatchAttempted -isnot [bool] -or $Authorization.DispatchAttempted) { return $false }
  if ($Authorization.Scenario -isnot [string] -or
      $Authorization.Scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') { return $false }
  if ($Authorization.Action -isnot [string] -or $Authorization.Action -notin $script:AcceptanceActions) { return $false }
  if ($Authorization.AuthorizationId -isnot [string] -or $Authorization.AuthorizationId -notmatch '^[0-9a-f]{32}$') { return $false }
  if ($Authorization.ReadyFile -isnot [string] -or [string]::IsNullOrWhiteSpace($Authorization.ReadyFile)) { return $false }
  if ($Authorization.TicketPath -isnot [string] -or -not (Test-AcceptanceTicketPath $Authorization.TicketPath)) { return $false }
  if (Test-Path -LiteralPath $Authorization.TicketPath) { return $false }
  if ($Authorization.Nonce -isnot [string] -or $Authorization.Nonce -notmatch '^[0-9a-fA-F]{32}$') { return $false }
  if ($Authorization.IssuedAt -isnot [long] -or $Authorization.ExpiresAt -isnot [long]) { return $false }
  if ($Authorization.IssuedAt -le 0 -or $Authorization.ExpiresAt -le $Authorization.IssuedAt) { return $false }
  if ($Authorization.ExpiresAt - $Authorization.IssuedAt -gt 15000) { return $false }
  if ($Authorization.ExpiresAt -le (Get-AcceptanceNowMs)) { return $false }
  if ($null -eq $Authorization.Target) { return $false }
  foreach ($field in @("hwnd", "pid", "creationTime")) {
    if (-not (Test-AcceptanceInteger $Authorization.Target.$field) -or
        [int64]$Authorization.Target.$field -le 0) { return $false }
  }
  if ($Authorization.Target.title -isnot [string] -or [string]::IsNullOrWhiteSpace($Authorization.Target.title)) { return $false }
  try { Resolve-AcceptanceHarnessPath $Authorization.ReadyFile | Out-Null } catch { return $false }
  if ($null -eq $Authorization.Payload -or $Authorization.Payload -isnot [pscustomobject]) { return $false }
  if (Test-AcceptancePayload -Action $Authorization.Action -Payload $Authorization.Payload) { return $false }
  if ($Authorization.Action -eq "click") {
    if ($null -eq $Authorization.Coordinate -or $Authorization.Coordinate -isnot [pscustomobject]) { return $false }
    if ($Authorization.Coordinate.mode -isnot [string] -or $Authorization.Coordinate.mode -ne "window") { return $false }
    if (-not (Test-AcceptanceInteger $Authorization.Coordinate.x) -or
        -not (Test-AcceptanceInteger $Authorization.Coordinate.y)) { return $false }
  } elseif ($null -ne $Authorization.Coordinate) {
    return $false
  }
  return $true
}

function Test-AcceptanceTargetBinding {
  param($Authorization = $null, $Target = $null)
  if ($null -eq $Authorization -or $null -eq $Target) {
    return [pscustomobject]@{ Ok = $false; Reason = "authorized target is missing" }
  }
  foreach ($field in @("hwnd", "pid", "creationTime")) {
    $grantValue = 0L
    $liveValue = 0L
    if (-not [int64]::TryParse([string]$Authorization.Target.$field, [ref]$grantValue) -or
        -not [int64]::TryParse([string]$Target.$field, [ref]$liveValue)) {
      return [pscustomobject]@{ Ok = $false; Reason = "authorized target $field is malformed" }
    }
    if ($grantValue -ne $liveValue) {
      return [pscustomobject]@{ Ok = $false; Reason = "target $field changed after authorization" }
    }
  }
  if ($Target.title -isnot [string] -or $Authorization.Target.title -isnot [string] -or
      [string]::IsNullOrWhiteSpace($Target.title) -or
      $Authorization.Target.title -ne $Target.title) {
    return [pscustomobject]@{ Ok = $false; Reason = "target title changed after authorization" }
  }
  [pscustomobject]@{ Ok = $true; Reason = "" }
}

function Get-AcceptanceTargetInfo {
  param([string]$ReadyFile = "keytarget.ready.json")
  $readyPath = Resolve-AcceptanceHarnessPath $ReadyFile
  if (-not (Test-Path -LiteralPath $readyPath)) { throw "ready file is missing" }
  $ready = try { Get-Content -LiteralPath $readyPath -Raw | ConvertFrom-Json } catch { throw "ready file is unreadable" }
  $pidValue = 0L
  $hwndValue = 0L
  if (-not [int64]::TryParse([string]$ready.pid, [ref]$pidValue) -or $pidValue -le 0) { throw "ready file pid is invalid" }
  if (-not [int64]::TryParse([string]$ready.hwnd, [ref]$hwndValue) -or $hwndValue -le 0) { throw "ready file hwnd is invalid" }
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$pidValue" -ErrorAction SilentlyContinue
  if (-not $proc -or $proc.CommandLine -notmatch 'KeyTarget\.ps1') {
    throw "target process is gone or is not KeyTarget"
  }
  $hwnd = [IntPtr]$hwndValue
  if (-not [AcceptanceWindowFacts]::IsWindow($hwnd)) { throw "target window does not exist" }
  $ownerPid = [uint32]0
  [AcceptanceWindowFacts]::GetWindowThreadProcessId($hwnd, [ref]$ownerPid) | Out-Null
  if ([int64]$ownerPid -ne $pidValue) { throw "target hwnd owner changed" }
  $title = [AcceptanceWindowFacts]::Title($hwnd)
  if ($title -ne "UDA Key Target (test)") { throw "target title is not the approved test title" }
  [pscustomobject]@{
    hwnd = $hwndValue
    pid = $pidValue
    title = $title
    creationTime = ([DateTimeOffset]$proc.CreationDate).ToUnixTimeMilliseconds()
  }
}

function Get-AcceptanceWindowSafety {
  param(
    $Target = $null,
    $Coordinate = $null,
    [switch]$RequirePoint
  )
  if ($null -eq $Target) { return [pscustomobject]@{ Ok = $false; Reason = "target is missing" } }
  $hwnd = [IntPtr][int64]$Target.hwnd
  $fore = [AcceptanceWindowFacts]::GetForegroundWindow()
  if ($fore -ne $hwnd) {
    return [pscustomobject]@{ Ok = $false; Reason = "target is not foreground" }
  }
  if ([AcceptanceWindowFacts]::Title($fore) -ne "UDA Key Target (test)" -or
      [AcceptanceWindowFacts]::Title($hwnd) -ne [string]$Target.title) {
    return [pscustomobject]@{ Ok = $false; Reason = "foreground title is not the approved target" }
  }
  if ($RequirePoint) {
    if ($null -eq $Coordinate -or [string]$Coordinate.mode -ne "window") {
      return [pscustomobject]@{ Ok = $false; Reason = "window coordinate is missing" }
    }
    $width = 0; $height = 0; $originX = 0; $originY = 0
    if (-not [AcceptanceWindowFacts]::ClientSize($hwnd, [ref]$width, [ref]$height) -or
        -not [AcceptanceWindowFacts]::ClientOrigin($hwnd, [ref]$originX, [ref]$originY)) {
      return [pscustomobject]@{ Ok = $false; Reason = "target client area could not be read" }
    }
    $x = [int]$Coordinate.x
    $y = [int]$Coordinate.y
    if ($x -lt 0 -or $x -ge $width -or $y -lt 0 -or $y -ge $height) {
      return [pscustomobject]@{ Ok = $false; Reason = "client point is outside the target client area" }
    }
    $screenX = $originX + $x
    $screenY = $originY + $y
    if ([AcceptanceWindowFacts]::PointOwner($screenX, $screenY) -ne $hwnd) {
      return [pscustomobject]@{ Ok = $false; Reason = "another window owns the authorized client point" }
    }
  }
  [pscustomobject]@{ Ok = $true; Reason = "" }
}

function Get-AcceptanceExecutionSafety {
  param($Authorization = $null)
  if (-not (Test-AcceptanceAuthorizedResult $Authorization)) {
    return [pscustomobject]@{ Ok = $false; Reason = "authorization envelope is not valid" }
  }
  try {
    $target = Get-AcceptanceTargetInfo $Authorization.ReadyFile
    $binding = Test-AcceptanceTargetBinding $Authorization $target
    if (-not $binding.Ok) { return $binding }
    $live = Get-AcceptanceWindowSafety -Target $target -Coordinate $Authorization.Coordinate `
      -RequirePoint:($Authorization.Action -eq "click")
    if (-not $live.Ok) { return $live }
    return [pscustomobject]@{ Ok = $true; Reason = ""; Target = $target }
  } catch {
    return [pscustomobject]@{ Ok = $false; Reason = $_.Exception.Message }
  }
}

function Test-AcceptancePayload {
  param($Action = "", $Payload = $null)
  if ($Action -isnot [string]) { return "action is invalid" }
  if ($null -eq $Payload -or $Payload -isnot [pscustomobject]) { return "authorization payload is missing or malformed" }
  if ($Action -eq "click") {
    if ($Payload.button -isnot [string] -or $Payload.button -notin @("left", "right", "middle")) { return "mouse button is invalid" }
  }
  if ($Action -in @("combo", "hold")) {
    if ($Payload.combo -isnot [string]) { return "combo is invalid" }
    $combo = $Payload.combo
    if ([string]::IsNullOrWhiteSpace($combo) -or $combo.Length -gt 80 -or
        $combo -notmatch '^[A-Za-z0-9+ ]+$' -or
        $combo -notin $script:AcceptanceCombos) { return "combo is not an approved acceptance shortcut" }
  }
  if ($Action -eq "hold") {
    if (-not (Test-AcceptanceInteger $Payload.holdMs)) { return "hold duration is invalid" }
    if (-not (Test-AcceptanceInteger $Payload.repeats)) { return "repeat count is invalid" }
    $holdMs = [int64]$Payload.holdMs
    $repeats = [int64]$Payload.repeats
    if ($holdMs -lt 0 -or $holdMs -gt 60000) { return "hold duration is invalid" }
    if ($repeats -lt 1 -or $repeats -gt 100) { return "repeat count is invalid" }
  }
  if ($Action -eq "barrierCancel") {
    if ($Payload.mode -isnot [string] -or $Payload.mode -notin @("stop", "emergency")) { return "cancel mode is invalid" }
  }
  if ($Action -eq "emergency") {
    if ($Payload.logFile -isnot [string]) { return "emergency log path is invalid" }
    try { Resolve-AcceptanceHarnessPath $Payload.logFile | Out-Null } catch { return "emergency log path is invalid" }
    if (-not (Test-AcceptanceInteger $Payload.timeoutMs)) { return "emergency timeout is invalid" }
    $timeoutMs = [int64]$Payload.timeoutMs
    if ($timeoutMs -lt 100 -or $timeoutMs -gt 60000) { return "emergency timeout is invalid" }
  }
  return ""
}

function Invoke-AcceptanceAuthorization {
  param(
    [string]$Scenario = "",
    [string]$Action = "",
    [string]$ReadyFile = "keytarget.ready.json",
    [int]$ClientX = 100,
    [int]$ClientY = 100,
    $Payload = $null
  )
  $ticketPath = ""
  if ([string]::IsNullOrWhiteSpace($Scenario) -or
      $Scenario -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') {
    return New-AcceptanceRefusal "INVALID_SCENARIO" "scenario is missing or invalid"
  }
  if ([string]::IsNullOrWhiteSpace($Action) -or $Action -notin $script:AcceptanceActions) {
    return New-AcceptanceRefusal "INVALID_ACTION" "action is missing or not allowlisted"
  }
  try {
    $payloadError = Test-AcceptancePayload -Action $Action -Payload $Payload
    if ($payloadError) { return New-AcceptanceRefusal "INVALID_PAYLOAD" $payloadError }
    if (Test-AcceptanceCancelled) { return New-AcceptanceRefusal "CANCELLED" "real-input authorization is cancelled" }
    $readyPath = Resolve-AcceptanceHarnessPath $ReadyFile
    $target = Get-AcceptanceTargetInfo $readyPath
    $coordinate = if ($Action -eq "click") {
      [pscustomobject]@{ mode = "window"; x = $ClientX; y = $ClientY }
    } else { $null }
    $live = Get-AcceptanceWindowSafety -Target $target -Coordinate $coordinate -RequirePoint:($Action -eq "click")
    if (-not $live.Ok) { return New-AcceptanceRefusal "UNSAFE_TARGET" $live.Reason }
    $minted = New-AcceptanceTicketGrant -Scenario $Scenario -Action $Action -Target $target -Coordinate $coordinate
    $ticketPath = [string]$minted.Path
    $grant = Read-AcceptanceTicketFile $ticketPath
    $check = Test-AcceptanceTicketGrant -Grant $grant -Action $Action -Scenario $Scenario -Target $target `
      -Coordinate $coordinate -RequirePoint:($Action -eq "click") -Cancelled:(Test-AcceptanceCancelled)
    if (-not $check.Ok) {
      Consume-AcceptanceTicketFile $ticketPath | Out-Null
      return New-AcceptanceRefusal "TICKET_REFUSED" $check.Reason
    }
    if (-not (Consume-AcceptanceTicketFile $ticketPath)) {
      return New-AcceptanceRefusal "TICKET_NOT_CONSUMED" "ticket is missing, stale, or already used"
    }
    return New-AcceptanceAuthorizationResult -Outcome "authorized" -Code "AUTHORIZED" `
      -Reason "authorized" -Scenario $Scenario -Action $Action -ReadyFile $readyPath `
      -TicketPath $ticketPath -Nonce ([string]$grant.nonce) -Target $target -Coordinate $coordinate `
      -Payload $Payload -IssuedAt ([long]$grant.issuedAt) -ExpiresAt ([long]$grant.expiresAt) -Consumed $true
  } catch {
    if ($ticketPath -and (Test-Path -LiteralPath $ticketPath)) {
      Consume-AcceptanceTicketFile $ticketPath | Out-Null
    }
    return New-AcceptanceRefusal "AUTHORIZATION_EXCEPTION" $_.Exception.Message
  }
}
