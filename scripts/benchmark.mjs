import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createAcceptanceServer } from './acceptance-server.mjs';
import { compare } from './benchmark-compare.mjs';
import { normalizeEvents } from './grade-autonomous.mjs';
import { agyConfigPath, withAgyEntry } from './harness-autonomous.mjs';
import { resolveHarnessBinary } from './claude-desktop-autonomous.mjs';
import { parseJsonlSafe } from './jsonl.mjs';
import { AgyAcpSessionHost, supportsAgyAcp } from './acp-client.mjs';
import { PROFILE_HINTS } from './harness-run.mjs';
import { resolveProfile } from '../dist/profiles.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const TASKS_PATH = resolve(root, 'fixtures/benchmark/tasks.json');
const DEFAULT_TIMEOUT_MS = 240000;
const NAME = 'echoflow';

export function parseBenchmarkArgs(argv) {
  let harness;
  let mode;
  let only = null;
  let outDir = null;
  let profile = null;
  let acp = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--profile') {
      const p = resolveProfile(argv[++i] ?? '');
      if (!p) throw new Error('--profile must be eco, balanced or max');
      profile = p.name;
    } else if (arg === '--acp') acp = true;
    else if (arg === '--no-acp') acp = false;
    else if (arg === '--harness') harness = argv[++i];
    else if (arg === '--mode') mode = argv[++i];
    else if (arg === '--only') only = (argv[++i] ?? '').split(',').map(s => s.trim()).filter(Boolean);
    else if (arg === '--out') outDir = argv[++i];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!['claude', 'agy'].includes(harness) || !['desktop', 'browser'].includes(mode)) {
    throw new Error('Usage: benchmark.mjs --harness claude|agy --mode desktop|browser [--profile eco|balanced|max] [--acp|--no-acp] [--only id1,id2] [--out dir]');
  }
  if (only && only.length === 0) {
    throw new Error('--only requires at least one task id');
  }
  return {
    harness,
    mode,
    only,
    profile,
    acp,
    outDir: resolve(outDir ?? `artifacts/benchmark-${harness}-${mode}${profile ? `-${profile}` : ''}-${Date.now()}`),
  };
}

export function selectTasks(tasks, only) {
  if (!only) return tasks;
  const byId = new Map(tasks.map(t => [t.id, t]));
  const missing = only.filter(id => !byId.has(id));
  if (missing.length > 0) {
    throw new Error(`Unknown task id(s): ${missing.join(', ')}`);
  }
  return only.map(id => byId.get(id));
}

export function buildTaskPrompt(task, { harness, mode, platform = process.platform, profile = null }) {
  if (mode === 'browser') {
    const tool = harness === 'agy'
      ? "the echoflow MCP server's browser tool (call_mcp_tool with ServerName echoflow and ToolName browser)"
      : 'the echoflow browser MCP tool (mcp__echoflow__browser)';
    const forbidden = harness === 'agy'
      ? 'Do not use built-in browser_* tools, shell, other MCP servers or subagents; the only file you may read is the echoflow tool schema.'
      : 'Do not use shell, file tools, other MCP servers or subagents.';
    return [
      `This is an EchoFlow benchmark task (${task.id}), not a coding task.`,
      `Use only ${tool} (actions: open, fill, click, download, observe, close) to complete the task in the configured local fixture.`,
      forbidden,
      `Goal (pt-BR): ${task.goal}`,
      'Choose your own actions and selectors from the page observations and screenshots.',
      'Do not close the browser until after completing the task and observing the final state.',
      'No repository edits: the outer harness verifies the final page state.',
    ].join(' ');
  }
  const osLabel = platform === 'win32' ? 'Windows' : 'Ubuntu';
  const executor = profile === 'eco';
  const toolRef = harness === 'agy'
    ? (executor ? 'the echoflow MCP server desktop and target_act tools (call_mcp_tool ServerName echoflow, ToolName desktop or target_act)'
      : 'the echoflow MCP server desktop tool (call_mcp_tool ServerName echoflow, ToolName desktop)')
    : (executor ? 'the echoflow desktop and target_act MCP tools' : 'the echoflow desktop MCP tool');
  const consent = platform === 'win32'
    ? 'On Windows open starts control immediately (no dialog); the fixture is maximized on monitor 0.'
    : 'open requests the Ubuntu portal permission; the human may accept that system dialog, but must not perform the task.';
  return [
    `This is a real-desktop EchoFlow benchmark task (${task.id}) on ${osLabel}, not a coding task.`,
    `Use ONLY ${toolRef}. Do not use shell, file tools, built-in browser tools, web search, other MCP servers or subagents.`,
    'The visible local EchoFlow benchmark page is already open.',
    `Goal (pt-BR): ${task.goal}`,
    'Finally stop the desktop session.',
    `Choose coordinates and actions from the screenshots you receive; no selectors or predetermined coordinates are supplied. ${consent}`,
    'Use list_monitors and select_monitor only if the fixture is not on the selected screen.',
    'Stay within the fixture window; if it is not visible, stop and report honestly.',
    'Click the intended field before typing. Do not open other apps/sites or interact with personal desktop content.',
    'The outer harness independently verifies the final page state.',
    ...(PROFILE_HINTS[profile] ? [PROFILE_HINTS[profile].trim()] : []),
  ].join(' ');
}

