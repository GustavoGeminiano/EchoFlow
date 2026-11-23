param(
  [int]$DurationMs = 0,
  [string]$Label = ''
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($Label)) {
  $Label = if (-not [string]::IsNullOrWhiteSpace($env:ECHOFLOW_OVERLAY_LABEL)) { $env:ECHOFLOW_OVERLAY_LABEL } else { 'EchoFlow ativo' }
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not ([System.Management.Automation.PSTypeName]'EchoFlowOverlay.LayeredRenderer').Type) {
  Add-Type -ReferencedAssemblies @('System.Drawing', 'System.Windows.Forms') -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;

namespace EchoFlowOverlay {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT {
    public int x;
    public int y;
    public POINT(int x, int y) { this.x = x; this.y = y; }
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct SIZE {
    public int cx;
    public int cy;
    public SIZE(int cx, int cy) { this.cx = cx; this.cy = cy; }
  }

  [StructLayout(LayoutKind.Sequential, Pack = 1)]
  public struct BLENDFUNCTION {
    public byte BlendOp;
    public byte BlendFlags;
    public byte SourceConstantAlpha;
    public byte AlphaFormat;
  }

  public static class Native {
    public const int GWL_EXSTYLE = -20;
    public const int WS_EX_TOPMOST = 0x00000008;
    public const int WS_EX_TRANSPARENT = 0x00000020;
    public const int WS_EX_TOOLWINDOW = 0x00000080;
    public const int WS_EX_LAYERED = 0x00080000;
    public const int WS_EX_NOACTIVATE = 0x08000000;
    public const int SW_SHOWNOACTIVATE = 4;
    public const uint WDA_EXCLUDEFROMCAPTURE = 0x00000011;
    public const int ULW_ALPHA = 0x02;
    public const byte AC_SRC_OVER = 0x00;
    public const byte AC_SRC_ALPHA = 0x01;

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
    public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLong")]
    public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint dwAffinity);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool UpdateLayeredWindow(
      IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize,
      IntPtr hdcSrc, ref POINT pprSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("gdi32.dll", SetLastError = true)]
    public static extern IntPtr CreateCompatibleDC(IntPtr hDC);

    [DllImport("gdi32.dll", SetLastError = true)]
    public static extern bool DeleteDC(IntPtr hdc);

    [DllImport("gdi32.dll", SetLastError = true)]
    public static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);

    [DllImport("gdi32.dll", SetLastError = true)]
    public static extern bool DeleteObject(IntPtr hObject);
  }

  public static class LayeredRenderer {
    private static void DrawInsetGlow(Graphics g, int w, int h, int depth, Color edgeColor) {
      Color zero = Color.FromArgb(0, edgeColor.R, edgeColor.G, edgeColor.B);
      Color mid = Color.FromArgb((int)(edgeColor.A * 0.42), edgeColor.R, edgeColor.G, edgeColor.B);
      ColorBlend blend = new ColorBlend(3);
      blend.Colors = new[] { edgeColor, mid, zero };
      blend.Positions = new[] { 0.0f, 0.38f, 1.0f };

      // Top
      using (var b = new LinearGradientBrush(new Point(0, 0), new Point(0, depth), edgeColor, zero)) {
        b.InterpolationColors = blend;
        g.FillRectangle(b, 0, 0, w, depth);
      }
      // Bottom
      using (var b = new LinearGradientBrush(new Point(0, h), new Point(0, h - depth), edgeColor, zero)) {
        b.InterpolationColors = blend;
        g.FillRectangle(b, 0, h - depth, w, depth);
      }
      // Left
      using (var b = new LinearGradientBrush(new Point(0, 0), new Point(depth, 0), edgeColor, zero)) {
        b.InterpolationColors = blend;
        g.FillRectangle(b, 0, 0, depth, h);
      }
      // Right
      using (var b = new LinearGradientBrush(new Point(w, 0), new Point(w - depth, 0), edgeColor, zero)) {
        b.InterpolationColors = blend;
        g.FillRectangle(b, w - depth, 0, depth, h);
      }
    }

    public static void RenderFrame(IntPtr hwnd, int left, int top, int w, int h, double pulse, bool showPill, string label) {
      int r = (int)Math.Round(59 + (96 - 59) * pulse);
      int gr = (int)Math.Round(130 + (165 - 130) * pulse);
      int bl = (int)Math.Round(246 + (250 - 246) * pulse);
      int borderA = (int)Math.Round((0.72 + 0.25 * pulse) * 255);
      int glow1A = (int)Math.Round((0.35 + 0.20 * pulse) * 255);
      int glow2A = (int)Math.Round((0.18 + 0.18 * pulse) * 255);

      using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppPArgb))
      using (Graphics g = Graphics.FromImage(bmp)) {
        g.Clear(Color.FromArgb(0, 0, 0, 0));
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;

        // Match DeskLens CSS box-shadow: inset 0 0 64px rgba(37,99,235, glow2) + inset 0 0 22px rgba(r,g,b, glow1)
        DrawInsetGlow(g, w, h, 64, Color.FromArgb(glow2A, 37, 99, 235));
        DrawInsetGlow(g, w, h, 24, Color.FromArgb(glow1A, r, gr, bl));

        // 4px translucent glowing border
        using (Pen borderPen = new Pen(Color.FromArgb(borderA, r, gr, bl), 4f)) {
          g.DrawRectangle(borderPen, 2, 2, w - 4, h - 4);
        }

        if (showPill && !string.IsNullOrEmpty(label)) {
          using (Font font = new Font("Segoe UI", 9.5f, FontStyle.Bold))
          using (SolidBrush bgBrush = new SolidBrush(Color.FromArgb((int)Math.Round(0.88 * 255), 24, 24, 27)))
          using (SolidBrush dotBrush = new SolidBrush(Color.FromArgb((int)Math.Round(0.96 * 255), r, gr, bl)))
          using (SolidBrush textBrush = new SolidBrush(Color.FromArgb((int)Math.Round(0.96 * 255), 244, 244, 245)))
          using (Pen pillPen = new Pen(Color.FromArgb((int)Math.Round(0.70 * 255), r, gr, bl), 1.2f)) {
            SizeF sz = g.MeasureString(label, font);
            int pillW = (int)Math.Ceiling(sz.Width) + 34;
            int pillH = 28;
            int px = (w - pillW) / 2;
            int py = 12;

            using (GraphicsPath path = new GraphicsPath()) {
              path.AddArc(px, py, pillH, pillH, 90, 180);
              path.AddArc(px + pillW - pillH, py, pillH, pillH, 270, 180);
              path.CloseFigure();
              g.FillPath(bgBrush, path);
              g.DrawPath(pillPen, path);
            }
            g.FillEllipse(dotBrush, px + 11, py + 10, 8, 8);
            g.DrawString(label, font, textBrush, px + 24, py + 5);
          }
        }

        IntPtr screenDc = Native.GetDC(IntPtr.Zero);
        IntPtr memDc = Native.CreateCompatibleDC(screenDc);
        IntPtr hBitmap = IntPtr.Zero;
        IntPtr oldBitmap = IntPtr.Zero;
        try {
          hBitmap = bmp.GetHbitmap(Color.FromArgb(0));
          oldBitmap = Native.SelectObject(memDc, hBitmap);
          SIZE size = new SIZE(w, h);
          POINT src = new POINT(0, 0);
          POINT dst = new POINT(left, top);
          BLENDFUNCTION blend = new BLENDFUNCTION {
            BlendOp = Native.AC_SRC_OVER,
            BlendFlags = 0,
            SourceConstantAlpha = 255,
            AlphaFormat = Native.AC_SRC_ALPHA
          };
          Native.UpdateLayeredWindow(hwnd, screenDc, ref dst, ref size, memDc, ref src, 0, ref blend, Native.ULW_ALPHA);
        } finally {
          if (oldBitmap != IntPtr.Zero) Native.SelectObject(memDc, oldBitmap);
          if (hBitmap != IntPtr.Zero) Native.DeleteObject(hBitmap);
          Native.DeleteDC(memDc);
          Native.ReleaseDC(IntPtr.Zero, screenDc);
        }
      }
    }
  }
}
"@
}

