import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createAcceptanceServer } from '../scripts/acceptance-server.mjs';
import { acceptanceFlow } from '../scripts/acceptance-flow.mjs';

test('browser MCP completes fixture, verifies download and reset, rejects invalid sequence', { timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echoflow-'));
  const fixture = createAcceptanceServer(); fixture.listen(0, '127.0.0.1'); await once(fixture, 'listening');
  const client = new Client({ name: 'browser-test', version: '0.1.0' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
      env: { ...process.env, ECHOFLOW_BROWSER: '1', ECHOFLOW_FIXTURE_URL: `http://127.0.0.1:${fixture.address().port}`, ECHOFLOW_ARTIFACT_DIR: dir, ECHOFLOW_AUDIT_DIR: dir }, stderr: 'pipe' }));
    const call = args => client.callTool({ name: 'browser', arguments: args });
    assert.equal((await call({ action: 'observe' })).isError, true);
    const steps = [];
    assert.deepEqual(await acceptanceFlow(call, dir, steps), { confirmed: true, downloaded: true, reset: true });
    assert.equal(steps.length, 7);
    const audit = (await readFile(join(dir, 'browser.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(audit.length, 7);
    assert.equal(audit[4].state.success, 'true');
    assert.equal(audit[6].state.value, '');
    assert.equal((await call({ action: 'fill' })).isError, true);
    await call({ action: 'close' });
    assert.equal((await call({ action: 'observe' })).isError, true);
  } finally {
    await client.callTool({ name: 'browser', arguments: { action: 'close' } }).catch(() => {});
    await client.close(); await new Promise(resolve => fixture.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test('browser MCP supports elements, includeImage:false, jpeg, verified_steps with expectation_failed preservation, and non-fixture loopback routes', { timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echoflow-b2-'));
  const fixture = createAcceptanceServer(); fixture.listen(0, '127.0.0.1'); await once(fixture, 'listening');
  const origin = `http://127.0.0.1:${fixture.address().port}`;
  const client = new Client({ name: 'browser-fast-test', version: '0.1.0' });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
      env: { ...process.env, ECHOFLOW_BROWSER: '1', ECHOFLOW_FIXTURE_URL: origin, ECHOFLOW_ARTIFACT_DIR: dir, ECHOFLOW_AUDIT_DIR: dir },
      stderr: 'pipe',
    }));
    const call = args => client.callTool({ name: 'browser', arguments: args });

    // Cross-origin URL must be rejected.
    assert.equal((await call({ action: 'open', url: 'https://example.com' })).isError, true);

    // Same-origin secondary page without #message/#result works immediately without 10s timeout.
    const benchRes = await call({ action: 'open', url: `${origin}/bench/1`, includeImage: false });
    assert.equal(benchRes.isError, undefined);
    assert.equal(benchRes.content.length, 1);
    assert.equal(benchRes.structuredContent.captured, false);

    // Fixture root + elements + includeImage:false + verified_steps.
    await call({ action: 'open', format: 'jpeg', quality: 75 });
    const els = await call({ action: 'elements', includeImage: false });
    assert.equal(els.content.length, 1);
    assert.ok(els.structuredContent.elements.some(e => e.selector === '#message'));

    // Failed postcondition on step 1 aborts step 2, preserves session, and captures diagnostic screenshot.
    const failedBatch = await call({
      action: 'verified_steps',
      includeImage: false,
      steps: [
        { action: 'fill', selector: '#message', text: 'EchoFlow OK', expect: { selector: '#message', kind: 'value', equals: 'MISMATCH' } },
        { action: 'click', selector: 'button[type=submit]', expect: { selector: '#result', kind: 'text', equals: 'SUCESSO: EchoFlow OK' } },
      ],
    });
    assert.equal(failedBatch.isError, undefined);
    assert.equal(failedBatch.structuredContent.status, 'expectation_failed');
    assert.equal(failedBatch.structuredContent.abortedAt, 0);
    assert.equal(failedBatch.structuredContent.value, 'EchoFlow OK');
    assert.equal(failedBatch.structuredContent.result, 'Aguardando confirmação');
    assert.equal(failedBatch.content.length, 2);

    // Same session remains alive and can complete the batch cleanly.
    const okBatch = await call({
      action: 'verified_steps',
      format: 'jpeg',
      quality: 75,
      steps: [
        { action: 'fill', selector: '#message', text: 'EchoFlow OK', expect: { selector: '#message', kind: 'value', equals: 'EchoFlow OK' } },
        { action: 'click', selector: 'button[type=submit]', expect: { selector: '#result', kind: 'text', equals: 'SUCESSO: EchoFlow OK' } },
      ],
    });
    assert.equal(okBatch.structuredContent.status, 'completed');
    assert.equal(okBatch.structuredContent.completed, 2);
    assert.equal(okBatch.structuredContent.mimeType, 'image/jpeg');
  } finally {
    await client.callTool({ name: 'browser', arguments: { action: 'close' } }).catch(() => {});
    await client.close(); await new Promise(resolve => fixture.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
