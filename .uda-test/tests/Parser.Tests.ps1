# Input-free syntax check for every PowerShell file in the acceptance harness.
$root = Split-Path -Parent $PSScriptRoot
$files = Get-ChildItem -LiteralPath $root -Recurse -Filter "*.ps1" -File |
  Where-Object { $_.FullName -notmatch "[\\/]evidence[\\/]" }
$bad = 0
foreach ($file in $files) {
  $tokens = $null
  $errors = $null
  [System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$tokens, [ref]$errors) | Out-Null
  if ($errors.Count) {
    $bad += 1
    Write-Output "FAIL $($file.FullName)"
    $errors | ForEach-Object { Write-Output $_.Message }
  }
}
Write-Output "PARSER TESTS: $($files.Count - $bad) passed, $bad failed"
if ($bad -ne 0) { exit 1 }
