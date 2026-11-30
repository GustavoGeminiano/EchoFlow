import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { formatReport, summarizeAudit } from '../scripts/audit-report.mjs';

const path = relative => fileURLToPath(new URL(`../${relative}`, import.meta.url));
const run = (script, ...args) => spawnSync(process.execPath, [path(script), ...args], { encoding: 'utf8' });

test('audit report matches the committed CSV to Calc run', async () => {
  const [session, ...others] = summarizeAudit(await readFile(path('docs/evidence/multiapp-claude-windows/desktop.jsonl'), 'utf8'));
  assert.equal(others.length, 0);
  assert.equal(session.records, 48);
  assert.equal(session.fixedWaits, 13);
  assert.equal(session.fixedWaitMs, 38722);
  assert.equal(session.toolMs, 49747);
  // From the start of "open" (23:46:35.780) to the stop record (23:48:30.306).
  assert.equal(session.totalMs, 114526);
  assert.equal(session.outsideMs, session.totalMs - session.toolMs);
  assert.equal(session.batches, 0);
  assert.match(formatReport([session]), /Pausas fixas \(wait\): 13, 38,7 s \(34%\)/);
});

test('audit report splits sessions and counts batches, captures and failures', () => {
  const line = (second, action, extra = {}) => JSON.stringify({ timestamp: new Date(second * 1000).toISOString(), action, durationMs: 500, ok: true, ...extra });
  const sessions = summarizeAudit([
    line(1, 'open', { captured: true }),
    line(3, 'click', { captured: false, batchId: 'b1' }),
    line(4, 'type', { captured: true, batchId: 'b1', ok: false }),
    '',
    line(10, 'open', { before: null, after: '003-open.png' }),
    line(11, 'stop', { before: '003-open.png', after: '003-open.png' }),
  ].join('\r\n'));
  assert.equal(sessions.length, 2);
  assert.deepEqual([sessions[0].totalMs, sessions[0].toolMs, sessions[0].outsideMs], [3500, 1500, 2000]);
  assert.deepEqual([sessions[0].batches, sessions[0].batchedActions, sessions[0].captures, sessions[0].failed], [1, 2, 2, 1]);
  assert.equal(sessions[1].captures, 1);
  assert.throws(() => summarizeAudit(`${line(1, 'open')}\n{broken`), /Linha 2/);
});

test('audit report command explains a missing argument or file', () => {
  assert.match(run('scripts/audit-report.mjs').stderr, /Uso:/);
  const missing = run('scripts/audit-report.mjs', path('does-not-exist.jsonl'));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Arquivo não encontrado/);
});

test('harness config adds a profile only when asked', () => {
  const env = (...args) => JSON.parse(run('scripts/harness-config.mjs', ...args).stdout).mcpServers.echoflow.env;
  assert.equal(env(), undefined);
  assert.deepEqual(Object.keys(env('--desktop')), ['ECHOFLOW_DESKTOP', 'ECHOFLOW_AUDIT_DIR']);
  assert.equal(env('--desktop', '--profile', 'balanced').ECHOFLOW_PROFILE, 'balanced');
  for (const args of [['--desktop', '--profile', 'fast'], ['--desktop', '--profile'], ['--profile', 'eco']]) {
    const result = run('scripts/harness-config.mjs', ...args);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /--desktop --profile eco\|balanced\|max/);
  }
});
