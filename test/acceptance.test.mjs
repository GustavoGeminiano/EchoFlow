import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createAcceptanceServer } from '../scripts/acceptance-server.mjs';

test('fixture serves exact download, resettable page, rejects writes and other paths', async () => {
  const server = createAcceptanceServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(base);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /type="reset"/);
    assert.match(html, /data-success="false"/);
    const desktopPage = await fetch(`${base}/desktop`);
    assert.equal(desktopPage.status, 200);
    const desktopHtml = await desktopPage.text();
    assert.match(desktopHtml, /id="dblclick-target"/);
    assert.match(desktopHtml, /window\.__echoflow/);
    assert.match(desktopHtml, /i < 20/);
    const csv = await fetch(`${base}/sample.csv`);
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-disposition'), /attachment/);
    assert.equal(await csv.text(), 'id,name\n1,EchoFlow\n');
    assert.equal((await fetch(base, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/package.json`)).status, 404);
    assert.equal(await (await fetch(base, { method: 'HEAD' })).text(), '');
  } finally { await new Promise(resolve => server.close(resolve)); }
});
