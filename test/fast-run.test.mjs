import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ImageHistoryBuffer, bufferOptionsFor, buildSystemPrompt, parseDecision, parseFastArgs, runFast,
} from '../scripts/fast-run.mjs';
import { PROFILES } from '../dist/profiles.js';

const img = n => Buffer.from(`img-${n}`).toString('base64');
const texts = buf => buf.messages.flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text));

test('ImageHistoryBuffer: watermark compaction keeps exactly the last 4 images and all text', () => {
  const buf = new ImageHistoryBuffer({ keep: 4, compactAt: 6 });
  for (let i = 1; i <= 5; i++) buf.addObservation({ text: `obs ${i}`, image: img(i), action: `click ${i}`, result: 'ok' });
  assert.equal(buf.imageCount, 5, 'below watermark: nothing dropped (stable cached prefix)');
  buf.addObservation({ text: 'obs 6', image: img(6), action: 'type', result: 'ok' });
  assert.equal(buf.imageCount, 4);
  assert.equal(buf.compactions, 1);
  const kept = buf.messages.flatMap(m => m.content.filter(b => b.type === 'image').map(b => b.k));
  assert.deepEqual(kept, [3, 4, 5, 6]);
  assert.match(buf.messages[0].content[1].text, /^\[screenshot #1 omitted — action: click 1, result: ok\]$/);
  for (let i = 1; i <= 6; i++) assert.ok(texts(buf).includes(`obs ${i}`), `text ${i} preserved`);
  assert.equal(buf.boundary, 1);
  buf.addObservation({ text: 'obs 7', image: img(7) });
  assert.equal(buf.imageCount, 5);
  buf.addObservation({ text: 'obs 8', image: img(8) });
  assert.equal(buf.imageCount, 4);
  assert.equal(buf.compactions, 2);

  const { system, messages } = buf.toAnthropic('SYS');
  assert.deepEqual(system[0].cache_control, { type: 'ephemeral' });
  const marked = messages.flatMap((m, i) => m.content.filter(b => b.cache_control).map(() => i));
  assert.deepEqual(marked, [buf.boundary], 'one breakpoint on the last compacted message');
  assert.equal(messages.flatMap(m => m.content).filter(b => b.type === 'image').length, 4);
  assert.throws(() => new ImageHistoryBuffer({ keep: 4, compactAt: 3 }), /compactAt/);
  assert.throws(() => new ImageHistoryBuffer({ keep: 0 }), /keep/);
});

test('ImageHistoryBuffer: strict Ollama ring never exceeds keep images; text-only observations do not count', () => {
  const buf = new ImageHistoryBuffer({ keep: 4, compactAt: 4 });
  for (let i = 1; i <= 9; i++) {
    buf.addObservation({ text: `t${i}`, image: img(i) });
    buf.addText('assistant', `{"action":"click","x":${i},"y":1}`);
    buf.addObservation({ text: `result ${i}` });
    assert.ok(buf.imageCount <= 4);
  }
  const ollama = buf.toOllama('SYS');
  assert.equal(ollama.flatMap(m => m.images ?? []).length, 4);
  assert.equal(ollama[0].role, 'system');
  assert.equal(texts(buf).filter(t => t.startsWith('[screenshot #')).length, 5);
  const openai = buf.toOpenAI('SYS');
  assert.equal(openai.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(b => b.type === 'image_url').length, 4);
});

test('profiles drive buffer sizes and prompts (eco / balanced / max)', () => {
  assert.deepEqual(bufferOptionsFor(PROFILES.balanced, 'anthropic'), { keep: 4, compactAt: 6 });
  assert.deepEqual(bufferOptionsFor(PROFILES.max, 'openai'), { keep: 4, compactAt: 6 });
  assert.deepEqual(bufferOptionsFor(PROFILES.balanced, 'local'), { keep: 4, compactAt: 4 });
  assert.deepEqual(bufferOptionsFor(PROFILES.eco, 'anthropic'), { keep: 2, compactAt: 4 });
  assert.deepEqual(bufferOptionsFor(PROFILES.eco, 'local', 3), { keep: 3, compactAt: 3 });
  assert.deepEqual(bufferOptionsFor(PROFILES.balanced, 'anthropic', 6), { keep: 6, compactAt: 8 });
  assert.match(buildSystemPrompt({ goal: 'g', profile: PROFILES.eco }), /Accessibility-first/);
  assert.match(buildSystemPrompt({ goal: 'g', profile: PROFILES.eco }), /crop/);
  assert.doesNotMatch(buildSystemPrompt({ goal: 'g', profile: PROFILES.balanced }), /Accessibility-first/);
  assert.match(buildSystemPrompt({ goal: 'g', profile: PROFILES.balanced }), /crop/);
  assert.match(buildSystemPrompt({ goal: 'g', profile: PROFILES.max }), /crop/);
  assert.deepEqual(parseDecision('```json\n{"action":"done","summary":"ok"}\n```'), { action: 'done', summary: 'ok' });
  assert.throws(() => parseDecision('nope'), /no JSON/);
  const a = parseFastArgs(['--goal', 'abrir', '--profile', 'eco', '--motor', 'anthropic', '--image-buffer', '3', '--max-steps', '7', '--monitor', '1'], {});
  assert.deepEqual(a, { help: false, goal: 'abrir', profile: 'eco', motor: 'anthropic', imageBuffer: 3, maxSteps: 7, monitor: 1 });
  assert.equal(parseFastArgs(['abrir', 'bloco'], {}).goal, 'abrir bloco');
  assert.throws(() => parseFastArgs(['--image-buffer', '0'], {}), />= 1/);
});

function fakeDesktop({ elements = [] } = {}) {
  const calls = [];
  let n = 0;
  return {
    calls,
    async execute(args) {
      calls.push(args);
      if (args.action === 'stop') return { ok: true };
      if (args.action === 'elements') return { ok: true, windowTitle: 'App', elements };
      const withImage = args.includeImage !== false;
      return { ok: true, width: 1280, height: 720, ...(withImage ? { image: img(++n), mimeType: 'image/jpeg' } : { captured: false }) };
    },
    stop() {},
  };
}

function scriptedFetch(motor, decisions) {
  const bodies = [];
  let i = 0;
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push({ url: String(url), body, headers: init.headers });
    const text = JSON.stringify(decisions[Math.min(i++, decisions.length - 1)]);
    const payload = motor === 'local' ? { message: { content: text }, prompt_eval_count: 100, eval_count: 10 }
      : motor === 'openai' ? { choices: [{ message: { content: text } }], usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 60 } } }
      : { content: [{ type: 'text', text }], usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 80 } };
    return { ok: true, json: async () => payload, text: async () => text };
  };
  return { fetchImpl, bodies };
}

