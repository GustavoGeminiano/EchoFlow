$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

namespace EchoFlowWin {
  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public InputUnion u;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  public static class Native {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  }
}
"@

[void][EchoFlowWin.Native]::SetProcessDPIAware()

$script:opened = $false
$script:lastWidth = 0
$script:lastHeight = 0
$script:lastLeft = 0
$script:lastTop = 0

function Capture-Screen {
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bounds.Size)
    $ms = New-Object System.IO.MemoryStream
    try {
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $b64 = [Convert]::ToBase64String($ms.ToArray())
    } finally {
      $ms.Dispose()
    }
  } finally {
    $g.Dispose()
    $bmp.Dispose()
  }
  $script:lastWidth = $bounds.Width
  $script:lastHeight = $bounds.Height
  $script:lastLeft = $bounds.Left
  $script:lastTop = $bounds.Top
  return @{
    ok = $true
    image = $b64
    width = $bounds.Width
    height = $bounds.Height
    logicalWidth = $bounds.Width
    logicalHeight = $bounds.Height
    coordinateSpace = 'screenshot-pixels'
    backend = 'win32-user32'
    grantedDevices = 3
    inputGranted = $true
  }
}

function Move-Pointer([double]$x, [double]$y) {
  if ($x -lt 0 -or $x -ge $script:lastWidth -or $y -lt 0 -or $y -ge $script:lastHeight) {
    throw 'Coordinates outside the selected screenshot'
  }
  [void][EchoFlowWin.Native]::SetCursorPos($script:lastLeft + [int][Math]::Round($x), $script:lastTop + [int][Math]::Round($y))
}

function Send-UnicodeChar([char]$ch) {
  if ($ch -eq "`n") {
    [EchoFlowWin.Native]::keybd_event(0x0D, 0, 0, [UIntPtr]::Zero)
    [EchoFlowWin.Native]::keybd_event(0x0D, 0, 2, [UIntPtr]::Zero)
    return
  }
  $down = New-Object EchoFlowWin.INPUT
  $down.type = 1
  $down.u.ki.wVk = 0
  $down.u.ki.wScan = [uint16]$ch
  $down.u.ki.dwFlags = 4
  $up = New-Object EchoFlowWin.INPUT
  $up.type = 1
  $up.u.ki.wVk = 0
  $up.u.ki.wScan = [uint16]$ch
  $up.u.ki.dwFlags = 6
  $inputs = [EchoFlowWin.INPUT[]]@($down, $up)
  [void][EchoFlowWin.Native]::SendInput(2, $inputs, [System.Runtime.InteropServices.Marshal]::SizeOf([type][EchoFlowWin.INPUT]))
}

function Resolve-VirtualKey([string]$key) {
  $map = @{
    Enter = 0x0D; Tab = 0x09; Escape = 0x1B; Backspace = 0x08; Delete = 0x2E
    Left = 0x25; Up = 0x26; Right = 0x27; Down = 0x28; Home = 0x24; End = 0x23
    Control = 0x11; Shift = 0x10; Alt = 0x12
  }
  if ($map.ContainsKey($key)) { return [byte]$map[$key] }
  if ($key.Length -eq 1) {
    $upper = $key.ToUpperInvariant()
    $code = [int][char]$upper
    if (($code -ge 48 -and $code -le 57) -or ($code -ge 65 -and $code -le 90)) {
      return [byte]$code
    }
  }
  throw "Unsupported key: $key"
}

function Write-Reply([hashtable]$payload) {
  $image = $null
  if ($payload.ContainsKey('image')) {
    $image = [string]$payload['image']
    $payload.Remove('image')
  }
  $json = $payload | ConvertTo-Json -Compress
  if ($null -ne $image) {
    $json = $json.Substring(0, $json.Length - 1) + ',"image":"' + $image + '"}'
  }
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

function Invoke-Action($a) {
  $act = [string]$a.action
  if ($act -in @('list_monitors', 'select_monitor') -or $null -ne $a.monitor -or $null -ne $a.toMonitor) {
    throw 'Monitor selection is supported only by the Ubuntu portal worker'
  }
  if ($act -eq 'open') {
    $script:opened = $true
    return Capture-Screen
  }
  if ($act -eq 'close') {
    $script:opened = $false
    return @{ ok = $true; closed = $true }
  }
  if (-not $script:opened) {
    throw 'Call open first'
  }
  if ($act -in @('click', 'double_click', 'right_click', 'move', 'drag') -or ($act -eq 'scroll' -and $null -ne $a.x -and $null -ne $a.y)) {
    Move-Pointer ([double]$a.x) ([double]$a.y)
  }
  if ($act -in @('click', 'double_click', 'right_click', 'drag')) {
    $downFlag = if ($act -eq 'right_click') { 0x0008 } else { 0x0002 }
    $upFlag = if ($act -eq 'right_click') { 0x0010 } else { 0x0004 }
    $count = if ($act -eq 'double_click') { 2 } else { 1 }
    for ($i = 0; $i -lt $count; $i++) {
      [EchoFlowWin.Native]::mouse_event($downFlag, 0, 0, 0, [UIntPtr]::Zero)
      try {
        if ($act -eq 'drag') {
          Start-Sleep -Milliseconds 30
          Move-Pointer ([double]$a.toX) ([double]$a.toY)
        }
        Start-Sleep -Milliseconds 50
      } finally {
        [EchoFlowWin.Native]::mouse_event($upFlag, 0, 0, 0, [UIntPtr]::Zero)
      }
    }
  } elseif ($act -eq 'type') {
    foreach ($ch in ([string]$a.text).ToCharArray()) {
      Send-UnicodeChar $ch
    }
  } elseif ($act -eq 'key') {
    $pressed = New-Object System.Collections.Generic.List[byte]
    try {
      foreach ($k in $a.keys) {
        $vk = Resolve-VirtualKey ([string]$k)
        [EchoFlowWin.Native]::keybd_event($vk, 0, 0, [UIntPtr]::Zero)
        $pressed.Add($vk)
      }
    } finally {
      for ($i = $pressed.Count - 1; $i -ge 0; $i--) {
        [EchoFlowWin.Native]::keybd_event($pressed[$i], 0, 2, [UIntPtr]::Zero)
      }
    }
  } elseif ($act -eq 'scroll') {
    $dx = if ($null -ne $a.dx) { [int][Math]::Round([double]$a.dx) } else { 0 }
    $dy = if ($null -ne $a.dy) { [int][Math]::Round([double]$a.dy) } else { 0 }
    if ($dy -ne 0) {
      [EchoFlowWin.Native]::mouse_event(0x0800, 0, 0, (-1 * $dy), [UIntPtr]::Zero)
    }
    if ($dx -ne 0) {
      [EchoFlowWin.Native]::mouse_event(0x1000, 0, 0, $dx, [UIntPtr]::Zero)
    }
  } elseif ($act -eq 'wait') {
    $ms = if ($null -ne $a.ms) { [int]$a.ms } else { 250 }
    Start-Sleep -Milliseconds $ms
  }
  Start-Sleep -Milliseconds 150
  return Capture-Screen
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  try {
    $cmd = $line | ConvertFrom-Json
    $reply = Invoke-Action $cmd
    Write-Reply $reply
  } catch {
    $script:opened = $false
    Write-Reply @{ ok = $false; error = $_.Exception.Message }
  }
}
