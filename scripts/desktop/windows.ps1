param(
  [switch]$ReleaseOnly
)

$ErrorActionPreference = 'Stop'

function Get-EchoFlowCacheDir {
  foreach ($base in @($env:LOCALAPPDATA, $env:TEMP)) {
    if ([string]::IsNullOrEmpty($base)) { continue }
    $dir = Join-Path $base 'EchoFlow\cache'
    try {
      [void](New-Item -ItemType Directory -Force -Path $dir)
      return $dir
    } catch {
    }
  }
  return $null
}

# Compiles C# once per source hash into a cached DLL; later runs only Add-Type -Path (no csc.exe).
function Import-EchoFlowType([string]$typeName, [string]$source, [string[]]$refs, [string]$tag) {
  if (([System.Management.Automation.PSTypeName]$typeName).Type) { return }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $key = $source + '|' + ($refs -join '|') + '|' + [Environment]::Version
    $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($key))
  } finally {
    $sha.Dispose()
  }
  $hash = (-join ($bytes | ForEach-Object { $_.ToString('x2') })).Substring(0, 12)
  $dir = Get-EchoFlowCacheDir
  if ($null -ne $dir) {
    $dll = Join-Path $dir "EchoFlowWin-$tag-$hash.dll"
    if (-not (Test-Path -LiteralPath $dll)) {
      $tmpDll = Join-Path $dir ("EchoFlowWin-$tag-$hash.$PID." + [Guid]::NewGuid().ToString('N').Substring(0, 8) + '.dll')
      try {
        if ($refs.Count -gt 0) {
          Add-Type -TypeDefinition $source -ReferencedAssemblies $refs -OutputAssembly $tmpDll -OutputType Library
        } else {
          Add-Type -TypeDefinition $source -OutputAssembly $tmpDll -OutputType Library
        }
        try {
          [System.IO.File]::Move($tmpDll, $dll)
        } catch {
          # Another worker won the race; its DLL is identical (same hash).
          Remove-Item -LiteralPath $tmpDll -Force -ErrorAction SilentlyContinue
        }
      } catch {
        Remove-Item -LiteralPath $tmpDll -Force -ErrorAction SilentlyContinue
      }
    }
    if (Test-Path -LiteralPath $dll) {
      try {
        Add-Type -Path $dll
        if (([System.Management.Automation.PSTypeName]$typeName).Type) { return }
      } catch {
      }
    }
  }
  if ($refs.Count -gt 0) {
    Add-Type -TypeDefinition $source -ReferencedAssemblies $refs
  } else {
    Add-Type -TypeDefinition $source
  }
}

$script:InputSource = @"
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

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT {
    public int X;
    public int Y;
  }

  public static class Native {
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool GetCursorPos(out POINT lpPoint);
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
    // Built in C#: PowerShell assigns nested struct fields on a copy, which silently sends empty INPUTs.
    public static INPUT Mouse(uint flags, int data) { INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; return i; }
    public static INPUT Key(ushort vk, ushort scan, uint flags) { INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i; }
    public static readonly int InputSize = Marshal.SizeOf(typeof(INPUT));
    // One down/up pair per UTF-16 unit (KEYEVENTF_UNICODE); newline becomes VK_RETURN.
    public static INPUT[] TextInputs(string text) {
      INPUT[] r = new INPUT[text.Length * 2];
      for (int k = 0; k < text.Length; k++) {
        char c = text[k];
        if (c == '\n') { r[2 * k] = Key(0x0D, 0, 0); r[2 * k + 1] = Key(0x0D, 0, 2); }
        else { r[2 * k] = Key(0, c, 4); r[2 * k + 1] = Key(0, c, 6); }
      }
      return r;
    }
  }
}
"@
Import-EchoFlowType 'EchoFlowWin.Native' $script:InputSource @() 'input'

function New-MouseInput([uint32]$flags, [int]$mouseData = 0) {
  return [EchoFlowWin.Native]::Mouse($flags, $mouseData)
}

function New-KeyInput([uint16]$vk, [uint16]$scan, [uint32]$flags) {
  return [EchoFlowWin.Native]::Key($vk, $scan, $flags)
}

function Invoke-SendInput([uint32]$count, [EchoFlowWin.INPUT[]]$inputs, [int]$size) {
  return [EchoFlowWin.Native]::SendInput($count, $inputs, $size)
}

function Invoke-SetCursorPos([int]$x, [int]$y) {
  return [EchoFlowWin.Native]::SetCursorPos($x, $y)
}

function Get-CursorPoint {
  $pt = New-Object EchoFlowWin.POINT
  if ([EchoFlowWin.Native]::GetCursorPos([ref]$pt)) { return $pt }
  return $null
}

function Test-RightButtonDown {
  return ([EchoFlowWin.Native]::GetAsyncKeyState(0x02) -band 0x8000) -ne 0 # VK_RBUTTON
}

function Invoke-Sleep([int]$ms) {
  Start-Sleep -Milliseconds $ms
}

function Send-Inputs([EchoFlowWin.INPUT[]]$inputs, [bool]$ignoreFailure = $false) {
  $size = [EchoFlowWin.Native]::InputSize
  $sent = Invoke-SendInput ([uint32]$inputs.Length) $inputs $size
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
    (New-MouseInput 0x0004)       # MOUSEEVENTF_LEFTUP
  )
  # A right-up with no button held opens a context menu under the cursor.
  if (Test-RightButtonDown) { $inputs += New-MouseInput 0x0010 } # MOUSEEVENTF_RIGHTUP
  Send-Inputs $inputs $true
}

if ($ReleaseOnly -or $env:ECHOFLOW_RELEASE_ONLY -eq '1') {
  Release-HeldInputs
  exit 0
}

