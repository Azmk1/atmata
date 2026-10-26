Write-Output ("PS " + $PSVersionTable.PSVersion)
Add-Type -AssemblyName System.Windows.Forms
Write-Output ("Screens: " + [System.Windows.Forms.Screen]::AllScreens.Count)
Write-Output ("Interactive: " + [Environment]::UserInteractive)
