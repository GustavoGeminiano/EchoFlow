import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAgyArgs,
  buildAgyPrompt,
  buildClaudeArgs,
  buildClaudeStreamInput,
  createProvider,
  isHit,
  parseAgyEvents,
  parseClaudeEvents,
  parseCoordinateJson,
  parseOllamaResponse,
  resolveModel,
} from '../scripts/grounding/providers.mjs';

test('resolveModel respects explicit option, ECHOFLOW_GROUNDING_MODEL, and defaults', () => {
  const prev = process.env.ECHOFLOW_GROUNDING_MODEL;
  try {
    delete process.env.ECHOFLOW_GROUNDING_MODEL;
    assert.equal(resolveModel('claude'), 'sonnet');
    assert.equal(resolveModel('agy'), null);
    assert.equal(resolveModel('ollama'), 'lfm3-vl');
    assert.equal(resolveModel('mock'), 'mock');

    process.env.ECHOFLOW_GROUNDING_MODEL = 'haiku';
    assert.equal(resolveModel('claude'), 'haiku');
    assert.equal(resolveModel('agy'), 'haiku');
    assert.equal(resolveModel('claude', { model: 'opus' }), 'opus');
  } finally {
    if (prev === undefined) delete process.env.ECHOFLOW_GROUNDING_MODEL;
    else process.env.ECHOFLOW_GROUNDING_MODEL = prev;
  }
});

test('parseCoordinateJson validates strict integer coordinates', () => {
  assert.deepEqual(parseCoordinateJson('{"x":120,"y":340}'), { x: 120, y: 340 });
  assert.deepEqual(parseCoordinateJson('  {"x": 0, "y": 640} \n'), { x: 0, y: 640 });
  assert.deepEqual(parseCoordinateJson('```json\n{"x":42,"y":88}\n```'), { x: 42, y: 88 });

  assert.throws(() => parseCoordinateJson('click at 10, 20'), /Failed to parse strict JSON/);
  assert.throws(() => parseCoordinateJson('{"x":12.5,"y":20}'), /must be integers/);
  assert.throws(() => parseCoordinateJson('{"x":"12","y":20}'), /must be integers/);
  assert.throws(() => parseCoordinateJson('{"x":-1,"y":20}'), /non-negative/);
  assert.throws(() => parseCoordinateJson('[10, 20]'), /JSON object/);
  assert.throws(() => parseCoordinateJson(''), /Expected JSON/);
});

test('buildClaudeStreamInput and buildClaudeArgs produce valid stream-json user image payload', () => {
  const args = buildClaudeArgs('haiku');
  assert.equal(args.includes('--input-format'), true);
  assert.equal(args[args.indexOf('--input-format') + 1], 'stream-json');
  assert.equal(args[args.indexOf('--output-format') + 1], 'stream-json');
  assert.equal(args.includes('--verbose'), true);
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.equal(args.includes('--no-session-persistence'), true);
  assert.equal(args[args.indexOf('--model') + 1], 'haiku');

  const line = buildClaudeStreamInput({ base64Data: 'QUJD', mediaType: 'image/png', prompt: 'clique em Salvar' });
  const msg = JSON.parse(line);
  assert.equal(msg.type, 'user');
  assert.equal(msg.message.role, 'user');
  assert.deepEqual(msg.message.content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
    { type: 'text', text: 'clique em Salvar' },
  ]);
});

test('parseClaudeEvents parses recorded stream-json events with cost and usage', () => {
  const sampleEvents = [
    { type: 'system', subtype: 'init', model: 'claude-haiku-4-5' },
    {
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: '{"x":412,"y":295}' }],
        usage: { input_tokens: 1200, output_tokens: 14 },
      },
    },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: '{"x":412,"y":295}',
      total_cost_usd: 0.00142,
      usage: { input_tokens: 1200, output_tokens: 14 },
    },
  ];
  const parsed = parseClaudeEvents(sampleEvents);
  assert.equal(parsed.x, 412);
  assert.equal(parsed.y, 295);
  assert.equal(parsed.costUsd, 0.00142);
  assert.deepEqual(parsed.usage, { input_tokens: 1200, output_tokens: 14 });

  // Falls back to assistant message content if result.result is omitted
  const fallbackEvents = [
    sampleEvents[0],
    sampleEvents[1],
    { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.002 },
  ];
  assert.equal(parseClaudeEvents(fallbackEvents).x, 412);

  assert.throws(
    () => parseClaudeEvents([{ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'boom' }]),
    /Claude error/
  );
  assert.throws(() => parseClaudeEvents([sampleEvents[0]]), /missing final result/);
});

