import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAcceptanceServer } from './acceptance-server.mjs';
import { gradeAutonomous } from './grade-autonomous.mjs';
import { parseJsonlSafe } from './jsonl.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = resolve(process.argv[2] ?? `artifacts/autonomous-${Date.now()}`);
await mkdir(dirname(dir), { recursive: true });
await mkdir(dir); // Refuse existing output: stale evidence must never count as a new run.
const auditDir = resolve(dir, 'browser'); await mkdir(auditDir, { recursive: true });
const workDir = resolve(dir, 'workspace'); await mkdir(workDir, { recursive: true });
const fixture = createAcceptanceServer(); fixture.listen(0, '127.0.0.1'); await once(fixture, 'listening');
const url = `http://127.0.0.1:${fixture.address().port}`;
const codex = process.env.ECHOFLOW_CODEX_BIN ?? 'codex';
const config = {
  'mcp_servers.echoflow.tools.browser.approval_mode': '"approve"',
  'mcp_servers.echoflow.command': JSON.stringify(process.execPath),
  'mcp_servers.echoflow.args': JSON.stringify([resolve(root, 'dist/index.js')]),
  'mcp_servers.echoflow.env': `{ ECHOFLOW_BROWSER = "1", ECHOFLOW_FIXTURE_URL = ${JSON.stringify(url)}, ECHOFLOW_ARTIFACT_DIR = ${JSON.stringify(auditDir)}, ECHOFLOW_AUDIT_DIR = ${JSON.stringify(auditDir)} }`,
};
const prompt = `This is an EchoFlow acceptance run, not a coding task. Use only the echoflow browser MCP tool to complete the task in the configured local fixture. Do not use shell, file tools, other MCP servers or subagents. Goal: fill the confirmation field with exactly EchoFlow OK, confirm it and verify the visible success, download the sample CSV and verify the download result. Then reset the form and verify the empty initial state. Choose your own actions and selectors from the page observations and screenshots. Finish with a concise truthful summary. Do not close the browser until after observing reset. No repository edits or Notion updates: the outer harness records results.`;
await writeFile(resolve(dir, 'prompt.txt'), prompt);
const args = ['exec', '--ignore-user-config', '--ephemeral', '--json', '--skip-git-repo-check', '--sandbox', 'read-only',
  '--disable', 'shell_tool', '--disable', 'multi_agent', '-C', workDir,
  ...Object.entries(config).flatMap(([k,v]) => ['-c', `${k}=${v}`]), '-'];
const report = { timestamp: new Date().toISOString(), platform: process.platform, node: process.version,
  autonomousModel: true, harness: 'codex-exec', desktopInput: false, success: false };
const events = []; let output = ''; let errors = ''; let child; let timer;
try {
  report.codexVersion = execFileSync(codex, ['--version'], { encoding: 'utf8' }).trim();
  child = spawn(codex, args, { cwd: workDir, stdio: ['pipe','pipe','pipe'] });
  timer = setTimeout(() => { report.timedOut = true; child.kill(); }, 180000);
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);
  child.stderr.on('data', d => { errors = (errors + d).slice(-12000); });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => { output += line + '\n'; try { events.push(JSON.parse(line)); } catch {} });
  const [exitCode] = await once(child, 'close'); report.exitCode = exitCode;
  await writeFile(resolve(dir, 'events.jsonl'), output);
  await writeFile(resolve(dir, 'stderr.txt'), errors);
  const audit = await readFile(resolve(auditDir,'browser.jsonl'),'utf8').catch(() => '');
  const records = parseJsonlSafe(audit);
  const bytes = await readFile(resolve(auditDir,'echoflow-sample.csv')).catch(() => null);
  Object.assign(report, gradeAutonomous(records, bytes, events, exitCode));
  report.usage = events.find(e => e.type === 'turn.completed')?.usage ?? null;
  report.steps = records.length;
} catch (error) { report.error = String(error); }
finally {
  clearTimeout(timer); child?.kill();
  await new Promise(resolve => fixture.close(resolve));
  await writeFile(resolve(dir,'report.json'), JSON.stringify(report,null,2));
}
if (!report.success) process.exitCode = 1;
console.log(JSON.stringify({ success: report.success, report: resolve(dir,'report.json'), criteria: report.criteria, error: report.error }));
