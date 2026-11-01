# Phase 4A.4: direct low-level sender entrypoint retired.
# Native dispatch lives only in the production adapter and is reached only through
# Invoke-GatedInput.ps1 -> Invoke-AcceptanceExecution with a complete authorization.
Write-Output "SENDER RETIRED: SendClick.ps1 has no input path; use Invoke-GatedInput.ps1"
exit 25
