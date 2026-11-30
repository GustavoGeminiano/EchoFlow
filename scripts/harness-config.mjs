import { fileURLToPath } from 'node:url';
// Output configuration only; never modify a user configuration implicitly.
// --desktop adds ECHOFLOW_DESKTOP=1 (real mouse/keyboard control) and the audit log folder; default is diagnostics only.
const desktop = process.argv.includes('--desktop');
const auditDir = fileURLToPath(new URL('../artifacts/audit', import.meta.url));
const entry = { command: process.execPath,
  args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
  ...(desktop ? { env: { ECHOFLOW_DESKTOP: '1', ECHOFLOW_AUDIT_DIR: auditDir } } : {}) };
console.log(JSON.stringify({ mcpServers: { echoflow: entry } }, null, 2));
// Commands go to stderr so stdout stays valid JSON for piping.
const env = desktop ? `-e ECHOFLOW_DESKTOP=1 -e "ECHOFLOW_AUDIT_DIR=${auditDir}" ` : '';
const target = `"${entry.command}" "${entry.args[0]}"`;
// claude's -e is variadic: it must come after the server name or it swallows it.
console.error(`\nClaude Code: claude mcp add --scope local --transport stdio echoflow ${env}-- ${target}`);
console.error(`Antigravity: agy mcp add ${env}echoflow ${target}`);
