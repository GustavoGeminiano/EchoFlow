"""Portable worker contract tests with fake portal/PipeWire, no graphical session."""
import importlib.util
import os
from pathlib import Path
import struct
import sys
import tempfile
import types
import unittest
from unittest.mock import Mock, patch

gi = types.ModuleType('gi')
gi.require_version = lambda *_: None
repo = types.ModuleType('gi.repository')
repo.Gio = types.SimpleNamespace(bus_get_sync=lambda *_: Mock(), BusType=types.SimpleNamespace(SESSION=1),
                               DBusCallFlags=types.SimpleNamespace(NONE=0))
repo.GLib = types.SimpleNamespace(Variant=lambda _, value: value, Error=RuntimeError)
repo.Gst = types.SimpleNamespace(init=lambda _: None, SECOND=1, State=types.SimpleNamespace(PLAYING='playing', NULL='null'))
sys.modules['gi'] = gi
sys.modules['gi.repository'] = repo
spec = importlib.util.spec_from_file_location('portal', Path(__file__).resolve().parents[1] / 'scripts/desktop/portal.py')
portal = importlib.util.module_from_spec(spec)
spec.loader.exec_module(portal)

class Pipeline:
    def __init__(self, width, height):
        self.states = []
        data = b'\0'*16 + struct.pack('>II', width, height)
        self.sample = Mock()
        buffer = self.sample.get_buffer.return_value
        buffer.get_size.return_value = len(data)
        buffer.extract_dup.return_value = data
        self.sink = Mock()
        self.sink.emit.return_value = self.sample
    def get_by_name(self, _):
        return self.sink
    def set_state(self, state):
        self.states.append(state)

