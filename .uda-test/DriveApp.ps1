param(
  [string]$Action = "start",
  [int]$Count = 1000
)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::NameProperty, "Universal Desktop Automation")
$win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not $win) { Write-Output "ERROR: app window not found"; exit 2 }

function Find-ByName($parent, [string]$name, $controlType) {
  $c1 = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty, $name)
  $c2 = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty, $controlType)
  $and = New-Object System.Windows.Automation.AndCondition($c1, $c2)
  return $parent.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $and)
}

$buttonType = [System.Windows.Automation.ControlType]::Button
$editType = [System.Windows.Automation.ControlType]::Edit

if ($Action -eq "setcount") {
  $field = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::NameProperty, "Repeat count")))
  if (-not $field) { Write-Output "ERROR: repeat count field not found"; exit 3 }
  $vp = $field.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  $vp.SetValue("$Count")
  Write-Output "repeat count set to $Count"
  exit 0
}

if ($Action -eq "start") {
  # Only press Start when the Auto Clicker page is showing; otherwise the press lands on the wrong page.
  $onPage = Find-ByName $win "Stop" $buttonType
  if (-not $onPage) {
    $nav = Find-ByName $win "Auto Clicker" $buttonType
    $nav.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Start-Sleep -Milliseconds 300
  }
  $btn = Find-ByName $win "Start" $buttonType
  if (-not $btn) { Write-Output "ERROR: Start button not found"; exit 4 }
  $ip = $btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  $ip.Invoke()
  Write-Output "invoked Start"
  exit 0
}

if ($Action -eq "stop") {
  $btn = Find-ByName $win "Stop" $buttonType
  if (-not $btn) { Write-Output "ERROR: Stop button not found"; exit 5 }
  $ip = $btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  $ip.Invoke()
  Write-Output "invoked Stop"
  exit 0
}

if ($Action -eq "navigate") {
  $nav = Find-ByName $win "Auto Clicker" $buttonType
  if (-not $nav) { Write-Output "ERROR: Auto Clicker nav button not found"; exit 6 }
  $nav.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  Write-Output "navigated to Auto Clicker"
  exit 0
}

if ($Action -eq "state") {
  $st = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::AutomationIdProperty, "clicker-state")))
  if ($st) { Write-Output ("state: " + $st.Current.Name) } else { Write-Output "state: (not found)" }
  exit 0
}
Write-Output "ERROR: unknown action"
exit 1
