# Starts exactly one release build with the test-only devtools port and waits until
# cdp.mjs can see its page. Refuses to start if the app is already running, so a test
# launch can never create the duplicate-instance situation the app now blocks.
param(
  [string]$Exe = "",
  [int]$TimeoutSeconds = 25,
  # Debug build only: point the app at a disposable synthetic profile.
  [string]$DataRoot = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
if (-not $Exe) {
  $Exe = Join-Path $root "src-tauri\target\release\universal-desktop-automation.exe"
}
if (-not (Test-Path $Exe)) {
  Write-Output "ERROR: executable not found: $Exe"
  exit 2
}
if (Get-Process universal-desktop-automation -ErrorAction SilentlyContinue) {
  Write-Output "ERROR: Universal Desktop Automation is already running; close it first"
  exit 3
}
if ($DataRoot) {
  if (-not [System.IO.Path]::IsPathRooted($DataRoot)) {
    Write-Output "ERROR: -DataRoot must be an absolute path"
    exit 5
  }
  $env:UDA_TEST_DATA_DIR = $DataRoot
}

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9222"
$process = Start-Process -FilePath $Exe -PassThru
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$page = $null
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 250
  try {
    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:9222/json" -TimeoutSec 1
    $page = $targets | Where-Object {
      $_.type -eq "page" -and $_.title -like "*Universal Desktop Automation*"
    } | Select-Object -First 1
    if ($page) { break }
  } catch {
    # WebView2 has not opened the debugger endpoint yet.
  }
}
if (-not $page) {
  Write-Output "ERROR: the app did not expose its devtools page within $TimeoutSeconds s"
  exit 4
}

[ordered]@{
  pid = $process.Id
  exe = $Exe
  title = $page.title
  debuggerUrl = $page.webSocketDebuggerUrl
  ready = $true
} | ConvertTo-Json -Compress
