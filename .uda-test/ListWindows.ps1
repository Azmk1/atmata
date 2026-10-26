Add-Type -AssemblyName UIAutomationClient
$root = [System.Windows.Automation.AutomationElement]::RootElement
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
foreach ($w in $all) {
  $winPid = $w.Current.ProcessId
  $proc = (Get-Process -Id $winPid -ErrorAction SilentlyContinue).ProcessName
  if ($w.Current.Name) { Write-Output ("{0} | pid {1} | {2}" -f $w.Current.Name, $winPid, $proc) }
}
