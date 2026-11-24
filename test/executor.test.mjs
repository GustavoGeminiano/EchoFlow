import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chooseMethod } from '../scripts/executor/route.mjs';
import { act, createAnchorCache, executeCodeOp, findAnchoredElement, resolveGroundingProvider } from '../scripts/executor/act.mjs';
import { evaluateRouter } from '../scripts/executor/eval-router.mjs';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeTestPngBase64(width = 800, height = 600) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = deflateSync(Buffer.from([0, 255, 255, 255]));
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

function startLocalServer(handler) {
  return new Promise((resolvePromise, reject) => {
    const server = http.createServer(handler);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePromise({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise(res => server.close(res)),
      });
    });
  });
}

function makeFakeDesktopClient(handler) {
  const calls = [];
  return {
    calls,
    async callTool({ name, arguments: args }) {
      calls.push({ name, arguments: args });
      assert.equal(name, 'desktop');
      assert.notEqual(args.action, 'type');
      assert.notEqual(args.action, 'key');
      return handler(args, calls);
    },
  };
}

test('router evaluation achieves 100% accuracy on labeled fixture set', async () => {
  const summary = await evaluateRouter();
  console.log(`Router fixture accuracy: ${summary.hits}/${summary.total} (${summary.accuracyPct}%)`);
  assert.ok(summary.total >= 30, `Expected >= 30 cases, got ${summary.total}`);
  assert.equal(summary.misses, 0, JSON.stringify(summary.results.filter(r => !r.ok), null, 2));
  assert.equal(summary.accuracy, 1);
});

test('chooseMethod handles edge cases: empty instruction, quoted weight, ambiguity', () => {
  const empty = chooseMethod({ instruction: '   ', elements: [] });
  assert.equal(empty.method, 'vision');
  assert.equal(empty.target, null);

  const quoted = chooseMethod({
    instruction: "clique no botão 'Avançar' perto da borda direita",
    elements: [
      { id: 1, name: 'Borda', controlType: 'Text', automationId: '' },
      { id: 2, name: 'Avançar', controlType: 'Button', automationId: 'btnNext' },
    ],
  });
  assert.equal(quoted.method, 'uia');
  assert.equal(quoted.target, 2);

  const dup = chooseMethod({
    instruction: 'clique no botão Salvar',
    elements: [
      { id: 1, name: 'Salvar', controlType: 'Button', automationId: 'a' },
      { id: 2, name: 'Salvar', controlType: 'Button', automationId: 'b' },
    ],
  });
  assert.equal(dup.method, 'vision');
  assert.equal(dup.target, null);
});

