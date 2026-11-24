import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAcceptanceServer } from './acceptance-server.mjs';
import { parseJsonlSafe } from './jsonl.mjs';

const REQUIRED_ACTIONS = [
  'open', 'move', 'click', 'double_click', 'right_click',
  'type', 'key', 'scroll', 'drag', 'wait', 'screenshot', 'stop',
];

export function gradeDesktopAcceptance({ openState, domState, downloadBytes, auditRecords, postStopError }) {
  const stopIdx = auditRecords.findIndex(r => r.action === 'stop' || r.action === 'close');
  const preStop = stopIdx === -1 ? auditRecords : auditRecords.slice(0, stopIdx);
  const stopRecord = stopIdx === -1 ? null : auditRecords[stopIdx];
  const seenActions = new Set([
    ...preStop.filter(r => r.ok).map(r => r.action),
    ...(stopRecord?.ok ? [stopRecord.action] : []),
  ]);
  const validHits = new Set((Array.isArray(domState?.hits) ? domState.hits : []).filter(n => Number.isInteger(n) && n >= 0 && n < 20));
  const postOpen = preStop.filter(r => r.action !== 'open');
  const durations = postOpen.map(r => r.durationMs).filter(n => typeof n === 'number').sort((a, b) => a - b);

  const criteria = {
    inputGranted: Boolean(openState?.inputGranted && openState?.grantedDevices === 3),
    formConfirmed: Boolean(domState?.confirmedValue === 'EchoFlow OK' && domState?.confirmedSuccess === 'true'),
    exactDownload: Boolean(downloadBytes?.equals(Buffer.from('id,name\n1,EchoFlow\n'))),
    resetObserved: Boolean(domState?.resetValue === '' && domState?.resetSuccess === 'false'),
    allBasicActions: Boolean(
      domState?.events?.dblclick
      && domState?.events?.contextmenu
      && domState?.events?.drag
      && domState?.events?.scroll
      && REQUIRED_ACTIONS.every(a => seenActions.has(a)),
    ),
    twentyTargetsHit: validHits.size === 20,
    freshCaptures: preStop.length > 0 && preStop.every(r =>
      r.ok === true && typeof r.after === 'string' && r.after.length > 0
      && typeof r.durationMs === 'number' && r.durationMs > 0),
    stopVerified: Boolean(stopRecord?.action === 'stop' && stopRecord?.stopReason === 'Stopped by caller' && postStopError === true),
  };

  const latency = {
    count: durations.length,
    openDurationMs: preStop.find(r => r.action === 'open')?.durationMs ?? null,
    minMs: durations[0] ?? null,
    avgMs: durations.length ? Math.round(durations.reduce((sum, n) => sum + n, 0) / durations.length) : null,
    p95Ms: durations.length ? durations[Math.min(durations.length - 1, Math.floor((durations.length - 1) * 0.95))] : null,
    maxMs: durations.at(-1) ?? null,
    underOneSecondCount: durations.filter(n => n < 1000).length,
  };

  return {
    success: Object.values(criteria).every(Boolean),
    criteria,
    latency,
    targetsHit: validHits.size,
    totalSteps: preStop.length + (stopRecord ? 1 : 0),
  };
}

function setGnomeScale(scale) {
  const py = process.env.ECHOFLOW_PYTHON ?? '/usr/bin/python3';
  const script = `
import json, sys
from gi.repository import Gio, GLib
target = float(sys.argv[1])
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
serial, monitors, logical, _ = bus.call_sync(
    'org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig',
    'org.gnome.Mutter.DisplayConfig', 'GetCurrentState',
    None, None, Gio.DBusCallFlags.NONE, 5000, None).unpack()
connector = monitors[0][0][0]
mode_id = next(m[0] for m in monitors[0][1] if m[6].get('is-current'))
prev = logical[0][2]
if abs(target - prev) > 1e-4:
    bus.call_sync(
        'org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig',
        'org.gnome.Mutter.DisplayConfig', 'ApplyMonitorsConfig',
        GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', (serial, 1, [(0, 0, target, 0, True, [(connector, mode_id, {})])], {})),
        None, Gio.DBusCallFlags.NONE, 5000, None)
print(json.dumps({'previousScale': prev, 'appliedScale': target, 'connector': connector, 'modeId': mode_id, 'monitorCount': len(monitors)}))
`;
  return JSON.parse(execFileSync(py, ['-c', script, String(scale)], { encoding: 'utf8' }));
}