export function extractUsageMetrics(events) {
  const result = events.find(e => e.type === 'result' || e.event === 'result');
  const usage = result?.usage ?? result?.result?.usage ?? null;
  const input = usage?.input_tokens == null
    ? null
    : usage.input_tokens
      + (usage.cache_creation_input_tokens ?? 0)
      + (usage.cache_read_input_tokens ?? 0)
      + (usage.cache_read_tokens ?? 0);
  const output = usage?.output_tokens ?? null;
  const total = input == null && output == null ? null : (input ?? 0) + (output ?? 0);
  const costUsd = typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : null;
  const model = events.find(e => e.type === 'system' && e.subtype === 'init')?.model ?? null;
  return { tokens: { input, output, total }, costUsd, model };
}

export function extractStepMetrics(records, mode) {
  const valid = mode === 'desktop'
    ? records.filter(r => r.ok && !['stop', 'close'].includes(r.action))
    : records;
  const durations = valid.map(r => r.durationMs).filter(Number.isFinite).sort((a, b) => a - b);
  const totalDurationMs = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0)) : null;
  const avgActionMs = durations.length ? Math.round(totalDurationMs / durations.length) : null;
  const p95ActionMs = durations.length ? Math.round(durations[Math.floor((durations.length - 1) * 0.95)]) : null;
  return {
    steps: records.length,
    latency: { count: durations.length, totalDurationMs, avgActionMs, p95ActionMs },
  };
}

export function extractBrowserObservedState(records) {
  for (let i = records.length - 1; i >= 0; i--) {
    const raw = records[i]?.state?.result;
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    try {
      return JSON.parse(raw);
    } catch {
      continue;
    }
  }
  return null;
}

export function summarizeResults(results, meta = {}) {
  const executed = results.filter(r => !r.skipped);
  const skipped = results.filter(r => r.skipped);
  const passed = executed.filter(r => r.pass === true);
  const failed = executed.filter(r => r.pass !== true);
  const sumOrNull = vals => {
    const nums = vals.filter(v => typeof v === 'number' && Number.isFinite(v));
    return nums.length ? nums.reduce((a, b) => a + b, 0) : null;
  };
  const avgActionVals = executed.map(r => r.latency?.avgActionMs).filter(v => typeof v === 'number');
  const totalSteps = executed.reduce((sum, r) => sum + (r.steps ?? 0), 0);
  const totalDurationMs = sumOrNull(executed.map(r => r.latency?.totalDurationMs));
  const avgActionMs = avgActionVals.length
    ? Math.round(avgActionVals.reduce((a, b) => a + b, 0) / avgActionVals.length)
    : null;
  const inputTokens = sumOrNull(executed.map(r => r.tokens?.input));
  const outputTokens = sumOrNull(executed.map(r => r.tokens?.output));
  const totalTokens = sumOrNull(executed.map(r => r.tokens?.total));
  const totalCostUsd = sumOrNull(executed.map(r => r.costUsd));
  const successRate = executed.length > 0 ? Number((passed.length / executed.length).toFixed(4)) : 0;

  return {
    timestamp: meta.timestamp ?? new Date().toISOString(),
    platform: meta.platform ?? process.platform,
    node: meta.node ?? process.version,
    harness: meta.harness ?? null,
    mode: meta.mode ?? null,
    total: results.length,
    executed: executed.length,
    skipped: skipped.length,
    passed: passed.length,
    failed: failed.length,
    successRate,
    totalSteps,
    totalDurationMs,
    avgActionMs,
    totalTokens: { input: inputTokens, output: outputTokens, total: totalTokens },
    totalCostUsd: totalCostUsd == null ? null : Number(totalCostUsd.toFixed(6)),
    tasks: results.map(r => ({
      id: r.id,
      title: r.title,
      skipped: Boolean(r.skipped),
      pass: r.pass,
      steps: r.steps ?? 0,
      latency: r.latency ?? null,
      tokens: r.tokens ?? null,
      costUsd: r.costUsd ?? null,
      reason: r.reason ?? null,
    })),
  };
}

