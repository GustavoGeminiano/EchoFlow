import { registerBrowser } from './browser.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { platform, arch } from 'node:os';

export function createServer(): McpServer {
  const server = new McpServer({ name: 'echoflow', version: '0.1.0' });
  server.registerTool('diagnostics', {
    description: 'Report EchoFlow runtime and implemented capabilities. Does not control the desktop.',
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const report = {
      server: 'echoflow', version: '0.1.0', platform: platform(), architecture: arch(),
      node: process.version, transport: 'stdio',
      desktopControl: { implemented: false },
      graphicalSession: process.platform === 'linux' ? (process.env.XDG_SESSION_TYPE ?? 'unknown') : 'not-detected',
    };
    return { content: [{ type: 'text', text: JSON.stringify(report) }], structuredContent: report };
  });
  if (process.env.ECHOFLOW_BROWSER === '1') {
    const close = registerBrowser(server);
    server.server.onclose = () => { void close(); };
  }
  return server;
}
