param(
  [Parameter(Mandatory = $true)][string]$Action,
  [string]$Page = "",
  [string]$Name = "",
  [string]$Value = "",
  # Semicolon-separated "label=value" pairs for -Action set.
  [string]$Pairs = "",
  # AutomationId for -Action id.
  [string]$Id = "",
  # Regex filter for -Action dump / ids.
  [string]$Filter = "",
  # Window title to target; defaults to the app window.
  [string]$Window = "Universal Desktop Automation"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$AEC = [System.Windows.Automation.AutomationElement]
$root = $AEC::RootElement
$win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children,
  (New-Object System.Windows.Automation.PropertyCondition($AEC::NameProperty, $Window)))
if (-not $win) { Write-Output "ERROR: window '$Window' not found"; exit 2 }

# WebView2 raises transient COM timeouts on tree walks right after a foreground change,
# so every lookup retries before giving up.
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

function Set-Control([string]$n, [string]$v) {
  $el = Find-Input $n
  if (-not $el) { return "MISSING: $n" }
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$null)) {
    Invoke-WithRetry { $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($v) } "set '$n'"
    return "set '$n' = $v"
  }
  if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionPattern]::Pattern, [ref]$null)) {
    # A closed combo box: expand it, pick the item whose name matches, collapse.
    Invoke-WithRetry { $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand() } "expand '$n'"
    Start-Sleep -Milliseconds 250
    $item = Find-ByName $v ([System.Windows.Automation.ControlType]::ListItem)
    if (-not $item) { $item = Find-ByName $v $null }
    if (-not $item) { return "MISSING option: $v (for '$n')" }
    Invoke-WithRetry { $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select() } "select '$v'"
    Start-Sleep -Milliseconds 150
    Invoke-WithRetry { $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Collapse() } "collapse '$n'"
    return "selected '$v' in '$n'"
  }
  return "NO PATTERN: $n"
}

switch ($Action) {
  "nav" {
    $b = Find-ByName $Page ([System.Windows.Automation.ControlType]::Button)
    if (-not $b) { Write-Output "ERROR: nav '$Page' not found"; exit 3 }
    Invoke-WithRetry { $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } "nav $Page"
    Write-Output "navigated to $Page"
  }
  "click" {
    $b = Find-ByName $Name ([System.Windows.Automation.ControlType]::Button)
    if (-not $b) { Write-Output "ERROR: button '$Name' not found"; exit 4 }
    $enabled = $b.Current.IsEnabled
    Invoke-WithRetry { $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } "click $Name"
    Write-Output ("clicked $Name (enabled={0})" -f $enabled)
  }
  "set" {
    foreach ($pair in $Pairs.Split(";")) {
      if (-not $pair.Trim()) { continue }
      $parts = $pair.Split("=", 2)
      Write-Output (Set-Control $parts[0].Trim() $parts[1].Trim())
    }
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
    # Execution panel: the "State" caption and its value are siblings, so the value is
    # the nearest following text element that is not one of the captions.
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
  default { Write-Output "ERROR: unknown action '$Action'"; exit 9 }
}
