# One bounded positive authorization scenario: a single left click at client (100,100)
# on the approved KeyTarget, verified from the target's own event log.
#
# It never launches or raises anything. The target and debug app must already be running
# and the approved target must already own the foreground. If it does not, this script
# records a safe refusal and exits 20 without creating a ticket or sending input.
[CmdletBinding()]
param(
  [string]$ReadyFile = "keytarget.ready.json",
  [int]$ClientX = 100,
  [int]$ClientY = 100,
  [string]$EvidenceFile = "evidence/phase4a3-positive-click.json"
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$evidencePath = if ([IO.Path]::IsPathRooted($EvidenceFile)) { $EvidenceFile } else { Join-Path $root $EvidenceFile }
New-Item -ItemType Directory -Path (Split-Path -Parent $evidencePath) -Force | Out-Null

function Write-Evidence($value) {
  $value | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $evidencePath -Encoding UTF8
}

function Invoke-Diagnostic {
  $output = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "ForegroundStatus.ps1") `
    -ReadyFile $ReadyFile -ClientX $ClientX -ClientY $ClientY -Json 2>&1 | Out-String
  $code = $LASTEXITCODE
  try { $status = $output.Trim() | ConvertFrom-Json } catch { $status = $null }
  return @{ code = $code; status = $status; raw = $output.Trim() }
}

$diagnostic = Invoke-Diagnostic
$startedAt = [DateTime]::UtcNow.ToString("o")
if ($diagnostic.code -ne 0 -or -not $diagnostic.status -or -not $diagnostic.status.canPreflight) {
  Write-Evidence ([ordered]@{
    scenario = "positive-window-click"
    startedAt = $startedAt
    outcome = "blocked"
    sentInput = $false
    stage = "read-only foreground diagnostic"
    foreground = $diagnostic.status.foreground
    approvedTarget = $diagnostic.status.approvedTarget
    whyPreflightWouldRefuse = $diagnostic.status.whyPreflightWouldRefuse
    detail = if ($diagnostic.status) { $null } else { $diagnostic.raw }
    recovery = "Bring the approved UDA Key Target to the foreground yourself, then rerun. This script never raises it."
  })
  Write-Output "POSITIVE CLICK BLOCKED: $($diagnostic.status.whyPreflightWouldRefuse)"
  exit 20
}

$readyPath = if ([IO.Path]::IsPathRooted($ReadyFile)) { $ReadyFile } else { Join-Path $root $ReadyFile }
$ready = Get-Content -LiteralPath $readyPath -Raw | ConvertFrom-Json
$logPath = [string]$ready.logPath
if (-not (Test-Path -LiteralPath $logPath)) {
  Write-Output "POSITIVE CLICK FAILED: target log is missing"
  exit 2
}

$app = Get-Process universal-desktop-automation -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $app) {
  Write-Evidence ([ordered]@{
    scenario = "positive-window-click"
    startedAt = $startedAt
    outcome = "blocked"
    sentInput = $false
    stage = "debug application identity"
    reason = "the debug application is not running"
  })
  Write-Output "POSITIVE CLICK BLOCKED: the debug application is not running"
  exit 20
}

$appInfoRaw = & node (Join-Path $root "cdp.mjs") eval "(async () => JSON.stringify(await window.__TAURI_INTERNALS__.invoke('app_info')))()" 2>&1 | Out-String
$appInfo = try { $appInfoRaw.Trim() | ConvertFrom-Json } catch { $null }
$synthetic = $appInfo -and $appInfo.debug -eq $true -and ([string]$appInfo.dataRoot).StartsWith((Join-Path $root ""), [StringComparison]::OrdinalIgnoreCase)
if (-not $synthetic) {
  Write-Evidence ([ordered]@{
    scenario = "positive-window-click"
    startedAt = $startedAt
    outcome = "blocked"
    sentInput = $false
    stage = "debug application identity"
    reason = "the app is not a debug build on a synthetic .uda-test profile"
    appInfo = $appInfo
    detail = $appInfoRaw.Trim()
  })
  Write-Output "POSITIVE CLICK BLOCKED: debug app / synthetic profile precondition failed"
  exit 20
}

$lockExpr = "(async () => JSON.stringify(await window.__TAURI_INTERNALS__.invoke('input_safety_lock',{hwnd:$([int64]$ready.hwnd)})))()"
$lockRaw = & node (Join-Path $root "cdp.mjs") eval $lockExpr 2>&1 | Out-String
$lock = try { $lockRaw.Trim() | ConvertFrom-Json } catch { $null }
if (-not $lock -or $lock.locked -ne $true) {
  Write-Evidence ([ordered]@{
    scenario = "positive-window-click"
    startedAt = $startedAt
    outcome = "blocked"
    sentInput = $false
    stage = "target lock"
    reason = "the debug app refused the target lock"
    lock = $lock
    detail = $lockRaw.Trim()
  })
  Write-Output "POSITIVE CLICK BLOCKED: the debug app refused the target lock"
  exit 20
}

$before = @(Get-Content -LiteralPath $logPath -ErrorAction SilentlyContinue)
$beforeCount = $before.Count
$gateOutput = ""
$gateCode = 1
$errorMessage = $null
try {
  $gateOutput = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "Invoke-GatedInput.ps1") `
    -Scenario "positive-window-click" -Action click -ReadyFile $ReadyFile `
    -ClientX $ClientX -ClientY $ClientY -Button left 2>&1 | Out-String
  $gateCode = $LASTEXITCODE
} catch {
  $errorMessage = $_.Exception.Message
}

Start-Sleep -Milliseconds 250
$after = @(Get-Content -LiteralPath $logPath -ErrorAction SilentlyContinue)
$newLines = if ($after.Count -gt $beforeCount) { @($after[$beforeCount..($after.Count - 1)]) } else { @() }
$mouse = @($newLines | Where-Object { $_ -match "`tMOUSE`tLeft`t$ClientX`t$ClientY$" })
$otherMouse = @($newLines | Where-Object { $_ -match "`tMOUSE`t" -and $_ -notmatch "`tMOUSE`tLeft`t$ClientX`t$ClientY$" })
$keyEvents = @($newLines | Where-Object { $_ -match "`t(DOWN|UP)`t" })

$leaseRaw = & node (Join-Path $root "cdp.mjs") eval "(async () => JSON.stringify(await window.__TAURI_INTERNALS__.invoke('input_lease_status')))()" 2>&1 | Out-String
$lease = try { $leaseRaw.Trim() | ConvertFrom-Json } catch { $null }
$unlockRaw = & node (Join-Path $root "cdp.mjs") eval "(async () => JSON.stringify(await window.__TAURI_INTERNALS__.invoke('input_safety_unlock')))()" 2>&1 | Out-String
$unlock = try { $unlockRaw.Trim() | ConvertFrom-Json } catch { $null }

$passed = (
  $gateCode -eq 0 -and
  $mouse.Count -eq 1 -and
  $otherMouse.Count -eq 0 -and
  $keyEvents.Count -eq 0 -and
  $null -ne $lease -and $null -eq $lease.owner -and
  $null -ne $unlock -and $unlock.locked -eq $false
)
$evidence = [ordered]@{
  scenario = "positive-window-click"
  startedAt = $startedAt
  endedAt = [DateTime]::UtcNow.ToString("o")
  outcome = if ($passed) { "passed" } else { "failed" }
  sentInput = ($mouse.Count -gt 0)
  authorization = [ordered]@{ exitCode = $gateCode; output = $gateOutput.Trim() }
  target = [ordered]@{ hwnd = [int64]$ready.hwnd; pid = [int64]$ready.pid; title = $diagnostic.status.approvedTarget.title }
  app = [ordered]@{ pid = $app.Id; debug = $appInfo.debug; dataRoot = $appInfo.dataRoot }
  targetLog = [ordered]@{
    path = $logPath
    beforeLines = $beforeCount
    afterLines = $after.Count
    appended = $newLines
    mouseEvents = $mouse.Count
    otherMouseEvents = $otherMouse.Count
    keyEvents = $keyEvents.Count
  }
  leaseAfter = $lease
  lock = $lock
  unlock = $unlock
  error = $errorMessage
}
Write-Evidence $evidence

if (-not $passed) {
  Write-Output "POSITIVE CLICK FAILED: expected exactly one MOUSE Left $ClientX $ClientY and a clean lease"
  exit 1
}
Write-Output "POSITIVE CLICK PASSED: exactly one target-side MOUSE Left $ClientX $ClientY; no key input; lease and lock clean"