test('code ops download from local HTTP server, readFile, and reject traversal/non-http/oversized', async () => {
  const workspaceDir = await mkdtemp(join(tmpdir(), 'echoflow-codeop-'));
  const bigBody = 'x'.repeat(2048);
  const { baseUrl, close } = await startLocalServer((req, res) => {
    if (req.url === '/ok.csv') {
      res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8' });
      res.end('id,nome\n1,EchoFlow\n');
      return;
    }
    if (req.url === '/big-header') {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-length': String(bigBody.length) });
      res.end(bigBody);
      return;
    }
    if (req.url === '/big-stream') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('a'.repeat(600));
      res.end('b'.repeat(600));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  try {
    // Valid download into subdirectory
    const dl = await executeCodeOp(
      { op: 'download', url: `${baseUrl}/ok.csv`, path: 'dados/ok.csv' },
      { workspaceDir, maxDownloadBytes: 1024 }
    );
    assert.equal(dl.op, 'download');
    assert.equal(dl.status, 200);
    assert.equal(await readFile(dl.path, 'utf8'), 'id,nome\n1,EchoFlow\n');

    // Valid download into existing directory
    await mkdir(join(workspaceDir, 'pasta'), { recursive: true });
    const dlDir = await executeCodeOp(
      { op: 'download', url: `${baseUrl}/ok.csv`, path: 'pasta' },
      { workspaceDir, maxDownloadBytes: 1024 }
    );
    assert.equal(dlDir.path, resolve(workspaceDir, 'pasta', 'ok.csv'));

    // Valid readFile
    const rf = await executeCodeOp(
      { op: 'readFile', path: 'dados/ok.csv' },
      { workspaceDir }
    );
    assert.equal(rf.op, 'readFile');
    assert.match(rf.content, /EchoFlow/);

    // Reject path traversal & outside absolute paths
    await assert.rejects(
      executeCodeOp({ op: 'readFile', path: '../fora.txt' }, { workspaceDir }),
      /fora do workspace/
    );
    await assert.rejects(
      executeCodeOp({ op: 'download', url: `${baseUrl}/ok.csv`, path: 'dados/../../fora.csv' }, { workspaceDir }),
      /fora do workspace/
    );
    await assert.rejects(
      executeCodeOp({ op: 'readFile', path: resolve(workspaceDir, '..', 'outside.txt') }, { workspaceDir }),
      /fora do workspace/
    );

    // Reject non-http(s) URLs
    await assert.rejects(
      executeCodeOp({ op: 'download', url: 'file:///etc/passwd', path: 'passwd.txt' }, { workspaceDir }),
      /Protocolo não permitido/
    );
    await assert.rejects(
      executeCodeOp({ op: 'download', url: 'ftp://example.com/file.zip', path: 'file.zip' }, { workspaceDir }),
      /Protocolo não permitido/
    );

    // Reject oversized downloads (with Content-Length and chunked stream)
    await assert.rejects(
      executeCodeOp({ op: 'download', url: `${baseUrl}/big-header`, path: 'big1.txt' }, { workspaceDir, maxDownloadBytes: 512 }),
      /limite de 512 bytes/
    );
    assert.equal(existsSync(join(workspaceDir, 'big1.txt')), false);

    await assert.rejects(
      executeCodeOp({ op: 'download', url: `${baseUrl}/big-stream`, path: 'big2.txt' }, { workspaceDir, maxDownloadBytes: 512 }),
      /limite de 512 bytes/
    );
    assert.equal(existsSync(join(workspaceDir, 'big2.txt')), false);

    // Reject unsupported op
    await assert.rejects(
      executeCodeOp({ op: 'exec', command: 'echo hi' }, { workspaceDir }),
      /não suportada/
    );
  } finally {
    await close();
    await rm(workspaceDir, { recursive: true, force: true });
  }
});

test('act() executes code op without calling desktop client', async () => {
  const workspaceDir = await mkdtemp(join(tmpdir(), 'echoflow-act-code-'));
  const { baseUrl, close } = await startLocalServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/csv' });
    res.end('col\nvalor\n');
  });

  try {
    const client = makeFakeDesktopClient(() => {
      throw new Error('desktop should not be called for code op');
    });

    const dlRes = await act({
      client,
      instruction: `baixe ${baseUrl}/relatorio.csv para entrada/`,
      provider: 'mock',
      workspaceDir,
    });
    assert.equal(dlRes.method, 'code');
    assert.equal(dlRes.result.op, 'download');
    assert.equal(typeof dlRes.latencyMs, 'number');
    assert.equal(client.calls.length, 0);

    const readRes = await act({
      client,
      instruction: 'leia o CSV entrada/relatorio.csv',
      provider: 'mock',
      workspaceDir,
    });
    assert.equal(readRes.method, 'code');
    assert.equal(readRes.result.op, 'readFile');
    assert.equal(readRes.result.content, 'col\nvalor\n');
    assert.equal(client.calls.length, 0);
  } finally {
    await close();
    await rm(workspaceDir, { recursive: true, force: true });
  }
});

test('act() executes UIA path on Windows using elements + click_mark', async () => {
  const client = makeFakeDesktopClient(args => {
    if (args.action === 'elements') {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: true,
              width: 800,
              height: 600,
              elements: [
                { id: 1, name: 'Cancelar', controlType: 'Button', automationId: 'cancel', bounds: { x: 10, y: 10, width: 80, height: 30 }, center: { x: 50, y: 25 } },
                { id: 2, name: 'Confirmar', controlType: 'Button', automationId: 'ok', bounds: { x: 110, y: 10, width: 80, height: 30 }, center: { x: 150, y: 25 } },
              ],
            }),
          },
        ],
      };
    }
    if (args.action === 'click_mark') {
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, step: 2 }) }],
      };
    }
    throw new Error(`Unexpected action: ${args.action}`);
  });

  const res = await act({
    client,
    instruction: 'clique no botão Confirmar',
    provider: 'mock',
    platform: 'win32',
  });

  assert.equal(res.method, 'uia');
  assert.equal(res.result.mark, 2);
  assert.equal(typeof res.latencyMs, 'number');
  assert.deepEqual(
    client.calls.map(c => c.arguments.action),
    ['elements', 'click_mark']
  );
  assert.equal(client.calls[1].arguments.mark, 2);

  const linuxRes = await act({
    client,
    instruction: 'clique no botão Confirmar',
    provider: 'mock',
    platform: 'linux',
  });
  assert.equal(linuxRes.method, 'uia');
  assert.equal(linuxRes.result.mark, 2);
});

