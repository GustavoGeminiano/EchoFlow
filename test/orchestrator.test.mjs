import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { request as httpRequest } from 'node:http';
import { buildOrchestratorTeam, runOrchestrated } from '../scripts/orchestrator.mjs';
import { createAppServer } from '../app/server.mjs';

function makePng(patternFn, width = 32, height = 32) {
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

function rawHttp({ port, path, method = 'GET', headers = {}, body = null }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolvePromise({ statusCode: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', rejectPromise);
    if (body) req.write(body);
    req.end();
  });
}

test('buildOrchestratorTeam routes roles across existing AIs, fixes grounder/escalator, and degrades with 1 engine', () => {
  const hybrid = buildOrchestratorTeam({
    harnesses: {
      anthropic: { available: true, model: 'claude-haiku-5-5' },
      local: { available: true, model: 'lfm3-vl', models: ['lfm3-vl', 'qwen2.5:3b'] },
      claude: { available: true, needsLogin: false },
    },
  }, { mode: 'desktop' });
  assert.equal(hybrid.supportsInProcess, true);
  assert.equal(hybrid.executor.engine, 'anthropic');
  assert.equal(hybrid.grounder.engine, 'local');
  assert.equal(hybrid.grounder.model, 'lfm3-vl');
  assert.equal(hybrid.escalator.engine, 'anthropic');
  assert.equal(hybrid.escalator.model, 'claude-sonnet-5-5');
  assert.equal(hybrid.judge, null, 'no redundant self-judge when executor is already cloud');

  const ollamaPlusCloud = buildOrchestratorTeam({
    harnesses: {
      local: { available: true, model: 'lfm3-vl', models: ['lfm3-vl'] },
      openai: { available: true, model: 'gpt-4.1-mini' },
    },
  }, { mode: 'desktop', env: { OPENAI_API_KEY: 'k' } });
  assert.equal(ollamaPlusCloud.executor.engine, 'openai');
  assert.equal(ollamaPlusCloud.grounder.engine, 'local');

  const ollamaOnly = buildOrchestratorTeam({
    harnesses: { local: { available: true, model: 'lfm3-vl', models: ['lfm3-vl'] } },
  }, { mode: 'desktop', env: {} });
  assert.equal(ollamaOnly.ready, true);
  assert.equal(ollamaOnly.supportsInProcess, true);
  assert.equal(ollamaOnly.executor.engine, 'local');
  assert.equal(ollamaOnly.judge, null);

  const agyOnly = buildOrchestratorTeam({
    harnesses: { agy: { available: true } },
  }, { mode: 'desktop', env: {} });
  assert.equal(agyOnly.ready, true);
  assert.equal(agyOnly.supportsInProcess, false);
  assert.equal(agyOnly.harnessFallback, 'agy');
});

test('runOrchestrated handles target_act failures in stagnation, escalates local->anthropic, validates done via Judge, and emits metrics', async () => {
  const pngA = makePng(() => [20, 20, 20]);
  const pngB = makePng((x, y) => (x < 16 && y < 16 ? [250, 250, 250] : [20, 20, 20]));
  let currentPng = pngA;
  let clickMarkCount = 0;
  const desktop = {
    async execute(args) {
      if (args.action === 'stop') return { ok: true };
      if (args.action === 'elements') {
        return {
          ok: true,
          windowTitle: 'FormApp',
          elements: [{ id: 1, name: 'Salvar', controlType: 'Button', automationId: 'save-btn', bounds: { x: 10, y: 10, width: 60, height: 24 }, center: { x: 40, y: 22 } }],
        };
      }
      if (args.action === 'click_mark') {
        clickMarkCount++;
        if (clickMarkCount === 1) return { ok: false, status: 'not_found', error: 'blocked', image: pngA, mimeType: 'image/png', windowTitle: 'FormApp' };
        currentPng = pngB;
        return { ok: true, image: pngB, mimeType: 'image/png', windowTitle: 'FormApp' };
      }
      return { ok: true, width: 1280, height: 720, windowTitle: 'FormApp', image: currentPng, mimeType: 'image/png' };
    },
    stop() {},
  };

  const roles = [];
  const localReplies = [
    JSON.stringify({ action: 'target_act', instruction: 'Salvar', op: 'click' }), // fails (ok: false)
    JSON.stringify({ action: 'click', x: 5, y: 5 }), // no-op 1
    JSON.stringify({ action: 'click', x: 5, y: 5 }), // no-op 2 -> triggers escalation!
    JSON.stringify({ action: 'done', summary: 'Botão Salvar clicado e tela atualizada' }),
  ];
  const anthropicReplies = [
    JSON.stringify({ action: 'done', summary: 'Parece pronto' }), // rejected by Judge
    JSON.stringify({ approved: false, missing: 'Botão Salvar ainda não foi clicado' }),
    JSON.stringify({ action: 'target_act', instruction: 'Salvar', op: 'click' }), // succeeds -> pngB
    JSON.stringify({ approved: true }),
  ];
  let li = 0;
  let ai = 0;

  const fetchImpl = async (url, init) => {
    const s = String(url);
    if (s.includes('/api/chat')) {
      const text = localReplies[Math.min(li++, localReplies.length - 1)];
      return { ok: true, json: async () => ({ message: { content: text }, prompt_eval_count: 10, eval_count: 5 }) };
    }
    if (s.includes('/v1/messages')) {
      const text = anthropicReplies[Math.min(ai++, anthropicReplies.length - 1)];
      return { ok: true, json: async () => ({ content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 5 } }) };
    }
    throw new Error(`Unexpected URL: ${s} (${init?.method})`);
  };

  const team = buildOrchestratorTeam({
    harnesses: {
      local: { available: true, model: 'lfm3-vl', models: ['lfm3-vl'] },
      anthropic: { available: true, model: 'claude-haiku-5-5' },
    },
  }, { mode: 'desktop', env: { ANTHROPIC_API_KEY: 'sk-ant-test' } });
  team.executor = { engine: 'local', model: 'lfm3-vl', label: 'lfm3-vl' };
  team.escalator = { engine: 'anthropic', model: 'claude-haiku-5-5', label: 'Haiku' };
  team.judge = { engine: 'anthropic', model: 'claude-haiku-5-5', label: 'Haiku' };

  const res = await runOrchestrated({
    goal: 'Clicar em Salvar',
    criterion: 'Botão Salvar clicado e tela atualizada',
    team,
    desktop,
    fetchImpl,
    env: { ANTHROPIC_API_KEY: 'sk-ant-test' },
    onRole: r => roles.push(r.role),
  });

  assert.equal(res.status, 'completed');
  assert.ok(res.metrics.escalations >= 1, 'escalated on stagnation');
  assert.equal(res.metrics.targetActStats.total, 2);
  assert.ok(res.metrics.judgeCalls >= 2);
  assert.equal(typeof res.metrics.meanStepMs, 'number');
  assert.equal(typeof res.metrics.wallClockMs, 'number');
  assert.ok(roles.includes('escalator'));
  assert.ok(roles.includes('judge'));
});