export function buildSummaryMarkdown(summary) {
  const pct = (summary.successRate * 100).toFixed(1);
  const lines = [
    `# EchoFlow Benchmark — ${summary.harness ?? '-'} (${summary.mode ?? '-'})`,
    '',
    `- Data (UTC): ${summary.timestamp}`,
    `- Plataforma: ${summary.platform} (Node ${summary.node})`,
    `- Executadas: ${summary.executed}/${summary.total} (puladas: ${summary.skipped})`,
    `- Taxa de sucesso: ${summary.passed}/${summary.executed} (${pct}%)`,
    `- Passos totais: ${summary.totalSteps}`,
    `- Tempo acumulado das ações (ms): ${summary.totalDurationMs ?? '-'} (média/ação: ${summary.avgActionMs ?? '-'} ms)`,
    `- Tokens (in/out/total): ${summary.totalTokens?.input ?? '-'} / ${summary.totalTokens?.output ?? '-'} / ${summary.totalTokens?.total ?? '-'}`,
    `- Custo total (USD): ${summary.totalCostUsd != null ? summary.totalCostUsd.toFixed(4) : 'n/a'}`,
    '',
    '| Tarefa | Status | Passos | Latência total (ms) | Média/ação (ms) | Tokens (in/out) | Custo (USD) | Observação |',
    '| --- | --- | ---: | ---: | ---: | --- | ---: | --- |',
  ];
  for (const t of summary.tasks) {
    const status = t.skipped ? 'SKIP' : (t.pass ? 'PASS' : 'FAIL');
    const tok = t.tokens?.input != null ? `${t.tokens.input}/${t.tokens.output ?? 0}` : '-';
    const cost = t.costUsd != null ? t.costUsd.toFixed(4) : 'n/a';
    const note = t.reason ?? '';
    lines.push(
      `| ${t.id} | ${status} | ${t.steps} | ${t.latency?.totalDurationMs ?? '-'} | ${t.latency?.avgActionMs ?? '-'} | ${tok} | ${cost} | ${note} |`
    );
  }
  return lines.join('\n') + '\n';
}

