import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  buildClaudeBrowserLaunchOptions,
  buildClaudeCliArgs,
  buildClaudeDesktopEnv,
  buildClaudeDesktopPrompt,
  buildClaudeMcpConfig,
  extractClaudeStreamSummary,
  gradeClaudeDesktopAutonomous,
  gradeDualClaudeDesktopAutonomous,
} from '../scripts/claude-desktop-autonomous.mjs';

function makeClaudeSingleFixture() {
  const bytes = Buffer.from('id,name\n1,EchoFlow\n');
  const actions = [
    { action: 'open' },
    { action: 'click', x: 100, y: 200 },
    { action: 'type', text: 'EchoFlow OK' },
    { action: 'click', x: 250, y: 200 },
    { action: 'click', x: 500, y: 200 },
    { action: 'click', x: 350, y: 200 },
    { action: 'stop' },
  ];
  const records = actions.map((params, i) => ({
    timestamp: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    harness: 'claude-code-desktop',
    action: params.action,
    params,
    ok: true,
    durationMs: i === 0 ? 1800 : 210,
    after: params.action === 'stop' ? null : `${i}.png`,
    result: { width: 1440, height: 900, ...(i === 0 ? { inputGranted: true, grantedDevices: 3 } : {}) },
  }));
  const events = [
    { type: 'system', subtype: 'init', tools: ['mcp__echoflow__desktop'] },
    ...actions.flatMap((input, i) => [
      {
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'tool_use', id: `tu_${i}`, name: 'mcp__echoflow__desktop', input }] },
      },
      {
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `tu_${i}`, is_error: false, content: [{ type: 'text', text: '{}' }] }] },
      },
    ]),
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      total_cost_usd: 0.042,
      usage: { input_tokens: 12000, output_tokens: 450 },
    },
  ];
  const observations = [
    { kind: 'confirmed', value: 'EchoFlow OK', success: 'true', result: 'SUCESSO: EchoFlow OK', timestamp: new Date(1_700_000_003_200).toISOString() },
    { kind: 'download', sha256: createHash('sha256').update(bytes).digest('hex'), timestamp: new Date(1_700_000_004_200).toISOString() },
    { kind: 'reset', value: '', success: 'false', result: 'Aguardando confirmação', timestamp: new Date(1_700_000_005_200).toISOString() },
  ];
  const screenshots = records.filter(r => r.after).map(r => ({ file: r.after, validPng: true, width: 1440, height: 900 }));
  return { records, observations, bytes, events, exitCode: 0, screenshots };
}

function makeClaudeDualFixture() {
  const bytes = Buffer.from('id,name\n1,EchoFlow\n');
  const fixtures = [
    { id: 'HDMI-1', physical: { x: 0, y: 0, width: 1440, height: 900 }, initialBounds: { left: 40, top: 40, width: 1000, height: 650 }, finalBounds: { left: 40, top: 40, width: 1000, height: 650 } },
    { id: 'DP-1', physical: { x: 1440, y: 132, width: 1360, height: 768 }, initialBounds: { left: 1480, top: 172, width: 1000, height: 650 }, finalBounds: { left: 1480, top: 172, width: 1000, height: 650 } },
  ];
  const monitors = fixtures.map((f, id) => ({ id, position: [f.physical.x, f.physical.y], logicalWidth: f.physical.width, logicalHeight: f.physical.height }));
  const actions = [
    { action: 'open' },
    { action: 'click', monitor: 0, x: 10, y: 10 },
    { action: 'type', monitor: 0, text: 'EchoFlow OK' },
    { action: 'select_monitor', monitor: 1 },
    { action: 'click', monitor: 1, x: 10, y: 10 },
    { action: 'type', monitor: 1, text: 'EchoFlow OK' },
    { action: 'stop' },
  ];
  const records = actions.map((params, i) => ({
    timestamp: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    harness: 'claude-code-desktop',
    action: params.action,
    params,
    ok: true,
    durationMs: i === 0 ? 1500 : 200,
    after: params.action === 'stop' ? null : `${i}.png`,
    result: {
      monitor: params.monitor ?? 0,
      width: params.monitor === 1 ? 1360 : 1440,
      height: params.monitor === 1 ? 768 : 900,
      ...(i === 0 ? { inputGranted: true, grantedDevices: 3, monitors } : {}),
    },
  }));
  const events = [
    ...actions.flatMap((input, i) => [
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `du_${i}`, name: 'mcp__echoflow__desktop', input }] } },
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `du_${i}`, is_error: false, content: [] }] } },
    ]),
    { type: 'result', subtype: 'success', is_error: false, usage: { input_tokens: 22000, output_tokens: 700 } },
  ];
  const observations = fixtures.flatMap((f, fi) => [
    { fixture: f.id, kind: 'confirmed', value: 'EchoFlow OK', success: 'true', result: 'SUCESSO: EchoFlow OK', timestamp: new Date(1_700_000_001_500 + fi * 2000).toISOString() },
    { fixture: f.id, kind: 'download', sha256: createHash('sha256').update(bytes).digest('hex'), timestamp: new Date(1_700_000_002_000 + fi * 2000).toISOString() },
    { fixture: f.id, kind: 'reset', value: '', success: 'false', result: 'Aguardando confirmação', timestamp: new Date(1_700_000_002_500 + fi * 2000).toISOString() },
  ]);
  const screenshots = records.filter(r => r.after).map(r => ({ file: r.after, validPng: true, width: r.result.width, height: r.result.height }));
  return { fixtures, bytesByFixture: { 'HDMI-1': bytes, 'DP-1': bytes }, records, events, observations, screenshots, exitCode: 0 };
}

