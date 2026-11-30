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
$script:rightButtonDown = $false

function Test-RightButtonDown { return $script:rightButtonDown }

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

function Invoke-CaptureRegion($m, [int]$nx, [int]$ny, [int]$nw, [int]$nh, [string]$Fmt, [int]$Quality) {
  $script:regionCalls = @($nx, $ny, $nw, $nh, $Fmt)
  return [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes("crop-$nw-$nh"))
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
Assert-Equal $script:sendInputCalls[0].count 10 'Release-HeldInputs releases the 9 modifiers and the left button'
$rightUps = @($script:sendInputCalls[0].events | Where-Object { $_.type -eq 0 -and $_.mouseFlags -eq 0x10 })
Assert-Equal $rightUps.Count 0 'stop sends no right-up when the right button is up (it would open a context menu)'
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'screenshot' }) } 'Call open first' 'post-stop action rejected'
$script:sendInputCalls.Clear()
$script:rightButtonDown = $true
Release-HeldInputs
$script:rightButtonDown = $false
Assert-Equal $script:sendInputCalls[0].count 11 'Release-HeldInputs also releases a held right button'
Assert-Equal $script:sendInputCalls[0].events[-1].mouseFlags 0x10 'held right button gets its right-up'

# 7. Downscaled capture: width/height = screenshot px, coordinate* = native, pointer mapped back
Reset-Mocks
$script:mockScreens = @(
  (Make-MockScreen '\\.\DISPLAY1' $true 0 0 1920 1080),
  (Make-MockScreen '\\.\DISPLAY2' $false 1920 0 1280 1024)
)
$scaled = Invoke-Action ([pscustomobject]@{ action = 'open'; maxWidth = 960 })
Assert-Equal $scaled.width 960 'scaled width'
Assert-Equal $scaled.height 540 'scaled height'
Assert-Equal $scaled.coordinateWidth 1920 'native coordinateWidth'
Assert-Equal $scaled.coordinateHeight 1080 'native coordinateHeight'
Assert-Equal $scaled.scale 0.5 'scale factor'
[void](Invoke-Action ([pscustomobject]@{ action = 'click'; x = 100; y = 50; capture = $false }))
Assert-Equal $script:cursorCalls[-1][0] 200 'screenshot x 100 -> native 200'
Assert-Equal $script:cursorCalls[-1][1] 100 'screenshot y 50 -> native 100'
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'click'; x = 1000; y = 10 }) } 'outside the selected monitor' 'bounds use screenshot space'
Reset-Mocks
$script:mockScreens = @((Make-MockScreen '\\.\DISPLAY1' $true 0 0 1920 1080))
[void](Invoke-Action ([pscustomobject]@{ action = 'open'; scale = 0.5 }))
$native = Invoke-Action ([pscustomobject]@{ action = 'screenshot' })
Assert-Equal $native.width 1920 'later capture without scale returns native'
[void](Invoke-Action ([pscustomobject]@{ action = 'move'; x = 100; y = 50; capture = $false }))
Assert-Equal $script:cursorCalls[-1][0] 100 'native coords after native capture'

# 8. click_mark clicks the native center even when the screenshot is downscaled; elements scale bounds
[void](Invoke-Action ([pscustomobject]@{ action = 'screenshot'; maxWidth = 960 }))
$script:lastElements = New-Object System.Collections.ArrayList
[void]$script:lastElements.Add(@{ id = 1; name = 'OK'; controlType = 'Button'; automationId = 'ok'; bounds = @{ x = 400; y = 200; width = 100; height = 40 }; center = @{ x = 450; y = 220 } })
$script:lastElementsMonitor = 0
$script:hasLastElements = $true
$script:sendInputCalls.Clear()
[void](Invoke-Action ([pscustomobject]@{ action = 'click_mark'; mark = 1; capture = $false }))
Assert-Equal $script:cursorCalls[-1][0] 450 'click_mark native center x'
Assert-Equal $script:cursorCalls[-1][1] 220 'click_mark native center y'
$scaledEls = Get-ScaledElements $script:lastElements $script:monitors[0]
Assert-Equal $scaledEls[0].center.x 225 'scaled element center x'
Assert-Equal $scaledEls[0].bounds.width 50 'scaled element width'

# 9. includeImage:false (capture=false) skips capture on read-only actions
$noCap = Invoke-Action ([pscustomobject]@{ action = 'list_monitors'; capture = $false })
Assert-True (-not $noCap.ContainsKey('image')) 'no image when capture=false'
Assert-Equal $noCap.captured $false 'captured false'
Assert-Equal $noCap.monitors.Count 1 'metadata still returned'