const clicks = n => Array.from({ length: n }, (_, k) => ({ action: 'click', x: 10 + k, y: 20 }));

test('runFast eco (accessibility-first): elements without image, click_mark, zero screenshots', async () => {
  for (const platform of ['win32', 'linux']) {
    const desktop = fakeDesktop({ elements: [{ id: 1, name: 'OK', controlType: 'Button', center: { x: 5, y: 5 } }] });
    const { fetchImpl, bodies } = scriptedFetch('local', [{ action: 'click_mark', mark: 1 }, { action: 'done', summary: 'clicked OK' }]);
    const res = await runFast({ goal: 'clicar OK', profile: 'eco', motor: 'local', desktop, fetchImpl, platform, env: {} });
    assert.equal(res.status, 'completed');
    assert.equal(res.stats.screenshots, 0);
    assert.deepEqual(desktop.calls.map(c => c.action), ['open', 'elements', 'click_mark', 'stop']);
    assert.equal(desktop.calls[0].includeImage, false);
    assert.equal(desktop.calls[2].includeImage, false);
    assert.equal(desktop.calls[2].maxWidth, 1024);
    assert.match(bodies[0].body.messages[1].content, /1: Button "OK"/);
    assert.equal(bodies[0].body.model, 'lfm3-vl');
    assert.match(bodies[0].url, /\/api\/chat$/);
  }
});