test('Claude Code config, CLI args, env forwarding and browser options cover Linux and Windows', () => {
  const winEnv = buildClaudeDesktopEnv({
    platform: 'win32',
    auditDir: 'C:\\tmp\\audit',
    baseEnv: { SYSTEMROOT: 'C:\\Windows', PATH: 'C:\\Windows\\System32', WAYLAND_DISPLAY: 'wayland-0' },
  });
  assert.equal(winEnv.ECHOFLOW_HARNESS, 'claude-code-desktop');
  assert.equal(winEnv.SYSTEMROOT, 'C:\\Windows');
  assert.equal(winEnv.WAYLAND_DISPLAY, undefined);

  const cfg = buildClaudeMcpConfig({ rootDir: '/srv/EchoFlow', auditDir: '/tmp/audit', platform: 'linux', baseEnv: { DISPLAY: ':0' } });
  assert.equal(cfg.mcpServers.echoflow.args[0].endsWith('index.js'), true);
  assert.equal(cfg.mcpServers.echoflow.env.DISPLAY, ':0');

  const args = buildClaudeCliArgs({ mcpConfigPath: '/tmp/mcp.json', model: 'sonnet' });
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(args.includes('--output-format'));
  assert.ok(args.includes('stream-json'));
  assert.ok(args.includes('--tools'));
  assert.ok(args.includes('mcp__echoflow__desktop'));
  assert.ok(args.includes('sonnet'));

  assert.equal(buildClaudeBrowserLaunchOptions({ dual: true, platform: 'win32' }).args.includes('--ozone-platform=x11'), false);
  assert.equal(buildClaudeBrowserLaunchOptions({ dual: true, platform: 'linux' }).args.includes('--ozone-platform=x11'), true);

  assert.match(buildClaudeDesktopPrompt({ dual: false, platform: 'linux' }), /call action="open" FIRST/i);
  assert.match(buildClaudeDesktopPrompt({ dual: true, platform: 'win32' }), /Windows/i);
});

test('gradeClaudeDesktopAutonomous verifies stream-json tool calls, audit match, PNGs, download and reset', () => {
  const f = makeClaudeSingleFixture();
  const summary = extractClaudeStreamSummary(f.events);
  assert.equal(summary.calls.length, 7);
  assert.equal(summary.totalCostUsd, 0.042);

  const ok = gradeClaudeDesktopAutonomous(f);
  assert.equal(ok.success, true, JSON.stringify(ok.criteria));

  for (const delta of [
    { exitCode: 1 },
    { bytes: Buffer.from('wrong') },
    { observations: f.observations.slice(0, 2) },
    { events: [{ type: 'result', subtype: 'success', is_error: false }] },
    {
      events: [
        ...f.events.slice(0, -1),
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'bad', name: 'Bash', input: { command: 'ls' } }] } },
        f.events.at(-1),
      ],
    },
    {
      events: [
        ...f.events.slice(0, -1),
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'bad_mcp', name: 'mcp__echoflow__browser', input: { action: 'open' } }] } },
        f.events.at(-1),
      ],
    },
    { records: f.records.map(r => r.action === 'type' ? { ...r, params: { action: 'type', text: 'forged' } } : r) },
    { records: f.records.filter(r => r.action !== 'stop') },
  ]) {
    assert.equal(gradeClaudeDesktopAutonomous({ ...f, ...delta }).success, false, JSON.stringify(delta).slice(0, 120));
  }
});

test('gradeDualClaudeDesktopAutonomous requires both fixtures, dual input and stream-json match', () => {
  const f = makeClaudeDualFixture();
  const ok = gradeDualClaudeDesktopAutonomous(f);
  assert.equal(ok.success, true, JSON.stringify(ok.criteria));

  for (const delta of [
    { observations: f.observations.filter(o => o.fixture === 'HDMI-1') },
    { bytesByFixture: { 'HDMI-1': f.bytesByFixture['HDMI-1'] } },
    { records: f.records.map(r => r.action === 'type' ? { ...r, result: { ...r.result, monitor: 0 } } : r) },
    { events: f.events.filter(e => e.type !== 'result') },
  ]) {
    assert.equal(gradeDualClaudeDesktopAutonomous({ ...f, ...delta }).success, false, JSON.stringify(delta).slice(0, 120));
  }
});
