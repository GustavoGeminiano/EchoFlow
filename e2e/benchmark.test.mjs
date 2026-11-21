import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createAcceptanceServer } from '../scripts/acceptance-server.mjs';
import { compare } from '../scripts/benchmark-compare.mjs';
import { extractBrowserObservedState } from '../scripts/benchmark.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const tasksPath = resolve(root, 'fixtures/benchmark/tasks.json');

const solvers = {
  async '01-form-multi'(page) {
    await page.fill('#inp-name', 'Ana Souza');
    await page.fill('#inp-email', 'ana@echoflow.local');
    await page.fill('#inp-city', 'Curitiba');
    await page.click('#submit-btn');
  },
  async '02-dropdown'(page) {
    await page.click('#dd-trigger');
    await page.click('.dd-opt[data-value="Alta"]');
    await page.click('#apply-btn');
  },
  async '03-checkboxes'(page) {
    await page.click('input.perm[value="Leitura"]');
    await page.click('input.perm[value="Exportação"]');
    await page.click('#save-btn');
  },
  async '04-radio'(page) {
    await page.click('input[name="plan"][value="Profissional"]');
    await page.click('#confirm-btn');
  },
  async '05-dblclick-edit'(page) {
    await page.dblclick('tr[data-row="Servidor B"] td.editable');
    const editor = page.locator('tr[data-row="Servidor B"] input.cell-editor');
    await editor.fill('Ativo');
    await editor.press('Enter');
  },
  async '06-context-menu'(page) {
    await page.click('.ctx-item[data-item="Relatório Q4"]', { button: 'right' });
    await page.click('.ctx-act[data-action="Arquivar"]');
  },
  async '07-drag-drop'(page) {
    const src = await page.locator('#card-urgent').boundingBox();
    const dst = await page.locator('#zone-progress').boundingBox();
    assert.ok(src && dst);
    await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
    await page.mouse.down();
    await page.mouse.move(dst.x + dst.width / 2, dst.y + dst.height / 2, { steps: 8 });
    await page.mouse.up();
  },
  async '08-scroll-find'(page) {
    const target = page.locator('.list-item[data-id="042"]');
    await target.scrollIntoViewIfNeeded();
    await target.click();
  },
  async '09-ctrl-a-replace'(page) {
    await page.click('#project-code');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('PRJ-2026-FINAL');
    await page.click('#validate-btn');
  },
  async '10-tab-nav'(page) {
    await page.click('#f1');
    await page.keyboard.type('A1');
    await page.keyboard.press('Tab');
    await page.keyboard.type('B2');
    await page.keyboard.press('Tab');
    await page.keyboard.type('C3');
    await page.click('#done-btn');
  },
  async '11-numeric-input'(page) {
    await page.fill('#num-input', '42.5');
    await page.click('#reg-btn');
  },
  async '12-table-sort'(page) {
    await page.click('#sort-points');
    await page.click('#sort-points');
  },
  async '13-confirm-modal'(page) {
    await page.click('#delete-backup-btn');
    await page.click('#confirm-modal-btn');
  },
  async '14-copy-paste'(page) {
    const token = await page.locator('#src-token').inputValue();
    await page.fill('#dst-token', token);
    await page.click('#verify-btn');
  },
  async '15-search-pick'(page) {
    await page.fill('#search-box', 'Florianópolis');
    await page.click('.pick-btn:has-text("Florianópolis - SC")');
  },
  async '16-slider'(page) {
    const box = await page.locator('#vol-slider').boundingBox();
    assert.ok(box);
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.75, y, { steps: 10 });
    await page.mouse.up();
    await page.click('#apply-vol');
  },
  async '17-wizard'(page) {
    await page.fill('#wiz-proj', 'Atlas');
    await page.click('#next-1');
    await page.click('.env-btn[data-env="Produção"]');
    await page.click('#next-2');
    await page.click('#finish-btn');
  },
  async '18-download-gen'(page) {
    await page.click('#gen-btn');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#dl-link'),
    ]);
    assert.equal(download.suggestedFilename(), 'resumo-diario.csv');
  },
  async '19-delete-row'(page) {
    await page.click('.del-btn[data-user="Marcos Lima"]');
  },
  async '20-undo'(page) {
    await page.click('#clear-btn');
    await page.click('#undo-btn');
  },
};

