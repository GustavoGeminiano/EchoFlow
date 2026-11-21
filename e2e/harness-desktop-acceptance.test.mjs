import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DesktopSession } from '../dist/desktop.js';
import { runHarnessDesktopAcceptance } from '../scripts/harness-desktop-acceptance.mjs';

const simWorkerScript = `
const { createInterface } = require('node:readline');
const { deflateSync } = require('node:zlib');
let seq = 0;
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, c]);
}
function makePng(w, h, seed) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((1 + w * 3) * h, 0);
  raw[1] = seed & 0xff;
  const idat = deflateSync(raw);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
const rl = createInterface({ input: process.stdin });
rl.on('line', line => {
  const a = JSON.parse(line);
  if (a.action === 'stop' || a.action === 'close') {
    console.log(JSON.stringify({ ok: true, closed: true, stopped: true }));
    process.exit(0);
  }
  seq++;
  console.log(JSON.stringify({
    ok: true,
    action: a.action,
    width: 1440,
    height: 900,
    logicalWidth: 1440,
    logicalHeight: 900,
    monitor: 0,
    monitors: [{ id: 0, streamId: 1, sourceId: 'SIM-1', position: [0, 0], logicalWidth: 1440, logicalHeight: 900, width: 1440, height: 900 }],
    coordinateSpace: 'screenshot-pixels',
    backend: 'simulated-e2e',
    grantedDevices: 3,
    inputGranted: true,
    image: makePng(1440, 900, seq),
  }));
});
`;

test('harness-desktop-acceptance passes headless E2E with simulated DesktopSession worker and real Chromium fixture', { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'echoflow-harness-e2e-'));
  const dir = join(root, 'run');
  const auditDir = join(root, 'audit');

  try {
    const { report, reportPath } = await runHarnessDesktopAcceptance({
      headless: true,
      dual: false,
      dir,
      auditDir,
      harnessName: 'antigravity',
      expectedHarness: 'antigravity-desktop',
      timeoutMs: 20000,
      pollMs: 50,
      quiet: true,
      onReady: async ({ pages, prompt }) => {
        assert.match(prompt, /Reiniciar/i);
        const page = pages[0];
        const session = new DesktopSession(
          process.execPath,
          ['-e', simWorkerScript],
          { steps: 50, sessionMs: 20000, requestMs: 5000 },
          auditDir,
          'antigravity-desktop',
        );
        try {
          await session.execute({ action: 'open' });
          await session.execute({ action: 'click', x: 225, y: 232 });
          await page.fill('#message', 'EchoFlow OK');
          await session.execute({ action: 'type', text: 'EchoFlow OK' });
          await session.execute({ action: 'click', x: 376, y: 232 });
          await page.click('#submit-btn');
          await session.execute({ action: 'click', x: 749, y: 232 });
          const downloadPromise = page.waitForEvent('download');
          await page.click('#download-link');
          await downloadPromise;
          for (let i = 0; i < 100; i++) {
            const downloaded = await readFile(join(dir, 'echoflow-sample.csv'), 'utf8').catch(() => '');
            if (downloaded === 'id,name\n1,EchoFlow\n') break;
            await new Promise(r => setTimeout(r, 20));
          }
          await new Promise(r => setTimeout(r, 50));
          await session.execute({ action: 'click', x: 462, y: 232 });
          await page.click('#reset-btn');
          await page.evaluate(() => new Promise(r => setTimeout(r, 50)));
          await session.execute({ action: 'stop' });
        } finally {
          session.stop();
        }
      },
    });

    assert.equal(report.success, true, JSON.stringify(report.criteria));
    assert.deepEqual(Object.values(report.criteria).every(Boolean), true);
    assert.equal(report.screenshots.length, 6);
    assert.ok(report.screenshots.every(s => s.validPng && s.width === 1440 && s.height === 900));
    const saved = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(saved.success, true);
    const csv = await readFile(join(dir, 'echoflow-sample.csv'), 'utf8');
    assert.equal(csv, 'id,name\n1,EchoFlow\n');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
