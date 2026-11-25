#!/usr/bin/env python3
"""Janela nativa independente do EchoFlow usando GTK 3 + WebKit2GTK (sem Chrome)."""

import argparse
import ctypes
import json
import os
import signal
import sys
from urllib.parse import urlparse


def _arm_pdeathsig():
    if sys.platform != 'linux':
        return
    try:
        ctypes.CDLL('libc.so.6').prctl(1, signal.SIGTERM, 0, 0, 0)
    except Exception:
        pass


_arm_pdeathsig()


def check_runtime():
    try:
        import gi
        gi.require_version('Gtk', '3.0')
        gi.require_version('WebKit2', '4.1')
        from gi.repository import Gtk, WebKit2  # noqa: F401
        return True, 'webkit2gtk-4.1'
    except Exception as exc:
        return False, str(exc)


def parse_loopback_origin(raw_url: str):
    try:
        parsed = urlparse(raw_url)
        if parsed.scheme not in ('http', 'https'):
            return None
        host = (parsed.hostname or '').strip('[]').lower()
        if host not in ('127.0.0.1', 'localhost', '::1'):
            return None
        port = parsed.port or (443 if parsed.scheme == 'https' else 80)
        return (parsed.scheme, host, port)
    except Exception:
        return None


def is_loopback_url(raw_url: str) -> bool:
    return parse_loopback_origin(raw_url) is not None


def same_origin(raw_url: str, allowed_origin) -> bool:
    parsed = parse_loopback_origin(raw_url)
    return parsed is not None and parsed == allowed_origin


def main():
    parser = argparse.ArgumentParser(description='EchoFlow Native Window Host')
    parser.add_argument('--check', action='store_true', help='Verifica se GTK3 + WebKit2 4.1 estão disponíveis')
    parser.add_argument('--url', default='', help='URL local loopback do servidor EchoFlow')
    parser.add_argument('--title', default='EchoFlow', help='Título da janela')
    parser.add_argument('--icon', default='', help='Caminho opcional para ícone SVG/PNG')
    parser.add_argument('--width', type=int, default=1180)
    parser.add_argument('--height', type=int, default=800)
    args = parser.parse_args()

    ok, detail = check_runtime()
    if args.check:
        print(json.dumps({'ok': ok, 'backend': detail if ok else None, 'error': None if ok else detail}))
        sys.exit(0 if ok else 1)

    if not ok:
        print(f'WebKit2GTK indisponível: {detail}', file=sys.stderr)
        sys.exit(2)

    allowed_origin = parse_loopback_origin(args.url)
    if not allowed_origin:
        print('URL inválida: apenas endereços loopback locais são permitidos.', file=sys.stderr)
        sys.exit(2)

    import gi
    gi.require_version('Gtk', '3.0')
    gi.require_version('WebKit2', '4.1')
    from gi.repository import Gdk, GdkPixbuf, Gio, GLib, Gtk, WebKit2
    try:
        from gi.repository import GLibUnix
    except Exception:
        GLibUnix = None

    GLib.set_prgname('echoflow')
    GLib.set_application_name('EchoFlow')

    # Keep sandboxed standalone desktop window self-contained without hardware compositing artifacts on Wayland VMs.
    if (
        os.environ.get('WAYLAND_DISPLAY')
        and os.environ.get('ECHOFLOW_WEBKIT_DMABUF') != '1'
        and 'WEBKIT_DISABLE_DMABUF_RENDERER' not in os.environ
    ):
        os.environ.setdefault('WEBKIT_DISABLE_DMABUF_RENDERER', '1')

    win = Gtk.Window(title=args.title)
    win.set_default_size(max(860, args.width), max(600, args.height))
    win.set_position(Gtk.WindowPosition.CENTER)
    win.set_wmclass('EchoFlow', 'EchoFlow')

    if args.icon and os.path.isfile(args.icon):
        try:
            pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(args.icon, 64, 64, True)
            win.set_icon(pixbuf)
        except Exception:
            pass

    bg_rgba = Gdk.RGBA()
    bg_rgba.parse('#060b16')

    context = WebKit2.WebContext.new_ephemeral()
    webview = WebKit2.WebView.new_with_context(context)
    webview.set_background_color(bg_rgba)

    settings = webview.get_settings()
    settings.set_enable_developer_extras(os.environ.get('ECHOFLOW_DEVTOOLS') == '1')
    settings.set_enable_javascript(True)
    settings.set_enable_page_cache(False)

    def on_decide_policy(_view, decision, decision_type):
        if decision_type in (
            WebKit2.PolicyDecisionType.NAVIGATION_ACTION,
            WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION,
        ):
            nav = decision.get_navigation_action()
            uri = nav.get_request().get_uri() if nav and nav.get_request() else ''
            if uri and not same_origin(uri, allowed_origin):
                decision.ignore()
                parsed_ext = urlparse(uri)
                is_user_nav = decision_type == WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION or (
                    nav is not None and hasattr(nav, 'is_user_gesture') and nav.is_user_gesture()
                )
                if is_user_nav and parsed_ext.scheme in ('http', 'https'):
                    try:
                        Gio.AppInfo.launch_default_for_uri(uri, None)
                    except Exception:
                        pass
                return True
        return False

    webview.connect('decide-policy', on_decide_policy)

    win.add(webview)
    win.connect('destroy', Gtk.main_quit)
    start_ppid = os.getppid()

    def quit_quietly(*_args):
        Gtk.main_quit()
        return False

    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        try:
            if GLibUnix is not None and hasattr(GLibUnix, 'signal_add'):
                GLibUnix.signal_add(GLib.PRIORITY_HIGH, sig, quit_quietly)
            else:
                signal.signal(sig, lambda *_: GLib.idle_add(Gtk.main_quit))
        except Exception:
            signal.signal(sig, lambda *_: GLib.idle_add(Gtk.main_quit))

    def check_parent():
        if start_ppid > 1 and os.getppid() != start_ppid:
            Gtk.main_quit()
            return False
        return True

    GLib.timeout_add_seconds(2, check_parent)

    def signal_ready():
        sys.stdout.write('ECHOFLOW_NATIVE_READY\n')
        sys.stdout.flush()
        return False

    win.show_all()
    webview.load_uri(args.url)
    GLib.idle_add(signal_ready)
    Gtk.main()


if __name__ == '__main__':
    main()
