param([Parameter(Mandatory)][string]$Title, [switch]$Once)
# Test setup only: keep the fixture window above others (Windows foreground lock blocks a plain activate).
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class EchoFlowRaise { [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int index); }
"@
function Set-Topmost([IntPtr]$h) {
  if (-not [EchoFlowRaise]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x43)) { throw 'SetWindowPos failed' }
  Start-Sleep -Milliseconds 100
  return ([EchoFlowRaise]::GetWindowLong($h, -20) -band 8) -ne 0 # GWL_EXSTYLE, WS_EX_TOPMOST
}
$deadline = (Get-Date).AddSeconds(10)
do {
  $p = Get-Process | Where-Object { $_.MainWindowTitle -like "*$Title*" } | Select-Object -First 1
  if ($p) {
    $h = $p.MainWindowHandle
    # SetWindowPos can return true and still leave the window behind. Minimizing and restoring it first works.
    if (-not (Set-Topmost $h)) {
      [void][EchoFlowRaise]::ShowWindow($h, 6); Start-Sleep -Milliseconds 400 # SW_MINIMIZE
      [void][EchoFlowRaise]::ShowWindow($h, 9); Start-Sleep -Milliseconds 400 # SW_RESTORE keeps a maximized window maximized
      if (-not (Set-Topmost $h)) { throw 'Window is still behind other windows' }
    }
    # -Once: raise to the top, then drop topmost so apps opened later (e.g. LibreOffice) can cover it.
    if ($Once) { [void][EchoFlowRaise]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 0x43) }
    'ok'; exit 0 }
  Start-Sleep -Milliseconds 200
} while ((Get-Date) -lt $deadline)
throw "Window not found: $Title"
