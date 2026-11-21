import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { gradeDualHarnessDesktop, gradeHarnessDesktop, sliceNewAuditRecords } from '../scripts/grade-harness-desktop.mjs';
import { buildInteractiveDesktopPrompt } from '../scripts/harness-desktop-acceptance.mjs';

function singleFixture() {
  const bytes = Buffer.from('id,name\n1,EchoFlow\n');
  const actions = [{ action: 'open' }, { action: 'click', x: 10, y: 10 }, { action: 'type', text: 'EchoFlow OK' },
    { action: 'click', x: 50, y: 10 }, { action: 'click', x: 80, y: 10 }, { action: 'click', x: 100, y: 10 }, { action: 'stop' }];
  const records = actions.map((params, i) => ({
    timestamp: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    harness: 'antigravity-desktop',
    action: params.action,
    params,
    ok: true,
    durationMs: i === 0 ? 1500 : 200,
    after: params.action === 'stop' ? null : `${i}.png`,
    result: { width: 1440, height: 900, ...(i === 0 ? { inputGranted: true, grantedDevices: 3 } : {}) },
  }));
  const observations = [
    { kind: 'confirmed', value: 'EchoFlow OK', success: 'true', result: 'SUCESSO: EchoFlow OK', timestamp: new Date(1_700_000_003_200).toISOString() },
    { kind: 'download', sha256: createHash('sha256').update(bytes).digest('hex'), timestamp: new Date(1_700_000_004_200).toISOString() },
    { kind: 'reset', value: '', success: 'false', result: 'Aguardando confirmação', timestamp: new Date(1_700_000_005_200).toISOString() },
  ];
  const screenshots = records.filter(r => r.after).map(r => ({ file: r.after, validPng: true, width: 1440, height: 900 }));
  return { records, observations, bytes, screenshots, harness: 'antigravity-desktop' };
}

function dualFixture() {
  const bytes = Buffer.from('id,name\n1,EchoFlow\n');
  const fixtures = [
    { id: 'HDMI-1', physical: { x: 0, y: 0, width: 1440, height: 900 }, initialBounds: { left: 40, top: 40, width: 1000, height: 650 }, finalBounds: { left: 40, top: 40, width: 1000, height: 650 } },
    { id: 'DP-1', physical: { x: 1440, y: 132, width: 1360, height: 768 }, initialBounds: { left: 1480, top: 172, width: 1000, height: 650 }, finalBounds: { left: 1480, top: 172, width: 1000, height: 650 } },
  ];
  const monitors = fixtures.map((f, id) => ({ id, position: [f.physical.x, f.physical.y], logicalWidth: f.physical.width, logicalHeight: f.physical.height }));
  const actions = [
    { action: 'open' }, { action: 'click', monitor: 0, x: 10, y: 10 }, { action: 'type', monitor: 0, text: 'EchoFlow OK' },
    { action: 'select_monitor', monitor: 1 }, { action: 'click', monitor: 1, x: 10, y: 10 }, { action: 'type', monitor: 1, text: 'EchoFlow OK' }, { action: 'stop' },
  ];
  const records = actions.map((params, i) => ({
    timestamp: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    harness: 'antigravity-desktop',
    action: params.action,
    params,
    ok: true,
    durationMs: i === 0 ? 1500 : 200,
    after: params.action === 'stop' ? null : `${i}.png`,
    result: { monitor: params.monitor ?? 0, width: params.monitor === 1 ? 1360 : 1440, height: params.monitor === 1 ? 768 : 900,
      ...(i === 0 ? { inputGranted: true, grantedDevices: 3, monitors } : {}) },
  }));
  const observations = fixtures.flatMap((f, fi) => [
    { fixture: f.id, kind: 'confirmed', value: 'EchoFlow OK', success: 'true', result: 'SUCESSO: EchoFlow OK', timestamp: new Date(1_700_000_001_500 + fi * 2000).toISOString() },
    { fixture: f.id, kind: 'download', sha256: createHash('sha256').update(bytes).digest('hex'), timestamp: new Date(1_700_000_002_000 + fi * 2000).toISOString() },
    { fixture: f.id, kind: 'reset', value: '', success: 'false', result: 'Aguardando confirmação', timestamp: new Date(1_700_000_002_500 + fi * 2000).toISOString() },
  ]);
  const screenshots = records.filter(r => r.after).map(r => ({ file: r.after, validPng: true, width: r.result.width, height: r.result.height }));
  return { fixtures, bytesByFixture: { 'HDMI-1': bytes, 'DP-1': bytes }, records, observations, screenshots, harness: 'antigravity-desktop' };
}

