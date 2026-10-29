param(
  [string]$LogPath = "keys.log",
  [string]$ReadyPath = "keytarget.ready.json",
  [int]$X = 380,
  [int]$Y = 350
)

. "$PSScriptRoot\Dpi.ps1"
Enable-DpiAwareness

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32Target {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
"@

# Resolve to absolute paths so the driver always knows where the files are.
$LogPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot $LogPath))
$ReadyPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot $ReadyPath))

if (Test-Path $LogPath) { Remove-Item $LogPath -Force }
New-Item -ItemType File -Path $LogPath -Force | Out-Null

$form = New-Object System.Windows.Forms.Form
$form.Text = "UDA Key Target (test)"
$form.StartPosition = "Manual"
$form.Location = New-Object System.Drawing.Point($X, $Y)
$form.Size = New-Object System.Drawing.Size(420, 260)
$form.TopMost = $true
$form.KeyPreview = $true

$label = New-Object System.Windows.Forms.Label
$label.Dock = "Fill"
$label.TextAlign = "MiddleCenter"
$label.Font = New-Object System.Drawing.Font("Segoe UI", 14)
$label.Text = "Key test target. Waiting for events."
$form.Controls.Add($label)

# Disabled labels let mouse clicks reach the form, which is where they are logged.
$label.Enabled = $false

# Mouse clicks are logged too, so a workflow's click and key events can be compared
# in one ordered log instead of two targets that cannot both hold focus.
$form.add_MouseDown({
  param($sender, $e)
  $ts = [DateTime]::UtcNow.ToString("HH:mm:ss.fff")
  Add-Content -Path $LogPath -Value ("{0}`tMOUSE`t{1}`t{2}`t{3}" -f $ts, $e.Button, $e.X, $e.Y)
})

# Focus changes are logged too, so release latency after a focus loss can be measured
# from the receiving target's own timestamps.
$form.add_Activated({
  $ts = [DateTime]::UtcNow.ToString("HH:mm:ss.fff")
  Add-Content -Path $LogPath -Value ("{0}`tFOCUS`tactivated" -f $ts)
})
$form.add_Deactivated({
  $ts = [DateTime]::UtcNow.ToString("HH:mm:ss.fff")
  Add-Content -Path $LogPath -Value ("{0}`tFOCUS`tdeactivated" -f $ts)
})

# Log every key-down and key-up with a UTC timestamp and the modifier state.
$form.add_KeyDown({
  param($sender, $e)
  $ts = [DateTime]::UtcNow.ToString("HH:mm:ss.fff")
  Add-Content -Path $LogPath -Value ("{0}`tDOWN`t{1}`t{2}" -f $ts, $e.KeyCode, $e.Modifiers)
  $label.Text = "DOWN {0}  {1}" -f $e.KeyCode, $e.Modifiers
})
$form.add_KeyUp({
  param($sender, $e)
  $ts = [DateTime]::UtcNow.ToString("HH:mm:ss.fff")
  Add-Content -Path $LogPath -Value ("{0}`tUP`t{1}`t{2}" -f $ts, $e.KeyCode, $e.Modifiers)
  $label.Text = "UP {0}  {1}" -f $e.KeyCode, $e.Modifiers
})

# Publish pid, HWND, rect and the resolved log path so the driver can verify
# that the window it activates is this process's window.
$form.add_Shown({
  Start-Sleep -Milliseconds 400
  $h = $form.Handle
  $r = New-Object Win32Target+RECT
  [Win32Target]::GetWindowRect($h, [ref]$r) | Out-Null
  $info = [ordered]@{
    pid      = $PID
    hwnd     = [int64]$h
    rect     = @{ l = $r.L; t = $r.T; w = ($r.R - $r.L); h = ($r.B - $r.T) }
    logPath  = $LogPath
    started  = [DateTime]::UtcNow.ToString("o")
  }
  ($info | ConvertTo-Json -Compress) | Set-Content -Path $ReadyPath -Encoding ASCII
})

$form.add_FormClosed({ Remove-Item $ReadyPath -Force -ErrorAction SilentlyContinue })

[System.Windows.Forms.Application]::Run($form)
