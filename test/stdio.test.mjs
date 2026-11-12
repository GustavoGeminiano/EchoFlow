import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('stdio handshake, discovery, diagnostics and unknown tool', { timeout: 15000 }, async () => {
  const client = new Client({ name: 'echoflow-test', version: '0.1.0' });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))], stderr: 'pipe' });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name), ['diagnostics']);
    const result = await client.callTool({ name: 'diagnostics', arguments: {} });
    assert.notEqual(result.isError, true);
    const report = JSON.parse(result.content[0].text);
    assert.equal(report.platform, process.platform);
    assert.equal(report.desktopControl.implemented, false);
    assert.deepEqual(result.structuredContent, report);
    const missing = await client.callTool({ name: 'not_a_tool', arguments: {} });
    assert.equal(missing.isError, true);
  } finally { await client.close(); }
});
