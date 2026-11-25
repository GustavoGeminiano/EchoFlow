"""DeskLens-inspired 100% click-through blue glowing frame overlay for EchoFlow desktop sessions."""
import ctypes
import fcntl
from glob import glob
import math
import os
import signal
import struct
import sys
import threading
import time


def _arm_pdeathsig():
    """Ask the Linux kernel to send SIGTERM to this overlay if its parent dies (even via SIGKILL)."""
    if sys.platform != 'linux':
        return
    try:
        libc = ctypes.CDLL('libc.so.6')
        libc.prctl(1, signal.SIGTERM, 0, 0, 0)  # PR_SET_PDEATHSIG = 1
    except Exception:
        pass


def _parse_owner_pids():
    raw = os.environ.get('ECHOFLOW_OWNER_PIDS', '')
    pids = []
    self_pid = os.getpid()
    for part in raw.split(','):
        part = part.strip()
        if not part:
            continue
        try:
            pid = int(part)
        except ValueError:
            continue
        if pid > 1 and pid != self_pid and pid not in pids:
            pids.append(pid)
    return pids


def _is_pid_alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def _any_owner_dead(pids):
    return any(not _is_pid_alive(pid) for pid in pids)


def _write_abort_file(reason='abortedByUser'):
    abort_path = os.environ.get('ECHOFLOW_ABORT_FILE', '').strip()
    if not abort_path:
        return
    try:
        parent = os.path.dirname(abort_path)
        if parent:
            os.makedirs(parent, exist_ok=True)
        with open(abort_path, 'w', encoding='utf-8') as f:
            f.write(f'{reason}\n')
    except OSError:
        pass


_arm_pdeathsig()


def _ensure_x11_auth():
    if not os.environ.get('DISPLAY'):
        return
    if not os.environ.get('GDK_BACKEND'):
        os.environ['GDK_BACKEND'] = 'x11'
    if os.environ.get('XAUTHORITY') and os.path.exists(os.environ['XAUTHORITY']):
        return
    runtime_dir = os.environ.get('XDG_RUNTIME_DIR') or f'/run/user/{os.getuid()}'
    for pattern in (os.path.join(runtime_dir, '.mutter-Xwaylandauth.*'), os.path.expanduser('~/.Xauthority')):
        for path in sorted(glob(pattern)):
            if os.path.exists(path):
                os.environ['XAUTHORITY'] = path
                return


_ensure_x11_auth()

import gi

gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
from gi.repository import Gdk, GLib, Gtk

try:
    from gi.repository import GLibUnix
except Exception:
    GLibUnix = None

if Gdk.Display.get_default() is None and os.environ.get('GDK_BACKEND') == 'x11' and os.environ.get('WAYLAND_DISPLAY'):
    os.environ['GDK_BACKEND'] = 'wayland'
    Gdk.DisplayManager.get().open_display(os.environ['WAYLAND_DISPLAY'])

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
        x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        x11.XKeysymToKeycode.restype = ctypes.c_uint8
        x11.XQueryKeymap.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
        x11.XQueryKeymap.restype = ctypes.c_int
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


def _is_virtual_input_device(dev_path):
    base = os.path.basename(dev_path)
    sys_dev = f'/sys/class/input/{base}/device'
    try:
        with open(f'{sys_dev}/id/bustype', 'r', encoding='utf-8') as f:
            if f.read().strip().lower() == '0006':  # BUS_VIRTUAL
                return True
    except OSError:
        pass
    try:
        with open(f'{sys_dev}/name', 'r', encoding='utf-8') as f:
            name = f.read().strip().lower()
        for tok in ('virtual', 'uinput', 'mutter', 'libei', 'ydotool', 'xdotool', 'remote desktop', 'echoflow'):
            if tok in name:
                return True
    except OSError:
        pass
    return False


