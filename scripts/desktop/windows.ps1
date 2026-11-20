param(
  [switch]$ReleaseOnly
)

$ErrorActionPreference = 'Stop'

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
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public int mouseData;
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

  [StructLayout(LayoutKind.Sequential)]
  public struct HARDWAREINPUT {
    public uint uMsg;
    public ushort wParamL;
    public ushort wParamH;
  }

  public static class Native {
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    // Built in C#: PowerShell assigns nested struct fields on a copy, which silently sends empty INPUTs.
    public static INPUT Mouse(uint flags, int data) { INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; return i; }
    public static INPUT Key(ushort vk, ushort scan, uint flags) { INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i; }
  }
}
"@

function New-MouseInput([uint32]$flags, [int]$mouseData = 0) {
  return [EchoFlowWin.Native]::Mouse($flags, $mouseData)
}

function New-KeyInput([uint16]$vk, [uint16]$scan, [uint32]$flags) {
  return [EchoFlowWin.Native]::Key($vk, $scan, $flags)
}

function Send-Inputs([EchoFlowWin.INPUT[]]$inputs, [bool]$ignoreFailure = $false) {
  $size = [System.Runtime.InteropServices.Marshal]::SizeOf([type][EchoFlowWin.INPUT])
  $sent = [EchoFlowWin.Native]::SendInput([uint32]$inputs.Length, $inputs, $size)
  if (-not $ignoreFailure -and $sent -ne $inputs.Length) {
    $err = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    throw "SendInput sent $sent of $($inputs.Length) events (Win32 error $err)"
  }
}

function Release-HeldInputs {
  $inputs = [EchoFlowWin.INPUT[]]@(
    (New-KeyInput 0x11 0 0x0002), # VK_CONTROL
    (New-KeyInput 0xA2 0 0x0002), # VK_LCONTROL
    (New-KeyInput 0xA3 0 0x0003), # VK_RCONTROL (extended)
    (New-KeyInput 0x10 0 0x0002), # VK_SHIFT
    (New-KeyInput 0xA0 0 0x0002), # VK_LSHIFT
    (New-KeyInput 0xA1 0 0x0002), # VK_RSHIFT
    (New-KeyInput 0x12 0 0x0002), # VK_MENU (Alt)
    (New-KeyInput 0xA4 0 0x0002), # VK_LMENU
    (New-KeyInput 0xA5 0 0x0003), # VK_RMENU (extended)
    (New-MouseInput 0x0004),      # MOUSEEVENTF_LEFTUP
    (New-MouseInput 0x0010)       # MOUSEEVENTF_RIGHTUP
  )
  Send-Inputs $inputs $true
}

if ($ReleaseOnly -or $env:ECHOFLOW_RELEASE_ONLY -eq '1') {
  Release-HeldInputs
  exit 0
}