test('act() executes vision path with mock provider on unsupported desktop accessibility OS', async () => {
  const pngBase64 = makeTestPngBase64(800, 600);
  const instruction = 'clique no botão Enviar formulário';
  const client = makeFakeDesktopClient(args => {
    if (args.action === 'screenshot') {
      return {
        content: [
          { type: 'text', text: JSON.stringify({ ok: true, width: 800, height: 600 }) },
          { type: 'image', mimeType: 'image/png', data: pngBase64 },
        ],
      };
    }
    if (args.action === 'click') {
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, clicked: { x: args.x, y: args.y } }) }],
      };
    }
    throw new Error(`Unexpected action: ${args.action}`);
  });

  const res = await act({
    client,
    instruction,
    provider: 'mock',
    providerOptions: {
      labels: [{ instruction, bbox: { x: 300, y: 200, width: 120, height: 40 } }],
    },
    platform: 'darwin',
  });

  assert.equal(res.method, 'vision');
  assert.equal(res.result.x, 360);
  assert.equal(res.result.y, 220);
  assert.deepEqual(
    client.calls.map(c => c.arguments.action),
    ['screenshot', 'click']
  );
  assert.equal(client.calls[1].arguments.x, 360);
  assert.equal(client.calls[1].arguments.y, 220);
});

test('act() falls back to vision when elements errors on Windows or returns ambiguous elements', async () => {
  const pngBase64 = makeTestPngBase64(640, 480);
  const instruction = 'clique no botão Salvar';

  // Case A: elements returns isError -> skip UIA and fetch screenshot
  const errClient = makeFakeDesktopClient(args => {
    if (args.action === 'elements') {
      return { isError: true, content: [{ type: 'text', text: 'UIAutomation timeout' }] };
    }
    if (args.action === 'screenshot') {
      return {
        content: [
          { type: 'text', text: JSON.stringify({ ok: true }) },
          { type: 'image', mimeType: 'image/png', data: pngBase64 },
        ],
      };
    }
    if (args.action === 'click') {
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] };
    }
    throw new Error(`Unexpected action: ${args.action}`);
  });

  const resA = await act({
    client: errClient,
    instruction,
    provider: 'mock',
    providerOptions: {
      labels: [{ instruction, bbox: { x: 100, y: 100, width: 80, height: 30 } }],
    },
    platform: 'win32',
  });
  assert.equal(resA.method, 'vision');
  assert.equal(resA.result.x, 140);
  assert.equal(resA.result.y, 115);
  assert.deepEqual(errClient.calls.map(c => c.arguments.action), ['elements', 'screenshot', 'click']);

  // Case B: elements returns duplicate labels + embedded screenshot -> reuses image without extra screenshot call
  const dupClient = makeFakeDesktopClient(args => {
    if (args.action === 'elements') {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: true,
              width: 640,
              height: 480,
              elements: [
                { id: 1, name: 'Salvar', controlType: 'Button', automationId: 'bg', bounds: { x: 10, y: 10, width: 80, height: 30 }, center: { x: 50, y: 25 } },
                { id: 2, name: 'Salvar', controlType: 'Button', automationId: 'fg', bounds: { x: 200, y: 200, width: 80, height: 30 }, center: { x: 240, y: 215 } },
              ],
            }),
          },
          { type: 'image', mimeType: 'image/png', data: pngBase64 },
        ],
      };
    }
    if (args.action === 'click') {
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] };
    }
    throw new Error(`Unexpected action: ${args.action}`);
  });

  const resB = await act({
    client: dupClient,
    instruction,
    provider: 'mock',
    providerOptions: {
      labels: [{ instruction, bbox: { x: 200, y: 200, width: 80, height: 30 } }],
    },
    platform: 'win32',
  });
  assert.equal(resB.method, 'vision');
  assert.equal(resB.result.x, 240);
  assert.equal(resB.result.y, 215);
  assert.deepEqual(dupClient.calls.map(c => c.arguments.action), ['elements', 'click']);
});

function textReply(obj, image) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }, ...(image ? [{ type: 'image', mimeType: 'image/png', data: image }] : [])] };
}

