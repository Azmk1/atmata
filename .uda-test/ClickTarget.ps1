param(
  [string]$LogPath = "$PSScriptRoot\clicks.log",
  [int]$X = 100,
  [int]$Y = 100
)
. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (Test-Path $LogPath) { Remove-Item $LogPath }
New-Item -ItemType File -Path $LogPath | Out-Null

$form = New-Object System.Windows.Forms.Form
$form.Text = "UDA Click Target (test)"
$form.StartPosition = "Manual"
$form.Location = New-Object System.Drawing.Point($X, $Y)
$form.Size = New-Object System.Drawing.Size(420, 260)
$form.TopMost = $true

$label = New-Object System.Windows.Forms.Label
$label.Dock = "Fill"
$label.TextAlign = "MiddleCenter"
$label.Font = New-Object System.Drawing.Font("Segoe UI", 14)
$label.Text = "Test target. Clicks are logged. Count: 0"
$form.Controls.Add($label)

$script:count = 0
$handler = {
  param($sender, $e)
  $script:count++
  $ts = [DateTime]::UtcNow.ToString("o")
  $line = "{0}`t{1}`t{2}`t{3}" -f $ts, $e.Button, $e.X, $e.Y
  Add-Content -Path $LogPath -Value $line
  $label.Text = "Test target. Count: $($script:count)"
}
$label.add_MouseDown($handler)
$form.add_MouseDown($handler)
$label.Enabled = $false

[System.Windows.Forms.Application]::Run($form)