test('buildAgyArgs and parseAgyEvents handle recorded Antigravity stream-json events', () => {
  const prompt = buildAgyPrompt({
    imagePath: 'datasets/grounding/01.png',
    width: 960,
    height: 640,
    instruction: 'clique no botão Salvar',
  });
  assert.match(prompt, /Image: .*01\.png/);
  const args = buildAgyArgs({ prompt, model: 'gemini-2.5-pro' });
  assert.deepEqual(args.slice(0, 5), ['-p', prompt, '--output-format', 'stream-json', '--dangerously-skip-permissions']);
  assert.deepEqual(args.slice(5), ['--model', 'gemini-2.5-pro']);
  assert.equal(buildAgyArgs({ prompt, model: null }).includes('--model'), false);

  const sampleAgyEvents = [
    { event: 'step_update', step_update: { step_index: 1, state: 'DONE', tool_name: 'read_file' } },
    {
      event: 'result',
      result: {
        status: 'SUCCESS',
        response: '{"x":718,"y":416}',
        usage: { inputTokens: 900, outputTokens: 12 },
      },
    },
  ];
  const parsed = parseAgyEvents(sampleAgyEvents);
  assert.equal(parsed.x, 718);
  assert.equal(parsed.y, 416);
  assert.equal(parsed.costUsd, null);
  assert.deepEqual(parsed.usage, { inputTokens: 900, outputTokens: 12 });

  assert.throws(
    () => parseAgyEvents([{ event: 'result', result: { status: 'ERROR', error: 'timeout' } }]),
    /Agy error/
  );
  assert.throws(
    () => parseAgyEvents([{ event: 'result', result: { status: 'SUCCESS', response: 'not json' } }]),
    /Failed to parse strict JSON/
  );
});

test('parseOllamaResponse parses /api/generate JSON payload', () => {
  const parsed = parseOllamaResponse({
    model: 'qwen2.5vl:7b',
    response: '{"x":305,"y":188}',
    done: true,
    prompt_eval_count: 512,
    eval_count: 11,
  });
  assert.equal(parsed.x, 305);
  assert.equal(parsed.y, 188);
  assert.equal(parsed.costUsd, 0);
  assert.deepEqual(parsed.usage, { inputTokens: 512, outputTokens: 11 });
  assert.throws(() => parseOllamaResponse({ error: 'model not found' }), /Ollama error/);
});

test('mock provider returns bbox center and isHit checks bounding box inclusion', async () => {
  const provider = createProvider('mock', {
    labels: [
      { id: '01', image: '01.png', width: 960, height: 640, instruction: 'clique em Salvar', bbox: { x: 100, y: 200, width: 80, height: 40 } },
    ],
  });
  const res = await provider.locate({ imagePath: '01.png', width: 960, height: 640, instruction: 'clique em Salvar' });
  assert.equal(res.x, 140);
  assert.equal(res.y, 220);
  assert.equal(res.costUsd, 0);
  assert.equal(isHit(res, { x: 100, y: 200, width: 80, height: 40 }), true);
  assert.equal(isHit({ x: 99, y: 220 }, { x: 100, y: 200, width: 80, height: 40 }), false);
  assert.equal(isHit({ x: 180, y: 240 }, { x: 100, y: 200, width: 80, height: 40 }), true);
});

test('parseOllamaResponse accepts a native [x1,y1,x2,y2] box (LFM3-VL style) as its center', () => {
  assert.deepEqual([parseOllamaResponse({ response: '{"x": [685, 620, 812, 679], "y": 650}' })].map(r => [r.x, r.y])[0], [749, 650]);
  assert.deepEqual([parseOllamaResponse({ response: '{"x":10,"y":20}' })].map(r => [r.x, r.y])[0], [10, 20]);
  assert.throws(() => parseOllamaResponse({ response: 'no idea' }));
});