test('act() op=fill batches click_mark + type(clearFirst) in one steps call and asks elements without image', async () => {
  const calls = [];
  const client = {
    async callTool({ arguments: args }) {
      calls.push(args);
      if (args.action === 'elements') {
        return textReply({ ok: true, windowTitle: 'Cadastro', elements: [
          { id: 1, name: 'Nome', controlType: 'Edit', automationId: 'name', bounds: { x: 10, y: 10, width: 200, height: 24 }, center: { x: 110, y: 22 } },
          { id: 2, name: 'Salvar', controlType: 'Button', automationId: 'save', bounds: { x: 10, y: 50, width: 80, height: 30 }, center: { x: 50, y: 65 } },
        ] });
      }
      return textReply({ ok: true });
    },
  };
  const res = await act({ client, instruction: 'preencha o campo "Nome"', op: 'fill', text: 'Ana', clearFirst: true, platform: 'win32', provider: 'mock', anchorCache: createAnchorCache() });
  assert.equal(res.method, 'uia');
  assert.equal(res.op, 'fill');
  assert.equal(calls[0].includeImage, false);
  assert.deepEqual(calls[1], { action: 'steps', steps: [{ action: 'click_mark', mark: 1 }, { action: 'type', text: 'Ana', clearFirst: true }] });
  await assert.rejects(act({ client, instruction: 'x', op: 'fill', platform: 'win32' }), /requer text/);
  await assert.rejects(act({ client, instruction: 'x', op: 'hover' }), /op inválida/);
});

test('act() anchor cache re-validates moved element by automationId and learns anchors from vision clicks', async () => {
  const cache = createAnchorCache();
  const png = makeTestPngBase64(640, 480);
  let layout = [
    { id: 1, name: 'Salvar', controlType: 'Button', automationId: 'bg', bounds: { x: 10, y: 10, width: 80, height: 30 }, center: { x: 50, y: 25 } },
    { id: 2, name: 'Salvar', controlType: 'Button', automationId: 'fg', bounds: { x: 200, y: 200, width: 80, height: 30 }, center: { x: 240, y: 215 } },
  ];
  const calls = [];
  const client = {
    async callTool({ arguments: args }) {
      calls.push(args);
      if (args.action === 'elements') return textReply({ ok: true, width: 640, height: 480, windowTitle: 'App', elements: layout });
      if (args.action === 'screenshot') return textReply({ ok: true, width: 640, height: 480, format: 'png' }, png);
      return textReply({ ok: true });
    },
  };
  const instruction = 'clique no botão Salvar';
  const providerOptions = { labels: [{ instruction, bbox: { x: 200, y: 200, width: 80, height: 30 } }] };
  const first = await act({ client, instruction, platform: 'win32', provider: 'mock', providerOptions, anchorCache: cache });
  assert.equal(first.method, 'vision');
  assert.deepEqual(calls.map(c => c.action), ['elements', 'screenshot', 'click']);
  assert.equal(cache.size, 1);

  // Window shifted 30 px and the marks were renumbered: the cached automationId still resolves via UIA ($0).
  layout = [
    { id: 1, name: 'Salvar', controlType: 'Button', automationId: 'fg', bounds: { x: 230, y: 230, width: 80, height: 30 }, center: { x: 270, y: 245 } },
    { id: 2, name: 'Salvar', controlType: 'Button', automationId: 'bg', bounds: { x: 40, y: 40, width: 80, height: 30 }, center: { x: 80, y: 55 } },
  ];
  calls.length = 0;
  const second = await act({ client, instruction, platform: 'win32', provider: 'mock', providerOptions, anchorCache: cache });
  assert.equal(second.method, 'uia');
  assert.equal(second.fromCache, true);
  assert.deepEqual(calls.map(c => c.action), ['elements', 'click_mark']);
  assert.equal(calls[1].mark, 1);
  assert.equal(findAnchoredElement(layout, { name: 'Salvar', controlType: 'Button' }), null, 'ambiguous name alone is not trusted');
});

test('resolveGroundingProvider defaults to local Ollama lfm3-vl when reachable, else claude', async () => {
  const saved = process.env.ECHOFLOW_GROUNDING_PROVIDER;
  delete process.env.ECHOFLOW_GROUNDING_PROVIDER;
  try {
    const local = await resolveGroundingProvider(undefined, {}, { probeOllama: async () => true });
    assert.equal(local.name, 'ollama');
    assert.equal(local.model, 'lfm3-vl');
    const cloud = await resolveGroundingProvider(undefined, { bin: process.execPath }, { probeOllama: async () => false });
    assert.equal(cloud.name, 'claude');
    const explicit = await resolveGroundingProvider('mock', {}, { probeOllama: async () => { throw new Error('must not probe'); } });
    assert.equal(explicit.name, 'mock');
  } finally {
    if (saved === undefined) delete process.env.ECHOFLOW_GROUNDING_PROVIDER;
    else process.env.ECHOFLOW_GROUNDING_PROVIDER = saved;
  }
});
