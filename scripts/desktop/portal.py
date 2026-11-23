"""Ubuntu Wayland worker. JSON lines on stdin/stdout; no shell commands."""
import base64
import json
import os
import subprocess
import sys
import time
import uuid
import gi

gi.require_version('Gst', '1.0')
from gi.repository import Gio, GLib, Gst

Gst.init(None)
BUS = 'org.freedesktop.portal.Desktop'
PATH = '/org/freedesktop/portal/desktop'
RD = 'org.freedesktop.portal.RemoteDesktop'
SC = 'org.freedesktop.portal.ScreenCast'
NOTIFICATIONS_BUS = 'org.freedesktop.Notifications'
NOTIFICATIONS_PATH = '/org/freedesktop/Notifications'


class Desktop:
    def __init__(self):
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.session = None
        self.monitors = []
        self.selected = 0
        self.fd = None
        self.overlay_proc = None
        self.permission_persisted = False
        self.restored_without_prompt = False
        self._notify_on_close = False

    def call(self, interface, method, signature, args, path=PATH):
        return self.bus.call_sync(BUS, path, interface, method, GLib.Variant(signature, args),
                                  None, Gio.DBusCallFlags.NONE, 5000, None).unpack()

    def request(self, interface, method, signature, args):
        token = 'echoflow_' + uuid.uuid4().hex
        args[-1]['handle_token'] = GLib.Variant('s', token)
        sender = self.bus.get_unique_name()[1:].replace('.', '_')
        path = PATH + '/request/' + sender + '/' + token
        loop, response = GLib.MainLoop(), []
        def received(*signal):
            response.append(signal[-2].unpack())
            loop.quit()
        subscription = self.bus.signal_subscribe(BUS, 'org.freedesktop.portal.Request', 'Response',
                                                path, None, Gio.DBusSignalFlags.NONE, received, None)
        timer = GLib.timeout_add_seconds(45, lambda: (loop.quit(), False)[1])
        try:
            self.call(interface, method, signature, tuple(args))
            if not response:
                loop.run()
            if not response:
                try:
                    self.call('org.freedesktop.portal.Request', 'Close', '()', (), path)
                except GLib.Error:
                    pass
                raise RuntimeError('Portal consent timed out; open again and accept the Ubuntu dialog')
            code, result = response[0]
            if code != 0:
                raise RuntimeError(f'Portal permission cancelled or denied (response {code})')
            return result
        finally:
            self.bus.signal_unsubscribe(subscription)
            if GLib.MainContext.default().find_source_by_id(timer):
                GLib.source_remove(timer)

    def _persist_enabled(self):
        return os.environ.get('ECHOFLOW_PORTAL_PERSIST', '1') != '0'

    def _token_path(self):
        override = os.environ.get('ECHOFLOW_PORTAL_TOKEN_FILE')
        if override:
            return override
        return os.path.expanduser('~/.config/echoflow/portal-restore-token')

    def _load_restore_token(self):
        if not self._persist_enabled():
            return None
        try:
            with open(self._token_path(), 'r', encoding='utf-8') as f:
                token = f.read().strip()
                return token or None
        except OSError:
            return None

    def _save_restore_token(self, token):
        if not self._persist_enabled() or not token:
            return
        path = self._token_path()
        parent = os.path.dirname(path)
        if parent:
            os.makedirs(parent, exist_ok=True)
        tmp_path = f'{path}.tmp.{os.getpid()}'
        with open(tmp_path, 'w', encoding='utf-8') as f:
            f.write(token.strip())
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
        os.replace(tmp_path, path)

    def _clear_restore_token(self):
        try:
            os.remove(self._token_path())
        except OSError:
            pass

    def _has_graphical_env(self):
        return bool(os.environ.get('DISPLAY') or os.environ.get('WAYLAND_DISPLAY'))

    def _start_overlay(self):
        self._stop_overlay()
        if os.environ.get('ECHOFLOW_OVERLAY', '1') == '0' or os.environ.get('ECHOFLOW_HEADLESS') == '1':
            return
        if not self._has_graphical_env():
            return
        overlay_script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'overlay.py')
        if not os.path.exists(overlay_script):
            return
        try:
            self.overlay_proc = subprocess.Popen(
                [sys.executable, '-B', overlay_script],
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except Exception:
            self.overlay_proc = None

    def _stop_overlay(self):
        proc = self.overlay_proc
        self.overlay_proc = None
        if proc is None:
            return
        try:
            if proc.stdin:
                try:
                    proc.stdin.write(b'stop\n')
                    proc.stdin.flush()
                except OSError:
                    pass
                try:
                    proc.stdin.close()
                except OSError:
                    pass
            proc.wait(timeout=0.5)
        except Exception:
            try:
                proc.terminate()
                proc.wait(timeout=0.5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    def _notify_desktop(self, summary, body):
        if os.environ.get('ECHOFLOW_NOTIFY', '1') == '0' or os.environ.get('ECHOFLOW_HEADLESS') == '1':
            return
        if not self._has_graphical_env():
            return
        try:
            self.bus.call_sync(
                NOTIFICATIONS_BUS,
                NOTIFICATIONS_PATH,
                NOTIFICATIONS_BUS,
                'Notify',
                GLib.Variant('(susssasa{sv}i)', ('EchoFlow', 0, 'dialog-information', summary, body, [], {}, 4500)),
                None,
                Gio.DBusCallFlags.NONE,
                2000,
                None,
            )
        except Exception:
            pass

    def _open_once(self, monitor_index=0, restore_token=None, fmt='png', quality=75):
        self.session = self.request(RD, 'CreateSession', '(a{sv})', [{
            'session_handle_token': GLib.Variant('s', 'echoflow_' + uuid.uuid4().hex)}])['session_handle']
        select_opts = {'types': GLib.Variant('u', 3)}
        if self._persist_enabled():
            select_opts['persist_mode'] = GLib.Variant('u', 2)
            if restore_token:
                select_opts['restore_token'] = GLib.Variant('s', restore_token)
        self.request(RD, 'SelectDevices', '(oa{sv})', [self.session, select_opts])
        self.request(SC, 'SelectSources', '(oa{sv})', [self.session, {
            'types': GLib.Variant('u', 1), 'multiple': GLib.Variant('b', True),
            'cursor_mode': GLib.Variant('u', 2)}])
        result = self.request(RD, 'Start', '(osa{sv})', [self.session, '', {}])
        new_token = result.get('restore_token')
        if isinstance(new_token, str) and new_token.strip():
            self._save_restore_token(new_token)
            self.permission_persisted = True
            self.restored_without_prompt = bool(restore_token)
        else:
            self.permission_persisted = False
            self.restored_without_prompt = False
        self.devices = result.get('devices', 0)
        streams = result.get('streams', [])
        if not streams:
            raise RuntimeError('No monitor was granted by the portal')
        reply, fds = self.bus.call_with_unix_fd_list_sync(BUS, PATH, SC, 'OpenPipeWireRemote',
            GLib.Variant('(oa{sv})', (self.session, {})), None, Gio.DBusCallFlags.NONE, 5000, None, None)
        self.fd = fds.get(reply.unpack()[0])
        for index, (node, props) in enumerate(streams):
            size = props.get('logical_size', props.get('size'))
            if not size or len(size) != 2 or min(size) <= 0:
                raise RuntimeError('Portal monitor has no valid logical size')
            monitor = {'id': index, 'node': node, 'size': size,
                       'position': props.get('position'), 'pixels': None,
                       'sourceId': props.get('id')}
            self.monitors.append(monitor)
            pipeline = Gst.parse_launch(f'pipewiresrc fd={self.fd} path={node} do-timestamp=true keepalive-time=100 ! videoconvert ! video/x-raw,format=RGB ! pngenc ! appsink name=frame sync=false max-buffers=1 drop=true')
            monitor['pipeline'] = pipeline
            monitor['sink'] = pipeline.get_by_name('frame')
            pipeline.set_state(Gst.State.PLAYING)
        self.select(monitor_index)
        first = self.capture(fmt=fmt, quality=quality)
        self._notify_on_close = True
        self._start_overlay()
        return {**first, 'permissionPersisted': self.permission_persisted, 'restoredWithoutPrompt': self.restored_without_prompt}

    def open(self, monitor_index=0, fmt='png', quality=75):
        self.close()
        t_start = time.perf_counter()
        saved_token = self._load_restore_token()
        try:
            res = self._open_once(monitor_index, restore_token=saved_token, fmt=fmt, quality=quality)
            if isinstance(res.get('workerTiming'), dict):
                res['workerTiming']['openTotalMs'] = round((time.perf_counter() - t_start) * 1000, 1)
            return res
        except Exception as exc:
            self.close()
            msg = str(exc)
            user_cancelled = 'response 1' in msg or 'cancelled or denied' in msg.lower()
            if saved_token and not user_cancelled and self.session is None:
                self._clear_restore_token()
                try:
                    return self._open_once(monitor_index, restore_token=None, fmt=fmt, quality=quality)
                except Exception:
                    self.close()
                    raise
            raise

    def select(self, index):
        if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < len(self.monitors):
            raise ValueError('Unknown monitor; use IDs from list_monitors in this session')
        self.selected = index
        return self.monitors[index]

    def metadata(self):
        return [{'id': m['id'], 'streamId': m['node'], 'sourceId': m['sourceId'],
                 'position': m['position'], 'logicalWidth': m['size'][0], 'logicalHeight': m['size'][1],
                 'width': m['pixels'][0] if m['pixels'] else None,
                 'height': m['pixels'][1] if m['pixels'] else None}
                for m in self.monitors]

    def capture(self, fmt='png', quality=75):
        if not self.monitors:
            raise RuntimeError('Call open first')
        monitor = self.monitors[self.selected]
        sink = monitor['sink']
        # Drain any queued frame, then wait for a newly delivered frame.
        sink.emit('try-pull-sample', 0)
        sample = sink.emit('try-pull-sample', 5 * Gst.SECOND)
        if sample is None:
            raise RuntimeError('No fresh PipeWire frame within 5 seconds')
        buf = sample.get_buffer()
        data = buf.extract_dup(0, buf.get_size())
        if len(data) < 24:
            raise RuntimeError('Invalid PNG frame from PipeWire')
        import struct
        pixels = struct.unpack('>II', data[16:24])
        if monitor['pixels'] is not None and pixels != monitor['pixels']:
            raise RuntimeError('Monitor resolution changed; reopen the portal session')
        monitor['pixels'] = pixels
        mime_type = 'image/png'
        out_fmt = 'png'
        if fmt == 'jpeg':
            from io import BytesIO
            from PIL import Image
            with Image.open(BytesIO(data)) as img:
                out = BytesIO()
                img.convert('RGB').save(out, format='JPEG', quality=int(quality), optimize=True)
                data = out.getvalue()
            mime_type = 'image/jpeg'
            out_fmt = 'jpeg'
        return {'image': base64.b64encode(data).decode(), 'width': pixels[0], 'height': pixels[1],
                'logicalWidth': monitor['size'][0], 'logicalHeight': monitor['size'][1],
                'format': out_fmt, 'mimeType': mime_type,
                'monitor': self.selected, 'monitors': self.metadata(),
                'coordinateSpace': 'screenshot-pixels', 'backend': 'xdg-desktop-portal',
                'grantedDevices': self.devices, 'inputGranted': self.devices & 3 == 3}

    def notify(self, method, suffix, values):
        if not self.session:
            raise RuntimeError('Call open first')
        self.call(RD, method, '(oa{sv}' + suffix + ')', (self.session, {}, *values))

    def validate_point(self, index, x, y):
        self.select(index)
        monitor = self.monitors[index]
        if monitor['pixels'] is None:
            self.capture()
        w, h = monitor['pixels']
        if not (0 <= x < w and 0 <= y < h):
            raise ValueError('Coordinates outside the selected monitor screenshot')
        return monitor

    def move(self, x, y, index=None):
        if index is None:
            index = self.selected
        monitor = self.validate_point(index, x, y)
        w, h = monitor['pixels']
        self.notify('NotifyPointerMotionAbsolute', 'udd',
                    [monitor['node'], x*monitor['size'][0]/w, y*monitor['size'][1]/h])

    def key(self, sym, down):
        self.notify('NotifyKeyboardKeysym', 'iu', [sym, int(down)])

    def action(self, a):
        t_action0 = time.perf_counter()
        action = a['action']
        fmt = a.get('format', 'png')
        quality = a.get('quality', 75)
        if action == 'open':
            return self.open(a.get('monitor', 0), fmt=fmt, quality=quality)
        if action == 'close':
            self.close()
            return {'closed': True}
        if action == 'stop':
            self.close()
            return {'stopped': True, 'closed': True}
        if action in ('elements', 'click_mark') or a.get('marks'):
            raise RuntimeError('elements/marks are implemented only on Windows (UI Automation); AT-SPI pending')
        if not self.monitors:
            raise RuntimeError('Call open first')
        self.select(a.get('monitor', self.selected))
        if action not in ('screenshot', 'wait', 'list_monitors', 'select_monitor') and self.devices & 3 != 3:
            raise RuntimeError('Input permission not granted. Reopen and enable remote control in the Ubuntu dialog')
        if action == 'drag':
            origin = self.selected
            self.validate_point(a.get('toMonitor', origin), a['toX'], a['toY'])
            self.select(origin)
        if action in ('click', 'double_click', 'right_click', 'move', 'drag') or (action == 'scroll' and 'x' in a and 'y' in a):
            self.move(a['x'], a['y'])
        if action in ('click', 'double_click', 'right_click', 'drag'):
            button = 273 if action == 'right_click' else 272
            for _ in range(2 if action == 'double_click' else 1):
                self.notify('NotifyPointerButton', 'iu', [button, 1])
                try:
                    if action == 'drag':
                        # Activate the client's/compositor's drag threshold before crossing streams.
                        time.sleep(.03)
                        w, _ = self.monitors[self.selected]['pixels']
                        nudge = 8 if a['x'] + 8 < w else -min(8, a['x'])
                        self.move(a['x'] + nudge, a['y'])
                        time.sleep(.05)
                        self.move(a['toX'], a['toY'], a.get('toMonitor', self.selected))
                    time.sleep(.05)
                finally:
                    self.notify('NotifyPointerButton', 'iu', [button, 0])
        elif action == 'type':
            for char in a['text']:
                code = ord(char)
                sym = 0xff0d if char == '\n' else (code if code <= 255 else 0x01000000 | code)
                self.key(sym, True)
                self.key(sym, False)
        elif action == 'key':
            keys = {'Enter': 0xff0d, 'Tab': 0xff09, 'Escape': 0xff1b, 'Backspace': 0xff08,
                    'Delete': 0xffff, 'Left': 0xff51, 'Up': 0xff52, 'Right': 0xff53, 'Down': 0xff54,
                    'Home': 0xff50, 'End': 0xff57, 'Control': 0xffe3, 'Shift': 0xffe1, 'Alt': 0xffe9}
            symbols = [keys[k] if k in keys else ord(k) for k in a['keys']]
            pressed = []
            try:
                for sym in symbols:
                    self.key(sym, True)
                    pressed.append(sym)
            finally:
                for sym in reversed(pressed):
                    self.key(sym, False)
        elif action == 'scroll':
            dx, dy = float(a.get('dx', 0)), float(a.get('dy', 0))
            self.call(RD, 'NotifyPointerAxis', '(oa{sv}dd)', (self.session, {'finish': GLib.Variant('b', True)}, dx, dy))
            if dy:
                self.notify('NotifyPointerAxisDiscrete', 'ui', [0, 1 if dy > 0 else -1])
            if dx:
                self.notify('NotifyPointerAxisDiscrete', 'ui', [1, 1 if dx > 0 else -1])
        elif action == 'wait':
            time.sleep(a.get('ms', 250)/1000)

        t_after_action = time.perf_counter()
        do_capture = a.get('capture', True)
        read_only_action = action in ('screenshot', 'list_monitors', 'select_monitor', 'wait')
        settle_ms = a.get('settleMs')
        if settle_ms is None:
            settle_ms = 0 if (not do_capture or read_only_action) else 150
        if settle_ms > 0:
            time.sleep(settle_ms / 1000.0)
        t_after_settle = time.perf_counter()

        expect = a.get('expect')
        if isinstance(expect, dict) and expect.get('kind') == 'window_title_contains':
            frame = self.capture(fmt=fmt, quality=quality)
            return {
                **frame,
                'status': 'expectation_failed',
                'error': 'window_title_contains is not supported on Ubuntu Wayland',
                'workerTiming': {
                    'actionMs': round((t_after_action - t_action0) * 1000, 1),
                    'settleMs': round((t_after_settle - t_after_action) * 1000, 1),
                    'captureMs': round((time.perf_counter() - t_after_settle) * 1000, 1),
                    'imageBytes': int(len(frame['image']) * 3 / 4),
                    'base64Bytes': len(frame['image']),
                },
            }

        if not do_capture:
            return {
                'captured': False,
                'monitor': self.selected,
                'workerTiming': {
                    'actionMs': round((t_after_action - t_action0) * 1000, 1),
                    'settleMs': round((t_after_settle - t_after_action) * 1000, 1),
                    'captureMs': 0.0,
                },
            }

        frame = self.capture(fmt=fmt, quality=quality)
        t_after_capture = time.perf_counter()
        frame['workerTiming'] = {
            'actionMs': round((t_after_action - t_action0) * 1000, 1),
            'settleMs': round((t_after_settle - t_after_action) * 1000, 1),
            'captureMs': round((t_after_capture - t_after_settle) * 1000, 1),
            'imageBytes': int(len(frame['image']) * 3 / 4),
            'base64Bytes': len(frame['image']),
        }
        return frame

    def close(self):
        should_notify = self._notify_on_close
        self._notify_on_close = False
        self._stop_overlay()
        for monitor in self.monitors:
            if monitor.get('pipeline'):
                monitor['pipeline'].set_state(Gst.State.NULL)
        self.monitors = []
        self.selected = 0
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None
        if self.session:
            try:
                self.call('org.freedesktop.portal.Session', 'Close', '()', (), self.session)
            except GLib.Error:
                pass
            self.session = None
        if should_notify:
            self._notify_desktop(
                'EchoFlow concluído',
                'Controle da tela encerrado. Você já pode usar o mouse e o teclado.',
            )

if __name__ == '__main__':
    desktop = Desktop()
    try:
        for line in sys.stdin:
            try:
                result = desktop.action(json.loads(line))
                print(json.dumps({'ok': True, **result}), flush=True)
            except Exception as exc:
                desktop.close()
                print(json.dumps({'ok': False, 'error': str(exc)}), flush=True)
    finally:
        desktop.close()
