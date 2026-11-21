import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAcceptanceServer } from './acceptance-server.mjs';
import { gradeAutonomous, normalizeEvents } from './grade-autonomous.mjs';
import { resolveHarnessBinary } from './claude-desktop-autonomous.mjs';
import { parseJsonlSafe } from './jsonl.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const TIMEOUT_MS = 240000;
const NAME = 'echoflow';

export const agyConfigPath = () => process.env.ECHOFLOW_AGY_MCP_CONFIG
  ?? resolve(homedir(), '.gemini', 'config', 'mcp_config.json');

// agy has no per-session MCP config: the entry lives in a global file. Refuse a pre-existing
// entry, run fn, then restore the exact original bytes (or delete the file if it was absent).
export async function withAgyEntry(configPath, add, fn) {
  const original = await readFile(configPath).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (original && JSON.parse(original.toString('utf8') || '{}').mcpServers?.[NAME]) {
    throw new Error(`Refusing to run: ${configPath} already has an "${NAME}" MCP server`);
  }
  try { await add(); return await fn(); }
  finally { if (original) await writeFile(configPath, original); else await rm(configPath, { force: true }); }
}

export const buildPrompt = harness => {
  const tool = harness === 'agy'
    ? 'the echoflow MCP server\'s browser tool (call_mcp_tool with ServerName echoflow and ToolName browser)'
    : 'the echoflow browser MCP tool (mcp__echoflow__browser)';
  const forbidden = harness === 'agy'
    ? 'Do not use built-in browser_* tools, shell, other MCP servers or subagents; the only file you may read is the echoflow tool schema.'
    : 'Do not use shell, file tools, other MCP servers or subagents.';
  return `This is an EchoFlow acceptance run, not a coding task. Use only ${tool} to complete the task in the configured local fixture. ${forbidden} Goal: fill the confirmation field with exactly EchoFlow OK, confirm it and verify the visible success, download the sample CSV and verify the download result. Then reset the form and verify the empty initial state. Choose your own actions and selectors from the page observations and screenshots. Finish with a concise truthful summary. Do not close the browser until after observing reset. No repository edits or Notion updates: the outer harness records results.`;
};

