$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if ($env:ECHOFLOW_WIN32_LIB_ONLY -ne '1') {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
}

if (-not ([System.Management.Automation.PSTypeName]'EchoFlowWin.Native').Type) {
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
}

function Initialize-Win32DpiAwareness {
  if ($env:ECHOFLOW_WIN32_LIB_ONLY -ne '1') {
    [void][EchoFlowWin.Native]::SetProcessDPIAware()
  }
}

Initialize-Win32DpiAwareness

$script:opened = $false
$script:monitors = @()
$script:selectedMonitor = 0
$script:heldButtons = New-Object System.Collections.Generic.List[uint32]
$script:heldKeys = New-Object System.Collections.Generic.List[byte]

function Invoke-SetCursorPos([int]$x, [int]$y) {
  return [EchoFlowWin.Native]::SetCursorPos($x, $y)
}

function Invoke-SendInput([uint32]$count, [EchoFlowWin.INPUT[]]$inputs, [int]$size) {
  return [EchoFlowWin.Native]::SendInput($count, $inputs, $size)
}

function Invoke-MouseEvent([uint32]$flags, [int]$dx, [int]$dy, [int]$data) {
  [EchoFlowWin.Native]::mouse_event($flags, $dx, $dy, $data, [UIntPtr]::Zero)
}

function Invoke-KeybdEvent([byte]$vk, [byte]$scan, [uint32]$flags) {
  [EchoFlowWin.Native]::keybd_event($vk, $scan, $flags, [UIntPtr]::Zero)
}

function Invoke-Sleep([int]$ms) {
  Start-Sleep -Milliseconds $ms
}

function Get-DesktopMonitors {
  $screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object @{ Expression = { if ($_.Primary) { 0 } else { 1 } } }, @{ Expression = { $_.Bounds.Left } }, @{ Expression = { $_.Bounds.Top } })
  $result = New-Object System.Collections.Generic.List[hashtable]
  for ($i = 0; $i -lt $screens.Count; $i++) {
    $s = $screens[$i]
    $b = $s.Bounds
    $result.Add(@{
      id = $i
      streamId = $i
      sourceId = [string]$s.DeviceName
      primary = [bool]$s.Primary
      position = @([int]$b.Left, [int]$b.Top)
      logicalWidth = [int]$b.Width
      logicalHeight = [int]$b.Height
      width = [int]$b.Width
      height = [int]$b.Height
    })
  }
  return $result.ToArray()
}

