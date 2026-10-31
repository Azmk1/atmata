# Focuses the second approved KeyTarget as soon as a held key appears in the first
# target's log, so target-lock cancellation can be measured from the receiving window's
# own event timestamps. It sends no input; only RaiseTarget's window-management calls run.
[CmdletBinding()]
param(
  [string]$TargetReady = "keytarget.ready.json",
  [string]$ForeignReady = "foreign-keytarget.ready.json",
  [string]$TriggerLog = "lock-keys.log",
  [string]$Key = "Q",
  [int]$TimeoutMs = 20000
)

$targetPath = Join-Path $PSScriptRoot $TargetReady
$foreignPath = Join-Path $PSScriptRoot $ForeignReady
$triggerPath = Join-Path $PSScriptRoot $TriggerLog
foreach ($path in @($targetPath, $foreignPath)) {
  if (-not (Test-Path $path)) { Write-Output "FOCUS AFTER HOLD FAILED: ready file missing ($path)"; exit 1 }
  $ready = Get-Content $path -Raw | ConvertFrom-Json
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ready.pid)" -ErrorAction SilentlyContinue
  if (-not $proc -or $proc.CommandLine -notmatch 'KeyTarget\.ps1') {
    Write-Output "FOCUS AFTER HOLD FAILED: pid $($ready.pid) is not a KeyTarget"; exit 2
  }
}
if (-not (Test-Path $triggerPath)) { Write-Output "FOCUS AFTER HOLD FAILED: trigger log missing"; exit 3 }

$pattern = "DOWN\s+$([regex]::Escape($Key))\s+"
$deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
$trigger = $null
while ([DateTime]::UtcNow -lt $deadline) {
  $line = Get-Content $triggerPath -ErrorAction SilentlyContinue |
    Where-Object { $_ -match $pattern } | Select-Object -Last 1
  if ($line) { $trigger = $line; break }
  Start-Sleep -Milliseconds 2
}
if (-not $trigger) { Write-Output "FOCUS AFTER HOLD FAILED: no $Key hold observed"; exit 4 }
Write-Output "TRIGGER SEEN: $trigger"

$raiseAt = [DateTime]::UtcNow
$selfPowerShell = Join-Path $PSHOME "powershell.exe"
if (-not (Test-Path $selfPowerShell)) { $selfPowerShell = (Get-Process -Id $PID).Path }
$raise = Start-Process -FilePath $selfPowerShell -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "$PSScriptRoot\RaiseTarget.ps1", "-ReadyFile", $ForeignReady) -PassThru -Wait -NoNewWindow
if ($raise.ExitCode -ne 0) { Write-Output "FOCUS AFTER HOLD FAILED: raise exited $($raise.ExitCode)"; exit 5 }
Write-Output ("FOREIGN FOCUSED at {0:HH:mm:ss.fff}" -f $raiseAt)