try {
  if (-not [EchoFlowOverlay.Native]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))) {
    [void][EchoFlowOverlay.Native]::SetProcessDPIAware()
  }
} catch {
  try { [void][EchoFlowOverlay.Native]::SetProcessDPIAware() } catch {}
}

$script:startTick = [Environment]::TickCount
$script:entries = New-Object System.Collections.Generic.List[hashtable]

function New-MonitorOverlay([System.Windows.Forms.Screen]$screen, [bool]$showPill, [string]$pillLabel) {
  $b = $screen.Bounds
  $form = New-Object System.Windows.Forms.Form
  $form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
  $form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
  $form.Bounds = $b
  $form.TopMost = $true
  $form.ShowInTaskbar = $false
  $form.Enabled = $false

  $form.CreateControl()
  $hwnd = $form.Handle
  $ex = [EchoFlowOverlay.Native]::GetWindowLong($hwnd, [EchoFlowOverlay.Native]::GWL_EXSTYLE)
  $newEx = $ex -bor [EchoFlowOverlay.Native]::WS_EX_LAYERED -bor [EchoFlowOverlay.Native]::WS_EX_TRANSPARENT -bor [EchoFlowOverlay.Native]::WS_EX_TOPMOST -bor [EchoFlowOverlay.Native]::WS_EX_TOOLWINDOW -bor [EchoFlowOverlay.Native]::WS_EX_NOACTIVATE
  [void][EchoFlowOverlay.Native]::SetWindowLong($hwnd, [EchoFlowOverlay.Native]::GWL_EXSTYLE, $newEx)
  try {
    [void][EchoFlowOverlay.Native]::SetWindowDisplayAffinity($hwnd, [EchoFlowOverlay.Native]::WDA_EXCLUDEFROMCAPTURE)
  } catch {}
  [EchoFlowOverlay.LayeredRenderer]::RenderFrame($hwnd, $b.X, $b.Y, $b.Width, $b.Height, 0.0, $showPill, $pillLabel)
  [void][EchoFlowOverlay.Native]::ShowWindow($hwnd, [EchoFlowOverlay.Native]::SW_SHOWNOACTIVATE)
  return @{
    form = $form
    hwnd = $hwnd
    left = $b.X
    top = $b.Y
    width = $b.Width
    height = $b.Height
    showPill = $showPill
    label = $pillLabel
  }
}

