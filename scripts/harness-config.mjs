import { fileURLToPath } from 'node:url';
// Output configuration only; never modify a user configuration implicitly.
const entry = { command: process.execPath,
  args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))] };
console.log(JSON.stringify({ mcpServers: { echoflow: entry } }, null, 2));