[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$script:dpiAwareness = 'unaware'
try {
  if ([EchoFlowWin.Native]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))) {
    $script:dpiAwareness = 'per-monitor-v2'
  } elseif ([EchoFlowWin.Native]::SetProcessDPIAware()) {
    $script:dpiAwareness = 'system'
  }
} catch {
  if ([EchoFlowWin.Native]::SetProcessDPIAware()) {
    $script:dpiAwareness = 'system'
  }
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$script:opened = $false
$script:monitors = @()
$script:selected = 0

function Initialize-Monitors {
  $screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object `
    @{ Expression = { if ($_.Primary) { 0 } else { 1 } } }, `
    @{ Expression = { $_.Bounds.X } }, `
    @{ Expression = { $_.Bounds.Y } })
  if ($screens.Count -eq 0) {
    throw 'No monitor was found'
  }
  $list = @()
  for ($i = 0; $i -lt $screens.Count; $i++) {
    $s = $screens[$i]
    $list += @{
      id = $i
      deviceName = [string]$s.DeviceName
      primary = [bool]$s.Primary
      left = [int]$s.Bounds.Left
      top = [int]$s.Bounds.Top
      width = [int]$s.Bounds.Width
      height = [int]$s.Bounds.Height
    }
  }
  $script:monitors = $list
}

function Get-MonitorsMetadata {
  $meta = New-Object System.Collections.ArrayList
  foreach ($m in $script:monitors) {
    [void]$meta.Add(@{
      id = $m.id
      deviceName = $m.deviceName
      primary = $m.primary
      left = $m.left
      top = $m.top
      width = $m.width
      height = $m.height
    })
  }
  return ,$meta
}

function Select-Monitor($index) {
  if ($null -eq $index -or $index -is [bool] -or -not ($index -is [int] -or $index -is [long])) {
    throw 'Unknown monitor; use IDs from list_monitors in this session'
  }
  $idx = [int]$index
  if ($idx -lt 0 -or $idx -ge $script:monitors.Count) {
    throw 'Unknown monitor; use IDs from list_monitors in this session'
  }
  $script:selected = $idx
  return $script:monitors[$idx]
}

function Validate-Point($index, [double]$x, [double]$y) {
  $m = Select-Monitor $index
  if ($x -lt 0 -or $x -ge $m.width -or $y -lt 0 -or $y -ge $m.height) {
    throw 'Coordinates outside the selected monitor screenshot'
  }
  return $m
}

function Capture-Screen {
  if (-not $script:opened -or $script:monitors.Count -eq 0) {
    throw 'Call open first'
  }
  $m = $script:monitors[$script:selected]
  $bmp = New-Object System.Drawing.Bitmap($m.width, $m.height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($m.left, $m.top, 0, 0, (New-Object System.Drawing.Size($m.width, $m.height)))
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
    ok = $true
    image = $b64
    width = $m.width
    height = $m.height
    logicalWidth = $m.width
    logicalHeight = $m.height
    monitor = $script:selected
    monitors = (Get-MonitorsMetadata)
    coordinateSpace = 'screenshot-pixels'
    backend = 'win32-user32'
    dpiAwareness = $script:dpiAwareness
    grantedDevices = 3
    inputGranted = $true
  }
}

function Move-Pointer([double]$x, [double]$y, $index = $null) {
  $targetIndex = if ($null -eq $index) { $script:selected } else { $index }
  $m = Validate-Point $targetIndex $x $y
  $px = [Math]::Min($m.width - 1, [Math]::Max(0, [int][Math]::Round($x)))
  $py = [Math]::Min($m.height - 1, [Math]::Max(0, [int][Math]::Round($y)))
  $absX = $m.left + $px
  $absY = $m.top + $py
  if (-not [EchoFlowWin.Native]::SetCursorPos($absX, $absY)) {
    $err = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    throw "SetCursorPos($absX, $absY) failed (Win32 error $err)"
  }
}

function Send-UnicodeChar([char]$ch) {
  if ($ch -eq "`n") {
    $enterInputs = [EchoFlowWin.INPUT[]]@(
      (New-KeyInput 0x0D 0 0),
      (New-KeyInput 0x0D 0 2)
    )
    Send-Inputs $enterInputs
    return
  }
  $inputs = [EchoFlowWin.INPUT[]]@(
    (New-KeyInput 0 ([uint16]$ch) 4),
    (New-KeyInput 0 ([uint16]$ch) 6)
  )
  Send-Inputs $inputs
}

