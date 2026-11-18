// Interactive native MCP session: one JSON action per line, images kept local.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createInterface } from 'node:readline';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const directory = resolve(`artifacts/desktop-${Date.now()}`);
await mkdir(directory, { recursive: true });
const client = new Client({ name: 'echoflow-desktop-validation', version: '0.1.0' });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
  env: { ...process.env, ECHOFLOW_DESKTOP: '1', ECHOFLOW_AUDIT_DIR: directory, ECHOFLOW_HARNESS: 'desktop-session' },
  stderr: 'inherit',
});
try {
  await client.connect(transport);
  console.log(`Native desktop MCP ready (audit: ${directory}). Enter JSON, starting with {"action":"open"}. Ctrl+C disconnects.`);
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    try {
      const result = await client.callTool({ name: 'desktop', arguments: JSON.parse(line) }, undefined, { timeout: 60000 });
      for (const block of result.content) {
        if (block.type === 'text') console.log(block.text);
      }
    } catch (e) { console.error(e.message); }
  }
} finally { await client.close(); }
