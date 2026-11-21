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
test(
  'windows worker extracts UIA elements, draws marks, and click_mark focuses fixture input',
  { skip: !enabled },
  async () => {
    const { execFileSync } = await import('node:child_process');
    const { fileURLToPath } = await import('node:url');
    const { chromium } = await import('playwright');
    const { createAcceptanceServer } = await import('../scripts/acceptance-server.mjs');

    const srv = createAcceptanceServer();
    await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const session = new DesktopSession();
    let browser;
    try {
      const opened = await session.execute({ action: 'open' });
      assert.equal(opened.ok, true);
      const mon = opened.monitors[0];
      const position = mon ? [`--window-position=${mon.left + 100},${mon.top + 100}`] : [];

      browser = await chromium.launch({ headless: false, args: ['--start-maximized', ...position] });
      const context = await browser.newContext({ viewport: null });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(`${baseUrl}/desktop`, { waitUntil: 'load' });

      const cdp = await context.newCDPSession(page);
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });

      const title = `EchoFlow-UIA-${process.pid}-${Date.now()}`;
      await page.evaluate(t => { document.title = t; }, title);
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          fileURLToPath(new URL('../scripts/desktop/win-raise.ps1', import.meta.url)),
          '-Title',
          title,
        ],
        { stdio: 'pipe' },
      );

      await session.execute({ action: 'wait', ms: 400 });

      const unmarked = await session.execute({ action: 'screenshot' });
      const unmarkedSize = decodePngSize(unmarked.image);
      assert.equal(unmarkedSize.width, mon.width);
      assert.equal(unmarkedSize.height, mon.height);

      const els = await session.execute({ action: 'elements', window: title });
      assert.equal(els.ok, true);
      assert.ok(Array.isArray(els.elements) && els.elements.length > 0 && els.elements.length <= 200);

      const msgEl = els.elements.find(e => e.automationId === 'message' || (e.controlType === 'Edit' && e.name === 'Texto'));
      const submitEl = els.elements.find(e => e.automationId === 'submit-btn' || (e.controlType === 'Button' && e.name === 'Confirmar'));
      assert.ok(msgEl, 'Expected message Edit element in UIA output');
      assert.ok(submitEl, 'Expected Confirmar Button element in UIA output');

      for (const item of [msgEl, submitEl]) {
        assert.ok(Number.isInteger(item.id) && item.id >= 1 && item.id <= els.elements.length);
        assert.ok(item.bounds.x >= 0 && item.bounds.x < mon.width);
        assert.ok(item.bounds.y >= 0 && item.bounds.y < mon.height);
        assert.ok(item.bounds.width > 0 && item.bounds.height > 0);
        assert.ok(item.center.x >= item.bounds.x && item.center.x <= item.bounds.x + item.bounds.width);
        assert.ok(item.center.y >= item.bounds.y && item.center.y <= item.bounds.y + item.bounds.height);
      }

      const markedShot = await session.execute({ action: 'screenshot', marks: true });
      assert.equal(markedShot.ok, true);
      const markedSize = decodePngSize(markedShot.image);
      assert.equal(markedSize.width, mon.width);
      assert.equal(markedSize.height, mon.height);
      assert.notEqual(markedShot.image, unmarked.image, 'Marked screenshot should differ from unmarked screenshot');

      const markedElements = await session.execute({ action: 'elements', window: title, marks: true });
      assert.equal(markedElements.ok, true);
      const markedElSize = decodePngSize(markedElements.image);
      assert.equal(markedElSize.width, mon.width);
      assert.equal(markedElSize.height, mon.height);

      // Safety: verify via move first that the fixture page receives pointer events before real click_mark.
      await session.execute({ action: 'move', x: msgEl.center.x, y: msgEl.center.y });
      const lastPtr = await page.evaluate(() => window.__echoflow.lastPointer);
      assert.ok(lastPtr, 'Fixture window did not receive pointer move; refusing click_mark');

      const msgElFresh = markedElements.elements.find(e => e.automationId === 'message' || (e.controlType === 'Edit' && e.name === 'Texto'));
      assert.ok(msgElFresh);
      const clicked = await session.execute({ action: 'click_mark', mark: msgElFresh.id });
      assert.equal(clicked.ok, true);
      const activeId = await page.evaluate(() => document.activeElement?.id ?? null);
      assert.equal(activeId, 'message');

      await assert.rejects(session.execute({ action: 'click_mark', mark: 9999 }), /out of range/);
    } finally {
      session.stop();
      if (browser) await browser.close().catch(() => {});
      await new Promise(resolve => srv.close(resolve));
    }
  },
);
