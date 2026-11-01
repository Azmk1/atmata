# Read-only UI Automation diagnostics plus bounded page navigation.
#
# Phase 4A.4 removes the generic `click` and `set` actions: invoking a Start button or
# changing a hotkey through UIA could start real input outside the authorization gate.
# Only page navigation is allowed as a non-input UI action, and its labels are fixed.
param(
  [string]$Action = "",
  [string]$Page = "",
  [string]$Name = "",
  [string]$Id = "",
  [string]$Filter = "",
  [string]$Window = "Universal Desktop Automation"
)

$ErrorActionPreference = "Stop"
$allowedActions = @("nav", "get", "state", "id", "ids", "dump")
$allowedPages = @("Dashboard", "Auto Clicker", "Key Presser", "Macros", "Workflows", "Settings")
if ($Action -notin $allowedActions) {
  Write-Output "ERROR: action '$Action' is not a read-only diagnostic"
  exit 9
}
if ($Action -eq "nav" -and $Page -notin $allowedPages) {
  Write-Output "ERROR: navigation label '$Page' is not in the allowlist"
  exit 9
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$AEC = [System.Windows.Automation.AutomationElement]
$root = $AEC::RootElement
$win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children,
  (New-Object System.Windows.Automation.PropertyCondition($AEC::NameProperty, $Window)))
if (-not $win) { Write-Output "ERROR: window '$Window' not found"; exit 2 }

function Invoke-WithRetry([scriptblock]$op, [string]$what) {
  for ($attempt = 1; $attempt -le 4; $attempt++) {
    try { return & $op } catch {
      if ($attempt -eq 4) { throw "$what failed after $attempt attempts: $_" }
      Start-Sleep -Milliseconds 400
    }
  }
}

function Find-ByName([string]$n, $type) {
  Invoke-WithRetry {
    $conds = @(New-Object System.Windows.Automation.PropertyCondition($AEC::NameProperty, $n))
    if ($type) { $conds += New-Object System.Windows.Automation.PropertyCondition($AEC::ControlTypeProperty, $type) }
    $cond = if ($conds.Count -gt 1) { New-Object System.Windows.Automation.AndCondition($conds) } else { $conds[0] }
    return $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
  } "lookup '$n'"
}

# A field label and its input share the same text, so inputs are looked up by type first.
function Find-Input([string]$n) {
  foreach ($type in @([System.Windows.Automation.ControlType]::Edit,
      [System.Windows.Automation.ControlType]::Spinner,
      [System.Windows.Automation.ControlType]::ComboBox)) {
    $el = Find-ByName $n $type
    if ($el) { return $el }
  }
  return $null
}

switch ($Action) {
  "nav" {
    $b = Find-ByName $Page ([System.Windows.Automation.ControlType]::Button)
    if (-not $b) { Write-Output "ERROR: nav '$Page' not found"; exit 3 }
    if ($b.Current.Name -ne $Page) { Write-Output "ERROR: navigation identity changed"; exit 3 }
    Invoke-WithRetry { $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } "nav $Page"
    Write-Output "navigated to $Page"
  }
  "get" {
    $el = Find-Input $Name
    if (-not $el) { Write-Output "MISSING: $Name"; exit 5 }
    $val = ""
    if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$null)) {
      $val = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
    }
    Write-Output ("value('{0}') = '{1}'" -f $Name, $val)
  }
  "state" {
    foreach ($n in @("State", "Successful", "Failed")) {
      $node = Find-ByName $n ([System.Windows.Automation.ControlType]::Text)
      $text = "(not found)"
      if ($node) {
        $walk = [System.Windows.Automation.TreeWalker]::ControlViewWalker
        $next = $walk.GetNextSibling($node)
        $hops = 0
        while ($next -and $hops -lt 6) {
          $candidate = $next.Current.Name
          if ($candidate -and $candidate -notin @("State", "Successful", "Failed")) { $text = $candidate; break }
          $next = $walk.GetNextSibling($next)
          $hops++
        }
      }
      Write-Output ("{0} = {1}" -f $n, $text)
    }
  }
  "id" {
    $el = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
      (New-Object System.Windows.Automation.PropertyCondition($AEC::AutomationIdProperty, $Id)))
    if (-not $el) { Write-Output "id '$Id' = (not exposed)"; exit 6 }
    Write-Output ("id '{0}' = name '{1}' type {2}" -f $Id, $el.Current.Name, $el.Current.ControlType.ProgrammaticName)
  }
  "ids" {
    $all = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $found = 0
    foreach ($e in $all) {
      $aid = $e.Current.AutomationId
      if (-not $aid) { continue }
      if ($Filter -and $aid -notmatch $Filter) { continue }
      Write-Output ("id '{0}' name '{1}' type {2}" -f $aid, $e.Current.Name, $e.Current.ControlType.ProgrammaticName)
      $found++
    }
    Write-Output "--- $found elements with an AutomationId"
  }
  "dump" {
    $all = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $shown = 0
    foreach ($e in $all) {
      $n = $e.Current.Name
      $t = $e.Current.ControlType.ProgrammaticName -replace "^ControlType\.", ""
      $aid = $e.Current.AutomationId
      $line = "{0,-10} name='{1}' id='{2}'" -f $t, $n, $aid
      if ($Filter -and $line -notmatch $Filter) { continue }
      if (-not $n -and -not $aid) { continue }
      Write-Output $line
      $shown++
      if ($shown -ge 60) { Write-Output "... (truncated)"; break }
    }
    Write-Output "--- $($all.Count) descendants, $shown shown"
  }
}
