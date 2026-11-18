import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAcceptanceServer } from './acceptance-server.mjs';
import { acceptanceFlow } from './acceptance-flow.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = resolve(process.argv[2] ?? `artifacts/codex-${Date.now()}`);
await mkdir(dir, { recursive: true });
const fixture = createAcceptanceServer(); fixture.listen(0, '127.0.0.1'); await once(fixture, 'listening');
const url = `http://127.0.0.1:${fixture.address().port}`;
const config = {
  'mcp_servers.echoflow.command': JSON.stringify(process.execPath),
  'mcp_servers.echoflow.args': JSON.stringify([resolve(root, 'dist/index.js')]),
  'mcp_servers.echoflow.env': `{ ECHOFLOW_BROWSER = "1", ECHOFLOW_FIXTURE_URL = ${JSON.stringify(url)}, ECHOFLOW_ARTIFACT_DIR = ${JSON.stringify(dir)}, ECHOFLOW_HEADED = ${JSON.stringify(process.env.ECHOFLOW_HEADED ?? '0')} }`,
};
const codex = process.env.ECHOFLOW_CODEX_BIN ?? 'codex';
const args = ['app-server', '--stdio', ...Object.entries(config).flatMap(([key, value]) => ['-c', `${key}=${value}`])];
const child = spawn(codex, args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
let sequence = 0; const pending = new Map();
function rejectAll(error) { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); } pending.clear(); }
child.stdin.on('error', rejectAll);
child.on('error', rejectAll); child.on('exit', () => rejectAll(new Error('Codex exited')));
// Drain stderr without persisting account/configuration details.
child.stderr.on('data', () => {});
const lines = createInterface({ input: child.stdout });
lines.on('line', line => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const p = pending.get(msg.id); if (!p) return;
  pending.delete(msg.id); clearTimeout(p.timer);
  msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
});
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timeout: ${method}`)); }, 45000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
}
const report = { timestamp: new Date().toISOString(), platform: process.platform, node: process.version,
  harness: 'codex-app-server', autonomousModel: false, desktopInput: false, success: false, steps: [] };
let threadId;
try {
  report.codexVersion = execFileSync(codex, ['--version'], { encoding: 'utf8' }).trim();
  await rpc('initialize', { clientInfo: { name: 'echoflow-acceptance', version: '0.1.0' }, capabilities: { experimentalApi: true } });
  child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
  const inventory = await rpc('mcpServerStatus/list', { serverName: 'echoflow' });
  const server = inventory.data.find(s => s.name === 'echoflow');
  if (!server?.tools?.browser) throw new Error('Codex did not discover browser');
  report.tools = Object.keys(server.tools);
  const thread = await rpc('thread/start', { cwd: root, ephemeral: true }); threadId = thread.thread.id;
  const call = arguments_ => rpc('mcpServer/tool/call', { threadId, server: 'echoflow', tool: 'browser', arguments: arguments_ });
  report.criteria = await acceptanceFlow(call, dir, report.steps); report.success = true;
} catch (error) { report.error = String(error); process.exitCode = 1; }
finally {
  if (threadId) await rpc('mcpServer/tool/call', { threadId, server: 'echoflow', tool: 'browser', arguments: { action: 'close' } }).catch(() => {});
  child.kill(); lines.close(); rejectAll(new Error('closed'));
  await new Promise(resolve => fixture.close(resolve));
  await writeFile(resolve(dir, 'report.json'), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify({ success: report.success, report: resolve(dir, 'report.json'), error: report.error }));
