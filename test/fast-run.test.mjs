import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import {
  ImageHistoryBuffer, bufferOptionsFor, buildSystemPrompt, parseDecision, parseFastArgs, runFast,
} from '../scripts/fast-run.mjs';
import { computeScreenDelta, createStagnationGuard } from '../scripts/stagnation.mjs';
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
  assert.equal(res.model, 'claude-sonnet-5-5');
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

function makeSolidPngBase64(patternFn, width = 32, height = 32) {
  const raw = Buffer.alloc((1 + width * 3) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = patternFn(x, y);
      raw[row + 1 + x * 3] = r;
      raw[row + 2 + x * 3] = g;
      raw[row + 3 + x * 3] = b;
    }
  }
  const crc32 = buf => {
    let c = 0xffffffff;
    for (const byte of buf) {
      c ^= byte;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

test('Phase 2: computeScreenDelta and StagnationGuard detect no-op streaks, same-target clicks, and A<->B oscillation', () => {
  const pngA = makeSolidPngBase64((x, y) => (x < 16 && y < 16 ? [255, 255, 255] : [10, 10, 10]));
  const pngB = makeSolidPngBase64((x, y) => (x >= 16 && y >= 16 ? [255, 255, 255] : [10, 10, 10]));

  const d0 = computeScreenDelta({ nextImage: pngA, nextWindowTitle: 'App', action: 'open' });
  assert.ok(d0.nextHash);

  const cropIgnored = computeScreenDelta({
    prevHash: d0.nextHash, nextImage: pngB, prevWindowTitle: 'App', nextWindowTitle: 'App',
    action: 'screenshot', prevNoOpCount: 1, isCrop: true,
  });
  assert.equal(cropIgnored.screenDelta, null);
  assert.equal(cropIgnored.nextHash, d0.nextHash);

  const guard = createStagnationGuard();
  const d1 = computeScreenDelta({ prevHash: d0.nextHash, nextImage: pngA, prevWindowTitle: 'App', nextWindowTitle: 'App', action: 'click', prevNoOpCount: 0 });
  assert.equal(d1.screenDelta.screenChanged, false);
  assert.equal(d1.screenDelta.noOpCount, 1);
  assert.equal(guard.record({ decision: { action: 'click', x: 100, y: 100 }, screenDelta: d1.screenDelta, screenHash: d1.nextHash }).stalled, false);

  const d2 = computeScreenDelta({ prevHash: d1.nextHash, nextImage: pngA, prevWindowTitle: 'App', nextWindowTitle: 'App', action: 'click', prevNoOpCount: d1.nextNoOpCount });
  assert.equal(d2.screenDelta.noOpCount, 2);
  const s2 = guard.record({ decision: { action: 'click', x: 102, y: 101 }, screenDelta: d2.screenDelta, screenHash: d2.nextHash });
  assert.equal(s2.stalled, true);

  const oscGuard = createStagnationGuard();
  const hashA = d0.nextHash;
  const hashB = computeScreenDelta({ prevHash: hashA, nextImage: pngB, action: 'click' }).nextHash;
  oscGuard.record({ decision: { action: 'click', x: 10, y: 10 }, screenDelta: { screenChanged: true, noOpCount: 0 }, screenHash: hashA });
  oscGuard.record({ decision: { action: 'click', x: 20, y: 20 }, screenDelta: { screenChanged: true, noOpCount: 0 }, screenHash: hashB });
  oscGuard.record({ decision: { action: 'click', x: 10, y: 10 }, screenDelta: { screenChanged: true, noOpCount: 0 }, screenHash: hashA });
  const sOsc = oscGuard.record({ decision: { action: 'click', x: 20, y: 20 }, screenDelta: { screenChanged: true, noOpCount: 0 }, screenHash: hashB });
  assert.equal(sOsc.oscillating, true);
  assert.equal(sOsc.stalled, true);
});

test('Phase 3: runFast done gatekeeper rejects done after failed action and captures fresh screenshot for criterion', async () => {
  const calls = [];
  let clickCount = 0;
  const desktop = {
    async execute(args) {
      calls.push(args);
      if (args.action === 'stop') return { ok: true };
      if (args.action === 'elements') return { ok: true, windowTitle: 'App', elements: [{ id: 1, name: 'Save', controlType: 'Button', center: { x: 10, y: 10 } }] };
      if (args.action === 'click_mark') {
        clickCount++;
        if (clickCount === 1) return { ok: false, status: 'not_found', error: 'missing' };
        return { ok: true, captured: false };
      }
      return { ok: true, width: 1280, height: 720, image: img(calls.length), mimeType: 'image/jpeg' };
    },
    stop() {},
  };
  const { fetchImpl, bodies } = scriptedFetch('local', [
    { action: 'click_mark', mark: 1 },
    { action: 'done', summary: 'tried' },
    { action: 'click_mark', mark: 1 },
    { action: 'done', summary: 'Saved confirmation visible' },
    { action: 'done', summary: 'Saved confirmation visible on fresh capture' },
  ]);
  const res = await runFast({
    goal: 'Salvar arquivo',
    criterion: 'Mensagem de confirmação visível na tela',
    profile: 'eco',
    motor: 'local',
    desktop,
    fetchImpl,
    platform: 'win32',
    env: {},
  });
  assert.equal(res.status, 'completed');
  assert.equal(res.stats.screenshots, 1, 'gatekeeper took 1 fresh verification screenshot');
  const allObs = JSON.stringify(bodies.at(-1).body.messages);
  assert.match(allObs, /no successful desktop interaction/i);
  assert.match(allObs, /Verify the confirmed done criterion/i);
});

test('Etapa 3: StagnationGuard triggers virtual troubleshooting re-search capped at 2 per run', async () => {
  const pngSame = makeSolidPngBase64(() => [42, 42, 42]);
  let searchCount = 0;
  const searchQueries = [];
  const desktop = {
    async execute(args) {
      if (args.action === 'stop') return { ok: true };
      return { ok: true, width: 1280, height: 720, windowTitle: 'StuckGame - Level 1', image: pngSame, mimeType: 'image/png' };
    },
    stop() {},
  };
  const { fetchImpl } = scriptedFetch('local', [
    { action: 'click', x: 50, y: 50 },
    { action: 'click', x: 50, y: 50 },
    { action: 'click', x: 50, y: 50 },
    { action: 'click', x: 50, y: 50 },
    { action: 'click', x: 50, y: 50 },
    { action: 'click', x: 50, y: 50 },
    { action: 'click', x: 50, y: 50 },
    { action: 'click', x: 50, y: 50 },
    { action: 'click', x: 50, y: 50 },
    { action: 'done', summary: 'done after recovery' },
  ]);
  const res = await runFast({
    goal: 'Passar fase 1 StuckGame',
    profile: 'balanced',
    motor: 'local',
    virtualMemories: true,
    virtualSearchImpl: async opts => {
      searchCount++;
      searchQueries.push(opts.goal);
      return {
        items: [{ title: 'Tip', snippet: 'Pressione W para ativar alavanca.', url: 'https://example.com/tip', source: 'web' }],
        playbook: {
          summary: 'Tip',
          steps: [{ intent: 'Pressionar W', ui_hint: 'Centro', success_signal: 'Alavanca abre' }],
          controls: ['W'],
          pitfalls: [],
          confidence: 'medium',
          sources: [{ title: 'Tip', url: 'https://example.com/tip' }],
          distilledBy: 'heuristic',
        },
        contextText: '[MEMÓRIA VIRTUAL DA INTERNET] Pressione W para ativar alavanca.',
        pagesFetched: 1,
        elapsedMs: 5,
      };
    },
    desktop,
    fetchImpl,
    env: {},
  });
  assert.equal(res.status, 'completed');
  assert.equal(searchCount, 3, '1 initial search + at most 2 stagnation re-searches despite 9 stalled clicks');
  assert.match(searchQueries[1], /StuckGame/);
});
