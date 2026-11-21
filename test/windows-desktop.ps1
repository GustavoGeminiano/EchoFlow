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

$script:mockScreens = @()
$script:cursorCalls = New-Object System.Collections.Generic.List[object]
$script:sendInputCalls = New-Object System.Collections.Generic.List[object]
$script:cursorReturnQueue = New-Object System.Collections.Generic.Queue[bool]
$script:sendInputReturn = $null

function Reset-Mocks {
  [void](Invoke-Action ([pscustomobject]@{ action = 'close' }))
  $script:cursorCalls.Clear()
  $script:sendInputCalls.Clear()
  $script:cursorReturnQueue.Clear()
  $script:sendInputReturn = $null
}

function Get-AllScreens {
  return $script:mockScreens
}

function Invoke-CaptureBitmap($m, [bool]$DrawMarks = $false) {
  return [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes("png-mon-$($m.id)"))
}

function Invoke-SetCursorPos([int]$x, [int]$y) {
  $script:cursorCalls.Add(@($x, $y))
  if ($script:cursorReturnQueue.Count -gt 0) {
    return $script:cursorReturnQueue.Dequeue()
  }
  return $true
}

function Invoke-SendInput([uint32]$count, [EchoFlowWin.INPUT[]]$inputs, [int]$size) {
  $events = @($inputs | ForEach-Object {
    @{
      type = [int]$_.type
      mouseFlags = [int]$_.u.mi.dwFlags
      vk = [int]$_.u.ki.wVk
      scan = [int]$_.u.ki.wScan
      keyFlags = [int]$_.u.ki.dwFlags
    }
  })
  $script:sendInputCalls.Add(@{ count = [int]$count; size = $size; events = $events })
  if ($null -ne $script:sendInputReturn) {
    return [uint32]$script:sendInputReturn
  }
  return $count
}

function Make-MockScreen([string]$name, [bool]$primary, [int]$left, [int]$top, [int]$width, [int]$height) {
  return [pscustomobject]@{
    DeviceName = $name
    Primary = $primary
    Bounds = (New-Object System.Drawing.Rectangle($left, $top, $width, $height))
  }
}

# 1. Single monitor JSON serialization preserves array for monitors
Reset-Mocks
$script:mockScreens = @(
  (Make-MockScreen '\\.\DISPLAY1' $true 0 0 1440 900)
)
$openSingle = Invoke-Action ([pscustomobject]@{ action = 'open' })
Assert-Equal $openSingle.backend 'win32-user32' 'single backend'
Assert-Equal $openSingle.monitors.Count 1 'single monitor count'
$singleJson = ($openSingle | ConvertTo-Json -Compress -Depth 6)
Assert-True ($singleJson -match '"monitors":\[') 'single monitors serialized as JSON array'

# 2. Multi-monitor ordering (Primary first), negative offsets, select_monitor, list_monitors, bounds validation
Reset-Mocks
$script:mockScreens = @(
  (Make-MockScreen '\\.\DISPLAY2' $false -2560 -240 2560 1440),
  (Make-MockScreen '\\.\DISPLAY1' $true 0 0 1920 1080)
)
$openDual = Invoke-Action ([pscustomobject]@{ action = 'open' })
Assert-Equal $openDual.monitor 0 'primary monitor sorted to index 0'
Assert-Equal $openDual.width 1920 'primary monitor width'
Assert-Equal $openDual.monitors.Count 2 'dual monitor count'
Assert-Equal $openDual.monitors[1].left -2560 'secondary monitor negative left preserved'
Assert-Equal $openDual.monitors[1].top -240 'secondary monitor negative top preserved'

$sel1 = Invoke-Action ([pscustomobject]@{ action = 'select_monitor'; monitor = 1 })
Assert-Equal $sel1.monitor 1 'selected monitor 1'
Assert-Equal $sel1.width 2560 'monitor 1 width'

$listed = Invoke-Action ([pscustomobject]@{ action = 'list_monitors' })
Assert-Equal $listed.monitor 1 'list_monitors preserves selection'