function Resolve-VirtualKey([string]$key) {
  $map = @{
    Enter = 0x0D; Tab = 0x09; Escape = 0x1B; Backspace = 0x08; Delete = 0x2E
    Left = 0x25; Up = 0x26; Right = 0x27; Down = 0x28; Home = 0x24; End = 0x23
    Control = 0x11; Shift = 0x10; Alt = 0x12
  }
  if ($map.ContainsKey($key)) { return [uint16]$map[$key] }
  if ($key.Length -eq 1) {
    $upper = $key.ToUpperInvariant()
    $code = [int][char]$upper
    if (($code -ge 48 -and $code -le 57) -or ($code -ge 65 -and $code -le 90)) {
      return [uint16]$code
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
  $json = $payload | ConvertTo-Json -Compress -Depth 5
  if ($null -ne $image) {
    $json = $json.Substring(0, $json.Length - 1) + ',"image":"' + $image + '"}'
  }
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

function Invoke-Action($a) {
  $act = [string]$a.action
  if ($act -eq 'open') {
    Initialize-Monitors
    $script:opened = $true
    $initialMonitor = if ($null -ne $a.monitor) { $a.monitor } else { 0 }
    [void](Select-Monitor $initialMonitor)
    return Capture-Screen
  }
  if ($act -eq 'close') {
    $script:opened = $false
    $script:monitors = @()
    $script:selected = 0
    return @{ ok = $true; closed = $true; dpiAwareness = $script:dpiAwareness }
  }
  if (-not $script:opened) {
    throw 'Call open first'
  }
  if ($act -eq 'select_monitor') {
    if ($null -eq $a.monitor) {
      throw 'select_monitor requires monitor'
    }
    [void](Select-Monitor $a.monitor)
    Start-Sleep -Milliseconds 150
    return Capture-Screen
  } elseif ($null -ne $a.monitor) {
    [void](Select-Monitor $a.monitor)
  }
  if ($act -eq 'list_monitors') {
    Start-Sleep -Milliseconds 150
    return Capture-Screen
  }
  $origin = $script:selected
  $dest = $origin
  if ($act -eq 'drag') {
    $dest = if ($null -ne $a.toMonitor) { $a.toMonitor } else { $origin }
    [void](Validate-Point $origin ([double]$a.x) ([double]$a.y))
    [void](Validate-Point $dest ([double]$a.toX) ([double]$a.toY))
    [void](Select-Monitor $origin)
  }
  if ($act -in @('click', 'double_click', 'right_click', 'move', 'drag') -or ($act -eq 'scroll' -and $null -ne $a.x -and $null -ne $a.y)) {
    Move-Pointer ([double]$a.x) ([double]$a.y)
  }
  if ($act -in @('click', 'double_click', 'right_click', 'drag')) {
    $downFlag = if ($act -eq 'right_click') { [uint32]0x0008 } else { [uint32]0x0002 }
    $upFlag = if ($act -eq 'right_click') { [uint32]0x0010 } else { [uint32]0x0004 }
    $count = if ($act -eq 'double_click') { 2 } else { 1 }
    for ($i = 0; $i -lt $count; $i++) {
      Send-Inputs @((New-MouseInput $downFlag))
      try {
        if ($act -eq 'drag') {
          Start-Sleep -Milliseconds 30
          $m = $script:monitors[$origin]
          $nudge = if (([double]$a.x + 8) -lt $m.width) { 8 } else { -[Math]::Min(8, [double]$a.x) }
          Move-Pointer ([double]$a.x + $nudge) ([double]$a.y) $origin
          Start-Sleep -Milliseconds 50
          Move-Pointer ([double]$a.toX) ([double]$a.toY) $dest
        }
        Start-Sleep -Milliseconds 50
      } finally {
        Send-Inputs @((New-MouseInput $upFlag))
      }
    }
  } elseif ($act -eq 'type') {
    foreach ($ch in ([string]$a.text).ToCharArray()) {
      Send-UnicodeChar $ch
    }
  } elseif ($act -eq 'key') {
    $vks = @()
    foreach ($k in $a.keys) {
      $vks += (Resolve-VirtualKey ([string]$k))
    }
    $pressed = New-Object System.Collections.Generic.List[uint16]
    try {
      foreach ($vk in $vks) {
        Send-Inputs @((New-KeyInput $vk 0 0))
        $pressed.Add($vk)
      }
    } finally {
      for ($i = $pressed.Count - 1; $i -ge 0; $i--) {
        Send-Inputs @((New-KeyInput $pressed[$i] 0 2))
      }
    }
  } elseif ($act -eq 'scroll') {
    $dx = if ($null -ne $a.dx) { [int][Math]::Round([double]$a.dx) } else { 0 }
    $dy = if ($null -ne $a.dy) { [int][Math]::Round([double]$a.dy) } else { 0 }
    if ($dy -ne 0) {
      Send-Inputs @((New-MouseInput 0x0800 (-1 * $dy)))
    }
    if ($dx -ne 0) {
      Send-Inputs @((New-MouseInput 0x1000 $dx))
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
    $script:monitors = @()
    $script:selected = 0
    Write-Reply @{ ok = $false; error = $_.Exception.Message; dpiAwareness = $script:dpiAwareness }
  }
}
