"""Linux best-effort window focus/raise helper matching win-raise.ps1 CLI."""
import argparse
import os
import shutil
import subprocess
import sys
import time


def _try_window_bridge(title: str) -> bool:
    try:
        import json
        import gi
        gi.require_version('Gio', '2.0')
        from gi.repository import Gio, GLib
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        res = bus.call_sync(
            'org.echoflow.WindowBridge',
            '/org/gnome/Shell/Extensions/WindowBridge',
            'org.echoflow.WindowBridge',
            'ListWindows',
            None,
            GLib.VariantType('(s)'),
            Gio.DBusCallFlags.NONE,
            300,
            None,
        )
        wins = json.loads(res.unpack()[0] or '[]')
        q = title.lower()
        for w in wins:
            if q in (w.get('title') or '').lower():
                bus.call_sync(
                    'org.echoflow.WindowBridge',
                    '/org/gnome/Shell/Extensions/WindowBridge',
                    'org.echoflow.WindowBridge',
                    'FocusWindow',
                    GLib.Variant('(u)', (int(w['id']),)),
                    None,
                    Gio.DBusCallFlags.NONE,
                    300,
                    None,
                )
                return True
    except Exception:
        pass
    return False


def _try_x11_tools(title: str) -> bool:
    if shutil.which('wmctrl'):
        try:
            r = subprocess.run(['wmctrl', '-l'], capture_output=True, text=True, timeout=1.5)
            if r.returncode == 0 and any(title.lower() in line.lower() for line in r.stdout.splitlines()):
                subprocess.run(['wmctrl', '-a', title], capture_output=True, timeout=1.5)
                return True
        except Exception:
            pass
    if shutil.which('xdotool'):
        try:
            r = subprocess.run(['xdotool', 'search', '--name', title], capture_output=True, text=True, timeout=1.5)
            wids = [w.strip() for w in r.stdout.splitlines() if w.strip()]
            if r.returncode == 0 and wids:
                subprocess.run(['xdotool', 'windowactivate', wids[0]], capture_output=True, timeout=1.5)
                return True
        except Exception:
            pass
    return False


def _try_atspi(title: str) -> bool:
    if not (os.environ.get('DISPLAY') or os.environ.get('WAYLAND_DISPLAY')):
        return False
    try:
        import gi
        gi.require_version('Atspi', '2.0')
        from gi.repository import Atspi
        desktop = Atspi.get_desktop(0)
        q = title.lower()
        win_roles = {Atspi.Role.FRAME, Atspi.Role.WINDOW, Atspi.Role.DIALOG}
        for i in range(desktop.get_child_count()):
            app = desktop.get_child_at_index(i)
            if app is None:
                continue
            for j in range(app.get_child_count()):
                child = app.get_child_at_index(j)
                if child is None:
                    continue
                try:
                    if child.get_role() in win_roles and q in (child.get_name() or '').lower():
                        Atspi.Component.grab_focus(child)
                        return True
                except Exception:
                    continue
    except Exception:
        pass
    return False


def raise_window(title: str, timeout_ms: int = 3000) -> bool:
    deadline = time.monotonic() + (max(100, timeout_ms) / 1000.0)
    while True:
        if _try_window_bridge(title) or _try_x11_tools(title) or _try_atspi(title):
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.2)


def main() -> int:
    parser = argparse.ArgumentParser(description='Raise/focus a window by title on Linux (best-effort).')
    parser.add_argument('-Title', '--title', required=True, help='Substring of window title to raise')
    parser.add_argument('-Once', '--once', action='store_true', help='Compatibility flag matching win-raise.ps1')
    parser.add_argument('--timeout-ms', type=int, default=3000, help='Polling timeout in ms (default 3000)')
    parser.add_argument('--best-effort', action='store_true', help='Exit 0 even if window cannot be focused')
    args, _ = parser.parse_known_args()
    if raise_window(args.title, args.timeout_ms):
        print('ok')
        return 0
    if args.best_effort:
        return 0
    print(f'Window not found: {args.title}', file=sys.stderr)
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