function Capture-MonitorBitmap($monitor) {
  $left = [int]$monitor['position'][0]
  $top = [int]$monitor['position'][1]
  $width = [int]$monitor['width']
  $height = [int]$monitor['height']
  $bmp = New-Object System.Drawing.Bitmap($width, $height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($left, $top, 0, 0, (New-Object System.Drawing.Size($width, $height)))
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
  return @{
    image = $b64
    width = $bmp.Width
    height = $bmp.Height
  }
}

function Release-HeldInputs {
  while ($script:heldButtons.Count -gt 0) {
    $idx = $script:heldButtons.Count - 1
    $upFlag = $script:heldButtons[$idx]
    $script:heldButtons.RemoveAt($idx)
    try { Invoke-MouseEvent $upFlag 0 0 0 } catch {}
  }
  while ($script:heldKeys.Count -gt 0) {
    $idx = $script:heldKeys.Count - 1
    $vk = $script:heldKeys[$idx]
    $script:heldKeys.RemoveAt($idx)
    try { Invoke-KeybdEvent $vk 0 2 } catch {}
  }
}

function Close-DesktopSession {
  Release-HeldInputs
  $script:opened = $false
  $script:monitors = @()
  $script:selectedMonitor = 0
}

function Resolve-MonitorIndex($index) {
  if ($null -eq $index -or $index -is [bool] -or -not ($index -is [int] -or $index -is [long])) {
    throw 'Unknown monitor; use IDs from list_monitors in this session'
  }
  $idx = [int]$index
  if ($idx -lt 0 -or $idx -ge $script:monitors.Count) {
    throw 'Unknown monitor; use IDs from list_monitors in this session'
  }
  return $idx
}

function Select-Monitor($index) {
  $idx = Resolve-MonitorIndex $index
  $script:selectedMonitor = $idx
  return $script:monitors[$idx]
}

function Get-MonitorsMetadata {
  $meta = New-Object System.Collections.Generic.List[hashtable]
  foreach ($m in $script:monitors) {
    $meta.Add(@{
      id = [int]$m['id']
      streamId = [int]$m['streamId']
      sourceId = [string]$m['sourceId']
      position = @([int]$m['position'][0], [int]$m['position'][1])
      logicalWidth = [int]$m['logicalWidth']
      logicalHeight = [int]$m['logicalHeight']
      width = if ($null -ne $m['width']) { [int]$m['width'] } else { $null }
      height = if ($null -ne $m['height']) { [int]$m['height'] } else { $null }
    })
  }
  return $meta.ToArray()
}

function Capture-Screen {
  if (-not $script:opened -or $script:monitors.Count -eq 0) {
    throw 'Call open first'
  }
  $monitor = $script:monitors[$script:selectedMonitor]
  $captured = Capture-MonitorBitmap $monitor
  if ($null -ne $captured['width'] -and $null -ne $captured['height']) {
    $monitor['width'] = [int]$captured['width']
    $monitor['height'] = [int]$captured['height']
  }
  return @{
    ok = $true
    image = [string]$captured['image']
    width = [int]$monitor['width']
    height = [int]$monitor['height']
    logicalWidth = [int]$monitor['logicalWidth']
    logicalHeight = [int]$monitor['logicalHeight']
    monitor = [int]$script:selectedMonitor
    monitors = @(Get-MonitorsMetadata)
    coordinateSpace = 'screenshot-pixels'
    backend = 'win32-user32'
    grantedDevices = 3
    inputGranted = $true
  }
}

function Assert-PointInMonitor($monitorIndex, [double]$x, [double]$y) {
  $idx = Resolve-MonitorIndex $monitorIndex
  $m = $script:monitors[$idx]
  if ($x -lt 0 -or $x -ge [double]$m['width'] -or $y -lt 0 -or $y -ge [double]$m['height']) {
    throw 'Coordinates outside the selected monitor screenshot'
  }
  return $m
}

function Move-Pointer([double]$x, [double]$y, $monitorIndex = $script:selectedMonitor) {
  $m = Assert-PointInMonitor $monitorIndex $x $y
  $localX = [int][Math]::Floor(($x * [double]$m['logicalWidth']) / [double]$m['width'])
  $localY = [int][Math]::Floor(($y * [double]$m['logicalHeight']) / [double]$m['height'])
  if ($localX -ge [int]$m['logicalWidth']) { $localX = [int]$m['logicalWidth'] - 1 }
  if ($localY -ge [int]$m['logicalHeight']) { $localY = [int]$m['logicalHeight'] - 1 }
  $globalX = [int]$m['position'][0] + $localX
  $globalY = [int]$m['position'][1] + $localY
  $moved = Invoke-SetCursorPos $globalX $globalY
  if (-not $moved) {
    throw 'SetCursorPos failed to move pointer'
  }
}

function Send-UnicodeChar([char]$ch) {
  $down = New-Object EchoFlowWin.INPUT
  $down.type = 1
  $up = New-Object EchoFlowWin.INPUT
  $up.type = 1
  if ($ch -eq "`n") {
    $down.u.ki.wVk = 0x0D
    $down.u.ki.wScan = 0
    $down.u.ki.dwFlags = 0
    $up.u.ki.wVk = 0x0D
    $up.u.ki.wScan = 0
    $up.u.ki.dwFlags = 2
  } else {
    $down.u.ki.wVk = 0
    $down.u.ki.wScan = [uint16]$ch
    $down.u.ki.dwFlags = 4
    $up.u.ki.wVk = 0
    $up.u.ki.wScan = [uint16]$ch
    $up.u.ki.dwFlags = 6
  }
  $inputs = [EchoFlowWin.INPUT[]]@($down, $up)
  $size = [System.Runtime.InteropServices.Marshal]::SizeOf([type][EchoFlowWin.INPUT])
  $inserted = Invoke-SendInput 2 $inputs $size
  if ($inserted -ne 2) {
    throw "SendInput rejected keyboard input (inserted $inserted of 2 events)"
  }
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
  $json = $payload | ConvertTo-Json -Compress -Depth 6
  if ($null -ne $image) {
    $json = $json.Substring(0, $json.Length - 1) + ',"image":"' + $image + '"}'
  }
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

function Invoke-Action($a) {
  $act = [string]$a.action
  if ($act -eq 'open') {
    Close-DesktopSession
    $monitors = @(Get-DesktopMonitors)
    if ($monitors.Count -eq 0) {
      throw 'No monitor was detected'
    }
    $script:monitors = $monitors
    $script:opened = $true
    $targetMonitor = if ($null -ne $a.monitor) { $a.monitor } else { 0 }
    [void](Select-Monitor $targetMonitor)
    return Capture-Screen
  }
  if ($act -eq 'close' -or $act -eq 'stop') {
    Close-DesktopSession
    return @{ ok = $true; closed = $true; stopped = ($act -eq 'stop') }
  }
  if (-not $script:opened -or $script:monitors.Count -eq 0) {
    throw 'Call open first'
  }
  if ($null -ne $a.monitor) {
    [void](Select-Monitor $a.monitor)
  }
  if ($act -in @('list_monitors', 'select_monitor')) {
    if ($act -eq 'select_monitor') {
      [void](Select-Monitor $a.monitor)
    }
    return Capture-Screen
  }
  if ($act -eq 'drag') {
    $origin = $script:selectedMonitor
    $target = if ($null -ne $a.toMonitor) { Resolve-MonitorIndex $a.toMonitor } else { $origin }
    [void](Assert-PointInMonitor $origin ([double]$a.x) ([double]$a.y))
    [void](Assert-PointInMonitor $target ([double]$a.toX) ([double]$a.toY))
    Move-Pointer ([double]$a.x) ([double]$a.y) $origin
    $downFlag = [uint32]0x0002
    $upFlag = [uint32]0x0004
    Invoke-MouseEvent $downFlag 0 0 0
    $script:heldButtons.Add($upFlag)
    try {
      Invoke-Sleep 30
      $origMon = $script:monitors[$origin]
      $nudge = if (([double]$a.x + 8) -lt [double]$origMon['width']) { 8 } else { -[Math]::Min(8, [double]$a.x) }
      Move-Pointer ([double]$a.x + $nudge) ([double]$a.y) $origin
      Invoke-Sleep 50
      Move-Pointer ([double]$a.toX) ([double]$a.toY) $target
      $script:selectedMonitor = $target
      Invoke-Sleep 50
    } finally {
      $idx = $script:heldButtons.LastIndexOf($upFlag)
      if ($idx -ge 0) {
        $script:heldButtons.RemoveAt($idx)
        Invoke-MouseEvent $upFlag 0 0 0
      }
    }
    Invoke-Sleep 150
    return Capture-Screen
  }
  if ($act -in @('click', 'double_click', 'right_click', 'move') -or ($act -eq 'scroll' -and $null -ne $a.x -and $null -ne $a.y)) {
    Move-Pointer ([double]$a.x) ([double]$a.y) $script:selectedMonitor
  }
  if ($act -in @('click', 'double_click', 'right_click')) {
    $downFlag = if ($act -eq 'right_click') { [uint32]0x0008 } else { [uint32]0x0002 }
    $upFlag = if ($act -eq 'right_click') { [uint32]0x0010 } else { [uint32]0x0004 }
    $count = if ($act -eq 'double_click') { 2 } else { 1 }
    for ($i = 0; $i -lt $count; $i++) {
      Invoke-MouseEvent $downFlag 0 0 0
      $script:heldButtons.Add($upFlag)
      try {
        Invoke-Sleep 50
      } finally {
        $idx = $script:heldButtons.LastIndexOf($upFlag)
        if ($idx -ge 0) {
          $script:heldButtons.RemoveAt($idx)
          Invoke-MouseEvent $upFlag 0 0 0
        }
      }
    }
  } elseif ($act -eq 'type') {
    foreach ($ch in ([string]$a.text).ToCharArray()) {
      Send-UnicodeChar $ch
    }
  } elseif ($act -eq 'key') {
    try {
      foreach ($k in $a.keys) {
        $vk = Resolve-VirtualKey ([string]$k)
        Invoke-KeybdEvent $vk 0 0
        $script:heldKeys.Add($vk)
      }
    } finally {
      while ($script:heldKeys.Count -gt 0) {
        $idx = $script:heldKeys.Count - 1
        $vk = $script:heldKeys[$idx]
        $script:heldKeys.RemoveAt($idx)
        Invoke-KeybdEvent $vk 0 2
      }
    }
  } elseif ($act -eq 'scroll') {
    $dx = if ($null -ne $a.dx) { [int][Math]::Round([double]$a.dx) } else { 0 }
    $dy = if ($null -ne $a.dy) { [int][Math]::Round([double]$a.dy) } else { 0 }
    if ($dy -ne 0) {
      Invoke-MouseEvent 0x0800 0 0 (-1 * $dy)
    }
    if ($dx -ne 0) {
      Invoke-MouseEvent 0x1000 0 0 $dx
    }
  } elseif ($act -eq 'wait') {
    $ms = if ($null -ne $a.ms) { [int]$a.ms } else { 250 }
    Invoke-Sleep $ms
  }
  Invoke-Sleep 150
  return Capture-Screen
}

if ($MyInvocation.InvocationName -ne '.' -and $env:ECHOFLOW_WIN32_LIB_ONLY -ne '1') {
  try {
    while ($null -ne ($line = [Console]::In.ReadLine())) {
      if ([string]::IsNullOrWhiteSpace($line)) { continue }
      try {
        $cmd = $line | ConvertFrom-Json
        $reply = Invoke-Action $cmd
        Write-Reply $reply
        if ([string]$cmd.action -eq 'stop') { break }
      } catch {
        Close-DesktopSession
        Write-Reply @{ ok = $false; error = $_.Exception.Message }
      }
    }
  } finally {
    Close-DesktopSession
  }
}