# Click on monitor 1 (negative origin -2560, -240) -> global (-2460, -190)
$click1 = Invoke-Action ([pscustomobject]@{ action = 'click'; monitor = 1; x = 100; y = 50 })
Assert-Equal $click1.monitor 1 'click preserves monitor 1'
Assert-Equal $script:cursorCalls[-1][0] -2460 'monitor 1 negative offset global X'
Assert-Equal $script:cursorCalls[-1][1] -190 'monitor 1 negative offset global Y'

# Out-of-bounds and invalid monitor IDs fail BEFORE calling SetCursorPos or SendInput
$beforeCursor = $script:cursorCalls.Count
$beforeInput = $script:sendInputCalls.Count
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'click'; monitor = 1; x = 2560; y = 10 }) } 'Coordinates outside' 'out-of-bounds rejected'
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'select_monitor'; monitor = 2 }) } 'Unknown monitor' 'invalid monitor rejected'
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'drag'; monitor = 0; x = 10; y = 10; toMonitor = 1; toX = 3000; toY = 10 }) } 'Coordinates outside' 'invalid drag target rejected'
Assert-Equal $script:cursorCalls.Count $beforeCursor 'no cursor call on invalid bounds'
Assert-Equal $script:sendInputCalls.Count $beforeInput 'no SendInput call on invalid bounds'

# 3. Cross-monitor drag moves across monitors and releases left mouse button
$script:cursorCalls.Clear()
$script:sendInputCalls.Clear()
$dragRes = Invoke-Action ([pscustomobject]@{ action = 'drag'; monitor = 0; x = 100; y = 100; toMonitor = 1; toX = 200; toY = 150 })
Assert-Equal $script:sendInputCalls[0].events[0].mouseFlags 0x0002 'mouse down first'
Assert-Equal $script:sendInputCalls[1].events[0].mouseFlags 0x0004 'mouse up last'
Assert-Equal $script:cursorCalls[-1][0] -2360 'drag destination global X'
Assert-Equal $script:cursorCalls[-1][1] -90 'drag destination global Y'

# 4. SetCursorPos failure throws and releases held mouse button mid-drag
$script:sendInputCalls.Clear()
$script:cursorReturnQueue.Enqueue($true)   # origin move succeeds
$script:cursorReturnQueue.Enqueue($true)   # nudge move succeeds
$script:cursorReturnQueue.Enqueue($false)  # destination move fails
Assert-Throws {
  Invoke-Action ([pscustomobject]@{ action = 'drag'; monitor = 0; x = 50; y = 50; toMonitor = 1; toX = 100; toY = 100 })
} 'SetCursorPos.*failed' 'SetCursorPos failure throws'
Assert-Equal $script:sendInputCalls.Count 2 'mouse down and mouse up both sent'
Assert-Equal $script:sendInputCalls[1].events[0].mouseFlags 0x0004 'mouse up released on mid-drag SetCursorPos failure'

# 5. SendInput failure throws clear error
$script:sendInputReturn = 0
Assert-Throws {
  Invoke-Action ([pscustomobject]@{ action = 'type'; text = 'A' })
} 'SendInput sent 0 of 2 events' 'SendInput failure throws'
$script:sendInputReturn = $null

# 6. stop invokes Release-HeldInputs and clears opened state
$script:sendInputCalls.Clear()
$stopRes = Invoke-Action ([pscustomobject]@{ action = 'stop' })
Assert-Equal $stopRes.stopped $true 'stop returns stopped=true'
Assert-Equal $script:opened $false 'stop closes opened state'
Assert-Equal $script:sendInputCalls.Count 1 'Release-HeldInputs called once on stop'
Assert-Equal $script:sendInputCalls[0].count 11 'Release-HeldInputs releases all 11 modifier/mouse inputs'
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'screenshot' }) } 'Call open first' 'post-stop action rejected'

Write-Host 'windows-desktop.ps1 unit tests passed (6/6)'
