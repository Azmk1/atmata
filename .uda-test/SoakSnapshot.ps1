# Reports main-process resources and the WebView2 process group separately.
# WebView2 working sets share browser infrastructure, so the group total is not a
# unique-memory figure. Kept separate to avoid double-counting it with the main process.
param([int]$IdleMs = 0)

if ($IdleMs -gt 0) { Start-Sleep -Milliseconds $IdleMs }

$main = Get-Process universal-desktop-automation -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $main) { Write-Output "ERROR: app not running"; exit 2 }
$main.Refresh()

$webviews = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" |
  Where-Object { $_.CommandLine -match 'universal-desktop-automation|dev\.uda\.desktop' })
$webProcesses = @($webviews | ForEach-Object {
  Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
})
$webWorking = ($webProcesses | Measure-Object WorkingSet64 -Sum).Sum
$webPrivate = ($webProcesses | Measure-Object PrivateMemorySize64 -Sum).Sum

[ordered]@{
  main = [ordered]@{
    pid = $main.Id
    threads = $main.Threads.Count
    handles = $main.HandleCount
    privateMB = [math]::Round($main.PrivateMemorySize64 / 1MB, 2)
    workingSetMB = [math]::Round($main.WorkingSet64 / 1MB, 2)
  }
  webview = [ordered]@{
    processes = $webProcesses.Count
    privateMB = [math]::Round($webPrivate / 1MB, 2)
    workingSetMB = [math]::Round($webWorking / 1MB, 2)
    note = "WebView2 working sets share browser infrastructure; do not add to main."
  }
} | ConvertTo-Json -Depth 4