async function run() {
  const dir = resolve(process.argv[2] ?? `artifacts/desktop-acceptance-${Date.now()}`);
  await mkdir(dirname(dir), { recursive: true });
  await mkdir(dir);

  const fixture = createAcceptanceServer();
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const baseUrl = `http://127.0.0.1:${fixture.address().port}`;

  const client = new Client({ name: 'echoflow-desktop-acceptance', version: '0.1.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
    env: { ...process.env, ECHOFLOW_DESKTOP: '1', ECHOFLOW_AUDIT_DIR: dir, ECHOFLOW_HARNESS: 'desktop-acceptance' },
    stderr: 'inherit',
  });

  const callDesktop = args => client.callTool({ name: 'desktop', arguments: args }, undefined, { timeout: 60000 });
  const mustDesktop = async args => {
    const res = await callDesktop(args);
    const text = res.content?.find(c => c.type === 'text')?.text ?? '';
    if (res.isError) throw new Error(`${args.action} failed: ${text}`);
    return JSON.parse(text);
  };

  let browser;
  let openState = null;
  let domState = { confirmedValue: '', confirmedSuccess: 'false', resetValue: null, resetSuccess: null, hits: [], events: {} };
  let downloadBytes = null;
  let stopped = false;
  let postStopError = false;
  let scaleInfo = null;
  const report = {
    timestamp: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    success: false,
  };

  try {
    if (process.env.ECHOFLOW_DESKTOP_SCALE) {
      const requested = Number(process.env.ECHOFLOW_DESKTOP_SCALE);
      if (!Number.isFinite(requested) || requested <= 0) throw new Error('Invalid ECHOFLOW_DESKTOP_SCALE');
      scaleInfo = setGnomeScale(requested);
      report.scaleChange = scaleInfo;
      await new Promise(r => setTimeout(r, 1000));
    }
    await client.connect(transport);
    console.log("Aceite o diálogo do Ubuntu (selecione o monitor, ative 'Permitir controle remoto' e clique em Compartilhar)...");
    openState = await mustDesktop({ action: 'open' });
    if (!openState.inputGranted || openState.grantedDevices !== 3) {
      throw new Error(`Permissão de controle remoto não concedida (grantedDevices=${openState.grantedDevices}, inputGranted=${openState.inputGranted})`);
    }

    // ECHOFLOW_DESKTOP_MONITOR selects the screen under test (Windows/Ubuntu ids from list_monitors).
    const monitorId = process.env.ECHOFLOW_DESKTOP_MONITOR ? Number(process.env.ECHOFLOW_DESKTOP_MONITOR) : null;
    if (monitorId !== null) openState = await mustDesktop({ action: 'select_monitor', monitor: monitorId });
    const mon = openState.monitors?.find(m => m.id === openState.monitor);
    report.monitor = mon ?? null;
    const position = mon?.left !== undefined ? [`--window-position=${mon.left + 100},${mon.top + 100}`] : [];
    browser = await chromium.launch({ headless: false, args: ['--start-maximized', ...position] });
    const context = await browser.newContext({ acceptDownloads: true, viewport: null });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(`${baseUrl}/desktop`, { waitUntil: 'load' });
    if (process.platform === 'win32') {
      const cdp = await context.newCDPSession(page);
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
      const title = `EchoFlow-fixture-${process.pid}-${Date.now()}`;
      await page.evaluate(t => { document.title = t; }, title);
      execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        fileURLToPath(new URL('./desktop/win-raise.ps1', import.meta.url)), '-Title', title], { stdio: 'pipe' });
    } else {
      await page.bringToFront().catch(() => {});
      const title = `EchoFlow-fixture-${process.pid}-${Date.now()}`;
      await page.evaluate(t => { document.title = t; }, title).catch(() => {});
      try {
        execFileSync(process.env.ECHOFLOW_PYTHON ?? '/usr/bin/python3', [
          '-B', fileURLToPath(new URL('./desktop/linux-raise.py', import.meta.url)),
          '--title', title, '--best-effort',
        ], { stdio: 'ignore' });
      } catch {}
    }
    await mustDesktop({ action: 'wait', ms: 600 });

    const scaleX = openState.width / openState.logicalWidth;
    const scaleY = openState.height / openState.logicalHeight;
    const centerX = Math.round(openState.width / 2);
    const centerY = Math.round(openState.height / 2);
    // Safety: no consent dialog on Windows, so prove the fixture is under the pointer before any click/key.
    await mustDesktop({ action: 'move', x: centerX, y: centerY });
    if (!(await page.evaluate(() => window.__echoflow.lastPointer))) throw new Error('Fixture window is not under the pointer; refusing to click');
    await mustDesktop({ action: 'click', x: centerX, y: centerY });
    const probe1 = await page.evaluate(() => window.__echoflow.lastPointer);
    if (!probe1) throw new Error('Initial calibration click did not reach Chromium window');

    const dxProbe = Math.min(120, openState.width - centerX - 10);
    const dyProbe = Math.min(80, openState.height - centerY - 10);
    await mustDesktop({ action: 'move', x: centerX + dxProbe, y: centerY + dyProbe });
    const probe2 = await page.evaluate(() => window.__echoflow.lastPointer);
    const pxPerCssX = probe2 && probe2.clientX !== probe1.clientX ? dxProbe / (probe2.clientX - probe1.clientX) : scaleX;
    const pxPerCssY = probe2 && probe2.clientY !== probe1.clientY ? dyProbe / (probe2.clientY - probe1.clientY) : scaleY;
    const dpr = await page.evaluate(() => window.devicePixelRatio);
    report.display = {
      width: openState.width, height: openState.height,
      logicalWidth: openState.logicalWidth, logicalHeight: openState.logicalHeight,
      portalScaleX: scaleX, portalScaleY: scaleY, pxPerCssX, pxPerCssY, devicePixelRatio: dpr,
    };

    const centerOf = async selector => {
      const box = await page.locator(selector).boundingBox();
      if (!box) throw new Error(`Missing boundingBox for ${selector}`);
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      return {
        x: Math.max(0, Math.min(openState.width - 1, Math.round(centerX + (cx - probe1.clientX) * pxPerCssX))),
        y: Math.max(0, Math.min(openState.height - 1, Math.round(centerY + (cy - probe1.clientY) * pxPerCssY))),
      };
    };

    const msg = await centerOf('#message');
    const submit = await centerOf('#submit-btn');
    await mustDesktop({ action: 'move', ...msg });
    await mustDesktop({ action: 'click', ...msg });
    await mustDesktop({ action: 'type', text: 'wrong' });
    await mustDesktop({ action: 'click', ...submit });

    await mustDesktop({ action: 'click', ...msg });
    await mustDesktop({ action: 'key', keys: ['Control', 'a'] });
    await mustDesktop({ action: 'key', keys: ['Backspace'] });
    await mustDesktop({ action: 'type', text: 'EchoFlow OK' });
    await mustDesktop({ action: 'click', ...submit });

    const confirmed = await page.evaluate(() => ({
      value: document.querySelector('#message').value,
      success: document.querySelector('#result').dataset.success,
    }));
    domState.confirmedValue = confirmed.value;
    domState.confirmedSuccess = confirmed.success;

    const link = await centerOf('#download-link');
    const downloadPromise = page.waitForEvent('download');
    await mustDesktop({ action: 'click', ...link });
    const download = await downloadPromise;
    const csvPath = resolve(dir, 'echoflow-sample.csv');
    await download.saveAs(csvPath);
    downloadBytes = await readFile(csvPath);

    await mustDesktop({ action: 'double_click', ...(await centerOf('#dblclick-target')) });
    await mustDesktop({ action: 'right_click', ...(await centerOf('#context-target')) });
    const dragFrom = await centerOf('#drag-start');
    const dragTo = await centerOf('#drag-end');
    await mustDesktop({ action: 'drag', x: dragFrom.x, y: dragFrom.y, toX: dragTo.x, toY: dragTo.y });
    await mustDesktop({ action: 'scroll', ...(await centerOf('#scroll-box')), dy: 120 });
    await mustDesktop({ action: 'wait', ms: 200 });
    await mustDesktop({ action: 'screenshot' });

    for (let i = 0; i < 20; i++) {
      await mustDesktop({ action: 'click', ...(await centerOf(`#target-${i}`)) });
    }
    await mustDesktop({ action: 'click', ...(await centerOf('#reset-btn')) });

    const finalDom = await page.evaluate(() => ({
      resetValue: document.querySelector('#message').value,
      resetSuccess: document.querySelector('#result').dataset.success,
      hits: window.__echoflow.hits,
      events: window.__echoflow.events,
    }));
    Object.assign(domState, finalDom);

    await mustDesktop({ action: 'stop' });
    stopped = true;
    const postStop = await callDesktop({ action: 'screenshot' });
    postStopError = postStop.isError === true;
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
  } finally {
    if (!stopped) await callDesktop({ action: 'stop' }).catch(() => {});
    await browser?.close().catch(() => {});
    await client.close().catch(() => {});
    await new Promise(r => fixture.close(r));
    if (scaleInfo) {
      try { setGnomeScale(scaleInfo.previousScale); } catch (e) { report.scaleRestoreError = String(e); }
    }
    const audit = await readFile(resolve(dir, 'desktop.jsonl'), 'utf8').catch(() => '');
    const auditRecords = parseJsonlSafe(audit);
    const grade = gradeDesktopAcceptance({ openState, domState, downloadBytes, auditRecords, postStopError });
    Object.assign(report, {
      openState: openState ? {
        grantedDevices: openState.grantedDevices, inputGranted: openState.inputGranted,
        backend: openState.backend, coordinateSpace: openState.coordinateSpace,
      } : null,
      domState,
      postStopError,
      ...grade,
    });
    await writeFile(resolve(dir, 'report.json'), JSON.stringify(report, null, 2));
  }

  if (!report.success) process.exitCode = 1;
  console.log(JSON.stringify({
    success: report.success, dir, report: resolve(dir, 'report.json'),
    criteria: report.criteria, latency: report.latency, targetsHit: report.targetsHit, error: report.error,
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run();
}
