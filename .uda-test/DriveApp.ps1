# RETIRED in Phase 4A.5.
#
# This helper used UI Automation to set the repeat count and invoke the application's
# Start and Stop buttons. That starts the real automation engine outside the acceptance
# authorization gate, so the helper is terminal and sends nothing.
#
# Read-only UIA diagnostics and fixed page navigation live in App.ps1.
Write-Output "DriveApp.ps1 is RETIRED: UIA Start/Stop operations are not available"
exit 25