test('all 20 benchmark pages load headless and reference solvers reach gold state while initial states fail', { timeout: 60000 }, async () => {
  const tasks = JSON.parse(await readFile(tasksPath, 'utf8'));
  assert.equal(tasks.length, 20);
  const server = createAcceptanceServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    for (const task of tasks) {
      const solver = solvers[task.id];
      assert.equal(typeof solver, 'function', `Missing solver for ${task.id}`);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', err => errors.push(String(err)));
      page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
      await page.route('**/*', route => {
        const u = new URL(route.request().url());
        if (u.origin === base || u.protocol === 'blob:') return route.continue();
        errors.push(`External request blocked: ${route.request().url()}`);
        return route.abort();
      });

      await page.goto(`${base}/bench/${task.id}`, { waitUntil: 'load' });
      const initial = await page.evaluate(() => window.__bench?.state);
      const wrongCheck = compare(task.expected, initial, task.compare);
      assert.equal(wrongCheck.pass, false, `Initial state for ${task.id} should fail comparator`);
      assert.ok(Array.isArray(wrongCheck.diff) && wrongCheck.diff.length > 0);

      await solver(page);
      const observed = await page.evaluate(() => window.__bench?.state);
      const goldCheck = compare(task.expected, observed, task.compare);
      assert.deepEqual(goldCheck, { pass: true, diff: null }, `Solver failed for ${task.id}: ${JSON.stringify(goldCheck)}`);
      assert.deepEqual(errors, [], `Page errors on ${task.id}: ${errors.join('; ')}`);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('echoflow browser MCP operates browserCompatible benchmark tasks via rootBenchId', { timeout: 60000 }, async () => {
  const tasks = JSON.parse(await readFile(tasksPath, 'utf8'));
  const byId = new Map(tasks.map(t => [t.id, t]));

  for (const [id, actions] of [
    ['01-form-multi', [
      { action: 'open' },
      { action: 'fill', selector: '#inp-name', text: 'Ana Souza' },
      { action: 'fill', selector: '#inp-email', text: 'ana@echoflow.local' },
      { action: 'fill', selector: '#inp-city', text: 'Curitiba' },
      { action: 'click', selector: '#submit-btn' },
      { action: 'observe' },
    ]],
    ['18-download-gen', [
      { action: 'open' },
      { action: 'click', selector: '#gen-btn' },
      { action: 'download', selector: '#dl-link' },
      { action: 'observe' },
    ]],
  ]) {
    const dir = await mkdtemp(join(tmpdir(), `echoflow-bench-${id}-`));
    const server = createAcceptanceServer({ rootBenchId: id });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const client = new Client({ name: 'bench-browser-e2e', version: '0.1.0' });
    try {
      await client.connect(new StdioClientTransport({
        command: process.execPath,
        args: [resolve(root, 'dist/index.js')],
        env: {
          ...process.env,
          ECHOFLOW_BROWSER: '1',
          ECHOFLOW_FIXTURE_URL: `http://127.0.0.1:${server.address().port}`,
          ECHOFLOW_ARTIFACT_DIR: dir,
          ECHOFLOW_AUDIT_DIR: dir,
        },
        stderr: 'pipe',
      }));
      for (const args of actions) {
        const res = await client.callTool({ name: 'browser', arguments: args });
        assert.notEqual(res.isError, true, `browser tool error on ${id} ${args.action}: ${JSON.stringify(res)}`);
      }
      await client.callTool({ name: 'browser', arguments: { action: 'close' } });
      const records = (await readFile(join(dir, 'browser.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
      const observed = extractBrowserObservedState(records);
      const task = byId.get(id);
      assert.deepEqual(compare(task.expected, observed, task.compare), { pass: true, diff: null });
    } finally {
      await client.callTool({ name: 'browser', arguments: { action: 'close' } }).catch(() => {});
      await client.close();
      await new Promise(resolve => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  }
});
