import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

const server = createServer();
try {
  await server.connect(new StdioServerTransport());
} catch (error) {
  console.error('EchoFlow startup failed:', error);
  process.exitCode = 1;
}
