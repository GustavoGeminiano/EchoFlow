import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function createAcceptanceServer(options = {}) {
  const rootBenchId = typeof options.rootBenchId === 'string' && /^[a-z0-9-]+$/.test(options.rootBenchId)
    ? options.rootBenchId : null;
  const routes = new Map([
    ['/', rootBenchId
      ? { file: `../benchmark/${rootBenchId}.html`, type: 'text/html; charset=utf-8' }
      : { file: 'index.html', type: 'text/html; charset=utf-8' }],
    ['/desktop', { file: 'desktop.html', type: 'text/html; charset=utf-8' }],
    ['/sample.csv', { file: 'sample.csv', type: 'text/csv; charset=utf-8' }],
  ]);
  return createServer(async (req, res) => {
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return;
    }
    const benchMatch = typeof req.url === 'string' ? /^\/bench\/([a-z0-9-]+)$/.exec(req.url) : null;
    const route = routes.get(req.url)
      ?? (benchMatch ? { file: `../benchmark/${benchMatch[1]}.html`, type: 'text/html; charset=utf-8', optional: true } : null);
    if (!route) { res.writeHead(404).end(); return; }
    try {
      const body = await readFile(new URL(`../fixtures/acceptance/${route.file}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': route.type, 'Cache-Control': 'no-store',
        ...(route.file === 'sample.csv' ? { 'Content-Disposition': 'attachment; filename="echoflow-sample.csv"' } : {}) });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      res.writeHead(route.optional && error?.code === 'ENOENT' ? 404 : 500).end();
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.ECHOFLOW_FIXTURE_PORT ?? 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid ECHOFLOW_FIXTURE_PORT');
  const server = createAcceptanceServer();
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`EchoFlow fixture: http://127.0.0.1:${port}`));
}
