import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAcceptanceServer } from '../scripts/acceptance-server.mjs';
import { compare, normalizeCompareRule } from '../scripts/benchmark-compare.mjs';
import {
  buildSummaryMarkdown,
  buildTaskPrompt,
  extractBrowserObservedState,
  extractStepMetrics,
  extractUsageMetrics,
  parseBenchmarkArgs,
  selectTasks,
  summarizeResults,
} from '../scripts/benchmark.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const tasksPath = resolve(root, 'fixtures/benchmark/tasks.json');

test('tasks.json defines 20 valid tasks with matching HTML fixtures and all 5 compare rules', async () => {
  const tasks = JSON.parse(await readFile(tasksPath, 'utf8'));
  assert.equal(tasks.length, 20);
  const ids = new Set();
  const ruleTypes = new Set();
  for (const task of tasks) {
    assert.match(task.id, /^[a-z0-9-]+$/);
    assert.ok(!ids.has(task.id), `duplicate id ${task.id}`);
    ids.add(task.id);
    assert.equal(typeof task.title, 'string');
    assert.ok(task.title.length > 0);
    assert.equal(typeof task.goal, 'string');
    assert.ok(task.goal.length > 15);
    // Goals must be pt-BR instructions without selectors or coordinates.
    assert.doesNotMatch(task.goal, /#[a-z]|querySelector|\b\d{3,4}\s*,\s*\d{3,4}\b/i);
    assert.equal(typeof task.browserCompatible, 'boolean');
    assert.ok(task.expected && typeof task.expected === 'object');
    ruleTypes.add(normalizeCompareRule(task.compare).type);
    await access(resolve(root, `fixtures/benchmark/${task.id}.html`));
  }
  for (const required of ['exact', 'subset', 'numeric', 'set', 'ordered']) {
    assert.ok(ruleTypes.has(required), `missing compare rule ${required}`);
  }
  assert.ok(tasks.some(t => t.browserCompatible === true));
  assert.ok(tasks.some(t => t.browserCompatible === false));
});

test('compare() handles exact, subset, numeric tolerance, set equality, and ordered list', () => {
  assert.deepEqual(compare({ a: 1, b: [2, 3] }, { b: [2, 3], a: 1 }, 'exact'), { pass: true, diff: null });
  assert.equal(compare({ a: 1 }, { a: 1, extra: 2 }, 'exact').pass, false);

  assert.deepEqual(compare({ a: 1, b: 'ok' }, { a: 1, b: 'ok', extra: 99 }, 'subset'), { pass: true, diff: null });
  assert.equal(compare({ a: 1, b: 'ok' }, { a: 1 }, 'subset').pass, false);

  assert.deepEqual(compare({ volume: 75, applied: true }, { volume: 76.5, applied: true }, { type: 'numeric', tolerance: 2 }), { pass: true, diff: null });
  const numFail = compare({ volume: 75, applied: true }, { volume: 78, applied: true }, { type: 'numeric', tolerance: 2 });
  assert.equal(numFail.pass, false);
  assert.equal(numFail.diff[0].path, '$.volume');

  assert.deepEqual(compare({ permissions: ['Exportação', 'Leitura'], saved: true }, { permissions: ['Leitura', 'Exportação'], saved: true }, 'set'), { pass: true, diff: null });
  assert.equal(compare({ permissions: ['A', 'B'] }, { permissions: ['A', 'A'] }, 'set').pass, false);

  assert.deepEqual(compare({ order: ['Elena', 'Carlos', 'Ana'] }, { order: ['Elena', 'Carlos', 'Ana'] }, 'ordered'), { pass: true, diff: null });
  assert.equal(compare({ order: ['Elena', 'Carlos', 'Ana'] }, { order: ['Ana', 'Carlos', 'Elena'] }, 'ordered').pass, false);

  assert.equal(compare({ a: 1 }, undefined, 'exact').pass, false);
  assert.throws(() => compare({ a: 1 }, { a: 1 }, 'bogus'), /Unknown compare rule/);
});

test('acceptance-server serves /bench/<id> and rootBenchId while preserving loopback/no-write rules', async () => {
  const server = createAcceptanceServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/bench/01-form-multi`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /window\.__bench/);
    assert.equal((await fetch(`${base}/bench/does-not-exist`)).status, 404);
    assert.equal((await fetch(`${base}/bench/01-form-multi`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/bench/../index.html`)).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  const rooted = createAcceptanceServer({ rootBenchId: '02-dropdown' });
  rooted.listen(0, '127.0.0.1');
  await once(rooted, 'listening');
  try {
    const r = await fetch(`http://127.0.0.1:${rooted.address().port}/`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /02-dropdown/);
  } finally {
    await new Promise(resolve => rooted.close(resolve));
  }
});

test('benchmark runner helpers parse args, select tasks, extract metrics and build summary', async () => {
  const parsed = parseBenchmarkArgs(['--harness', 'claude', '--mode', 'browser', '--only', '01-form-multi,05-dblclick-edit', '--out', 'artifacts/test-out']);
  assert.equal(parsed.harness, 'claude');
  assert.equal(parsed.mode, 'browser');
  assert.deepEqual(parsed.only, ['01-form-multi', '05-dblclick-edit']);
  assert.throws(() => parseBenchmarkArgs(['--harness', 'codex', '--mode', 'desktop']), /Usage:/);

  const tasks = JSON.parse(await readFile(tasksPath, 'utf8'));
  assert.equal(selectTasks(tasks, ['01-form-multi', '20-undo']).length, 2);
  assert.throws(() => selectTasks(tasks, ['nope']), /Unknown task id/);

  const prompt = buildTaskPrompt(tasks[0], { harness: 'agy', mode: 'desktop', platform: 'win32' });
  assert.match(prompt, /echoflow/i);
  assert.match(prompt, /Ana Souza/);

  const usage = extractUsageMetrics([
    { type: 'system', subtype: 'init', model: 'claude-sonnet' },
    { type: 'result', total_cost_usd: 0.0123, usage: { input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 25 } },
  ]);
  assert.equal(usage.model, 'claude-sonnet');
  assert.deepEqual(usage.tokens, { input: 150, output: 25, total: 175 });
  assert.equal(usage.costUsd, 0.0123);

  const steps = extractStepMetrics([
    { ok: true, action: 'open', durationMs: 300 },
    { ok: true, action: 'click', durationMs: 100 },
    { ok: true, action: 'stop', durationMs: 20 },
  ], 'desktop');
  assert.equal(steps.steps, 3);
  assert.equal(steps.latency.avgActionMs, 200);

  assert.deepEqual(
    extractBrowserObservedState([{ state: { result: 'not-json' } }, { state: { result: '{"ok":true}' } }]),
    { ok: true }
  );

  const summary = summarizeResults([
    { id: '01-form-multi', title: 'T1', skipped: false, pass: true, steps: 4, latency: { totalDurationMs: 1000, avgActionMs: 250 }, tokens: { input: 100, output: 20, total: 120 }, costUsd: 0.01 },
    { id: '05-dblclick-edit', title: 'T5', skipped: true, pass: null, steps: 0, reason: 'not browserCompatible' },
  ], { harness: 'claude', mode: 'browser', timestamp: '2026-11-20T00:00:00.000Z' });
  assert.equal(summary.executed, 1);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.passed, 1);
  assert.equal(summary.successRate, 1);
  const md = buildSummaryMarkdown(summary);
  assert.match(md, /100\.0%/);
  assert.match(md, /\| 05-dblclick-edit \| SKIP \|/);
});
