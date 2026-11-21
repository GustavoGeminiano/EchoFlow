import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function createMultiappServer() {
  const routes = new Map([
    ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
    ['/vendas.csv', { file: 'vendas.csv', type: 'text/csv; charset=utf-8', attachment: 'vendas.csv' }],
  ]);

  return createServer(async (req, res) => {
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const urlPath = typeof req.url === 'string' ? req.url.split('?')[0] : '';
    const route = routes.get(urlPath);
    if (!route) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(new URL(`../../fixtures/multiapp/${route.file}`, import.meta.url));
      res.writeHead(200, {
        'Content-Type': route.type,
        'Cache-Control': 'no-store',
        ...(route.attachment ? { 'Content-Disposition': `attachment; filename="${route.attachment}"` } : {}),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(500).end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.ECHOFLOW_MULTIAPP_PORT ?? 4318);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid ECHOFLOW_MULTIAPP_PORT');
  }
  const server = createMultiappServer();
  server.on('error', err => {
    console.error(err.message);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => console.log(`EchoFlow multiapp fixture: http://127.0.0.1:${port}`));
}
