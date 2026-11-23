import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createAcceptanceServer } from '../scripts/acceptance-server.mjs';
import { acceptanceFlow } from '../scripts/acceptance-flow.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const TASK_CLI = resolve(REPO_ROOT, 'scripts/task.mjs');
const SERVER_ENTRY = resolve(REPO_ROOT, 'dist/index.js');

async function runCli(args, env = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [TASK_CLI, ...args], {
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code ?? 1, stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
  }
}

test('CP4 round-trip: record -> criterion -> compile -> replay, deviation detection, and fake claude fallback', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echoflow-cp4-e2e-'));
  const auditDir = join(dir, 'audit');
  await mkdir(auditDir, { recursive: true });

  const fixture1 = createAcceptanceServer();
  fixture1.listen(0, '127.0.0.1');
  await once(fixture1, 'listening');
  const url1 = `http://127.0.0.1:${fixture1.address().port}`;

  const fixture2 = createAcceptanceServer();
  fixture2.listen(0, '127.0.0.1');
  await once(fixture2, 'listening');
  const url2 = `http://127.0.0.1:${fixture2.address().port}`;

  const client = new Client({ name: 'cp4-recorder', version: '0.1.0' });
  try {
    // 1. Produce a real trajectory on the headless browser fixture via MCP
    const env1 = {
      ...process.env,
      ECHOFLOW_BROWSER: '1',
      ECHOFLOW_FIXTURE_URL: url1,
      ECHOFLOW_ARTIFACT_DIR: auditDir,
      ECHOFLOW_AUDIT_DIR: auditDir,
    };
    delete env1.ECHOFLOW_HEADED;
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [SERVER_ENTRY],
      env: env1,
      stderr: 'pipe',
    }));
    const recordedSteps = [];
    await acceptanceFlow(args => client.callTool({ name: 'browser', arguments: args }), auditDir, recordedSteps);
    await client.callTool({ name: 'browser', arguments: { action: 'close' } });
    await client.close();
    await new Promise(r => fixture1.close(r));

    // 2. PDF-26: Record trajectory as task.json
    const taskPath = join(dir, 'task.json');
    const recRes = await runCli([
      'record', auditDir,
      '--tool', 'browser',
      '--goal', 'Confirm EchoFlow OK, download CSV and reset',
      '-o', taskPath,
    ]);
    assert.equal(recRes.code, 0, recRes.stderr);
    const task = JSON.parse(await readFile(taskPath, 'utf8'));
    assert.equal(task.tool, 'browser');
    assert.equal(task.steps.length, 7);

    // 3. PDF-31: Propose & confirm done criterion non-interactively
    const critRes = await runCli(['criterion', taskPath, '--yes']);
    assert.equal(critRes.code, 0, critRes.stderr);
    const confirmedTask = JSON.parse(await readFile(taskPath, 'utf8'));
    assert.equal(confirmedTask.done.confirmed, true);
    assert.equal(confirmedTask.done.check.type, 'browser_state');

    // 4. PDF-27: Compile procedure into standalone replay.mjs and run on a DIFFERENT fixture port
    const replayScriptPath = join(dir, 'replay.mjs');
    const compRes = await runCli(['compile', taskPath, '-o', replayScriptPath]);
    assert.equal(compRes.code, 0, compRes.stderr);

    const compiledRun = await execFileAsync(process.execPath, [replayScriptPath], {
      env: { ...process.env, ECHOFLOW_FIXTURE_URL: url2 },
    });
    const compiledSummary = JSON.parse(compiledRun.stdout.trim());
    assert.equal(compiledSummary.ok, true);
    assert.equal(compiledSummary.stepsExecuted, 7);

    // 5. PDF-28: Re-execute without a model via task.mjs replay
    const replayRes = await runCli(['replay', taskPath], { ECHOFLOW_FIXTURE_URL: url2 });
    assert.equal(replayRes.code, 0, replayRes.stderr);
    const replaySummary = JSON.parse(replayRes.stdout.trim());
    assert.equal(replaySummary.ok, true);
    assert.equal(replaySummary.fallbackUsed, false);
    assert.equal(replaySummary.stepsExecuted, 7);

    // 6. PDF-29: Mutated expectation detected as deviation
    const mutatedTask = structuredClone(confirmedTask);
    mutatedTask.steps[4].expect.success = 'mutated';
    const mutatedPath = join(dir, 'task-mutated.json');
    await writeFile(mutatedPath, JSON.stringify(mutatedTask, null, 2) + '\n');

    const devRes = await runCli(['replay', mutatedPath], { ECHOFLOW_FIXTURE_URL: url2 });
    assert.equal(devRes.code, 1);
    const devSummary = JSON.parse(devRes.stdout.trim());
    assert.equal(devSummary.ok, false);
    assert.equal(devSummary.deviation.stepIndex, 4);
    assert.equal(devSummary.stepsExecuted, 4);

    // Also verify compiled script detects deviation
    const mutatedReplayPath = join(dir, 'replay-mutated.mjs');
    await runCli(['compile', mutatedPath, '-o', mutatedReplayPath]);
    await assert.rejects(
      execFileAsync(process.execPath, [mutatedReplayPath], {
        env: { ...process.env, ECHOFLOW_FIXTURE_URL: url2 },
      }),
    );

    // 7. PDF-29 + PDF-30: Fallback with FAKE claude binary updates failed tail + history
    const sdkClientUrl = import.meta.resolve('@modelcontextprotocol/sdk/client/index.js');
    const sdkStdioUrl = import.meta.resolve('@modelcontextprotocol/sdk/client/stdio.js');
    const fakeClaudePath = join(dir, 'fake-claude.mjs');
    await writeFile(fakeClaudePath, `
import { readFile } from 'node:fs/promises';
import { Client } from ${JSON.stringify(sdkClientUrl)};
import { StdioClientTransport } from ${JSON.stringify(sdkStdioUrl)};

const argv = process.argv.slice(2);
const mcpIdx = argv.indexOf('--mcp-config');
if (mcpIdx < 0) throw new Error('Missing --mcp-config');
const cfg = JSON.parse(await readFile(argv[mcpIdx + 1], 'utf8'));
const srv = cfg.mcpServers.echoflow;

const client = new Client({ name: 'fake-claude', version: '0.1.0' });
await client.connect(new StdioClientTransport({
  command: srv.command,
  args: srv.args,
  env: { ...process.env, ...srv.env },
  stderr: 'pipe',
}));
try {
  await client.callTool({ name: 'browser', arguments: { action: 'open' } });
  await client.callTool({ name: 'browser', arguments: { action: 'fill', selector: '#message', text: 'EchoFlow OK' } });
  await client.callTool({ name: 'browser', arguments: { action: 'click', selector: 'button[type=submit]' } });
  await client.callTool({ name: 'browser', arguments: { action: 'download', selector: 'a[download]' } });
  await client.callTool({ name: 'browser', arguments: { action: 'click', selector: 'button[type=reset]' } });
  await client.callTool({ name: 'browser', arguments: { action: 'close' } });
} finally {
  await client.close();
}
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false }));
`);

    const fbRes = await runCli(['replay', mutatedPath, '--fallback', 'claude'], {
      ECHOFLOW_FIXTURE_URL: url2,
      ECHOFLOW_CLAUDE_BIN: fakeClaudePath,
    });
    assert.equal(fbRes.code, 0, fbRes.stderr);
    const fbSummary = JSON.parse(fbRes.stdout.trim());
    assert.equal(fbSummary.ok, true);
    assert.equal(fbSummary.fallbackUsed, true);
    assert.equal(fbSummary.harness, 'claude');
    assert.equal(fbSummary.failedStep, 4);

    // Verify task.json was updated (PDF-30) and now replays cleanly without a model
    const healed = JSON.parse(await readFile(mutatedPath, 'utf8'));
    // Fallback re-ran from the initial state, so its recording replaces the whole task (no duplicated open/prefix).
    assert.equal(healed.steps.length, 5);
    assert.equal(healed.steps[0].args.action, 'open');
    assert.equal(healed.steps.filter(s => s.args.action === 'open').length, 1);
    assert.equal(healed.steps[2].expect.success, 'true');
    const fbHistory = healed.history.find(h => h.event === 'fallback');
    assert.ok(fbHistory);
    assert.equal(fbHistory.harness, 'claude');
    assert.equal(fbHistory.failedStep, 4);
    assert.equal(fbHistory.replacedTailCount, 7);
    assert.equal(fbHistory.newTailCount, 5);
    assert.equal(fbHistory.totalSteps, 5);

    const postHealReplay = await runCli(['replay', mutatedPath], { ECHOFLOW_FIXTURE_URL: url2 });
    assert.equal(postHealReplay.code, 0, postHealReplay.stderr);
    const postHealSummary = JSON.parse(postHealReplay.stdout.trim());
    assert.equal(postHealSummary.ok, true);
    assert.equal(postHealSummary.fallbackUsed, false);
    assert.equal(postHealSummary.stepsExecuted, healed.steps.length);
  } finally {
    await client.close().catch(() => {});
    await new Promise(r => fixture1.close(r)).catch(() => {});
    await new Promise(r => fixture2.close(r)).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});