[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$script:dpiAwareness = 'unaware'
if ($env:ECHOFLOW_WIN32_LIB_ONLY -ne '1') {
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
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName WindowsBase

$uiaRefs = @(
  [System.Windows.Automation.AutomationElement].Assembly.Location,
  [System.Windows.Automation.ControlType].Assembly.Location,
  [System.Windows.Rect].Assembly.Location,
  [System.Drawing.Bitmap].Assembly.Location
)

$script:UiaSource = @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Automation;

namespace EchoFlowWin {
  public class UiBox {
    public int x;
    public int y;
    public int width;
    public int height;
  }

  public class UiPoint {
    public int x;
    public int y;
  }

  public class UiElementInfo {
    public int id;
    public string name;
    public string controlType;
    public string automationId;
    public UiBox bounds;
    public UiPoint center;
  }

  public class UiaResult {
    public string windowTitle;
    public UiElementInfo[] elements;
  }

  public static class UiaHelper {
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT {
      public int Left;
      public int Top;
      public int Right;
      public int Bottom;
    }

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    private static readonly HashSet<string> SkippedContainers = new HashSet<string>(StringComparer.Ordinal) {
      "Window", "Pane", "ToolBar", "Group", "Tab", "TitleBar", "MenuBar", "Header", "StatusBar", "ScrollBar", "Separator", "Thumb"
    };

    private static readonly HashSet<string> InteractiveTypes = new HashSet<string>(StringComparer.Ordinal) {
      "Button", "Edit", "CheckBox", "ComboBox", "Hyperlink", "ListItem", "MenuItem",
      "RadioButton", "TabItem", "TreeItem", "Slider", "Spinner", "SplitButton", "DataItem", "Document"
    };

    private static string Truncate(string value, int maxLen) {
      if (string.IsNullOrEmpty(value)) return "";
      string clean = value.Replace("\r", " ").Replace("\n", " ").Trim();
      return clean.Length > maxLen ? clean.Substring(0, maxLen) : clean;
    }

    private static AutomationElement FindTargetWindow(string titleSubstring, int monLeft, int monTop, int monWidth, int monHeight) {
      if (string.IsNullOrEmpty(titleSubstring)) {
        IntPtr fg = GetForegroundWindow();
        if (fg == IntPtr.Zero) throw new Exception("No foreground window found");
        AutomationElement fgEl = AutomationElement.FromHandle(fg);
        if (fgEl == null) throw new Exception("Foreground window is unavailable to UI Automation");
        return fgEl;
      }

      IntPtr best = IntPtr.Zero;
      IntPtr fallback = IntPtr.Zero;
      EnumWindows((hWnd, lParam) => {
        if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;
        int len = GetWindowTextLength(hWnd);
        if (len <= 0) return true;
        StringBuilder sb = new StringBuilder(len + 1);
        GetWindowText(hWnd, sb, sb.Capacity);
        string title = sb.ToString();
        if (title.IndexOf(titleSubstring, StringComparison.OrdinalIgnoreCase) < 0) return true;
        RECT r;
        if (!GetWindowRect(hWnd, out r) || r.Right <= r.Left || r.Bottom <= r.Top) return true;
        if (fallback == IntPtr.Zero) fallback = hWnd;
        bool intersectsMon = Math.Min(monLeft + monWidth, r.Right) > Math.Max(monLeft, r.Left)
          && Math.Min(monTop + monHeight, r.Bottom) > Math.Max(monTop, r.Top);
        if (intersectsMon) {
          best = hWnd;
          return false;
        }
        return true;
      }, IntPtr.Zero);

      IntPtr chosen = best != IntPtr.Zero ? best : fallback;
      if (chosen != IntPtr.Zero) {
        AutomationElement winEl = AutomationElement.FromHandle(chosen);
        if (winEl != null) return winEl;
      }

      AutomationElementCollection rootKids = AutomationElement.RootElement.FindAll(TreeScope.Children, Condition.TrueCondition);
      foreach (AutomationElement child in rootKids) {
        try {
          AutomationElement.AutomationElementInformation cur = child.Current;
          string name = cur.Name ?? "";
          if (!cur.IsOffscreen && name.IndexOf(titleSubstring, StringComparison.OrdinalIgnoreCase) >= 0) {
            return child;
          }
        } catch {
        }
      }

      throw new Exception("Window not found matching: " + titleSubstring);
    }

    private static CacheRequest BuildCacheRequest() {
      // One cross-process call per expanded node fetches its children plus these properties.
      CacheRequest cr = new CacheRequest();
      cr.TreeScope = TreeScope.Element | TreeScope.Children;
      cr.TreeFilter = Automation.ControlViewCondition;
      cr.Add(AutomationElement.ControlTypeProperty);
      cr.Add(AutomationElement.IsOffscreenProperty);
      cr.Add(AutomationElement.IsEnabledProperty);
      cr.Add(AutomationElement.BoundingRectangleProperty);
      cr.Add(AutomationElement.AutomationIdProperty);
      cr.Add(AutomationElement.NameProperty);
      return cr;
    }

    private static List<UiElementInfo> Traverse(AutomationElement target, int monLeft, int monTop, int monWidth, int monHeight, out bool sawDocument, string needle = null) {
      sawDocument = false;
      // Mode Full (not None): nodes must stay live so GetUpdatedCache can expand their children.
      CacheRequest cr = BuildCacheRequest();
      Queue<AutomationElement> q = new Queue<AutomationElement>();
      List<UiElementInfo> tier1 = new List<UiElementInfo>();
      List<UiElementInfo> tier2 = new List<UiElementInfo>();
      try {
        q.Enqueue(target.GetUpdatedCache(cr));
      } catch {
        return tier1;
      }
      int visited = 0;
      int startTick = Environment.TickCount;

      while (q.Count > 0 && visited < 4000 && unchecked(Environment.TickCount - startTick) < 4500) {
        AutomationElement el = q.Dequeue();
        visited++;
        bool isRoot = (visited == 1);

        AutomationElement.AutomationElementInformation cur;
        try {
          cur = el.Cached;
        } catch {
          continue;
        }

        string ct;
        bool offscreen;
        bool enabled;
        Rect r;
        string aidRaw;
        string nameRaw;
        try {
          ct = cur.ControlType != null ? cur.ControlType.ProgrammaticName : "";
          offscreen = cur.IsOffscreen;
          enabled = cur.IsEnabled;
          r = cur.BoundingRectangle;
          aidRaw = cur.AutomationId;
          nameRaw = cur.Name;
        } catch {
          continue;
        }
        if (ct.StartsWith("ControlType.", StringComparison.Ordinal)) {
          ct = ct.Substring("ControlType.".Length);
        }
        if (ct == "Document") sawDocument = true;

        if (!isRoot && offscreen) continue;

        if (q.Count < 8000) {
          try {
            AutomationElement expanded = isRoot ? el : el.GetUpdatedCache(cr);
            AutomationElementCollection kids = expanded.CachedChildren;
            if (kids != null) {
              foreach (AutomationElement ch in kids) {
                if (q.Count >= 8000) break;
                q.Enqueue(ch);
              }
            }
          } catch {
          }
        }

        if (isRoot || !enabled) continue;

        if (r.IsEmpty || double.IsNaN(r.X) || double.IsNaN(r.Y) || double.IsInfinity(r.Width) || double.IsInfinity(r.Height)) continue;
        if (r.Width <= 0 || r.Height <= 0) continue;

        double ix1 = Math.Max(monLeft, r.Left);
        double iy1 = Math.Max(monTop, r.Top);
        double ix2 = Math.Min(monLeft + monWidth, r.Right);
        double iy2 = Math.Min(monTop + monHeight, r.Bottom);
        if (ix2 <= ix1 || iy2 <= iy1) continue;

        int bx = Math.Max(0, Math.Min(monWidth - 1, (int)Math.Round(ix1 - monLeft)));
        int by = Math.Max(0, Math.Min(monHeight - 1, (int)Math.Round(iy1 - monTop)));
        int bw = Math.Max(1, Math.Min(monWidth - bx, (int)Math.Round(ix2 - ix1)));
        int bh = Math.Max(1, Math.Min(monHeight - by, (int)Math.Round(iy2 - iy1)));
        int cx = Math.Max(0, Math.Min(monWidth - 1, bx + bw / 2));
        int cy = Math.Max(0, Math.Min(monHeight - 1, by + bh / 2));

        string aid = aidRaw ?? "";
        string name = Truncate(nameRaw, 120);

        if (needle != null) {
          if (name.IndexOf(needle, StringComparison.OrdinalIgnoreCase) < 0) continue;
          List<UiElementInfo> found = new List<UiElementInfo>(1);
          found.Add(new UiElementInfo { id = 1, name = name, controlType = ct, automationId = aid,
            bounds = new UiBox { x = bx, y = by, width = bw, height = bh }, center = new UiPoint { x = cx, y = cy } });
          return found;
        }

        if (SkippedContainers.Contains(ct)) continue;
        if (ct == "Document" && aid == "RootWebArea") continue;

        bool isInteractive = InteractiveTypes.Contains(ct);
        if (!isInteractive && name.Length == 0 && aid.Length == 0) continue;

        UiElementInfo item = new UiElementInfo {
          id = 0,
          name = name,
          controlType = ct,
          automationId = aid,
          bounds = new UiBox { x = bx, y = by, width = bw, height = bh },
          center = new UiPoint { x = cx, y = cy }
        };

        if (isInteractive) tier1.Add(item);
        else tier2.Add(item);
      }

      List<UiElementInfo> result = new List<UiElementInfo>(200);
      for (int i = 0; i < tier1.Count && result.Count < 200; i++) result.Add(tier1[i]);
      for (int i = 0; i < tier2.Count && result.Count < 200; i++) result.Add(tier2[i]);

      result.Sort((a, b) => {
        int dy = a.bounds.y.CompareTo(b.bounds.y);
        if (dy != 0) return dy;
        int dx = a.bounds.x.CompareTo(b.bounds.x);
        return dx != 0 ? dx : a.bounds.width.CompareTo(b.bounds.width);
      });

      for (int i = 0; i < result.Count; i++) result[i].id = i + 1;
      return result;
    }

    public static UiaResult ExtractElements(string titleSubstring, int monLeft, int monTop, int monWidth, int monHeight) {
      AutomationElement target = FindTargetWindow(titleSubstring, monLeft, monTop, monWidth, monHeight);
      string winTitle = "";
      string cls = "";
      try {
        winTitle = Truncate(target.Current.Name, 120);
        cls = target.Current.ClassName ?? "";
      } catch {
      }

      bool sawDocument;
      List<UiElementInfo> items = Traverse(target, monLeft, monTop, monWidth, monHeight, out sawDocument);
      if (cls.StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) && !sawDocument) {
        Thread.Sleep(250);
        items = Traverse(target, monLeft, monTop, monWidth, monHeight, out sawDocument);
      }

      return new UiaResult {
        windowTitle = winTitle,
        elements = items.ToArray()
      };
    }

    public static UiElementInfo FindByName(string titleSubstring, string needle, int monLeft, int monTop, int monWidth, int monHeight) {
      AutomationElement target = FindTargetWindow(titleSubstring, monLeft, monTop, monWidth, monHeight);
      bool sawDocument;
      List<UiElementInfo> items = Traverse(target, monLeft, monTop, monWidth, monHeight, out sawDocument, needle);
      return items.Count > 0 ? items[0] : null;
    }

    private static string WindowTitle(IntPtr hWnd) {
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return "";
      StringBuilder sb = new StringBuilder(len + 1);
      GetWindowText(hWnd, sb, sb.Capacity);
      return sb.ToString();
    }

    public static string ForegroundTitle() {
      IntPtr fg = GetForegroundWindow();
      return fg == IntPtr.Zero ? null : WindowTitle(fg);
    }

    // Foreground title first, then any visible non-minimized top-level window.
    public static string FindVisibleTitle(string needle) {
      string fgTitle = ForegroundTitle();
      if (fgTitle != null && fgTitle.IndexOf(needle, StringComparison.OrdinalIgnoreCase) >= 0) return fgTitle;
      string hit = null;
      EnumWindows((hWnd, lParam) => {
        if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;
        string t = WindowTitle(hWnd);
        if (t.IndexOf(needle, StringComparison.OrdinalIgnoreCase) < 0) return true;
        hit = t;
        return false;
      }, IntPtr.Zero);
      return hit;
    }
  }

  public static class Imaging {
    private static ImageCodecInfo jpegCodec;

    private static ImageCodecInfo JpegCodec() {
      if (jpegCodec == null) {
        foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders()) {
          if (c.FormatID == ImageFormat.Jpeg.Guid) { jpegCodec = c; break; }
        }
      }
      return jpegCodec;
    }

    // Resizes (when outW/outH differ) and encodes; returns base64.
    public static string Encode(Bitmap src, int outW, int outH, string fmt, int quality) {
      Bitmap work = src;
      if (outW > 0 && outH > 0 && (outW != src.Width || outH != src.Height)) {
        work = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
        using (Graphics g = Graphics.FromImage(work)) {
          g.InterpolationMode = InterpolationMode.HighQualityBilinear;
          g.PixelOffsetMode = PixelOffsetMode.HighQuality;
          g.DrawImage(src, new Rectangle(0, 0, outW, outH), 0, 0, src.Width, src.Height, GraphicsUnit.Pixel);
        }
      }
      try {
        using (MemoryStream ms = new MemoryStream()) {
          if (fmt == "jpeg") {
            using (EncoderParameters ep = new EncoderParameters(1)) {
              ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
              work.Save(ms, JpegCodec(), ep);
            }
          } else {
            work.Save(ms, ImageFormat.Png);
          }
          return Convert.ToBase64String(ms.ToArray());
        }
      } finally {
        if (!object.ReferenceEquals(work, src)) work.Dispose();
      }
    }

    public const int ThumbWidth = 96;

    // Grayscale 96xN thumbnail used for cheap screen_changed / screen_stable diffs.
    public static byte[] Thumb(Bitmap src) {
      int tw = ThumbWidth;
      int th = Math.Max(1, (int)Math.Round((double)ThumbWidth * src.Height / Math.Max(1, src.Width)));
      using (Bitmap small = new Bitmap(tw, th, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(small)) {
          g.InterpolationMode = InterpolationMode.Bilinear;
          g.DrawImage(src, new Rectangle(0, 0, tw, th), 0, 0, src.Width, src.Height, GraphicsUnit.Pixel);
        }
        BitmapData bd = small.LockBits(new Rectangle(0, 0, tw, th), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        try {
          byte[] raw = new byte[bd.Stride * th];
          Marshal.Copy(bd.Scan0, raw, 0, raw.Length);
          byte[] luma = new byte[tw * th];
          for (int y = 0; y < th; y++) {
            for (int x = 0; x < tw; x++) {
              int o = y * bd.Stride + x * 3;
              luma[y * tw + x] = (byte)((raw[o] * 29 + raw[o + 1] * 150 + raw[o + 2] * 77) >> 8);
            }
          }
          return luma;
        } finally {
          small.UnlockBits(bd);
        }
      }
    }

    public static byte[] GrabThumb(int left, int top, int width, int height) {
      using (Bitmap bmp = new Bitmap(width, height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(bmp)) {
          g.CopyFromScreen(left, top, 0, 0, new System.Drawing.Size(width, height));
        }
        return Thumb(bmp);
      }
    }

    // Percent of thumbnail pixels whose luma moved by more than 24 levels.
    public static double DiffPct(byte[] a, byte[] b) {
      if (a == null || b == null || a.Length != b.Length || a.Length == 0) return 100.0;
      int changed = 0;
      for (int i = 0; i < a.Length; i++) {
        if (Math.Abs(a[i] - b[i]) > 24) changed++;
      }
      return 100.0 * changed / a.Length;
    }
  }
}
"@
Import-EchoFlowType 'EchoFlowWin.Imaging' $script:UiaSource $uiaRefs 'uia'

$script:opened = $false
$script:monitors = @()
$script:selected = 0
$script:lastElements = @()
$script:lastElementsMonitor = $null
$script:lastElementsWindowTitle = ''
$script:hasLastElements = $false
# Per-monitor screenshot size of the last capture: incoming x/y are in that space.
$script:coordSpaces = @{}
$script:lastThumbs = @{}

function Get-AllScreens {
  return @([System.Windows.Forms.Screen]::AllScreens)
}

function Initialize-Monitors {
  $screens = @(Get-AllScreens | Sort-Object `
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

function Get-CoordSpace($m) {
  $cs = $script:coordSpaces[[int]$m.id]
  if ($null -eq $cs) { return @{ width = [int]$m.width; height = [int]$m.height; scale = 1.0 } }
  return $cs
}

# scale/maxWidth only ever shrink: s = min(1, scale, maxWidth / nativeWidth).
function Resolve-CoordSpace($m, $a) {
  $s = 1.0
  if ($null -ne $a -and $null -ne $a.scale) { $s = [Math]::Min(1.0, [double]$a.scale) }
  if ($null -ne $a -and $null -ne $a.maxWidth -and ([double]$a.maxWidth / $m.width) -lt $s) { $s = [double]$a.maxWidth / $m.width }
  if ($s -ge 1.0) { return @{ width = [int]$m.width; height = [int]$m.height; scale = 1.0 } }
  $w = [Math]::Max(1, [int][Math]::Round($m.width * $s))
  $h = [Math]::Max(1, [int][Math]::Round($m.height * $s))
  return @{ width = $w; height = $h; scale = [Math]::Round($w / [double]$m.width, 6) }
}

function Validate-Point($index, [double]$x, [double]$y) {
  $m = Select-Monitor $index
  $cs = Get-CoordSpace $m
  if ($x -lt 0 -or $x -ge $cs.width -or $y -lt 0 -or $y -ge $cs.height) {
    throw 'Coordinates outside the selected monitor screenshot'
  }
  return $m
}

function Draw-Marks($g, $elements, [int]$monWidth, [int]$monHeight) {
  if ($null -eq $elements -or $elements.Count -eq 0) { return }
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(230, 220, 38, 38), 2)
  $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(235, 185, 28, 28))
  $textBrush = [System.Drawing.Brushes]::White
  $font = New-Object System.Drawing.Font('Segoe UI', 9, [System.Drawing.FontStyle]::Bold)
  try {
    foreach ($el in $elements) {
      $bx = [int]$el.bounds.x
      $by = [int]$el.bounds.y
      $bw = [int]$el.bounds.width
      $bh = [int]$el.bounds.height
      $rw = [Math]::Max(1, [Math]::Min($monWidth - $bx - 1, $bw))
      $rh = [Math]::Max(1, [Math]::Min($monHeight - $by - 1, $bh))
      $g.DrawRectangle($pen, $bx, $by, $rw, $rh)
      $label = [string]$el.id
      $sz = $g.MeasureString($label, $font)
      $lw = [int][Math]::Ceiling($sz.Width) + 4
      $lh = [int][Math]::Ceiling($sz.Height)
      $lx = [Math]::Max(0, [Math]::Min($monWidth - $lw, $bx))
      $ly = if (($by - $lh) -ge 0) { $by - $lh } else { [Math]::Min($monHeight - $lh, $by) }
      $g.FillRectangle($bgBrush, $lx, $ly, $lw, $lh)
      $g.DrawString($label, $font, $textBrush, ($lx + 2), $ly)
    }
  } finally {
    $font.Dispose()
    $bgBrush.Dispose()
    $pen.Dispose()
  }
}

function Extract-Elements($windowFilter) {
  $m = $script:monitors[$script:selected]
  $res = [EchoFlowWin.UiaHelper]::ExtractElements($windowFilter, [int]$m.left, [int]$m.top, [int]$m.width, [int]$m.height)
  $list = New-Object System.Collections.ArrayList
  foreach ($el in $res.elements) {
    [void]$list.Add(@{
      id = [int]$el.id
      name = [string]$el.name
      controlType = [string]$el.controlType
      automationId = [string]$el.automationId
      bounds = @{
        x = [int]$el.bounds.x
        y = [int]$el.bounds.y
        width = [int]$el.bounds.width
        height = [int]$el.bounds.height
      }
      center = @{
        x = [int]$el.center.x
        y = [int]$el.center.y
      }
    })
  }
  $script:lastElements = $list
  $script:lastElementsMonitor = $script:selected
  $script:lastElementsWindowTitle = [string]$res.windowTitle
  $script:hasLastElements = $true
  return @{
    windowTitle = [string]$res.windowTitle
    elements = $list
  }
}

function Invoke-CaptureBitmap($m, [bool]$DrawMarks = $false, [string]$Fmt = 'png', [int]$Quality = 75, [int]$OutW = 0, [int]$OutH = 0) {
  $bmp = New-Object System.Drawing.Bitmap($m.width, $m.height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($m.left, $m.top, 0, 0, (New-Object System.Drawing.Size($m.width, $m.height)))
    if ($DrawMarks) {
      Draw-Marks $g $script:lastElements $m.width $m.height
    }
    $script:lastThumbs[[int]$m.id] = [EchoFlowWin.Imaging]::Thumb($bmp)
    return [EchoFlowWin.Imaging]::Encode($bmp, $OutW, $OutH, $Fmt, $Quality)
  } finally {
    $g.Dispose()
    $bmp.Dispose()
  }
}

function Get-ScreenInfo($m) {
  $cs = Get-CoordSpace $m
  return @{
    ok = $true
    width = $cs.width
    height = $cs.height
    coordinateWidth = $m.width
    coordinateHeight = $m.height
    scale = $cs.scale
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

function Capture-Screen([bool]$DrawMarks = $false, [string]$Fmt = 'png', [int]$Quality = 75, $Opts = $null) {
  if (-not $script:opened -or $script:monitors.Count -eq 0) {
    throw 'Call open first'
  }
  $m = $script:monitors[$script:selected]
  $outFmt = if ($Fmt -eq 'jpeg') { 'jpeg' } else { 'png' }
  $mimeType = if ($outFmt -eq 'jpeg') { 'image/jpeg' } else { 'image/png' }
  if ($null -ne $Opts -and $null -ne $Opts.crop) { return Capture-Crop $m $Opts.crop $outFmt $mimeType $Quality }
  $cs = Resolve-CoordSpace $m $Opts
  $b64 = Invoke-CaptureBitmap $m $DrawMarks $outFmt $Quality $cs.width $cs.height
  $script:coordSpaces[[int]$m.id] = $cs
  $reply = Get-ScreenInfo $m
  $reply['image'] = $b64
  $reply['format'] = $outFmt
  $reply['mimeType'] = $mimeType
  return $reply
}

function Invoke-CaptureRegion($m, [int]$nx, [int]$ny, [int]$nw, [int]$nh, [string]$Fmt, [int]$Quality) {
  $bmp = New-Object System.Drawing.Bitmap($nw, $nh)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen(($m.left + $nx), ($m.top + $ny), 0, 0, (New-Object System.Drawing.Size($nw, $nh)))
    return [EchoFlowWin.Imaging]::Encode($bmp, 0, 0, $Fmt, $Quality)
  } finally {
    $g.Dispose()
    $bmp.Dispose()
  }
}

# Zoom: the crop rect is in screenshot pixels of the last full capture and is grabbed at native 1:1.
# Coordinate space and thumbs stay those of the last full capture.
function Capture-Crop($m, $crop, [string]$outFmt, [string]$mimeType, [int]$Quality) {
  $cs = Get-CoordSpace $m
  $s = [double]$cs.scale
  $nx = [int][Math]::Floor([double]$crop.x / $s)
  $ny = [int][Math]::Floor([double]$crop.y / $s)
  if ($nx -ge $m.width -or $ny -ge $m.height) { throw 'crop origin is outside the selected monitor screenshot' }
  $nw = [Math]::Min([int][Math]::Ceiling([double]$crop.width / $s), [int]$m.width - $nx)
  $nh = [Math]::Min([int][Math]::Ceiling([double]$crop.height / $s), [int]$m.height - $ny)
  $b64 = Invoke-CaptureRegion $m $nx $ny $nw $nh $outFmt $Quality
  $reply = Get-ScreenInfo $m
  $reply['image'] = $b64
  $reply['format'] = $outFmt
  $reply['mimeType'] = $mimeType
  $reply['imageWidth'] = $nw
  $reply['imageHeight'] = $nh
  $reply['crop'] = @{ x = [int]$crop.x; y = [int]$crop.y; width = [int][Math]::Round($nw * $s); height = [int][Math]::Round($nh * $s) }
  $reply['cropNative'] = @{ x = $nx; y = $ny; width = $nw; height = $nh }
  return $reply
}

# Screen-info reply without capture (includeImage:false).
function New-NoCaptureReply {
  $reply = Get-ScreenInfo $script:monitors[$script:selected]
  $reply['captured'] = $false
  return $reply
}

function Get-ScaledElements($elements, $m) {
  $cs = Get-CoordSpace $m
  if ($cs.scale -ge 1.0) { return $elements }
  $fx = $cs.width / [double]$m.width
  $fy = $cs.height / [double]$m.height
  $list = New-Object System.Collections.ArrayList
  foreach ($el in $elements) {
    [void]$list.Add(@{
      id = $el.id
      name = $el.name
      controlType = $el.controlType
      automationId = $el.automationId
      bounds = @{
        x = [int][Math]::Floor($el.bounds.x * $fx)
        y = [int][Math]::Floor($el.bounds.y * $fy)
        width = [Math]::Max(1, [int][Math]::Round($el.bounds.width * $fx))
        height = [Math]::Max(1, [int][Math]::Round($el.bounds.height * $fy))
      }
      center = @{
        x = [Math]::Min($cs.width - 1, [int][Math]::Floor($el.center.x * $fx))
        y = [Math]::Min($cs.height - 1, [int][Math]::Floor($el.center.y * $fy))
      }
    })
  }
  return ,$list
}

function Get-GlidePoints([double]$x0, [double]$y0, [double]$x1, [double]$y1, [int]$maxGlideMs, [int]$stepMs = 12) {
  $dx = $x1 - $x0
  $dy = $y1 - $y0
  $dist = [Math]::Sqrt($dx * $dx + $dy * $dy)
  if ($maxGlideMs -le 0 -or $dist -lt 2.0) {
    return ,@([int][Math]::Round($x1), [int][Math]::Round($y1))
  }
  $fittsMs = 110.0 + 85.0 * ([Math]::Log(1.0 + $dist / 32.0) / [Math]::Log(2.0))
  $durMs = [Math]::Max(90, [Math]::Min($maxGlideMs, [int][Math]::Round($fittsMs)))
  $steps = [Math]::Max(2, [Math]::Min(48, [int][Math]::Round($durMs / [Math]::Max(8, $stepMs))))
  $nx = -$dy / $dist
  $ny = $dx / $dist
  $sign = if (([int][Math]::Round($x0 + $y0 + $x1 + $y1) -band 1) -eq 0) { 1.0 } else { -1.0 }
  $arc = [Math]::Min(22.0, $dist * 0.045) * $sign
  $pts = New-Object System.Collections.Generic.List[object]
  for ($i = 1; $i -lt $steps; $i++) {
    $t = $i / [double]$steps
    $e = if ($t -lt 0.5) { 4.0 * $t * $t * $t } else { 1.0 - [Math]::Pow(-2.0 * $t + 2.0, 3.0) / 2.0 }
    $offset = 4.0 * $t * (1.0 - $t) * $arc
    $px = [int][Math]::Round($x0 + $dx * $e + $nx * $offset)
    $py = [int][Math]::Round($y0 + $dy * $e + $ny * $offset)
    $pts.Add(@($px, $py))
  }
  $pts.Add(@([int][Math]::Round($x1), [int][Math]::Round($y1)))
  return ,$pts
}

# $native: x/y are already native monitor pixels (click_mark centers); otherwise screenshot pixels.
function Move-Pointer([double]$x, [double]$y, $index = $null, [bool]$native = $false, [int]$glideMs = 0) {
  $targetIndex = if ($null -eq $index) { $script:selected } else { $index }
  if ($native) {
    $m = Select-Monitor $targetIndex
    $nx = $x
    $ny = $y
  } else {
    $m = Validate-Point $targetIndex $x $y
    $cs = Get-CoordSpace $m
    $nx = $x * $m.width / [double]$cs.width
    $ny = $y * $m.height / [double]$cs.height
  }
  $px = [Math]::Min($m.width - 1, [Math]::Max(0, [int][Math]::Round($nx)))
  $py = [Math]::Min($m.height - 1, [Math]::Max(0, [int][Math]::Round($ny)))
  $absX = $m.left + $px
  $absY = $m.top + $py
  if ($glideMs -gt 0 -and -not (Test-AbortRequested)) {
    $cur = Get-CursorPoint
    if ($null -ne $cur) {
      $pts = Get-GlidePoints $cur.X $cur.Y $absX $absY $glideMs
      if ($pts.Count -gt 1) {
        $dist = [Math]::Sqrt([Math]::Pow($absX - $cur.X, 2) + [Math]::Pow($absY - $cur.Y, 2))
        $fittsMs = 110.0 + 85.0 * ([Math]::Log(1.0 + $dist / 32.0) / [Math]::Log(2.0))
        $durMs = [Math]::Max(90, [Math]::Min($glideMs, [int][Math]::Round($fittsMs)))
        $stepSleep = [Math]::Max(8, [int][Math]::Round($durMs / $pts.Count))
        for ($i = 0; $i -lt ($pts.Count - 1); $i++) {
          if (Test-AbortRequested) { break }
          [void](Invoke-SetCursorPos $pts[$i][0] $pts[$i][1])
          if (Sleep-Abortable $stepSleep) { break }
        }
      }
    }
  }
  if (-not (Invoke-SetCursorPos $absX $absY)) {
    $err = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    throw "SetCursorPos($absX, $absY) failed (Win32 error $err)"
  }
}

# One SendInput per 64 chars instead of per char.
function Send-Text([string]$text) {
  if ([string]::IsNullOrEmpty($text)) { return }
  $all = [EchoFlowWin.Native]::TextInputs($text)
  for ($i = 0; $i -lt $all.Length; $i += 128) {
    $n = [Math]::Min(128, $all.Length - $i)
    $batch = New-Object EchoFlowWin.INPUT[] $n
    [Array]::Copy($all, $i, $batch, 0, $n)
    Send-Inputs $batch
  }
}

function Test-AbortRequested {
  $p = $env:ECHOFLOW_ABORT_FILE
  return (-not [string]::IsNullOrWhiteSpace($p)) -and (Test-Path -LiteralPath $p)
}

function Send-Chord([uint16[]]$vks, [int]$holdMs = 0) {
  $pressed = New-Object System.Collections.Generic.List[uint16]
  try {
    foreach ($vk in $vks) {
      Send-Inputs @((New-KeyInput $vk 0 0))
      $pressed.Add($vk)
    }
    if ($holdMs -gt 0) {
      Start-Sleep -Milliseconds ([Math]::Min(3000, [Math]::Max(0, $holdMs)))
    }
  } finally {
    for ($i = $pressed.Count - 1; $i -ge 0; $i--) {
      Send-Inputs @((New-KeyInput $pressed[$i] 0 2))
    }
  }
}

function Get-ForegroundWindowTitle {
  return [EchoFlowWin.UiaHelper]::ForegroundTitle()
}

function Get-ScreenThumb($m) {
  return [EchoFlowWin.Imaging]::GrabThumb([int]$m.left, [int]$m.top, [int]$m.width, [int]$m.height)
}

function Get-RegionThumb($m, $roi) {
  if ($null -eq $roi) { throw 'region condition requires roi' }
  $cs = Get-CoordSpace $m
  $s = [double]$cs.scale
  if ($s -le 0) { $s = 1.0 }
  $nx = [int][Math]::Floor([double]$roi.x / $s)
  $ny = [int][Math]::Floor([double]$roi.y / $s)
  if ($nx -lt 0 -or $ny -lt 0 -or $nx -ge [int]$m.width -or $ny -ge [int]$m.height) {
    throw 'roi origin is outside the selected monitor screenshot'
  }
  $nw = [Math]::Max(1, [Math]::Min([int][Math]::Ceiling([double]$roi.width / $s), [int]$m.width - $nx))
  $nh = [Math]::Max(1, [Math]::Min([int][Math]::Ceiling([double]$roi.height / $s), [int]$m.height - $ny))
  return [EchoFlowWin.Imaging]::GrabThumb([int]($m.left + $nx), [int]($m.top + $ny), [int]$nw, [int]$nh)
}

function Invoke-WaitUntil($a) {
  $cond = [string]$a.condition
  $timeout = if ($null -ne $a.timeoutMs) { [int]$a.timeoutMs } else { 10000 }
  $minChanged = if ($null -ne $a.minChangedPct) { [double]$a.minChangedPct } else { 1.5 }
  $stableMs = if ($null -ne $a.stableMs) { [int]$a.stableMs } else { 400 }
  $m = $script:monitors[$script:selected]
  $winFilter = if ($null -ne $a.window) { [string]$a.window } else { $null }
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $result = @{ condition = $cond; matched = $false }
  $baseline = if ($cond -eq 'screen_changed') {
    $script:lastThumbs[[int]$m.id]
  } elseif ($cond -eq 'region_changed') {
    Get-RegionThumb $m $a.roi
  } else {
    $null
  }
  if ($cond -eq 'screen_changed' -or $cond -eq 'region_changed') {
    $result['baseline'] = if ($cond -eq 'screen_changed' -and $null -ne $baseline) { 'last_capture' } else { 'first_frame' }
  }
  $prev = $null
  $prevAt = 0
  $stableSince = $null
  $polls = 0
  while ($true) {
    $polls++
    $now = $sw.ElapsedMilliseconds
    if ($cond -eq 'window_title_contains') {
      $title = [EchoFlowWin.UiaHelper]::FindVisibleTitle([string]$a.text)
      if ($null -ne $title) { $result['matched'] = $true; $result['matchedTitle'] = $title }
    } elseif ($cond -eq 'element_appears') {
      $hit = $null
      try {
        $hit = [EchoFlowWin.UiaHelper]::FindByName($winFilter, [string]$a.text, [int]$m.left, [int]$m.top, [int]$m.width, [int]$m.height)
      } catch {
      }
      if ($null -ne $hit) {
        $result['matched'] = $true
        $result['element'] = @{ name = [string]$hit.name; controlType = [string]$hit.controlType; automationId = [string]$hit.automationId }
      }
    } elseif ($cond -eq 'screen_changed' -or $cond -eq 'region_changed') {
      $thumb = if ($cond -eq 'region_changed') { Get-RegionThumb $m $a.roi } else { Get-ScreenThumb $m }
      if ($null -eq $baseline) {
        $baseline = $thumb
      } else {
        $pct = [EchoFlowWin.Imaging]::DiffPct($baseline, $thumb)
        $result['changedPct'] = [Math]::Round($pct, 2)
        if ($pct -ge $minChanged) { $result['matched'] = $true }
      }
    } elseif ($cond -eq 'screen_stable' -or $cond -eq 'region_stable') {
      $thumb = if ($cond -eq 'region_stable') { Get-RegionThumb $m $a.roi } else { Get-ScreenThumb $m }
      if ($null -ne $prev) {
        $pct = [EchoFlowWin.Imaging]::DiffPct($prev, $thumb)
        $result['changedPct'] = [Math]::Round($pct, 2)
        if ($pct -lt 0.5) {
          if ($null -eq $stableSince) { $stableSince = $prevAt }
          if (($now - $stableSince) -ge $stableMs) { $result['matched'] = $true }
        } else {
          $stableSince = $null
        }
      }
      $prev = $thumb
      $prevAt = $now
    } else {
      throw "Unsupported wait_until condition: $cond"
    }
    if ($result['matched'] -or $sw.ElapsedMilliseconds -ge $timeout) { break }
    Start-Sleep -Milliseconds ([Math]::Max(1, [Math]::Min(175, $timeout - $sw.ElapsedMilliseconds)))
  }
  $result['status'] = if ($result['matched']) { 'matched' } else { 'timeout' }
  $result['polls'] = $polls
  $result['elapsedMs'] = [int]$sw.ElapsedMilliseconds
  return $result
}

function Sleep-Abortable([int]$ms) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds([Math]::Max(0, $ms))
  while ($true) {
    if (Test-AbortRequested) { return $true }
    $rem = [int][Math]::Ceiling(($deadline - [DateTime]::UtcNow).TotalMilliseconds)
    if ($rem -le 0) { return $false }
    Start-Sleep -Milliseconds ([Math]::Min(40, $rem))
  }
}

function Invoke-KeyUntil([uint16[]]$vks, $u, $m) {
  $cond = [string]$u.condition
  $mode = if ($null -ne $u.mode) { [string]$u.mode } else { 'pulse' }
  $maxMs = if ($null -ne $u.maxMs) { [Math]::Max(200, [Math]::Min(15000, [int]$u.maxMs)) } else { 8000 }
  $checkMs = if ($null -ne $u.checkEveryMs) { [Math]::Max(40, [Math]::Min(1000, [int]$u.checkEveryMs)) } else { 80 }
  $pulseMs = if ($null -ne $u.pulseMs) { [Math]::Max(30, [Math]::Min(500, [int]$u.pulseMs)) } else { 120 }
  $minChanged = if ($null -ne $u.minChangedPct) { [double]$u.minChangedPct } else { 1.5 }
  $stableMs = if ($null -ne $u.stableMs) { [int]$u.stableMs } else { 400 }
  $winFilter = if ($null -ne $u.window) { [string]$u.window } else { $null }

  $baseline = if ($cond -eq 'region_changed') {
    Get-RegionThumb $m $u.roi
  } elseif ($cond -eq 'screen_changed') {
    Get-ScreenThumb $m
  } else {
    $null
  }
  $prev = $null
  $prevAt = 0
  $stableSince = $null
  $polls = 0
  $heldMs = 0
  $matched = $false
  $reason = 'timeout'
  $result = @{ until = $true; condition = $cond; mode = $mode; matched = $false }
  $sw = [System.Diagnostics.Stopwatch]::StartNew()

  $evalStep = {
    $now = $sw.ElapsedMilliseconds
    if ($cond -eq 'window_title_contains') {
      $title = [EchoFlowWin.UiaHelper]::FindVisibleTitle([string]$u.text)
      if ($null -ne $title) { $result['matchedTitle'] = $title; return $true }
      return $false
    }
    if ($cond -eq 'element_appears') {
      $hit = $null
      try { $hit = [EchoFlowWin.UiaHelper]::FindByName($winFilter, [string]$u.text, [int]$m.left, [int]$m.top, [int]$m.width, [int]$m.height) } catch {}
      if ($null -ne $hit) {
        $result['element'] = @{ name = [string]$hit.name; controlType = [string]$hit.controlType; automationId = [string]$hit.automationId }
        return $true
      }
      return $false
    }
    if ($cond -eq 'screen_changed' -or $cond -eq 'region_changed') {
      $thumb = if ($cond -eq 'region_changed') { Get-RegionThumb $m $u.roi } else { Get-ScreenThumb $m }
      $pct = [EchoFlowWin.Imaging]::DiffPct($baseline, $thumb)
      $result['changedPct'] = [Math]::Round($pct, 2)
      return ($pct -ge $minChanged)
    }
    if ($cond -eq 'screen_stable' -or $cond -eq 'region_stable') {
      $thumb = if ($cond -eq 'region_stable') { Get-RegionThumb $m $u.roi } else { Get-ScreenThumb $m }
      $isHit = $false
      if ($null -ne $prev) {
        $pct = [EchoFlowWin.Imaging]::DiffPct($prev, $thumb)
        $result['changedPct'] = [Math]::Round($pct, 2)
        if ($pct -lt 0.5) {
          if ($null -eq $stableSince) { $stableSince = $prevAt }
          if (($now - $stableSince) -ge $stableMs) { $isHit = $true }
        } else {
          $stableSince = $null
        }
      }
      $prev = $thumb
      $prevAt = $now
      return $isHit
    }
    throw "Unsupported key.until condition: $cond"
  }

  if ($mode -eq 'hold') {
    $pressed = New-Object System.Collections.Generic.List[uint16]
    $holdStart = $null
    try {
      if (Test-AbortRequested) {
        $reason = 'aborted'
      } else {
        foreach ($vk in $vks) {
          Send-Inputs @((New-KeyInput $vk 0 0))
          $pressed.Add($vk)
        }
        $holdStart = $sw.ElapsedMilliseconds
        while ($true) {
          $rem = $maxMs - [int]$sw.ElapsedMilliseconds
          if ($rem -le 0) { $reason = 'timeout'; break }
          if (Sleep-Abortable ([Math]::Min($checkMs, $rem))) { $reason = 'aborted'; break }
          $polls++
          if (& $evalStep) { $matched = $true; $reason = 'condition_met'; break }
          if ($sw.ElapsedMilliseconds -ge $maxMs) { $reason = 'timeout'; break }
        }
      }
    } finally {
      if ($null -ne $holdStart) { $heldMs += ($sw.ElapsedMilliseconds - $holdStart) }
      for ($i = $pressed.Count - 1; $i -ge 0; $i--) {
        Send-Inputs @((New-KeyInput $pressed[$i] 0 2))
      }
    }
  } else {
    while ($true) {
      if (Test-AbortRequested) { $reason = 'aborted'; break }
      $rem = $maxMs - [int]$sw.ElapsedMilliseconds
      if ($rem -le 0) { $reason = 'timeout'; break }
      $pressed = New-Object System.Collections.Generic.List[uint16]
      $t0Pulse = $sw.ElapsedMilliseconds
      $abortedPulse = $false
      try {
        foreach ($vk in $vks) {
          Send-Inputs @((New-KeyInput $vk 0 0))
          $pressed.Add($vk)
        }
        $abortedPulse = Sleep-Abortable ([Math]::Min($pulseMs, $rem))
      } finally {
        $heldMs += ($sw.ElapsedMilliseconds - $t0Pulse)
        for ($i = $pressed.Count - 1; $i -ge 0; $i--) {
          Send-Inputs @((New-KeyInput $pressed[$i] 0 2))
        }
      }
      if ($abortedPulse) { $reason = 'aborted'; break }
      $rem = $maxMs - [int]$sw.ElapsedMilliseconds
      if ($rem -gt 0 -and (Sleep-Abortable ([Math]::Min($checkMs, $rem)))) { $reason = 'aborted'; break }
      $polls++
      if (& $evalStep) { $matched = $true; $reason = 'condition_met'; break }
      if ($sw.ElapsedMilliseconds -ge $maxMs) { $reason = 'timeout'; break }
    }
  }

  if ($reason -eq 'aborted') {
    throw 'Controle interrompido pelo usuário (Espaço).'
  }
  $result['matched'] = $matched
  $result['reason'] = $reason
  $result['status'] = if ($matched) { 'matched' } else { 'timeout' }
  $result['polls'] = $polls
  $result['heldMs'] = [int]$heldMs
  $result['elapsedMs'] = [int]$sw.ElapsedMilliseconds
  return $result
}

function Resolve-VirtualKey([string]$key) {
  $map = @{
    Enter = 0x0D; Tab = 0x09; Escape = 0x1B; Backspace = 0x08; Delete = 0x2E
    Left = 0x25; Up = 0x26; Right = 0x27; Down = 0x28; Home = 0x24; End = 0x23
    PageUp = 0x21; PageDown = 0x22
    Control = 0x11; Shift = 0x10; Alt = 0x12; Super = 0x5B; Space = 0x20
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
  $json = $payload | ConvertTo-Json -Compress -Depth 6
  if ($null -ne $image) {
    $json = $json.Substring(0, $json.Length - 1) + ',"image":"' + $image + '"}'
  }
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

function Invoke-Action($a) {
  $act = [string]$a.action
  $fmt = if ($null -ne $a.format -and [string]$a.format -eq 'jpeg') { 'jpeg' } else { 'png' }
  $quality = if ($null -ne $a.quality) { [int]$a.quality } else { 75 }
  $doCapture = ($null -eq $a.capture) -or [bool]$a.capture
  if ($act -eq 'open') {
    Initialize-Monitors
    $script:opened = $true
    $script:lastElements = @()
    $script:lastElementsMonitor = $null
    $script:hasLastElements = $false
    $script:coordSpaces = @{}
    $script:lastThumbs = @{}
    $initialMonitor = if ($null -ne $a.monitor) { $a.monitor } else { 0 }
    [void](Select-Monitor $initialMonitor)
    if (-not $doCapture) { return New-NoCaptureReply }
    return Capture-Screen $false $fmt $quality $a
  }
  if ($act -eq 'close' -or $act -eq 'stop') {
    if ($act -eq 'stop') { Release-HeldInputs }
    $script:opened = $false
    $script:monitors = @()
    $script:selected = 0
    $script:lastElements = @()
    $script:lastElementsMonitor = $null
    $script:hasLastElements = $false
    $script:coordSpaces = @{}
    $script:lastThumbs = @{}
    if ($act -eq 'stop') {
      return @{ ok = $true; stopped = $true; closed = $true; dpiAwareness = $script:dpiAwareness }
    }
    return @{ ok = $true; closed = $true; dpiAwareness = $script:dpiAwareness }
  }
  if (-not $script:opened) {
    throw 'Call open first'
  }
  if ($act -eq 'click_mark') {
    if ($null -eq $a.mark) {
      throw 'click_mark requires mark'
    }
    if (-not $script:hasLastElements -or $script:lastElements.Count -eq 0) {
      throw 'No elements captured; call elements first'
    }
    if ($null -ne $a.monitor -and [int]$a.monitor -ne [int]$script:lastElementsMonitor) {
      throw 'Last elements belong to a different monitor; call elements again'
    }
    $markNum = [int]$a.mark
    if ($markNum -lt 1 -or $markNum -gt $script:lastElements.Count) {
      throw "Mark $markNum out of range (1..$($script:lastElements.Count))"
    }
    [void](Select-Monitor $script:lastElementsMonitor)
    $targetEl = $script:lastElements[$markNum - 1]
    $glideMs = if ($null -ne $a.glideMs) { [int]$a.glideMs } else { 0 }
    Move-Pointer ([double]$targetEl.center.x) ([double]$targetEl.center.y) $null $true $glideMs
    Send-Inputs @((New-MouseInput 0x0002))
    try {
      Start-Sleep -Milliseconds 20
    } finally {
      Send-Inputs @((New-MouseInput 0x0004))
    }
    $settle = if ($null -ne $a.settleMs) { [int]$a.settleMs } elseif ($doCapture) { 150 } else { 0 }
    if ($settle -gt 0) { Start-Sleep -Milliseconds $settle }
    # Semantic anchor for task recording/replay self-healing.
    $target = @{ name = [string]$targetEl.name; controlType = [string]$targetEl.controlType; automationId = [string]$targetEl.automationId; windowTitle = [string]$script:lastElementsWindowTitle }
    $reply = if (-not $doCapture) { New-NoCaptureReply } else { Capture-Screen $false $fmt $quality $a }
    $reply['target'] = $target
    return $reply
  }
  if ($act -eq 'select_monitor') {
    if ($null -eq $a.monitor) {
      throw 'select_monitor requires monitor'
    }
    [void](Select-Monitor $a.monitor)
    if (-not $doCapture) { return New-NoCaptureReply }
    return Capture-Screen $false $fmt $quality $a
  } elseif ($null -ne $a.monitor) {
    [void](Select-Monitor $a.monitor)
  }
  if ($act -eq 'list_monitors') {
    if (-not $doCapture) { return New-NoCaptureReply }
    return Capture-Screen $false $fmt $quality $a
  }
  if ($act -eq 'elements') {
    $winFilter = if ($null -ne $a.window) { [string]$a.window } else { $null }
    $drawMarks = ($null -ne $a.marks -and [bool]$a.marks)
    $extracted = Extract-Elements $winFilter
    $reply = if ($doCapture) { Capture-Screen $drawMarks $fmt $quality $a } else { New-NoCaptureReply }
    $reply['elements'] = Get-ScaledElements $extracted.elements $script:monitors[$script:selected]
    $reply['elementsCount'] = $extracted.elements.Count
    $reply['windowTitle'] = $extracted.windowTitle
    return $reply
  }
  if ($act -eq 'screenshot') {
    $drawMarks = ($null -ne $a.marks -and [bool]$a.marks)
    if ($drawMarks -and (-not $script:hasLastElements -or $script:lastElementsMonitor -ne $script:selected)) {
      [void](Extract-Elements $null)
    }
    if (-not $doCapture) { return New-NoCaptureReply }
    return Capture-Screen $drawMarks $fmt $quality $a
  }
  $origin = $script:selected
  $dest = $origin
  if ($act -eq 'drag') {
    $dest = if ($null -ne $a.toMonitor) { $a.toMonitor } else { $origin }
    [void](Validate-Point $origin ([double]$a.x) ([double]$a.y))
    [void](Validate-Point $dest ([double]$a.toX) ([double]$a.toY))
    [void](Select-Monitor $origin)
  }
  $glideMs = if ($null -ne $a.glideMs) { [int]$a.glideMs } else { 0 }
  if ($act -in @('click', 'double_click', 'right_click', 'move', 'drag') -or ($act -eq 'scroll' -and $null -ne $a.x -and $null -ne $a.y)) {
    Move-Pointer ([double]$a.x) ([double]$a.y) $null $false $glideMs
  }
  $extraReply = $null
  $holdMs = 0
  if ($act -in @('click', 'double_click', 'right_click', 'drag')) {
    $downFlag = if ($act -eq 'right_click') { [uint32]0x0008 } else { [uint32]0x0002 }
    $upFlag = if ($act -eq 'right_click') { [uint32]0x0010 } else { [uint32]0x0004 }
    $count = if ($act -eq 'double_click') { 2 } else { 1 }
    for ($i = 0; $i -lt $count; $i++) {
      Send-Inputs @((New-MouseInput $downFlag))
      try {
        if ($act -eq 'drag') {
          if (Sleep-Abortable 30) { break }
          $cs = Get-CoordSpace $script:monitors[$origin]
          $nudge = if (([double]$a.x + 8) -lt $cs.width) { 8 } else { -[Math]::Min(8, [double]$a.x) }
          $nudgeGlide = if ($glideMs -gt 0) { [Math]::Min($glideMs, 80) } else { 0 }
          Move-Pointer ([double]$a.x + $nudge) ([double]$a.y) $origin $false $nudgeGlide
          if (Sleep-Abortable 40) { break }
          Move-Pointer ([double]$a.toX) ([double]$a.toY) $dest $false $glideMs
          if (Sleep-Abortable 40) { break }
        } else {
          [void](Sleep-Abortable 20)
        }
      } finally {
        Send-Inputs @((New-MouseInput $upFlag))
      }
    }
  } elseif ($act -eq 'type') {
    if ($null -ne $a.clearFirst -and [bool]$a.clearFirst) {
      Send-Chord @([uint16]0x11, [uint16]0x41)
      Send-Chord @([uint16]0x08)
    }
    Send-Text ([string]$a.text)
  } elseif ($act -eq 'key') {
    $vks = @()
    foreach ($k in $a.keys) {
      $vks += (Resolve-VirtualKey ([string]$k))
    }
    if ($null -ne $a.until) {
      $extraReply = Invoke-KeyUntil ([uint16[]]$vks) $a.until $script:monitors[$script:selected]
    } else {
      $holdMs = if ($null -ne $a.holdMs) { [Math]::Max(0, [Math]::Min(3000, [int]$a.holdMs)) } else { 0 }
      $repeat = if ($null -ne $a.repeat) { [Math]::Max(1, [Math]::Min(50, [int]$a.repeat)) } else { 1 }
      for ($r = 0; $r -lt $repeat; $r++) {
        Send-Chord ([uint16[]]$vks) $holdMs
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
  } elseif ($act -eq 'wait_until') {
    $extraReply = Invoke-WaitUntil $a
  }
  $readOnlyAction = $act -in @('screenshot', 'list_monitors', 'select_monitor', 'elements', 'wait', 'wait_until')
  $settleMs = if ($null -ne $a.settleMs) { [int]$a.settleMs } elseif (-not $doCapture -or $readOnlyAction -or ($act -eq 'key' -and ($holdMs -ge 80 -or $null -ne $a.until))) { 0 } else { 150 }
  if ($settleMs -gt 0) {
    Start-Sleep -Milliseconds $settleMs
  }
  if ($null -ne $a.expect -and $a.expect.kind -eq 'window_title_contains') {
    $fgTitle = Get-ForegroundWindowTitle
    if ($null -eq $fgTitle -or $fgTitle.IndexOf([string]$a.expect.text, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) {
      $failReply = Capture-Screen $false $fmt $quality $a
      $failReply['status'] = 'expectation_failed'
      $failReply['error'] = "Foreground window title '$fgTitle' did not contain '$($a.expect.text)'"
      return $failReply
    }
  }
  $reply = if ($doCapture) { Capture-Screen $false $fmt $quality $a } else { New-NoCaptureReply }
  if ($null -ne $extraReply) {
    foreach ($k in $extraReply.Keys) { $reply[$k] = $extraReply[$k] }
  }
  return $reply
}

if ($MyInvocation.InvocationName -ne '.' -and $env:ECHOFLOW_WIN32_LIB_ONLY -ne '1') {
  while ($null -ne ($line = [Console]::In.ReadLine())) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    try {
      $cmd = $line | ConvertFrom-Json
      $reply = Invoke-Action $cmd
      Write-Reply $reply
      if ([string]$cmd.action -eq 'stop') { break }
    } catch {
      $script:opened = $false
      $script:monitors = @()
      $script:selected = 0
      $script:lastElements = @()
      $script:lastElementsMonitor = $null
      $script:hasLastElements = $false
      Write-Reply @{ ok = $false; error = $_.Exception.Message; dpiAwareness = $script:dpiAwareness }
    }
  }
}