test('sliceNewAuditRecords ignores pre-existing lines and tolerates a truncated trailing line', () => {
  const existing = JSON.stringify({ action: 'open', ok: true }) + '\n' + JSON.stringify({ action: 'stop', ok: true }) + '\n';
  const fresh = JSON.stringify({ action: 'open', step: 1 }) + '\n' + JSON.stringify({ action: 'stop', step: 2 }) + '\n';
  const sliced = sliceNewAuditRecords(existing + fresh, 2);
  assert.deepEqual(sliced.map(r => [r.action, r.step]), [['open', 1], ['stop', 2]]);
  assert.deepEqual(sliceNewAuditRecords('  \n', 0), []);

  const truncatedTrailing = fresh + '{"action":"click","ok":true';
  assert.deepEqual(sliceNewAuditRecords(truncatedTrailing, 0).map(r => r.action), ['open', 'stop']);

  const corruptedMiddle = JSON.stringify({ action: 'open' }) + '\n{"broken":\n' + JSON.stringify({ action: 'stop' }) + '\n';
  assert.throws(() => sliceNewAuditRecords(corruptedMiddle, 0), SyntaxError);
});

test('gradeHarnessDesktop requires open with permission, valid session window, exact file, reset, PNGs and stop', () => {
  const base = singleFixture();
  assert.equal(gradeHarnessDesktop(base).success, true);

  for (const delta of [
    { records: base.records.map(r => r.action === 'open' ? { ...r, result: { inputGranted: false, grantedDevices: 0 } } : r) },
    { harness: 'claude-code-desktop' },
    { bytes: Buffer.from('tampered') },
    { observations: base.observations.filter(o => o.kind !== 'reset') },
    { observations: [base.observations[2], base.observations[0], base.observations[1]] },
    { observations: base.observations.map((o, i) => i === 0 ? { ...o, timestamp: new Date(1_699_999_990_000).toISOString() } : o) },
    { observations: base.observations.map((o, i) => i === 2 ? { ...o, timestamp: new Date(1_700_000_020_000).toISOString() } : o) },
    { screenshots: base.screenshots.map(s => s.file === '1.png' ? { ...s, validPng: false } : s) },
    { screenshots: base.screenshots.slice(1) },
    { screenshots: base.screenshots.map(s => ({ ...s, width: 800 })) },
    { records: base.records.filter(r => r.action !== 'stop') },
    { records: base.records.filter(r => r.action !== 'click') },
    { records: base.records.filter(r => r.action !== 'type') },
  ]) {
    assert.equal(gradeHarnessDesktop({ ...base, ...delta }).success, false, JSON.stringify(delta).slice(0, 120));
  }
});

test('gradeDualHarnessDesktop requires both fixtures, both streams, screen bounds and dual input', () => {
  const base = dualFixture();
  assert.equal(gradeDualHarnessDesktop(base).success, true);

  for (const delta of [
    { observations: base.observations.filter(o => o.fixture === 'HDMI-1') },
    { records: base.records.filter(r => !(r.action === 'type' && r.params.monitor === 1)) },
    { fixtures: [base.fixtures[0], { ...base.fixtures[1], finalBounds: base.fixtures[0].finalBounds }] },
    { records: base.records.map(r => r.action === 'open' ? { ...r, result: { ...r.result, monitors: r.result.monitors.slice(0, 1) } } : r) },
  ]) {
    assert.equal(gradeDualHarnessDesktop({ ...base, ...delta }).success, false, JSON.stringify(delta).slice(0, 120));
  }
});

test('interactive prompt and MCP desktop tool schema instruct calling open before list_monitors/select_monitor', { timeout: 15000 }, async () => {
  for (const dual of [false, true]) {
    const prompt = buildInteractiveDesktopPrompt({ dual, harnessName: 'antigravity' });
    assert.match(prompt, /call action="open" FIRST before list_monitors, select_monitor/i);
  }

  const client = new Client({ name: 'echoflow-desktop-schema-test', version: '0.1.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
    env: { ...process.env, ECHOFLOW_DESKTOP: '1' },
    stderr: 'pipe',
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const desktop = tools.find(t => t.name === 'desktop');
    assert.ok(desktop);
    assert.match(desktop.description, /Always call action="open" first before list_monitors, select_monitor/i);
  } finally {
    await client.close();
  }
});