test('server supports harness="orchestrator" on /api/plan/prepare and /api/runs and preserves unverified status', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echoflow-orch-srv-'));
  const app = createAppServer({
    port: 0,
    runsDir: join(dir, 'runs'),
    tasksDir: join(dir, 'tasks'),
    memoriesDir: join(dir, 'memories'),
    skipAutoEnv: true,
    preflight: async () => ({
      ready: true,
      recommendedHarness: 'local',
      harnesses: {
        local: { available: true, model: 'lfm3-vl', models: ['lfm3-vl'] },
        anthropic: { available: true, model: 'claude-haiku-5-5' },
      },
      desktop: { hasAtspi: true },
    }),
    listMonitors: async () => ({ monitors: [{ id: 0, primary: true }], source: 'mock' }),
    runOrchestrated: async opts => {
      opts.onRole?.({ role: 'judge', label: 'Verificando · Haiku', engine: 'anthropic' });
      return { status: 'unverified', summary: 'Critério não confirmado', steps: 2 };
    },
  });
  await app.start();
  try {
    const prep = await rawHttp({
      port: app.port,
      path: `/api/plan/prepare?token=${app.token}`,
      method: 'POST',
      headers: { Host: `127.0.0.1:${app.port}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: 'Salvar relatório', harness: 'orchestrator', mode: 'desktop' }),
    });
    assert.equal(prep.statusCode, 200);
    const prepBody = JSON.parse(prep.body);
    assert.equal(prepBody.team?.executor?.engine, 'anthropic');

    const startRes = await rawHttp({
      port: app.port,
      path: `/api/runs?token=${app.token}`,
      method: 'POST',
      headers: { Host: `127.0.0.1:${app.port}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        goal: 'Salvar relatório',
        criterion: 'Relatório salvo',
        criterionConfirmed: true,
        harness: 'orchestrator',
        mode: 'desktop',
      }),
    });
    assert.equal(startRes.statusCode, 201);
    const runId = JSON.parse(startRes.body).run.id;
    await new Promise(r => setTimeout(r, 60));

    const getRes = await rawHttp({
      port: app.port,
      path: `/api/runs/${runId}?token=${app.token}`,
      method: 'GET',
      headers: { Host: `127.0.0.1:${app.port}` },
    });
    const run = JSON.parse(getRes.body).run;
    assert.equal(run.status, 'unverified');
    assert.equal(run.activeRole?.role, 'judge');
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