async function runHarness({ harness, mode, prompt, env, workDir, taskDir, timeoutMs = DEFAULT_TIMEOUT_MS, profile = null, acpHost = null }) {
  const profileCfg = profile ? resolveProfile(profile) : undefined;
  if (harness === 'agy' && acpHost) {
    const server = { command: process.execPath, args: [resolve(root, 'dist/index.js')] };
    try {
      const r = await acpHost.runTask({
        cwd: workDir,
        mcpServers: [{ name: NAME, ...server, env }],
        model: process.env.ECHOFLOW_AGY_MODEL ?? null,
        effort: process.env.ECHOFLOW_AGY_EFFORT ?? profileCfg?.agyEffort ?? 'low',
        prompt,
        timeoutMs,
      });
      return { exitCode: r.stopReason === 'end_turn' ? 0 : 1, timedOut: false, events: r.events, output: r.eventsOutput, errors: acpHost.stderr.slice(-12000), fallbackModel: r.modelId };
    } catch (error) {
      const timedOut = /timed out/i.test(String(error?.message));
      return { exitCode: 1, timedOut, events: [], output: '', errors: `${error?.message ?? error}\n${acpHost.stderr.slice(-8000)}`, fallbackModel: null };
    }
  }
  const { command: bin } = resolveHarnessBinary(harness);
  const server = { command: process.execPath, args: [resolve(root, 'dist/index.js')] };
  const toolName = mode === 'desktop' ? 'desktop' : 'browser';
  const allowedTool = mode === 'desktop' && env.ECHOFLOW_EXECUTOR === '1'
    ? 'mcp__echoflow__desktop,mcp__echoflow__target_act' : `mcp__echoflow__${toolName}`;
  const events = [];
  let output = '';
  let errors = '';
  let child;
  let timer;
  let timedOut = false;

  const spawnCli = async cmdArgs => {
    child = spawn(bin, cmdArgs, { cwd: workDir, stdio: ['ignore', 'pipe', 'pipe'] });
    timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stderr.on('data', d => { errors = (errors + d).slice(-12000); });
    createInterface({ input: child.stdout }).on('line', line => {
      output += line + '\n';
      try { events.push(JSON.parse(line)); } catch {}
    });
    const [exitCode] = await once(child, 'close');
    return exitCode;
  };

  try {
    let exitCode;
    let model = null;
    if (harness === 'claude') {
      const mcpConfig = resolve(taskDir, 'mcp-config.json');
      await writeFile(mcpConfig, JSON.stringify({ mcpServers: { [NAME]: { ...server, env } } }));
      model = process.env.ECHOFLOW_CLAUDE_MODEL ?? profileCfg?.claudeModel ?? 'sonnet';
      exitCode = await spawnCli([
        '-p', prompt, '--mcp-config', mcpConfig, '--strict-mcp-config', '--tools', '',
        '--allowedTools', allowedTool, '--permission-mode', 'dontAsk', '--no-session-persistence',
        '--output-format', 'stream-json', '--verbose', '--model', model,
      ]);
    } else {
      model = process.env.ECHOFLOW_AGY_MODEL ?? await readFile(
        resolve(homedir(), '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'
      ).then(s => JSON.parse(s).model ?? null, () => null);
      exitCode = await withAgyEntry(
        agyConfigPath(),
        () => execFileSync(
          bin,
          ['mcp', 'add', ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), NAME, '--', server.command, ...server.args],
          { stdio: 'ignore' }
        ),
        () => spawnCli([
          '-p', prompt, '--output-format', 'stream-json', '--dangerously-skip-permissions',
          ...(process.env.ECHOFLOW_AGY_MODEL ? ['--model', process.env.ECHOFLOW_AGY_MODEL] : []),
          ...(profileCfg && !process.env.ECHOFLOW_AGY_MODEL ? ['--effort', process.env.ECHOFLOW_AGY_EFFORT ?? profileCfg.agyEffort] : []),
        ])
      );
    }
    return { exitCode, timedOut, events, output, errors, fallbackModel: model };
  } finally {
    clearTimeout(timer);
    child?.kill();
  }
}

