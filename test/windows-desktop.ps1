$ErrorActionPreference = 'Stop'
$env:ECHOFLOW_WIN32_LIB_ONLY = '1'
. (Join-Path $PSScriptRoot '..\scripts\desktop\windows.ps1')

function Assert-True([bool]$cond, [string]$msg) {
  if (-not $cond) { throw "Assertion failed: $msg" }
}

function Assert-Equal($actual, $expected, [string]$msg) {
  if ($actual -ne $expected) {
    throw "Assertion failed ($msg): expected '$expected', got '$actual'"
  }
}

function Assert-Throws([scriptblock]$block, [string]$pattern, [string]$msg) {
  $threw = $false
  try {
    & $block | Out-Null
  } catch {
    $threw = $true
    if ($pattern -and ($_.Exception.Message -notmatch $pattern)) {
      throw "Assertion failed ($msg): expected error matching '$pattern', got '$($_.Exception.Message)'"
    }
  }
  if (-not $threw) {
    throw "Assertion failed ($msg): expected exception matching '$pattern'"
  }
}

$script:mockMonitors = @()
$script:cursorCalls = New-Object System.Collections.Generic.List[object]
$script:mouseCalls = New-Object System.Collections.Generic.List[object]
$script:keyCalls = New-Object System.Collections.Generic.List[object]
$script:sendInputCalls = New-Object System.Collections.Generic.List[object]
$script:cursorReturnQueue = New-Object System.Collections.Generic.Queue[bool]
$script:sendInputReturn = $null

function Reset-Mocks {
  Close-DesktopSession
  $script:cursorCalls.Clear()
  $script:mouseCalls.Clear()
  $script:keyCalls.Clear()
  $script:sendInputCalls.Clear()
  $script:cursorReturnQueue.Clear()
  $script:sendInputReturn = $null
}

function Get-DesktopMonitors {
  $list = New-Object System.Collections.Generic.List[hashtable]
  foreach ($m in $script:mockMonitors) {
    $list.Add(@{
      id = $m.id
      streamId = $m.streamId
      sourceId = $m.sourceId
      primary = $m.primary
      position = @($m.position[0], $m.position[1])
      logicalWidth = $m.logicalWidth
      logicalHeight = $m.logicalHeight
      width = $m.width
      height = $m.height
    })
  }
  return $list.ToArray()
}

function Capture-MonitorBitmap($monitor) {
  return @{
    image = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes("png-mon-$($monitor['id'])"))
    width = [int]$monitor['width']
    height = [int]$monitor['height']
  }
}

function Invoke-SetCursorPos([int]$x, [int]$y) {
  $script:cursorCalls.Add(@($x, $y))
  if ($script:cursorReturnQueue.Count -gt 0) {
    return $script:cursorReturnQueue.Dequeue()
  }
  return $true
}

function Invoke-SendInput([uint32]$count, [EchoFlowWin.INPUT[]]$inputs, [int]$size) {
  $script:sendInputCalls.Add(@{ count = $count; size = $size; scans = @($inputs | ForEach-Object { $_.u.ki.wScan }) })
  if ($null -ne $script:sendInputReturn) {
    return [uint32]$script:sendInputReturn
  }
  return $count
}

function Invoke-MouseEvent([uint32]$flags, [int]$dx, [int]$dy, [int]$data) {
  $script:mouseCalls.Add(@($flags, $dx, $dy, $data))
}

function Invoke-KeybdEvent([byte]$vk, [byte]$scan, [uint32]$flags) {
  $script:keyCalls.Add(@($vk, $scan, $flags))
}

function Invoke-Sleep([int]$ms) { }

# 1. Single monitor JSON serialization preserves array for monitors
Reset-Mocks
$script:mockMonitors = @(
  @{ id = 0; streamId = 0; sourceId = '\\.\DISPLAY1'; primary = $true; position = @(0, 0); logicalWidth = 1440; logicalHeight = 900; width = 1440; height = 900 }
)
$openSingle = Invoke-Action ([pscustomobject]@{ action = 'open' })
Assert-Equal $openSingle.backend 'win32-user32' 'single backend'
Assert-Equal $openSingle.monitors.Count 1 'single monitor count'
$singleJson = ($openSingle | ConvertTo-Json -Compress -Depth 6)
Assert-True ($singleJson -match '"monitors":\[') 'single monitors serialized as JSON array'
Assert-True ($singleJson -match '"position":\[0,0\]') 'position serialized as JSON array'

# 2. Multi-monitor open, select_monitor, list_monitors, and DPI coordinate mapping
Reset-Mocks
$script:mockMonitors = @(
  @{ id = 0; streamId = 0; sourceId = '\\.\DISPLAY1'; primary = $true; position = @(0, 0); logicalWidth = 1920; logicalHeight = 1080; width = 2400; height = 1350 },
  @{ id = 1; streamId = 1; sourceId = '\\.\DISPLAY2'; primary = $false; position = @(1920, 120); logicalWidth = 1360; logicalHeight = 768; width = 1360; height = 768 }
)
$openDual = Invoke-Action ([pscustomobject]@{ action = 'open' })
Assert-Equal $openDual.monitor 0 'initial selected monitor'
Assert-Equal $openDual.width 2400 'monitor 0 screenshot width'
Assert-Equal $openDual.logicalWidth 1920 'monitor 0 logical width'
Assert-Equal $openDual.monitors.Count 2 'dual monitor count'

$sel1 = Invoke-Action ([pscustomobject]@{ action = 'select_monitor'; monitor = 1 })
Assert-Equal $sel1.monitor 1 'selected monitor 1'
Assert-Equal $sel1.width 1360 'monitor 1 width'

