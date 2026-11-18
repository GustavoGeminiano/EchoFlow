import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function acceptanceFlow(call, dir, steps) {
  await mkdir(dir, { recursive: true });
  async function action(args) {
    const start = Date.now(); const result = await call(args);
    if (result.isError) throw new Error(JSON.stringify(result.content));
    const state = result.structuredContent ?? JSON.parse(result.content.find(c => c.type === 'text').text);
    const image = result.content.find(c => c.type === 'image');
    const screenshot = `${String(steps.length).padStart(2, '0')}-${args.action}.png`;
    if (image) await writeFile(join(dir, screenshot), Buffer.from(image.data, 'base64'));
    steps.push({ action: args, durationMs: Date.now() - start, state, screenshot: image ? screenshot : null });
    return state;
  }
  await action({ action: 'open' });
  await action({ action: 'fill', selector: '#message', text: 'wrong' });
  const negative = await action({ action: 'click', selector: 'button[type=submit]' });
  assert.equal(negative.success, 'false');
  await action({ action: 'fill', selector: '#message', text: 'EchoFlow OK' });
  const confirmed = await action({ action: 'click', selector: 'button[type=submit]' });
  assert.equal(confirmed.value, 'EchoFlow OK');
  assert.equal(confirmed.result, 'SUCESSO: EchoFlow OK');
  assert.equal(confirmed.success, 'true');
  const downloaded = await action({ action: 'download', selector: 'a[download]' });
  const bytes = await readFile(downloaded.download.path);
  assert.equal(bytes.toString(), 'id,name\n1,EchoFlow\n');
  assert.equal(downloaded.download.sha256, createHash('sha256').update(bytes).digest('hex'));
  const reset = await action({ action: 'click', selector: 'button[type=reset]' });
  assert.equal(reset.value, ''); assert.equal(reset.success, 'false');
  return { confirmed: true, downloaded: true, reset: true };
}