class MonitorsTest(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.env_patch = patch.dict(os.environ, {
            'ECHOFLOW_PORTAL_TOKEN_FILE': str(Path(self.tmp_dir.name) / 'portal-token'),
            'ECHOFLOW_OVERLAY': '0',
            'ECHOFLOW_NOTIFY': '0',
        }).start()
        self.desktop = portal.Desktop()
        self.pipelines = [Pipeline(1440, 900), Pipeline(1700, 960)]
        self.desktop.request = Mock(side_effect=[{'session_handle':'/test'}, {}, {}, {'devices':3,'streams':[
            (101, {'size':(1440,900),'position':(0,0)}),
            (202, {'size':(1360,768),'position':(1440,132)})]}])
        self.desktop.bus.call_with_unix_fd_list_sync.return_value = (Mock(unpack=lambda:(0,)),Mock(get=lambda _:42))
        self.close_fd = patch.object(portal.os,'close').start()
        self.parse = patch.object(portal.Gst,'parse_launch',side_effect=self.pipelines,create=True).start()
        patch.object(portal.time,'sleep').start()
        self.desktop.call = Mock(return_value=())
        self.open = self.desktop.open()
    def tearDown(self):
        self.desktop.close()
        patch.stopall()
        self.tmp_dir.cleanup()
    def test_multiple_granted_streams_and_each_fresh_capture(self):
        options=self.desktop.request.call_args_list[2].args[3][-1]
        self.assertIs(options['multiple'],True)
        self.assertEqual(self.open['monitor'],0)
        self.assertEqual(len(self.open['monitors']),2)
        r=self.desktop.action({'action':'select_monitor','monitor':1})
        self.assertEqual((r['width'],r['height']),(1700,960))
        self.assertEqual(r['monitors'][1]['position'],(1440,132))
        self.assertEqual(self.desktop.action({'action':'list_monitors'})['monitor'],1)
        self.assertEqual(self.pipelines[1].sink.emit.call_args_list[-1].args,('try-pull-sample',5))
    def test_input_uses_stream_local_scale_and_never_global_offsets(self):
        self.desktop.action({'action':'move','monitor':1,'x':850,'y':480})
        args=self.desktop.call.call_args.args
        self.assertEqual(args[1],'NotifyPointerMotionAbsolute')
        self.assertEqual(args[3][2:],(202,680.,384.))
        self.desktop.action({'action':'move','monitor':0,'x':720,'y':450})
        self.assertEqual(self.desktop.call.call_args.args[3][2:],(101,720.,450.))
    def test_invalid_monitor_bounds_and_drag_target_are_rejected_before_press(self):
        for index in [-1,2,True]:
            with self.assertRaises(ValueError):self.desktop.select(index)
        with self.assertRaises(ValueError):self.desktop.action({'action':'click','monitor':1,'x':1700,'y':20})
        self.assertFalse(self.desktop.call.called)
        with self.assertRaises(ValueError):self.desktop.action({'action':'drag','monitor':0,'x':5,'y':5,'toMonitor':1,'toX':2000,'toY':5})
        self.assertFalse(self.desktop.call.called)
    def test_drag_crosses_streams_and_captures_destination(self):
        r=self.desktop.action({'action':'drag','monitor':0,'x':5,'y':5,'toMonitor':1,'toX':850,'toY':480})
        moves=[c.args[3][2:] for c in self.desktop.call.call_args_list if c.args[1]=='NotifyPointerMotionAbsolute']
        self.assertEqual(moves,[(101,5.,5.),(101,13.,5.),(202,680.,384.)])
        buttons=[c.args[3][2:] for c in self.desktop.call.call_args_list if c.args[1]=='NotifyPointerButton']
        self.assertEqual(buttons,[(272,1),(272,0)])
        self.assertEqual(r['monitor'],1)
    def test_capture_rejects_changed_resolution_and_cleanup_closes_all_pipelines(self):
        self.desktop.monitors[0]['pixels']=(1,1)
        with self.assertRaisesRegex(RuntimeError,'resolution changed'):self.desktop.capture()
        self.desktop.close()
        self.assertTrue(all(p.states[-1]=='null' for p in self.pipelines))
        self.close_fd.assert_called_once_with(42)
        self.assertEqual(self.desktop.monitors,[])
    def test_stop_and_truncated_png_frame_and_open_failure_cleanup(self):
        stopped=self.desktop.action({'action':'stop'})
        self.assertEqual(stopped,{'stopped':True,'closed':True})
        self.assertEqual(self.desktop.monitors,[])
        d=portal.Desktop()
        d.request=Mock(side_effect=[{'session_handle':'/fail'},{}, {}, {'devices':3,'streams':[(101,{'size':(1440,900),'position':(0,0)})]}])
        d.bus.call_with_unix_fd_list_sync.return_value=(Mock(unpack=lambda:(0,)),Mock(get=lambda _:99))
        d.call=Mock(return_value=())
        bad_pipe=Pipeline(100,100)
        bad_pipe.sample.get_buffer.return_value.get_size.return_value=8
        bad_pipe.sample.get_buffer.return_value.extract_dup.return_value=b'short'
        with patch.object(portal.Gst,'parse_launch',return_value=bad_pipe,create=True):
            with self.assertRaisesRegex(RuntimeError,'Invalid PNG'):d.open()
        self.assertEqual(d.monitors,[])
        self.close_fd.assert_any_call(99)

    def test_persist_mode_saves_reuses_and_recovers_stale_restore_token(self):
        token_file = Path(self.tmp_dir.name) / 'nested' / 'restore-token'
        with patch.dict(os.environ, {'ECHOFLOW_PORTAL_TOKEN_FILE': str(token_file), 'ECHOFLOW_OVERLAY': '0', 'ECHOFLOW_NOTIFY': '0'}):
            d = portal.Desktop()
            d.request = Mock(side_effect=[
                {'session_handle': '/s1'}, {}, {},
                {'devices': 3, 'restore_token': 'tok-abc-1', 'streams': [(101, {'size': (1440, 900), 'position': (0, 0)})]},
            ])
            d.bus.call_with_unix_fd_list_sync.return_value = (Mock(unpack=lambda: (0,)), Mock(get=lambda _: 55))
            d.call = Mock(return_value=())
            with patch.object(portal.Gst, 'parse_launch', return_value=Pipeline(1440, 900), create=True):
                res1 = d.open()
            self.assertTrue(res1['permissionPersisted'])
            self.assertFalse(res1['restoredWithoutPrompt'])
            self.assertEqual(token_file.read_text(encoding='utf-8'), 'tok-abc-1')
            select_opts_1 = d.request.call_args_list[1].args[3][-1]
            self.assertEqual(select_opts_1['persist_mode'], 2)
            self.assertNotIn('restore_token', select_opts_1)
            d.close()

            # Second open sends tok-abc-1 and persists rotated tok-abc-2
            d2 = portal.Desktop()
            d2.request = Mock(side_effect=[
                {'session_handle': '/s2'}, {}, {},
                {'devices': 3, 'restore_token': 'tok-abc-2', 'streams': [(101, {'size': (1440, 900), 'position': (0, 0)})]},
            ])
            d2.bus.call_with_unix_fd_list_sync.return_value = (Mock(unpack=lambda: (0,)), Mock(get=lambda _: 56))
            d2.call = Mock(return_value=())
            with patch.object(portal.Gst, 'parse_launch', return_value=Pipeline(1440, 900), create=True):
                res2 = d2.open()
            self.assertTrue(res2['permissionPersisted'])
            self.assertTrue(res2['restoredWithoutPrompt'])
            select_opts_2 = d2.request.call_args_list[1].args[3][-1]
            self.assertEqual(select_opts_2['restore_token'], 'tok-abc-1')
            self.assertEqual(token_file.read_text(encoding='utf-8'), 'tok-abc-2')
            d2.close()

            # Third open: if saved token causes Start to fail, clear token and retry once cleanly without restore_token
            d3 = portal.Desktop()
            d3.request = Mock(side_effect=[
                {'session_handle': '/s3-fail'}, {}, {}, RuntimeError('stale token rejected'),
                {'session_handle': '/s3-ok'}, {}, {}, {'devices': 3, 'streams': [(101, {'size': (1440, 900), 'position': (0, 0)})]},
            ])
            d3.bus.call_with_unix_fd_list_sync.return_value = (Mock(unpack=lambda: (0,)), Mock(get=lambda _: 57))
            d3.call = Mock(return_value=())
            with patch.object(portal.Gst, 'parse_launch', return_value=Pipeline(1440, 900), create=True):
                res3 = d3.open()
            self.assertFalse(res3['restoredWithoutPrompt'])
            self.assertFalse(token_file.exists())
            d3.close()

    def test_close_sends_completion_notification_only_after_successful_open(self):
        with patch.dict(os.environ, {'ECHOFLOW_OVERLAY': '0', 'ECHOFLOW_NOTIFY': '1', 'DISPLAY': ':0'}):
            d = portal.Desktop()
            d.request = Mock(side_effect=[
                {'session_handle': '/s-notify'}, {}, {},
                {'devices': 3, 'streams': [(101, {'size': (1440, 900), 'position': (0, 0)})]},
            ])
            d.bus.call_with_unix_fd_list_sync.return_value = (Mock(unpack=lambda: (0,)), Mock(get=lambda _: 58))
            d.call = Mock(return_value=())
            with patch.object(portal.Gst, 'parse_launch', return_value=Pipeline(1440, 900), create=True):
                d.open()
            d.close()
            notify_calls = [c for c in d.bus.call_sync.call_args_list if c.args[0] == portal.NOTIFICATIONS_BUS and c.args[3] == 'Notify']
            self.assertEqual(len(notify_calls), 1)
            self.assertEqual(notify_calls[0].args[4][3], 'EchoFlow concluído')

    def test_capture_false_and_expect_domain_failure_preserve_session(self):
        with tempfile.TemporaryDirectory() as tmp:
            token_file = os.path.join(tmp, 'restore-token')
            with open(token_file, 'w', encoding='utf-8') as f:
                f.write('saved-tok')
            with patch.dict(os.environ, {'ECHOFLOW_PORTAL_TOKEN_FILE': token_file, 'ECHOFLOW_OVERLAY': '0', 'ECHOFLOW_NOTIFY': '0'}):
                d = portal.Desktop()
                # User cancel (response 1) must not clear saved restore token.
                d.request = Mock(side_effect=[{'session_handle': '/s-cancel'}, {}, {}, RuntimeError('Portal permission cancelled or denied (response 1)')])
                with self.assertRaises(RuntimeError):
                    d.open()
                self.assertTrue(os.path.exists(token_file))

                d.request = Mock(side_effect=[
                    {'session_handle': '/s-batch'}, {}, {},
                    {'devices': 3, 'streams': [(101, {'size': (1440, 900), 'position': (0, 0)})]},
                ])
                d.bus.call_with_unix_fd_list_sync.return_value = (Mock(unpack=lambda: (0,)), Mock(get=lambda _: 58))
                d.call = Mock(return_value=())
                with patch.object(portal.Gst, 'parse_launch', return_value=Pipeline(1440, 900), create=True):
                    d.open()
                r1 = d.action({'action': 'click', 'x': 10, 'y': 20, 'capture': False, 'settleMs': 0})
                self.assertEqual(r1['captured'], False)
                self.assertIn('workerTiming', r1)
                r2 = d.action({'action': 'click', 'x': 10, 'y': 20, 'expect': {'kind': 'window_title_contains', 'text': 'Chrome'}})
                self.assertEqual(r2['status'], 'expectation_failed')
                self.assertIsNotNone(d.session)
                r3 = d.action({'action': 'screenshot'})
                self.assertEqual(r3['width'], 1440)
                d.close()

class RawPipeline(Pipeline):
    """Raw RGB appsink sample (no pngenc): caps carry the size, rows padded to 4 bytes."""
    def __init__(self, width, height, fill=0):
        super().__init__(width, height)
        self.width, self.height = width, height
        self.set_fill(fill)
        structure = Mock()
        structure.get_value.side_effect = lambda k: {'width': width, 'height': height}[k]
        self.sample.get_caps.return_value.get_structure.return_value = structure
    def set_fill(self, fill, rows=None):
        stride = (self.width * 3 + 3) // 4 * 4
        data = bytearray([fill]) * (stride * self.height)
        self.stride = stride
        buffer = self.sample.get_buffer.return_value
        buffer.get_size.return_value = len(data)
        buffer.extract_dup.return_value = bytes(data)
    def set_bytes(self, data):
        buffer = self.sample.get_buffer.return_value
        buffer.get_size.return_value = len(data)
        buffer.extract_dup.return_value = bytes(data)

class RawFrameTest(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        patch.dict(os.environ, {'ECHOFLOW_PORTAL_TOKEN_FILE': str(Path(self.tmp_dir.name) / 'tok'),
                                'ECHOFLOW_OVERLAY': '0', 'ECHOFLOW_NOTIFY': '0'}).start()
        self.desktop = portal.Desktop()
        self.pipe = RawPipeline(641, 400, fill=10)
        self.desktop.request = Mock(side_effect=[{'session_handle': '/raw'}, {}, {}, {'devices': 3, 'streams': [
            (101, {'size': (1282, 800), 'position': (0, 0)})]}])
        self.desktop.bus.call_with_unix_fd_list_sync.return_value = (Mock(unpack=lambda: (0,)), Mock(get=lambda _: 7))
        patch.object(portal.os, 'close').start()
        self.launches = []
        patch.object(portal.Gst, 'parse_launch', side_effect=lambda desc: self.launches.append(desc) or self.pipe, create=True).start()
        patch.object(portal.time, 'sleep').start()
        self.desktop.call = Mock(return_value=())
    def tearDown(self):
        self.desktop.close()
        patch.stopall()
        self.tmp_dir.cleanup()
    def test_pipeline_has_no_pngenc_and_png_is_encoded_on_demand(self):
        r = self.desktop.open()
        self.assertNotIn('pngenc', self.launches[0])
        png = portal.base64.b64decode(r['image'])
        self.assertTrue(png.startswith(portal.PNG_SIGNATURE))
        self.assertEqual(struct.unpack('>II', png[16:24]), (641, 400))
        self.assertEqual((r['width'], r['coordinateWidth'], r['scale']), (641, 641, 1.0))
        raw = portal.zlib.decompress(png[41:-16])  # single IDAT after 8-byte signature + 25-byte IHDR
        self.assertEqual(len(raw), 400 * (1 + 641 * 3))
    def test_include_image_false_open_and_actions_skip_encoding(self):
        with patch.object(portal, 'encode_png_rgb', side_effect=AssertionError('encoded')):
            r = self.desktop.open(capture=False)
            self.assertEqual((r['captured'], r['width']), (False, 641))
            self.assertNotIn('image', r)
            r = self.desktop.action({'action': 'list_monitors', 'capture': False})
            self.assertEqual(r['captured'], False)
    def test_downscaled_capture_maps_pointer_back_to_native(self):
        try:
            import PIL  # noqa: F401
        except ImportError:
            self.skipTest('Pillow not installed')
        self.desktop.open()
        r = self.desktop.action({'action': 'screenshot', 'maxWidth': 320, 'format': 'jpeg', 'quality': 60})
        self.assertEqual((r['width'], r['height'], r['coordinateWidth'], r['coordinateHeight']), (320, 200, 641, 400))
        self.assertEqual(r['format'], 'jpeg')
        self.desktop.action({'action': 'move', 'x': 160, 'y': 100, 'capture': False})
        # screenshot px 160 -> logical 160 * 1282 / 320 = 641
        self.assertEqual(self.desktop.call.call_args.args[3][2:], (101, 641.0, 400.0))
        with self.assertRaises(ValueError):
            self.desktop.action({'action': 'move', 'x': 400, 'y': 10})
    def test_screenshot_crop_is_native_and_keeps_coordinate_space(self):
        self.desktop.open()
        r = self.desktop.action({'action': 'screenshot', 'crop': {'x': 10, 'y': 20, 'width': 30, 'height': 16}})
        png = portal.base64.b64decode(r['image'])
        self.assertEqual(struct.unpack('>II', png[16:24]), (30, 16))
        self.assertEqual((r['imageWidth'], r['imageHeight'], r['width'], r['coordinateWidth']), (30, 16, 641, 641))
        self.assertEqual(r['cropNative'], {'x': 10, 'y': 20, 'width': 30, 'height': 16})
        raw = portal.zlib.decompress(png[41:-16])
        self.assertEqual(set(raw[1:1 + 30 * 3]), {10})
        r = self.desktop.action({'action': 'screenshot', 'crop': {'x': 630, 'y': 390, 'width': 40, 'height': 40}})
        self.assertEqual((r['imageWidth'], r['imageHeight']), (11, 10))  # clamped to the monitor
        with self.assertRaises(ValueError):
            self.desktop.action({'action': 'screenshot', 'crop': {'x': 700, 'y': 0, 'width': 10, 'height': 10}})
    def test_key_repeat_and_type_clear_first(self):
        self.desktop.open()
        self.desktop.action({'action': 'key', 'keys': ['Down'], 'repeat': 3, 'capture': False})
        syms = [c.args[3][2:] for c in self.desktop.call.call_args_list if c.args[1] == 'NotifyKeyboardKeysym']
        self.assertEqual(syms, [(0xff54, 1), (0xff54, 0)] * 3)
        self.desktop.call.reset_mock()
        self.desktop.action({'action': 'type', 'text': 'x', 'clearFirst': True, 'capture': False})
        syms = [c.args[3][2:] for c in self.desktop.call.call_args_list if c.args[1] == 'NotifyKeyboardKeysym']
        self.assertEqual(syms, [(0xffe3, 1), (0x61, 1), (0x61, 0), (0xffe3, 0), (0xff08, 1), (0xff08, 0), (120, 1), (120, 0)])
    def test_wait_until_screen_conditions_and_unsupported_keep_session(self):
        self.desktop.open()
        frames = iter([10, 200])
        orig_grab = self.desktop.grab
        def grab():
            self.pipe.set_fill(next(frames, 200))
            return orig_grab()
        self.desktop.grab = grab
        r = self.desktop.action({'action': 'wait_until', 'condition': 'screen_changed', 'timeoutMs': 2000, 'capture': False})
        self.assertEqual((r['status'], r['matched'], r['baseline']), ('matched', True, 'last_capture'))
        with patch.object(portal.time, 'monotonic', side_effect=[0, 0, 0.2, 0.3, 0.6, 0.7, 0.8, 1, 1.2]):
            r = self.desktop.action({'action': 'wait_until', 'condition': 'screen_stable', 'stableMs': 400, 'capture': False})
        self.assertEqual(r['status'], 'matched')
        self.desktop.action({'action': 'screenshot'})  # new baseline = unchanged screen
        with patch.object(portal.time, 'monotonic', side_effect=[0, 0, 0.3, 0.3, 0.6, 0.6]):
            r = self.desktop.action({'action': 'wait_until', 'condition': 'screen_changed', 'timeoutMs': 500, 'capture': False})
        self.assertEqual((r['ok'] if 'ok' in r else True, r['status'], r['matched']), (True, 'timeout', False))
        r = self.desktop.action({'action': 'wait_until', 'condition': 'window_title_contains', 'text': 'x'})
        self.assertEqual(r['status'], 'unsupported')
        self.assertIn('image', r)
        self.assertIsNotNone(self.desktop.session)

    def test_atspi_elements_marks_click_mark_and_wait_until(self):
        class Rect:
            def __init__(self, x, y, width, height):
                self.x, self.y, self.width, self.height = x, y, width, height

        class Node:
            def __init__(self, name, role, rect, children=(), active=False, acc_id=''):
                self._name, self._role, self._rect = name, role, Rect(*rect)
                self._children, self._active, self._acc_id = list(children), active, acc_id
            def get_name(self): return self._name
            def get_role(self): return self._role
            def get_role_name(self): return self._role
            def get_child_count(self): return len(self._children)
            def get_child_at_index(self, idx): return self._children[idx]
            def get_accessible_id(self): return self._acc_id
            def get_state_set(self):
                active = self._active
                return types.SimpleNamespace(contains=lambda st: active and st == 1)

        btn = Node('Confirmar', 'push button', (20, 40, 120, 36), acc_id='submit-btn')
        inp = Node('Campo', 'entry', (20, 90, 220, 34), acc_id='input-field')
        win = Node('EchoFlow Fixture', 'frame', (0, 0, 707, 788), [btn, inp], active=True)
        app = Node('EchoFlowApp', 'application', (0, 0, 0, 0), [win])
        actor = Node('Wayland window', 'panel', (1440, 132, 707, 788))
        win_grp = Node('Window group', 'panel', (0, 0, 0, 0), [actor])
        shell_root = Node('root', 'panel', (0, 0, 0, 0), [win_grp])
        shell_stage = Node('stage', 'window', (0, 0, 0, 0), [shell_root])
        gnome_shell = Node('gnome-shell', 'application', (0, 0, 0, 0), [shell_stage])
        atspi_desktop = Node('desktop', 'desktop frame', (0, 0, 0, 0), [gnome_shell, app])

        fake_atspi = types.SimpleNamespace(
            Role=types.SimpleNamespace(FRAME='frame', WINDOW='window', DIALOG='dialog'),
            CoordType=types.SimpleNamespace(SCREEN=0),
            StateType=types.SimpleNamespace(ACTIVE=1),
            Component=types.SimpleNamespace(get_extents=staticmethod(lambda node, _ct: node._rect)),
            get_desktop=lambda _idx: atspi_desktop,
        )

        pipes = [RawPipeline(1440, 900), RawPipeline(1360, 768)]
        d = portal.Desktop()
        d.request = Mock(side_effect=[{'session_handle': '/s-atspi'}, {}, {}, {'devices': 3, 'streams': [
            (101, {'size': (1440, 900), 'position': (0, 0)}),
            (202, {'size': (1360, 768), 'position': (1440, 132)})]}])
        d.bus.call_with_unix_fd_list_sync.return_value = (Mock(unpack=lambda: (0,)), Mock(get=lambda _: 77))
        d.call = Mock(return_value=())

        with patch.dict(os.environ, {'ECHOFLOW_FORCE_ATSPI': '1'}), \
             patch.object(repo, 'Atspi', fake_atspi, create=True), \
             patch.object(portal.Gst, 'parse_launch', side_effect=pipes, create=True):
            d.open(monitor_index=1)
            res = d.action({'action': 'elements', 'maxWidth': 680, 'marks': True})
            self.assertEqual(res['monitor'], 1)
            self.assertEqual(res['windowTitle'], 'EchoFlow Fixture')
            self.assertEqual(res['elementsCount'], 2)
            self.assertTrue(res['marksDrawn'])
            self.assertEqual(res['elements'][0]['name'], 'Confirmar')
            self.assertEqual(res['elements'][0]['controlType'], 'Button')
            # Native center (80, 58) downscaled by 680/1360 = 0.5 -> (40, 29)
            self.assertEqual(res['elements'][0]['center'], {'x': 40, 'y': 29})

            d.call.reset_mock()
            clicked = d.action({'action': 'click_mark', 'mark': 1, 'capture': False})
            self.assertEqual(clicked['target'], {'name': 'Confirmar', 'controlType': 'Button', 'automationId': 'submit-btn', 'windowTitle': 'EchoFlow Fixture'})
            move_args = next(c.args[3][2:] for c in d.call.call_args_list if c.args[1] == 'NotifyPointerMotionAbsolute')
            self.assertEqual(move_args, (202, 80.0, 58.0))

            w1 = d.action({'action': 'wait_until', 'condition': 'window_title_contains', 'text': 'Fixture', 'capture': False})
            self.assertEqual((w1['status'], w1['matched'], w1['matchedTitle']), ('matched', True, 'EchoFlow Fixture'))
            w2 = d.action({'action': 'wait_until', 'condition': 'element_appears', 'text': 'Confirmar', 'capture': False})
            self.assertEqual((w2['status'], w2['matched'], w2['element']['automationId']), ('matched', True, 'submit-btn'))

            ex_ok = d.action({'action': 'click', 'x': 10, 'y': 10, 'expect': {'kind': 'window_title_contains', 'text': 'Fixture'}})
            self.assertNotIn('status', ex_ok)
            ex_fail = d.action({'action': 'click', 'x': 10, 'y': 10, 'expect': {'kind': 'window_title_contains', 'text': 'Missing'}})
            self.assertEqual(ex_fail['status'], 'expectation_failed')
            d.close()

    def test_key_until_hold_pulse_roi_timeout_and_abort_release(self):
        self.desktop.open()
        orig_grab = self.desktop.grab

        # 1. Hold mode releases immediately once screen_changed fires
        frames = iter([10, 10, 220, 220])
        def grab_seq():
            self.pipe.set_fill(next(frames, 220))
            return orig_grab()
        self.desktop.grab = grab_seq
        self.desktop.call.reset_mock()
        r_hold = self.desktop.action({
            'action': 'key', 'keys': ['Control', 'd'],
            'until': {'condition': 'screen_changed', 'mode': 'hold', 'maxMs': 1500, 'checkEveryMs': 40},
            'capture': False,
        })
        self.assertEqual((r_hold['status'], r_hold['reason'], r_hold['matched']), ('matched', 'condition_met', True))
        syms = [c.args[3][2:] for c in self.desktop.call.call_args_list if c.args[1] == 'NotifyKeyboardKeysym']
        self.assertEqual(syms, [(0xffe3, 1), (0x64, 1), (0x64, 0), (0xffe3, 0)])
        self.assertEqual(self.desktop._held_keys, [])

        # 2. Pulse mode releases on timeout with reason='timeout' and balanced down/up
        self.desktop.grab = orig_grab
        self.pipe.set_fill(40)
        self.desktop.call.reset_mock()
        r_to = self.desktop.action({
            'action': 'key', 'keys': ['Right'],
            'until': {'condition': 'region_changed', 'roi': {'x': 0, 'y': 0, 'width': 40, 'height': 40}, 'mode': 'pulse', 'pulseMs': 35, 'checkEveryMs': 40, 'maxMs': 200},
            'capture': False,
        })
        self.assertEqual((r_to['status'], r_to['reason'], r_to['matched']), ('timeout', 'timeout', False))
        syms_to = [c.args[3][2:] for c in self.desktop.call.call_args_list if c.args[1] == 'NotifyKeyboardKeysym']
        downs = [s for s, d in syms_to if d == 1]
        ups = [s for s, d in syms_to if d == 0]
        self.assertTrue(len(downs) >= 1 and len(downs) == len(ups))
        self.assertEqual(self.desktop._held_keys, [])

        # 3. Always releases keys if abort file appears mid-hold
        fd, abort_path = tempfile.mkstemp(prefix='echoflow-abort-key-')
        os.close(fd)
        self.desktop.call.reset_mock()
        try:
            polls = {'n': 0}
            def grab_unchanged():
                polls['n'] += 1
                self.pipe.set_fill(40)
                return orig_grab()
            self.desktop.grab = grab_unchanged
            with patch.dict(os.environ, {'ECHOFLOW_ABORT_FILE': abort_path}):
                with self.assertRaises(RuntimeError):
                    self.desktop.action({
                        'action': 'key', 'keys': ['d'],
                        'until': {'condition': 'screen_changed', 'mode': 'hold', 'maxMs': 2000, 'checkEveryMs': 40},
                        'capture': False,
                    })
        finally:
            try:
                os.unlink(abort_path)
            except OSError:
                pass
        self.assertEqual(self.desktop._held_keys, [])

if __name__=='__main__':unittest.main()
