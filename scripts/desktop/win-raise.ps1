param([Parameter(Mandatory)][string]$Title)
# Test setup only: keep the fixture window above others (Windows foreground lock blocks a plain activate).
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class EchoFlowRaise { [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags); }
"@
$deadline = (Get-Date).AddSeconds(10)
do {
  $p = Get-Process | Where-Object { $_.MainWindowTitle -like "*$Title*" } | Select-Object -First 1
  if ($p) { if (-not [EchoFlowRaise]::SetWindowPos($p.MainWindowHandle, [IntPtr](-1), 0, 0, 0, 0, 0x43)) { throw 'SetWindowPos failed' }; 'ok'; exit 0 }
  Start-Sleep -Milliseconds 200
} while ((Get-Date) -lt $deadline)
throw "Window not found: $Title"