test('runFast eco falls back to a 1024px JPEG screenshot when UIA returns 0 elements, and on repeated stalls', async () => {
  const desktop = fakeDesktop({ elements: [] });
  const { fetchImpl } = scriptedFetch('local', [...clicks(1), clicks(1)[0], clicks(1)[0], { action: 'done' }]);
  const res = await runFast({ goal: 'x', profile: 'eco', motor: 'local', desktop, fetchImpl, platform: 'win32', env: {} });
  assert.equal(res.status, 'completed');
  const shot = desktop.calls.find(c => c.action === 'screenshot');
  assert.deepEqual([shot.format, shot.maxWidth, shot.quality], ['jpeg', 1024, 68]);
  const clickCalls = desktop.calls.filter(c => c.action === 'click');
  assert.deepEqual(clickCalls.map(c => c.includeImage), [false, false, undefined], '3rd identical action asks for pixels');
});

test('runFast balanced over Anthropic: cache_control on system + compaction boundary, 4..6 image window', async () => {
  const desktop = fakeDesktop();
  const { fetchImpl, bodies } = scriptedFetch('anthropic', [...clicks(8), { action: 'done', summary: 'ok' }]);
  const res = await runFast({ goal: 'x', profile: 'balanced', motor: 'anthropic', desktop, fetchImpl, env: { ANTHROPIC_API_KEY: 'k' } });
  assert.equal(res.status, 'completed');
  assert.equal(res.model, 'claude-haiku-5-5');
  assert.deepEqual(res.usage, { input: 900, output: 90, cacheRead: 720, cacheWrite: 0, modelCalls: 9 });
  for (const { body } of bodies) {
    const images = body.messages.flatMap(m => m.content).filter(b => b.type === 'image').length;
    assert.ok(images >= 1 && images <= 6, `images per request ${images}`);
    assert.deepEqual(body.system[0].cache_control, { type: 'ephemeral' });
  }
  const last = bodies.at(-1).body;
  assert.equal(last.messages.flatMap(m => m.content).filter(b => b.cache_control).length, 1);
  assert.ok(res.imageBuffer.compactions >= 2);
  assert.equal(bodies[0].headers['x-api-key'], 'k');
  const clickArgs = desktop.calls.find(c => c.action === 'click');
  assert.deepEqual([clickArgs.format, clickArgs.maxWidth, clickArgs.includeImage], ['jpeg', 1280, undefined]);
});

test('runFast max over OpenAI and local strict ring; invalid replies and runner-owned actions are rejected', async () => {
  const desktop = fakeDesktop();
  const { fetchImpl, bodies } = scriptedFetch('openai', [
    { action: 'screenshot', crop: { x: 0, y: 0, width: 64, height: 64 } }, { action: 'stop' }, { action: 'click' }, { action: 'fail', reason: 'blocked' },
  ]);
  const res = await runFast({ goal: 'x', profile: 'max', motor: 'openai', desktop, fetchImpl, env: { OPENAI_API_KEY: 'k' } });
  assert.equal(res.status, 'failed');
  assert.equal(res.summary, 'blocked');
  const crop = desktop.calls.find(c => c.crop);
  assert.deepEqual([crop.format, crop.maxWidth, crop.crop.width], ['png', undefined, 64]);
  const lastMsgs = bodies.at(-1).body.messages;
  const allText = JSON.stringify(lastMsgs);
  assert.match(allText, /managed by the runner/);
  assert.match(allText, /Rejected action/);
  assert.equal(desktop.calls.filter(c => c.action === 'stop').length, 1);

  const ring = scriptedFetch('local', [...clicks(7), { action: 'done' }]);
  const r2 = await runFast({ goal: 'x', profile: 'balanced', motor: 'local', desktop: fakeDesktop(), fetchImpl: ring.fetchImpl, env: {} });
  assert.equal(r2.status, 'completed');
  for (const { body } of ring.bodies) assert.ok(body.messages.flatMap(m => m.images ?? []).length <= 4);
  await assert.rejects(runFast({ goal: 'x', motor: 'openai', desktop: fakeDesktop(), env: {} }), /OPENAI_API_KEY/);
  await assert.rejects(runFast({ goal: ' ', desktop: fakeDesktop() }), /goal/);
});
