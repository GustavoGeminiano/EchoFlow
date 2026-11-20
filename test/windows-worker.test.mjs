import test from 'node:test';
import assert from 'node:assert/strict';
import { DesktopSession } from '../dist/desktop.js';

function decodePngSize(base64) {
  const buf = Buffer.from(base64, 'base64');
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

const enabled = process.platform === 'win32' && process.env.ECHOFLOW_WINDOWS_CAPTURE_TEST === '1';

test(
  'windows worker captures monitors in physical pixels with multi-monitor selection and post-stop rejection',
  { skip: !enabled },
  async () => {
    const session = new DesktopSession();
    try {
      const opened = await session.execute({ action: 'open' });
      assert.equal(opened.ok, true);
      assert.equal(opened.backend, 'win32-user32');
      assert.equal(opened.dpiAwareness, 'per-monitor-v2');
      assert.equal(opened.monitor, 0);
      assert.ok(Array.isArray(opened.monitors) && opened.monitors.length >= 1);
      const openSize = decodePngSize(opened.image);
      assert.equal(openSize.width, opened.monitors[0].width);
      assert.equal(openSize.height, opened.monitors[0].height);

      const listed = await session.execute({ action: 'list_monitors' });
      assert.equal(listed.ok, true);
      assert.equal(listed.monitor, 0);
      assert.equal(listed.monitors.length, opened.monitors.length);
      for (const m of listed.monitors) {
        assert.equal(typeof m.id, 'number');
        assert.equal(typeof m.deviceName, 'string');
        assert.equal(typeof m.primary, 'boolean');
        assert.equal(typeof m.left, 'number');
        assert.equal(typeof m.top, 'number');
        assert.ok(m.width > 0);
        assert.ok(m.height > 0);
      }

      const shot0 = await session.execute({ action: 'screenshot', monitor: 0 });
      assert.equal(shot0.monitor, 0);
      const size0 = decodePngSize(shot0.image);
      assert.equal(size0.width, shot0.monitors[0].width);
      assert.equal(size0.height, shot0.monitors[0].height);

      if (listed.monitors.length >= 2) {
        const selected1 = await session.execute({ action: 'select_monitor', monitor: 1 });
        assert.equal(selected1.monitor, 1);
        const selSize1 = decodePngSize(selected1.image);
        assert.equal(selSize1.width, selected1.monitors[1].width);
        assert.equal(selSize1.height, selected1.monitors[1].height);

        const shot1 = await session.execute({ action: 'screenshot' });
        assert.equal(shot1.monitor, 1);
        const size1 = decodePngSize(shot1.image);
        assert.equal(size1.width, shot1.monitors[1].width);
        assert.equal(size1.height, shot1.monitors[1].height);
        // Same-size screens: only pixel content proves monitor 1 was captured, not monitor 0 again.
        assert.notEqual(shot1.image, shot0.image, 'monitor 1 capture is identical to monitor 0');
      }

      const stopped = await session.execute({ action: 'stop' });
      assert.equal(stopped.ok, true);
      assert.equal(stopped.stopped, true);

      await assert.rejects(session.execute({ action: 'screenshot' }), /open first/);
      await assert.rejects(session.execute({ action: 'list_monitors' }), /open first/);
    } finally {
      session.stop();
    }
  },
);
