# Static retirement checks only. This suite never invokes a sender or any native file.
$root = Split-Path -Parent $PSScriptRoot
$script:passed = 0
$script:failed = 0

function Check([string]$name, [bool]$condition, [string]$detail = "") {
  if ($condition) {
    $script:passed += 1
    Write-Output "PASS $name"
  } else {
    $script:failed += 1
    Write-Output "FAIL $name $detail"
  }
}

$retired = @(
  "SendClick.ps1", "SendCombo.ps1", "SendShortcut.ps1", "HoldShortcut.ps1",
  "BarrierCancel.ps1", "EmergencyAfterHold.ps1", "Activate.ps1",
  "EmergencyBurst.ps1", "HeldKeyTest.ps1", "PositiveClick.ps1"
)
$nativePattern = "keybd_event|mouse_event|SendInput|SetCursorPos|SendKeys"
foreach ($name in $retired) {
  $path = Join-Path $root $name
  $source = Get-Content -LiteralPath $path -Raw
  Check "$name is terminal and retired" (
    $source -match "RETIRED" -and $source -match "exit 25"
  )
  Check "$name contains no native input primitive" (
    $source -notmatch $nativePattern
  )
}

$release = Get-Content -LiteralPath (Join-Path $root "ReleaseKeys.ps1") -Raw
Check "ReleaseKeys has no parameters" ($release -notmatch "(?m)^param\s*\(")
Check "ReleaseKeys has no pointer API" ($release -notmatch "mouse_event|SendInput|SetCursorPos")
Check "ReleaseKeys sends only fixed key-up events" (
  $release -match '\$KEYUP\s*=\s*0x0002' -and
  $release -match 'foreach \(\$vk in 0x11, 0x10, 0x12, 0x5B, 0x45, 0x48, 0x4B\)'
)

$execution = Get-Content -LiteralPath (Join-Path $root "AcceptanceExecution.ps1") -Raw
Check "execution has no native input primitive" ($execution -notmatch $nativePattern)
Check "execution cannot import the native adapter" ($execution -notmatch "NativeInputAdapter")
Check "execution has no finally block" ($execution -notmatch "(?i)\bfinally\s*\{")

Write-Output "SENDER RETIREMENT TESTS: $script:passed passed, $script:failed failed"
if ($script:failed -ne 0) { exit 1 }
