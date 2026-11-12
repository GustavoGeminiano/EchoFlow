import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
const client = new Client({ name: 'echoflow-preflight', version: '0.1.0' });
const transport = new StdioClientTransport({ command: process.execPath,
  args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))], stderr: 'inherit' });
const timer = setTimeout(() => { console.error('MCP preflight timed out'); process.exit(1); }, 15000);
try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  if (!tools.some(t => t.name === 'diagnostics')) throw new Error('diagnostics missing');
  const result = await client.callTool({ name: 'diagnostics', arguments: {} });
  if (result.isError) throw new Error('diagnostics failed');
  console.log(JSON.stringify({ kind: 'sdk-preflight', harnessValidation: false,
    tools: tools.map(t => t.name), diagnostics: result.structuredContent }, null, 2));
} finally { clearTimeout(timer); await client.close(); }
