"""Portable worker contract tests with fake portal/PipeWire, no graphical session."""
import importlib.util
from pathlib import Path
import struct
import sys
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

if __name__=='__main__':unittest.main()