$listed = Invoke-Action ([pscustomobject]@{ action = 'list_monitors' })
Assert-Equal $listed.monitor 1 'list_monitors preserves selection'

# Click on monitor 0 using screenshot pixels (1200, 675) -> logical (960, 540) -> global (960, 540)
$click0 = Invoke-Action ([pscustomobject]@{ action = 'click'; monitor = 0; x = 1200; y = 675 })
Assert-Equal $click0.monitor 0 'click updated active monitor to 0'
Assert-Equal $script:cursorCalls[-1][0] 960 'monitor 0 DPI scaled global X'
Assert-Equal $script:cursorCalls[-1][1] 540 'monitor 0 DPI scaled global Y'

# Click on monitor 1 using local pixels (100, 50) -> global (2020, 170)
$click1 = Invoke-Action ([pscustomobject]@{ action = 'click'; monitor = 1; x = 100; y = 50 })
Assert-Equal $click1.monitor 1 'click updated active monitor to 1'
Assert-Equal $script:cursorCalls[-1][0] 2020 'monitor 1 offset global X'
Assert-Equal $script:cursorCalls[-1][1] 170 'monitor 1 offset global Y'

# Out-of-bounds and invalid monitor IDs fail BEFORE calling SetCursorPos or mouse_event
$beforeCursor = $script:cursorCalls.Count
$beforeMouse = $script:mouseCalls.Count
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'click'; monitor = 1; x = 1360; y = 10 }) } 'Coordinates outside' 'out-of-bounds rejected'
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'select_monitor'; monitor = 2 }) } 'Unknown monitor' 'invalid monitor rejected'
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'drag'; monitor = 0; x = 10; y = 10; toMonitor = 1; toX = 2000; toY = 10 }) } 'Coordinates outside' 'invalid drag target rejected'
Assert-Equal $script:cursorCalls.Count $beforeCursor 'no cursor call on invalid bounds'
Assert-Equal $script:mouseCalls.Count $beforeMouse 'no mouse press on invalid bounds'

# 3. Cross-monitor drag validates destination, moves across monitors, releases button
$script:cursorCalls.Clear()
$script:mouseCalls.Clear()
$dragRes = Invoke-Action ([pscustomobject]@{ action = 'drag'; monitor = 0; x = 100; y = 100; toMonitor = 1; toX = 200; toY = 150 })
Assert-Equal $dragRes.monitor 1 'drag selects destination monitor'
Assert-Equal $script:mouseCalls[0][0] 0x0002 'mouse down first'
Assert-Equal $script:mouseCalls[1][0] 0x0004 'mouse up last'
Assert-Equal $script:cursorCalls[-1][0] 2120 'drag destination global X'
Assert-Equal $script:cursorCalls[-1][1] 270 'drag destination global Y'
Assert-Equal $script:heldButtons.Count 0 'no buttons left held after drag'

# 4. SetCursorPos failure throws and releases held mouse button mid-drag
$script:mouseCalls.Clear()
$script:cursorReturnQueue.Enqueue($true)   # origin move succeeds
$script:cursorReturnQueue.Enqueue($true)   # nudge move succeeds
$script:cursorReturnQueue.Enqueue($false)  # destination move fails!
Assert-Throws {
  Invoke-Action ([pscustomobject]@{ action = 'drag'; monitor = 0; x = 50; y = 50; toMonitor = 1; toX = 100; toY = 100 })
} 'SetCursorPos failed' 'SetCursorPos failure throws'
Assert-Equal $script:mouseCalls.Count 2 'mouse down and mouse up both fired'
Assert-Equal $script:mouseCalls[1][0] 0x0004 'mouse up released on mid-drag SetCursorPos failure'
Assert-Equal $script:heldButtons.Count 0 'heldButtons cleared after mid-drag failure'

# 5. SendInput failure throws and closes session cleanly
$script:sendInputReturn = 0
Assert-Throws {
  Invoke-Action ([pscustomobject]@{ action = 'type'; text = 'A' })
} 'SendInput rejected' 'SendInput failure throws'
$script:sendInputReturn = $null

# 6. Held inputs released on stop / Close-DesktopSession
Reset-Mocks
[void](Invoke-Action ([pscustomobject]@{ action = 'open' }))
$script:heldButtons.Add([uint32]0x0004)
$script:heldKeys.Add([byte]0x11)
$script:heldKeys.Add([byte]0x10)
$stopRes = Invoke-Action ([pscustomobject]@{ action = 'stop' })
Assert-Equal $stopRes.stopped $true 'stop returns stopped=true'
Assert-Equal $script:opened $false 'stop closes opened state'
Assert-Equal $script:heldButtons.Count 0 'heldButtons released on stop'
Assert-Equal $script:heldKeys.Count 0 'heldKeys released on stop'
Assert-Equal $script:mouseCalls.Count 1 'mouse up called on stop'
Assert-Equal $script:mouseCalls[0][0] 0x0004 'left button up flag'
Assert-Equal $script:keyCalls.Count 2 'both held keys released in reverse order'
Assert-Equal $script:keyCalls[0][0] 0x10 'Shift released first (LIFO)'
Assert-Equal $script:keyCalls[0][2] 2 'KEYEVENTF_KEYUP flag'
Assert-Equal $script:keyCalls[1][0] 0x11 'Control released second'
Assert-Equal $script:keyCalls[1][2] 2 'KEYEVENTF_KEYUP flag'

# 7. Calls after stop fail with Call open first
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'screenshot' }) } 'Call open first' 'post-stop action rejected'

Write-Host 'windows-desktop.ps1 unit tests passed (7/7)'