$screens = @([System.Windows.Forms.Screen]::AllScreens)
for ($i = 0; $i -lt $screens.Count; $i++) {
  $entry = New-MonitorOverlay $screens[$i] ($screens[$i].Primary -or $i -eq 0) $Label
  $script:entries.Add($entry)
}

if ($DurationMs -le 0) {
  $stdinTask = [System.Threading.Tasks.Task]::Run([Action]{
    try {
      while ($null -ne ($line = [Console]::In.ReadLine())) {
        $trimmed = $line.Trim().ToLowerInvariant()
        if ($trimmed -eq 'stop' -or $trimmed -eq 'quit' -or $trimmed -eq 'exit') { break }
      }
    } catch {}
  })
} else {
  $stdinTask = $null
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 50
$timer.Add_Tick({
  $elapsed = ([Environment]::TickCount - $script:startTick)
  if ($DurationMs -gt 0 -and $elapsed -ge $DurationMs) {
    $timer.Stop()
    [System.Windows.Forms.Application]::Exit()
    return
  }
  if ($null -ne $stdinTask -and $stdinTask.IsCompleted) {
    $timer.Stop()
    [System.Windows.Forms.Application]::Exit()
    return
  }
  $pulse = 0.5 - 0.5 * [Math]::Cos(2.0 * [Math]::PI * ($elapsed / 2500.0))
  foreach ($e in $script:entries) {
    if (-not $e.form.IsDisposed) {
      [EchoFlowOverlay.LayeredRenderer]::RenderFrame($e.hwnd, $e.left, $e.top, $e.width, $e.height, $pulse, $e.showPill, $e.label)
    }
  }
})
$timer.Start()

try {
  [System.Windows.Forms.Application]::Run()
} finally {
  $timer.Stop()
  $timer.Dispose()
  foreach ($e in $script:entries) {
    if (-not $e.form.IsDisposed) { $e.form.Close(); $e.form.Dispose() }
  }
}