def _start_evdev_space_watcher(on_space, should_ignore=None):
    """Best-effort physical KEY_SPACE watcher across /dev/input/event* when readable (e.g. `input` group / ACL)."""
    EV_KEY = 0x01
    KEY_SPACE = 57
    EVIOCGBIT_KEY = 0x80604521  # _IOC(_IOC_READ, 'E', 0x20 + EV_KEY, 96)
    EVENT_FMT = 'llHHi'
    EVENT_SIZE = struct.calcsize(EVENT_FMT)
    fds = []

    for dev_path in sorted(glob('/dev/input/event*')):
        if _is_virtual_input_device(dev_path):
            continue
        fd = None
        try:
            fd = os.open(dev_path, os.O_RDONLY | os.O_NONBLOCK)
            buf = bytearray(96)
            fcntl.ioctl(fd, EVIOCGBIT_KEY, buf, True)
            if not (buf[KEY_SPACE // 8] & (1 << (KEY_SPACE % 8))):
                os.close(fd)
                continue
            fds.append(fd)
        except OSError:
            if fd is not None:
                try:
                    os.close(fd)
                except OSError:
                    pass

    if not fds:
        return []

    def on_event(source, condition):
        if condition & (GLib.IO_HUP | GLib.IO_ERR):
            return False
        try:
            data = os.read(source, EVENT_SIZE * 16)
        except BlockingIOError:
            return True
        except OSError:
            return False
        for off in range(0, len(data) - EVENT_SIZE + 1, EVENT_SIZE):
            _sec, _usec, ev_type, code, value = struct.unpack_from(EVENT_FMT, data, off)
            if ev_type == EV_KEY and code == KEY_SPACE and value == 1:
                if callable(should_ignore) and should_ignore():
                    continue
                on_space()
                return False
        return True

    for fd in fds:
        GLib.io_add_watch(fd, GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, on_event)
    return fds


def _start_x11_space_watcher(on_space, should_ignore=None):
    """Best-effort X11/XWayland Space watcher without root/input group when evdev is unreadable."""
    if not X11_LIB or not os.environ.get('DISPLAY'):
        return None
    dpy = X11_LIB.XOpenDisplay(None)
    if not dpy:
        return None
    keycode = X11_LIB.XKeysymToKeycode(dpy, 0x0020)
    if not keycode:
        X11_LIB.XCloseDisplay(dpy)
        return None
    buf = ctypes.create_string_buffer(32)
    X11_LIB.XQueryKeymap(dpy, buf)
    byte_idx = keycode >> 3
    bit_mask = 1 << (keycode & 7)
    was_pressed = bool(buf.raw[byte_idx] & bit_mask)

    def poll():
        nonlocal was_pressed
        X11_LIB.XQueryKeymap(dpy, buf)
        pressed = bool(buf.raw[byte_idx] & bit_mask)
        if pressed and not was_pressed:
            was_pressed = True
            if callable(should_ignore) and should_ignore():
                return True
            on_space()
            return False
        was_pressed = pressed
        return True

    GLib.timeout_add(50, poll)
    return dpy


def build_static_css():
    return (
        "window, window.echoflow-window { background-color: rgba(0, 0, 0, 0); }\n"
        ".echoflow-edge-top {\n"
        "  background-image: linear-gradient(to bottom, rgba(59, 130, 246, 0.96) 0px, rgba(59, 130, 246, 0.96) 4px, rgba(96, 165, 250, 0.44) 4px, rgba(37, 99, 235, 0.0) 100%);\n"
        "}\n"
        ".echoflow-edge-bottom {\n"
        "  background-image: linear-gradient(to top, rgba(59, 130, 246, 0.96) 0px, rgba(59, 130, 246, 0.96) 4px, rgba(96, 165, 250, 0.44) 4px, rgba(37, 99, 235, 0.0) 100%);\n"
        "}\n"
        ".echoflow-edge-left {\n"
        "  background-image: linear-gradient(to right, rgba(59, 130, 246, 0.96) 0px, rgba(59, 130, 246, 0.96) 4px, rgba(96, 165, 250, 0.44) 4px, rgba(37, 99, 235, 0.0) 100%);\n"
        "}\n"
        ".echoflow-edge-right {\n"
        "  background-image: linear-gradient(to left, rgba(59, 130, 246, 0.96) 0px, rgba(59, 130, 246, 0.96) 4px, rgba(96, 165, 250, 0.44) 4px, rgba(37, 99, 235, 0.0) 100%);\n"
        "}\n"
        ".echoflow-pill {\n"
        "  background-color: rgba(24, 24, 27, 0.90);\n"
        "  border: 1px solid rgba(96, 165, 250, 0.72);\n"
        "  border-radius: 9999px;\n"
        "  padding: 4px 14px;\n"
        "  margin-top: 0;\n"
        "}\n"
        ".echoflow-dot {\n"
        "  background-color: rgba(96, 165, 250, 0.96);\n"
        "  border-radius: 9999px;\n"
        "  min-width: 8px;\n"
        "  min-height: 8px;\n"
        "}\n"
        ".echoflow-label {\n"
        "  color: rgba(244, 244, 245, 0.96);\n"
        "  font-weight: 600;\n"
        "  font-size: 12px;\n"
        "}\n"
    ).encode('utf-8')


def _make_popup_window():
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
    return win


def make_edge_window(x, y, width, height, css_class):
    win = _make_popup_window()
    box = Gtk.Box()
    box.get_style_context().add_class(css_class)
    box.set_hexpand(True)
    box.set_vexpand(True)
    win.add(box)
    win.set_default_size(max(1, width), max(1, height))
    win.resize(max(1, width), max(1, height))
    win.move(x, y)
    win.connect('realize', lambda w, wx=x, wy=y: (apply_click_through(w), w.move(wx, wy)))
    win.connect('map-event', lambda w, _e: apply_click_through(w))
    win.show_all()
    apply_click_through(win)
    return win


def make_monitor_overlays(geometry, label_text, show_pill=True):
    thickness = min(22, max(8, min(geometry.width, geometry.height) // 12))
    edge_windows = [
        make_edge_window(geometry.x, geometry.y, geometry.width, thickness, 'echoflow-edge-top'),
        make_edge_window(geometry.x, geometry.y + geometry.height - thickness, geometry.width, thickness, 'echoflow-edge-bottom'),
        make_edge_window(geometry.x, geometry.y + 4, thickness, max(1, geometry.height - 8), 'echoflow-edge-left'),
        make_edge_window(geometry.x + geometry.width - thickness, geometry.y + 4, thickness, max(1, geometry.height - 8), 'echoflow-edge-right'),
    ]

    pill_win = None
    if show_pill and geometry.width >= 280:
        pill_win = _make_popup_window()
        pill = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        pill.get_style_context().add_class('echoflow-pill')

        dot = Gtk.Box()
        dot.get_style_context().add_class('echoflow-dot')
        dot.set_valign(Gtk.Align.CENTER)

        lbl = Gtk.Label(label=label_text)
        lbl.get_style_context().add_class('echoflow-label')

        pill.pack_start(dot, False, False, 0)
        pill.pack_start(lbl, False, False, 0)
        pill_win.add(pill)
        _, nat = pill_win.get_preferred_size()
        pill_w = max(120, nat.width)
        px = geometry.x + max(0, (geometry.width - pill_w) // 2)
        py = geometry.y + 10
        pill_win.move(px, py)
        pill_win.connect(
            'realize',
            lambda w, gx=geometry.x, gw=geometry.width, wy=py, mw=pill_w: (
                apply_click_through(w),
                w.move(gx + max(0, (gw - max(mw, w.get_allocated_width())) // 2), wy),
            ),
        )
        pill_win.connect('map-event', lambda w, _e: apply_click_through(w))
        pill_win.show_all()
        apply_click_through(pill_win)

    return edge_windows, pill_win


def main():
    display = Gdk.Display.get_default()
    if display is None:
        return 0

    exited = False
    start_ppid = os.getppid()
    owner_pids = _parse_owner_pids()
    ignore_space_until = 0.0
    stdin_buf = b''

    def should_ignore_space():
        return time.monotonic() < ignore_space_until

    def force_quit():
        timer = threading.Timer(0.5, lambda: os._exit(0))
        timer.daemon = True
        timer.start()
        Gtk.main_quit()

    def trigger_exit():
        nonlocal exited
        if exited:
            return
        exited = True
        _write_abort_file('abortedByUser')
        try:
            sys.stdout.write('abort\n')
            sys.stdout.flush()
        except OSError:
            pass
        force_quit()

    def quit_quietly(*_args):
        force_quit()
        return False

    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        try:
            if GLibUnix is not None and hasattr(GLibUnix, 'signal_add'):
                GLibUnix.signal_add(GLib.PRIORITY_HIGH, sig, quit_quietly)
            else:
                signal.signal(sig, lambda *_: GLib.idle_add(force_quit))
        except Exception:
            signal.signal(sig, lambda *_: GLib.idle_add(force_quit))

    def check_parent():
        if (start_ppid > 1 and os.getppid() != start_ppid) or _any_owner_dead(owner_pids):
            force_quit()
            return False
        return True

    GLib.timeout_add(300, check_parent)

    evdev_fds = _start_evdev_space_watcher(trigger_exit, should_ignore_space)
    x11_dpy = None if evdev_fds else _start_x11_space_watcher(trigger_exit, should_ignore_space)
    if evdev_fds:
        default_label = 'EchoFlow • Controlando tela · Espaço para sair'
    elif x11_dpy:
        default_label = 'EchoFlow • Controlando tela · Espaço (no app) para sair'
    else:
        default_label = 'EchoFlow • Controlando tela'
    label = os.environ.get('ECHOFLOW_OVERLAY_LABEL', default_label)

    screen = display.get_default_screen()
    css_provider = Gtk.CssProvider()
    css_provider.load_from_data(build_static_css())
    Gtk.StyleContext.add_provider_for_screen(
        screen,
        css_provider,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
    )

    edge_windows = []
    pill_windows = []
    n_monitors = max(1, display.get_n_monitors())
    for i in range(n_monitors):
        monitor = display.get_monitor(i)
        if monitor is not None:
            geom = monitor.get_geometry()
            edges, pill_win = make_monitor_overlays(geom, label, show_pill=True)
            edge_windows.extend(edges)
            if pill_win is not None:
                pill_windows.append(pill_win)

    start = time.monotonic()

    def on_tick():
        elapsed = time.monotonic() - start
        pulse = 0.5 - 0.5 * math.cos(2.0 * math.pi * (elapsed % 2.5) / 2.5)
        opacity = 0.68 + 0.32 * pulse
        for w in edge_windows:
            Gtk.Widget.set_opacity(w, opacity)
        return True

    GLib.timeout_add(120, on_tick)

    if not sys.stdin.isatty():
        def on_stdin(source, condition):
            nonlocal ignore_space_until, stdin_buf
            if condition & (GLib.IO_HUP | GLib.IO_ERR):
                force_quit()
                return False
            try:
                data = os.read(source, 1024)
            except OSError:
                force_quit()
                return False
            if not data:
                force_quit()
                return False
            stdin_buf += data
            while b'\n' in stdin_buf:
                raw_line, stdin_buf = stdin_buf.split(b'\n', 1)
                line = raw_line.decode('utf-8', errors='replace').strip().lower()
                if not line:
                    continue
                if line.startswith('ignore_space'):
                    parts = line.split()
                    dur = 0.45
                    if len(parts) > 1:
                        try:
                            dur = float(parts[1])
                        except ValueError:
                            dur = 0.45
                    dur = max(0.05, min(3.0, dur))
                    ignore_space_until = max(ignore_space_until, time.monotonic() + dur)
                elif 'stop' in line or 'quit' in line:
                    force_quit()
                    return False
            return True

        GLib.io_add_watch(sys.stdin.fileno(), GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, on_stdin)

    try:
        Gtk.main()
    finally:
        for fd in evdev_fds:
            try:
                os.close(fd)
            except OSError:
                pass
        if x11_dpy:
            try:
                X11_LIB.XCloseDisplay(x11_dpy)
            except Exception:
                pass
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
