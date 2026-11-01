# Phase 4A.4: window activation and its input fallbacks are retired.
# Future live acceptance requires the approved target to be foreground before authorization;
# the harness never raises, focuses or clicks a window. Use ForegroundStatus.ps1 read-only.
Write-Output "ACTIVATION RETIRED: Activate.ps1 has no input path; the target must already be foreground"
exit 25