async function main() {
  const args = process.argv.slice(2);
  const hi = args.indexOf('--harness');
  const harness = hi >= 0 ? args.splice(hi, 2)[1] : undefined;
  if (!['claude', 'agy'].includes(harness)) throw new Error('Usage: harness-autonomous.mjs --harness claude|agy [outDir]');
  const dir = resolve(args[0] ?? `artifacts/${harness}-autonomous-${Date.now()}`);
  await mkdir(dirname(dir), { recursive: true });
  await mkdir(dir); // Refuse existing output: stale evidence must never count as a new run.
  const auditDir = resolve(dir, 'browser'); await mkdir(auditDir, { recursive: true });
  const workDir = resolve(dir, 'workspace'); await mkdir(workDir, { recursive: true });
  const fixture = createAcceptanceServer(); fixture.listen(0, '127.0.0.1'); await once(fixture, 'listening');
  const url = `http://127.0.0.1:${fixture.address().port}`;
  // Never ECHOFLOW_DESKTOP: this run is browser-only.
  const env = { ECHOFLOW_BROWSER: '1', ECHOFLOW_FIXTURE_URL: url, ECHOFLOW_ARTIFACT_DIR: auditDir,
    ECHOFLOW_AUDIT_DIR: auditDir, ECHOFLOW_HARNESS: harness };
  const server = { command: process.execPath, args: [resolve(root, 'dist/index.js')] };
  const { command: bin } = resolveHarnessBinary(harness);
  const model = process.env.ECHOFLOW_CLAUDE_MODEL ?? 'sonnet';
  const prompt = buildPrompt(harness);
  await writeFile(resolve(dir, 'prompt.txt'), prompt);
  const report = { timestamp: new Date().toISOString(), platform: process.platform, node: process.version, harness,
    harnessVersion: null, model: null, autonomousModel: true, desktopInput: false, mode: 'playwright-browser', success: false };
  const events = []; let output = ''; let errors = ''; let child; let timer;
  const run = async () => {
    let cmdArgs;
    if (harness === 'claude') {
      const mcpConfig = resolve(dir, 'mcp-config.json');
      await writeFile(mcpConfig, JSON.stringify({ mcpServers: { [NAME]: { ...server, env } } }));
      // --tools "" removes every built-in tool; only the echoflow browser tool may run.
      cmdArgs = ['-p', prompt, '--mcp-config', mcpConfig, '--strict-mcp-config', '--tools', '',
        '--allowedTools', 'mcp__echoflow__browser', '--permission-mode', 'dontAsk', '--no-session-persistence',
        '--output-format', 'stream-json', '--verbose', '--model', model];
      report.model = model;
    } else {
      cmdArgs = ['-p', prompt, '--output-format', 'stream-json', '--dangerously-skip-permissions',
        ...(process.env.ECHOFLOW_AGY_MODEL ? ['--model', process.env.ECHOFLOW_AGY_MODEL] : [])];
      // agy events carry no model id; fall back to the CLI's configured default.
      report.model = process.env.ECHOFLOW_AGY_MODEL ?? await readFile(resolve(homedir(), '.gemini', 'antigravity-cli', 'settings.json'), 'utf8')
        .then(s => JSON.parse(s).model ?? null, () => null);
    }
    child = spawn(bin, cmdArgs, { cwd: workDir, stdio: ['ignore', 'pipe', 'pipe'] });
    timer = setTimeout(() => { report.timedOut = true; child.kill(); }, TIMEOUT_MS);
    child.stderr.on('data', d => { errors = (errors + d).slice(-12000); });
    createInterface({ input: child.stdout }).on('line', line => { output += line + '\n'; try { events.push(JSON.parse(line)); } catch {} });
    const [exitCode] = await once(child, 'close');
    return exitCode;
  };
  try {
    report.harnessVersion = execFileSync(bin, ['--version'], { encoding: 'utf8' }).trim();
    const exitCode = harness === 'agy'
      ? await withAgyEntry(agyConfigPath(),
        () => execFileSync(bin, ['mcp', 'add', ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), NAME, '--', server.command, ...server.args], { stdio: 'ignore' }),
        run)
      : await run();
    report.exitCode = exitCode;
    await writeFile(resolve(dir, 'events.jsonl'), output);
    await writeFile(resolve(dir, 'stderr.txt'), errors);
    const audit = await readFile(resolve(auditDir, 'browser.jsonl'), 'utf8').catch(() => '');
    const records = parseJsonlSafe(audit);
    const bytes = await readFile(resolve(auditDir, 'echoflow-sample.csv')).catch(() => null);
    Object.assign(report, gradeAutonomous(records, bytes, events, exitCode, harness));
    const result = events.find(e => e.type === 'result' || e.event === 'result');
    report.model = events.find(e => e.type === 'system' && e.subtype === 'init')?.model ?? report.model;
    report.usage = result?.usage ?? result?.result?.usage ?? null;
    if (result?.total_cost_usd != null) report.costUsd = result.total_cost_usd;
    report.steps = records.length;
    await writeFile(resolve(dir, 'trace-summary.jsonl'),
      normalizeEvents(events, harness).trace.map(t => JSON.stringify(t) + '\n').join(''));
  } catch (error) { report.error = String(error); }
  finally {
    clearTimeout(timer); child?.kill();
    await new Promise(resolve => fixture.close(resolve));
    await writeFile(resolve(dir, 'report.json'), JSON.stringify(report, null, 2));
  }
  if (!report.success) process.exitCode = 1;
  console.log(JSON.stringify({ success: report.success, report: resolve(dir, 'report.json'), criteria: report.criteria, error: report.error }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
