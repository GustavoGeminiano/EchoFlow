import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJsonlSafe } from '../scripts/jsonl.mjs';
import { resolveClaudeBinary } from '../scripts/claude-desktop-autonomous.mjs';

test('parseJsonlSafe returns empty array for empty or whitespace input', () => {
  assert.deepEqual(parseJsonlSafe(''), []);
  assert.deepEqual(parseJsonlSafe('   \n\r\n  '), []);
});

test('parseJsonlSafe parses valid multi-line JSONL with CRLF or LF', () => {
  const input = '{"a":1}\r\n\r\n{"b":"ok"}\n';
  assert.deepEqual(parseJsonlSafe(input), [{ a: 1 }, { b: 'ok' }]);
});

test('parseJsonlSafe drops a truncated trailing line without failing', () => {
  const input = '{"action":"open","ok":true}\n{"action":"click","ok":true}\n{"action":"stop","ok":';
  assert.deepEqual(parseJsonlSafe(input), [
    { action: 'open', ok: true },
    { action: 'click', ok: true },
  ]);
});

test('parseJsonlSafe still throws SyntaxError on mid-file corruption', () => {
  const input = '{"a":1}\n{bad json\n{"b":2}\n';
  assert.throws(() => parseJsonlSafe(input), SyntaxError);
});

test('resolveClaudeBinary honors ECHOFLOW_CLAUDE_BIN override', () => {
  const resolved = resolveClaudeBinary({
    env: { ECHOFLOW_CLAUDE_BIN: '/custom/bin/claude' },
    homeDir: '/nonexistent',
    platform: 'linux',
  });
  assert.deepEqual(resolved, { command: '/custom/bin/claude', prefixArgs: [] });
});

test('resolveClaudeBinary falls back to ~/.npm/_npx cache when not on PATH', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'echoflow-claude-home-'));
  try {
    const binDir = join(fakeHome, '.npm', '_npx', 'deadbeef', 'node_modules', '.bin');
    await mkdir(binDir, { recursive: true });
    const binPath = join(binDir, 'claude');
    await writeFile(binPath, '#!/bin/sh\n');
    const resolved = resolveClaudeBinary({
      env: { PATH: '' },
      homeDir: fakeHome,
      platform: 'linux',
    });
    assert.deepEqual(resolved, { command: binPath, prefixArgs: [] });
  } finally {
    await rm(fakeHome, { recursive: true, force: true });
  }
});
