"""DeskLens-inspired click-through blue glowing frame overlay for EchoFlow desktop sessions."""
import ctypes
import math
import os
import sys
import time

# Prefer XWayland when DISPLAY is available so override-redirect POPUP windows can span exact monitor geometry.
if os.environ.get('DISPLAY') and not os.environ.get('GDK_BACKEND'):
    os.environ['GDK_BACKEND'] = 'x11'

import gi

gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
from gi.repository import Gdk, GLib, Gtk

try:
    gi.require_version('GdkX11', '3.0')
    from gi.repository import GdkX11
except Exception:
    GdkX11 = None


def _load_xshape():
    if not GdkX11:
        return None, None
    try:
        x11 = ctypes.CDLL('libX11.so.6')
        xext = ctypes.CDLL('libXext.so.6')
        x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
        x11.XOpenDisplay.restype = ctypes.c_void_p
        x11.XFlush.argtypes = [ctypes.c_void_p]
        x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
        xext.XShapeCombineRectangles.argtypes = [
            ctypes.c_void_p,
            ctypes.c_ulong,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_void_p,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
        ]
        return x11, xext
    except OSError:
        return None, None


X11_LIB, XEXT_LIB = _load_xshape()
SHAPE_INPUT = 2
SHAPE_SET = 0


def apply_click_through(win):
    gdk_win = win.get_window()
    if gdk_win is None:
        return
    try:
        gdk_win.set_pass_through(True)
    except Exception:
        pass
    if X11_LIB and XEXT_LIB and GdkX11 and isinstance(gdk_win, GdkX11.X11Window):
        dpy = X11_LIB.XOpenDisplay(None)
        if dpy:
            try:
                xid = gdk_win.get_xid()
                XEXT_LIB.XShapeCombineRectangles(dpy, xid, SHAPE_INPUT, 0, 0, None, 0, SHAPE_SET, 0)
                X11_LIB.XFlush(dpy)
            finally:
                X11_LIB.XCloseDisplay(dpy)


def build_css(pulse):
    # Match DeskLens .lens-frame 2.5s pulse: #3b82f6 (59,130,246) -> #60a5fa (96,165,250)
    r = round(59 + (96 - 59) * pulse)
    g = round(130 + (165 - 130) * pulse)
    b = round(246 + (250 - 246) * pulse)
    border_a = 0.72 + 0.25 * pulse
    glow1_a = 0.35 + 0.20 * pulse
    glow2_a = 0.16 + 0.18 * pulse
    return (
        f"window, window.echoflow-window {{ background-color: rgba(0, 0, 0, 0); }}\n"
        f".echoflow-frame {{\n"
        f"  background-color: rgba(0, 0, 0, 0);\n"
        f"  border: 4px solid rgba({r}, {g}, {b}, {border_a:.3f});\n"
        f"  box-shadow: inset 0 0 22px rgba({r}, {g}, {b}, {glow1_a:.3f}), inset 0 0 64px rgba(37, 99, 235, {glow2_a:.3f});\n"
        f"}}\n"
        f".echoflow-pill {{\n"
        f"  background-color: rgba(24, 24, 27, 0.88);\n"
        f"  border: 1px solid rgba({r}, {g}, {b}, 0.70);\n"
        f"  border-radius: 9999px;\n"
        f"  padding: 4px 14px;\n"
        f"  margin-top: 10px;\n"
        f"}}\n"
        f".echoflow-dot {{\n"
        f"  background-color: rgba({r}, {g}, {b}, 0.96);\n"
        f"  border-radius: 9999px;\n"
        f"  min-width: 8px;\n"
        f"  min-height: 8px;\n"
        f"}}\n"
        f".echoflow-label {{\n"
        f"  color: rgba(244, 244, 245, 0.96);\n"
        f"  font-weight: 600;\n"
        f"  font-size: 12px;\n"
        f"}}\n"
    ).encode('utf-8')


def make_monitor_overlay(geometry, label_text, show_pill=True):
    win = Gtk.Window(type=Gtk.WindowType.POPUP)
    win.get_style_context().add_class('echoflow-window')
    win.set_decorated(False)
    win.set_app_paintable(True)
    win.set_accept_focus(False)
    win.set_focus_on_map(False)
    win.set_keep_above(True)
    win.set_skip_taskbar_hint(True)
    win.set_skip_pager_hint(True)

    screen = win.get_screen()
    visual = screen.get_rgba_visual()
    if visual is not None:
        win.set_visual(visual)

    frame = Gtk.Box()
    frame.get_style_context().add_class('echoflow-frame')
    frame.set_hexpand(True)
    frame.set_vexpand(True)

    overlay = Gtk.Overlay()
    overlay.add(frame)

    if show_pill and geometry.width >= 280:
        pill = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        pill.get_style_context().add_class('echoflow-pill')
        pill.set_halign(Gtk.Align.CENTER)
        pill.set_valign(Gtk.Align.START)

        dot = Gtk.Box()
        dot.get_style_context().add_class('echoflow-dot')
        dot.set_valign(Gtk.Align.CENTER)

        lbl = Gtk.Label(label=label_text)
        lbl.get_style_context().add_class('echoflow-label')

        pill.pack_start(dot, False, False, 0)
        pill.pack_start(lbl, False, False, 0)
        overlay.add_overlay(pill)
        overlay.set_overlay_pass_through(pill, True)

    win.add(overlay)
    win.set_default_size(geometry.width, geometry.height)
    win.resize(geometry.width, geometry.height)
    win.move(geometry.x, geometry.y)

    win.connect('realize', lambda w: (apply_click_through(w), w.move(geometry.x, geometry.y)))
    win.connect('map-event', lambda w, _e: apply_click_through(w))
    win.connect('size-allocate', lambda w, _a: apply_click_through(w))
    win.show_all()
    apply_click_through(win)
    return win


def main():
    label = os.environ.get('ECHOFLOW_OVERLAY_LABEL', 'EchoFlow • Controlando tela')
    display = Gdk.Display.get_default()
    if display is None:
        return 0

    screen = display.get_default_screen()
    css_provider = Gtk.CssProvider()
    css_provider.load_from_data(build_css(0.5))
    Gtk.StyleContext.add_provider_for_screen(
        screen,
        css_provider,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
    )

    windows = []
    n_monitors = max(1, display.get_n_monitors())
    for i in range(n_monitors):
        monitor = display.get_monitor(i)
        if monitor is not None:
            geom = monitor.get_geometry()
            windows.append(make_monitor_overlay(geom, label, show_pill=True))

    start = time.monotonic()

    def on_tick():
        elapsed = time.monotonic() - start
        pulse = 0.5 - 0.5 * math.cos(2.0 * math.pi * (elapsed % 2.5) / 2.5)
        css_provider.load_from_data(build_css(pulse))
        return True

    GLib.timeout_add(80, on_tick)

    if not sys.stdin.isatty():
        def on_stdin(source, condition):
            if condition & (GLib.IO_HUP | GLib.IO_ERR):
                Gtk.main_quit()
                return False
            data = os.read(source, 1024)
            if not data or b'stop' in data.lower() or b'quit' in data.lower():
                Gtk.main_quit()
                return False
            return True

        GLib.io_add_watch(sys.stdin.fileno(), GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, on_stdin)

    Gtk.main()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
