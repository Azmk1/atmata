# A deliberately foreign, non-activating test window used only to cover an approved
# target's click point. It is shown WITHOUT activation (WS_EX_NOACTIVATE), so the target
# can keep the foreground while a foreign window owns the point. No input is sent here.
param(
  [string]$ReadyPath = "foreign.ready.json",
  [int]$X = 430,
  [int]$Y = 370,
  [int]$Width = 260,
  [int]$Height = 160
)

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System.Windows.Forms;
public class NoActivateForm : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get {
      CreateParams cp = base.CreateParams;
      cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
      return cp;
    }
  }
}
"@

$ReadyPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot $ReadyPath))
$form = New-Object NoActivateForm
$form.Text = "UDA Foreign Overlay (test)"
$form.StartPosition = "Manual"
$form.Location = New-Object System.Drawing.Point($X, $Y)
$form.Size = New-Object System.Drawing.Size($Width, $Height)
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(40, 40, 48)

$label = New-Object System.Windows.Forms.Label
$label.Dock = "Fill"
$label.TextAlign = "MiddleCenter"
$label.ForeColor = [System.Drawing.Color]::White
$label.Text = "Foreign test window covering the click point"
$label.Enabled = $false
$form.Controls.Add($label)

$form.add_Shown({
  Start-Sleep -Milliseconds 250
  $info = [ordered]@{
    pid  = $PID
    hwnd = [int64]$form.Handle
    x    = $X
    y    = $Y
    w    = $Width
    h    = $Height
  }
  ($info | ConvertTo-Json -Compress) | Set-Content -Path $ReadyPath -Encoding ASCII
})

$form.add_FormClosed({ Remove-Item $ReadyPath -Force -ErrorAction SilentlyContinue })

[System.Windows.Forms.Application]::Run($form)