# 10. key repeat, type clearFirst and batched SendInput for type
$script:sendInputCalls.Clear()
[void](Invoke-Action ([pscustomobject]@{ action = 'key'; keys = @('Down'); repeat = 3; capture = $false }))
Assert-Equal $script:sendInputCalls.Count 6 'repeat 3 sends 3 down/up pairs'
Assert-Equal $script:sendInputCalls[4].events[0].vk 0x28 'repeat sends VK_DOWN'
$script:sendInputCalls.Clear()
$text = ('a' * 99) + "`n"
[void](Invoke-Action ([pscustomobject]@{ action = 'type'; text = $text; clearFirst = $true; capture = $false }))
Assert-Equal $script:sendInputCalls[0].events[0].vk 0x11 'clearFirst presses Control first'
Assert-Equal $script:sendInputCalls[1].events[0].vk 0x41 'clearFirst presses A'
Assert-Equal $script:sendInputCalls[4].events[0].vk 0x08 'clearFirst presses Backspace'
Assert-Equal $script:sendInputCalls.Count 8 '4 chord + 2 backspace + 2 text batches'
Assert-Equal $script:sendInputCalls[6].count 128 'first text batch is 64 chars'
Assert-Equal $script:sendInputCalls[7].count 72 'second text batch is 36 chars'
Assert-Equal $script:sendInputCalls[7].events[70].vk 0x0D 'newline becomes VK_RETURN'
Assert-Equal $script:sendInputCalls[6].events[0].scan 0x61 'unicode scan code for a'
Assert-Equal $script:sendInputCalls[6].size ([EchoFlowWin.Native]::InputSize) 'cached INPUT size'

# 11. wait_until timeout is a session-safe status, not an error
$wt = Invoke-Action ([pscustomobject]@{ action = 'wait_until'; condition = 'window_title_contains'; text = 'echoflow-never-matching-title-zz'; timeoutMs = 200; capture = $false })
Assert-Equal $wt.status 'timeout' 'wait_until timeout status'
Assert-Equal $wt.matched $false 'wait_until not matched'
Assert-Equal $wt.ok $true 'wait_until ok'
Assert-True ($wt.polls -ge 1) 'wait_until polled'
$still = Invoke-Action ([pscustomobject]@{ action = 'screenshot' })
Assert-Equal $still.ok $true 'session alive after timeout'

# 12. screenshot crop: rect in screenshot px -> native 1:1 region, clamped; coordinate space unchanged
Reset-Mocks
$script:mockScreens = @((Make-MockScreen '\\.\DISPLAY1' $true 0 0 1920 1080))
[void](Invoke-Action ([pscustomobject]@{ action = 'open'; maxWidth = 960 }))
$crop = Invoke-Action ([pscustomobject]@{ action = 'screenshot'; format = 'jpeg'; crop = [pscustomobject]@{ x = 100; y = 50; width = 40; height = 20 } })
Assert-Equal $script:regionCalls[0] 200 'crop native x'
Assert-Equal $script:regionCalls[1] 100 'crop native y'
Assert-Equal $script:regionCalls[2] 80 'crop native width (1:1 zoom)'
Assert-Equal $script:regionCalls[4] 'jpeg' 'crop keeps format'
Assert-Equal $crop.imageWidth 80 'crop imageWidth'
Assert-Equal $crop.width 960 'coordinate space still the full downscaled capture'
Assert-Equal $crop.crop.width 40 'crop echoed in screenshot px'
$edge = Invoke-Action ([pscustomobject]@{ action = 'screenshot'; crop = [pscustomobject]@{ x = 950; y = 530; width = 64; height = 64 } })
Assert-Equal $edge.cropNative.width 20 'crop clamped to monitor width'
Assert-Throws { Invoke-Action ([pscustomobject]@{ action = 'screenshot'; crop = [pscustomobject]@{ x = 970; y = 0; width = 10; height = 10 } }) } 'outside the selected monitor' 'crop origin outside rejected'
[void](Invoke-Action ([pscustomobject]@{ action = 'click'; x = 100; y = 50; capture = $false }))
Assert-Equal $script:cursorCalls[-1][0] 200 'clicks still map through the full capture scale after crop'

Write-Host 'windows-desktop.ps1 unit tests passed (12/12)'