test('CP4 fallback with fake agy binary uses withAgyEntry/agyConfigPath cleanly', { timeout: 90000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echoflow-cp4-agy-'));
  const agyCfgPath = join(dir, 'mcp_config.json');
  const fixture = createAcceptanceServer();
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const url = `http://127.0.0.1:${fixture.address().port}`;
  try {
    const sdkClientUrl = import.meta.resolve('@modelcontextprotocol/sdk/client/index.js');
    const sdkStdioUrl = import.meta.resolve('@modelcontextprotocol/sdk/client/stdio.js');
    const fakeAgyPath = join(dir, 'fake-agy.mjs');
    await writeFile(fakeAgyPath, `
import { readFile, writeFile } from 'node:fs/promises';
import { Client } from ${JSON.stringify(sdkClientUrl)};
import { StdioClientTransport } from ${JSON.stringify(sdkStdioUrl)};

const argv = process.argv.slice(2);
const cfgPath = process.env.ECHOFLOW_AGY_MCP_CONFIG;
if (argv[0] === 'mcp' && argv[1] === 'add') {
  const env = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '-e' && argv[i + 1]) {
      const eq = argv[i + 1].indexOf('=');
      env[argv[i + 1].slice(0, eq)] = argv[i + 1].slice(eq + 1);
      i++;
    }
  }
  const dashIdx = argv.indexOf('--');
  const command = argv[dashIdx + 1];
  const args = argv.slice(dashIdx + 2);
  await writeFile(cfgPath, JSON.stringify({ mcpServers: { echoflow: { command, args, env } } }));
  process.exit(0);
}

const cfg = JSON.parse(await readFile(cfgPath, 'utf8'));
const srv = cfg.mcpServers.echoflow;
const client = new Client({ name: 'fake-agy', version: '0.1.0' });
await client.connect(new StdioClientTransport({
  command: srv.command,
  args: srv.args,
  env: { ...process.env, ...srv.env },
  stderr: 'pipe',
}));
try {
  await client.callTool({ name: 'browser', arguments: { action: 'open' } });
  await client.callTool({ name: 'browser', arguments: { action: 'fill', selector: '#message', text: 'EchoFlow OK' } });
  await client.callTool({ name: 'browser', arguments: { action: 'click', selector: 'button[type=submit]' } });
  await client.callTool({ name: 'browser', arguments: { action: 'close' } });
} finally {
  await client.close();
}
console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS' } }));
`);

    const taskPath = join(dir, 'task.json');
    const task = {
      version: '1.0',
      name: 'agy-fallback-test',
      goal: 'Confirm EchoFlow OK',
      tool: 'browser',
      start: {},
      steps: [
        { args: { action: 'open' }, expect: { url: 'http://127.0.0.1/', success: 'mutated' } },
      ],
      done: {
        criterion: 'Confirmed EchoFlow OK',
        check: { type: 'browser_state', expect: { value: 'EchoFlow OK', success: 'true' } },
      },
      history: [],
    };
    await writeFile(taskPath, JSON.stringify(task, null, 2));

    const fbRes = await runCli(['replay', taskPath, '--fallback', 'agy'], {
      ECHOFLOW_FIXTURE_URL: url,
      ECHOFLOW_AGY_BIN: fakeAgyPath,
      ECHOFLOW_AGY_MCP_CONFIG: agyCfgPath,
    });
    assert.equal(fbRes.code, 0, fbRes.stderr);
    const summary = JSON.parse(fbRes.stdout.trim());
    assert.equal(summary.ok, true);
    assert.equal(summary.fallbackUsed, true);
    assert.equal(summary.harness, 'agy');

    // Original absent mcp_config.json must have been deleted by withAgyEntry
    await assert.rejects(readFile(agyCfgPath));

    const postRes = await runCli(['replay', taskPath], { ECHOFLOW_FIXTURE_URL: url });
    assert.equal(postRes.code, 0, postRes.stderr);
  } finally {
    await new Promise(r => fixture.close(r));
    await rm(dir, { recursive: true, force: true });
  }
});