async function runDesktopTask(task, { harness, taskDir, auditDir, workDir, profile = null, acpHost = null }) {
  const fixture = createAcceptanceServer();
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const url = `http://127.0.0.1:${fixture.address().port}`;
  let browser;
  const downloads = [];
  const downloadErrors = [];
  try {
    browser = await chromium.launch({ headless: false });
    const context = await browser.newContext({ viewport: null, acceptDownloads: true });
    await context.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
    const page = await context.newPage();
    page.on('download', download => {
      downloads.push((async () => {
        const dest = resolve(taskDir, download.suggestedFilename() || 'download.bin');
        await download.saveAs(dest);
        const bytes = await readFile(dest);
        return { filename: download.suggestedFilename(), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
      })().catch(err => { downloadErrors.push(String(err)); }));
    });
    await page.goto(`${url}/bench/${task.id}`, { waitUntil: 'load' });
    if (process.platform === 'win32') {
      const cdp = await context.newCDPSession(page);
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
      const title = `EchoFlow-bench-${task.id}-${process.pid}-${Date.now()}`;
      await page.evaluate(t => { document.title = t; }, title);
      execFileSync('powershell.exe', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        fileURLToPath(new URL('./desktop/win-raise.ps1', import.meta.url)), '-Title', title,
      ], { stdio: 'pipe' });
    } else {
      await page.evaluate(() => document.documentElement.requestFullscreen()).catch(() => {});
      await page.bringToFront();
      const title = `EchoFlow-bench-${task.id}-${process.pid}-${Date.now()}`;
      await page.evaluate(t => { document.title = t; }, title).catch(() => {});
      try {
        execFileSync(process.env.ECHOFLOW_PYTHON ?? '/usr/bin/python3', [
          '-B', fileURLToPath(new URL('./desktop/linux-raise.py', import.meta.url)),
          '--title', title, '--once', '--best-effort',
        ], { stdio: 'ignore' });
      } catch {}
    }

    const env = {
      ECHOFLOW_DESKTOP: '1', ECHOFLOW_AUDIT_DIR: auditDir, ECHOFLOW_HARNESS: `${harness}-desktop`,
      ...(profile ? { ECHOFLOW_PROFILE: profile } : {}),
      ...(profile === 'eco' ? { ECHOFLOW_EXECUTOR: '1' } : {}),
    };
    for (const key of ['DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE', 'ECHOFLOW_PYTHON', 'ECHOFLOW_OLLAMA_URL', 'ECHOFLOW_GROUNDING_PROVIDER']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const prompt = buildTaskPrompt(task, { harness, mode: 'desktop', profile });
    await writeFile(resolve(taskDir, 'prompt.txt'), prompt);
    const cli = await runHarness({ harness, mode: 'desktop', prompt, env, workDir, taskDir, profile, acpHost });
    await page.evaluate(() => new Promise(r => setTimeout(r, 50))).catch(() => {});
    await Promise.all(downloads);
    const observed = await page.evaluate(() => window.__bench?.state ?? null).catch(() => null);
    const auditText = await readFile(resolve(auditDir, 'desktop.jsonl'), 'utf8').catch(() => '');
    const records = parseJsonlSafe(auditText);
    return { ...cli, observed, records, downloadErrors };
  } finally {
    await browser?.close().catch(() => {});
    await new Promise(r => fixture.close(r));
  }
}

async function runBrowserTask(task, { harness, taskDir, auditDir, workDir, acpHost = null }) {
  const fixture = createAcceptanceServer({ rootBenchId: task.id });
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const url = `http://127.0.0.1:${fixture.address().port}`;
  try {
    const env = {
      ECHOFLOW_BROWSER: '1',
      ECHOFLOW_FIXTURE_URL: url,
      ECHOFLOW_ARTIFACT_DIR: auditDir,
      ECHOFLOW_AUDIT_DIR: auditDir,
      ECHOFLOW_HARNESS: harness,
    };
    const prompt = buildTaskPrompt(task, { harness, mode: 'browser' });
    await writeFile(resolve(taskDir, 'prompt.txt'), prompt);
    const cli = await runHarness({ harness, mode: 'browser', prompt, env, workDir, taskDir, acpHost });
    const auditText = await readFile(resolve(auditDir, 'browser.jsonl'), 'utf8').catch(() => '');
    const records = parseJsonlSafe(auditText);
    const observed = extractBrowserObservedState(records);
    return { ...cli, observed, records, downloadErrors: [] };
  } finally {
    await new Promise(r => fixture.close(r));
  }
}

async function executeTask(task, { harness, mode, outDir, profile = null, acpHost = null }) {
  if (mode === 'browser' && !task.browserCompatible) {
    return {
      id: task.id,
      title: task.title,
      harness,
      mode,
      skipped: true,
      reason: 'not browserCompatible (requires action outside browser open/fill/click/download/observe)',
      pass: null,
      steps: 0,
      latency: null,
      tokens: null,
      costUsd: null,
      diff: null,
    };
  }
  const taskDir = resolve(outDir, 'tasks', task.id);
  const auditDir = resolve(taskDir, mode);
  const workDir = resolve(taskDir, 'workspace');
  await mkdir(auditDir, { recursive: true });
  await mkdir(workDir, { recursive: true });

  const toolName = mode === 'desktop' ? 'desktop' : 'browser';
  let runResult;
  let error = null;
  try {
    runResult = mode === 'desktop'
      ? await runDesktopTask(task, { harness, taskDir, auditDir, workDir, profile, acpHost })
      : await runBrowserTask(task, { harness, taskDir, auditDir, workDir, acpHost });
  } catch (err) {
    error = String(err);
    runResult = { exitCode: 1, timedOut: false, events: [], output: '', errors: '', observed: null, records: [], downloadErrors: [] };
  }

  await writeFile(resolve(taskDir, 'events.jsonl'), runResult.output);
  await writeFile(resolve(taskDir, 'stderr.txt'), runResult.errors);
  const norm = normalizeEvents(runResult.events, harness, toolName);
  await writeFile(resolve(taskDir, 'trace-summary.jsonl'), norm.trace.map(t => JSON.stringify(t) + '\n').join(''));

  const compared = compare(task.expected, runResult.observed, task.compare);
  const usage = extractUsageMetrics(runResult.events);
  const stepMetrics = extractStepMetrics(runResult.records, mode);
  const integrityOk = runResult.exitCode === 0
    && !runResult.timedOut
    && !error
    && runResult.downloadErrors.length === 0
    && norm.turnCompleted
    && norm.echoflowCalls > 0
    && norm.foreignTools.length === 0;
  const pass = Boolean(compared.pass && integrityOk);

  let reason = null;
  if (!pass) {
    if (error) reason = error;
    else if (runResult.timedOut) reason = 'timed out';
    else if (norm.foreignTools.length > 0) reason = `foreign tools: ${norm.foreignTools.join(', ')}`;
    else if (!norm.turnCompleted || runResult.exitCode !== 0) reason = `harness exit=${runResult.exitCode}, turnCompleted=${norm.turnCompleted}`;
    else if (norm.echoflowCalls === 0) reason = 'no echoflow MCP calls';
    else if (!compared.pass) reason = `state mismatch (${compared.diff?.length ?? 0} diff(s))`;
  }

  const record = {
    id: task.id,
    title: task.title,
    harness,
    mode,
    profile,
    model: usage.model ?? runResult.fallbackModel ?? null,
    skipped: false,
    pass,
    comparePass: compared.pass,
    integrityOk,
    reason,
    expected: task.expected,
    observed: runResult.observed,
    diff: compared.diff,
    steps: stepMetrics.steps,
    latency: stepMetrics.latency,
    tokens: usage.tokens,
    costUsd: usage.costUsd,
    exitCode: runResult.exitCode,
    timedOut: runResult.timedOut,
    echoflowCalls: norm.echoflowCalls,
    foreignTools: norm.foreignTools,
  };
  await writeFile(resolve(taskDir, 'result.json'), JSON.stringify(record, null, 2));
  return record;
}

async function main() {
  const { harness, mode, only, outDir, profile, acp } = parseBenchmarkArgs(process.argv.slice(2));
  const tasks = selectTasks(JSON.parse(await readFile(TASKS_PATH, 'utf8')), only);
  await mkdir(dirname(outDir), { recursive: true });
  await mkdir(outDir); // Refuse existing directory so stale runs never mix.
  const resultsPath = resolve(outDir, 'results.jsonl');
  const results = [];
  // One warm agy ACP process for the whole battery (no per-task CLI start, no global mcp_config.json edits).
  const agyBin = harness === 'agy' ? resolveHarnessBinary('agy').command : null;
  const acpHost = harness === 'agy' && acp !== false && supportsAgyAcp(agyBin) ? new AgyAcpSessionHost({ bin: agyBin }) : null;
  try {
    for (const task of tasks) {
      const res = await executeTask(task, { harness, mode, outDir, profile, acpHost });
      results.push(res);
      await appendFile(resultsPath, JSON.stringify(res) + '\n');
    }
  } finally {
    await acpHost?.close();
  }
  const summary = summarizeResults(results, { harness, mode });
  summary.profile = profile;
  summary.acp = Boolean(acpHost);
  await writeFile(resolve(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  await writeFile(resolve(outDir, 'summary.md'), buildSummaryMarkdown(summary));
  console.log(JSON.stringify({
    harness,
    mode,
    passed: summary.passed,
    executed: summary.executed,
    skipped: summary.skipped,
    successRate: summary.successRate,
    summaryJson: resolve(outDir, 'summary.json'),
    summaryMd: resolve(outDir, 'summary.md'),
  }));
  if (summary.failed > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
