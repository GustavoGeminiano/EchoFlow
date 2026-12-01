import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgyAcpSessionHost, acpUpdatesToAgyEvents, resolveAcpModelId, supportsAgyAcp } from '../scripts/acp-client.mjs';
import { runTextJsonTurn } from '../app/ai-helper.mjs';
import { normalizeEvents } from '../scripts/grade-autonomous.mjs';

// Fake `agy acp`: counts initialize calls in a file so the test can prove a single warm process.
const mockAcp = String.raw`
const fs = require('fs');
const log = process.env.ACP_LOG;
const rl = require('readline').createInterface({ input: process.stdin });
let seq = 0;
const out = o => console.log(JSON.stringify(o));
rl.on('line', line => {
  const req = JSON.parse(line);
  if (req.method) fs.appendFileSync(log, req.method + ' ' + process.pid + '\n');
  if (req.method === 'initialize') out({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: 1 } });
  else if (req.method === 'session/new') {
    seq++;
    out({ jsonrpc: '2.0', id: req.id, result: { sessionId: 'sess-' + seq, models: { currentModelId: 'gemini-x-medium', availableModels: [{ modelId: 'gemini-x-low' }, { modelId: 'gemini-x-medium' }] } } });
  } else if (req.method === 'session/set_model') out({ jsonrpc: '2.0', id: req.id, result: {} });
  else if (req.method === 'session/prompt') {
    const sessionId = req.params.sessionId;
    if (req.params.prompt[0].text === 'hang') { globalThis.hangId = req.id; return; } // answered only by session/cancel
    // Agent -> client permission request must be answered by the host.
    out({ jsonrpc: '2.0', id: 900 + seq, method: 'session/request_permission', params: { sessionId, options: [{ optionId: 'rej', kind: 'reject_once' }, { optionId: 'ok', kind: 'allow_once' }] } });
    out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'mcp_echoflow_desktop', status: 'in_progress', rawInput: { toolSummary: 's', action: 'open' } } } });
    out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'other', update: { sessionUpdate: 'tool_call', toolCallId: 'zz', name: 'leak' } } });
    out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'c1', name: 'mcp_echoflow_desktop', status: 'completed', rawInput: { toolSummary: 's', action: 'open' } } } });
    globalThis.pendingPrompt = { id: req.id, sessionId };
  } else if (req.id >= 900 && !req.method) {
    if (req.result?.outcome?.optionId !== 'ok') process.exit(9);
    const p = globalThis.pendingPrompt;
    out({ jsonrpc: '2.0', id: p.id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 } } });
  } else if (req.method === 'session/cancel') {
    // notification: resolve the hanging prompt as cancelled
    out({ jsonrpc: '2.0', id: globalThis.hangId, result: { stopReason: 'cancelled' } });
  } else if (req.method === 'session/close') out({ jsonrpc: '2.0', id: req.id, result: {} });
});
`;

test('supportsAgyAcp / resolveAcpModelId edge cases', () => {
  assert.equal(supportsAgyAcp('agy.exe', {}), true);
  assert.equal(supportsAgyAcp('fake-agy.mjs', {}), false);
  assert.equal(supportsAgyAcp('fake-agy.mjs', { ECHOFLOW_FORCE_ACP: '1' }), true);
  assert.equal(supportsAgyAcp('agy.exe', { ECHOFLOW_AGY_ACP: '0', ECHOFLOW_FORCE_ACP: '1' }), false);
  assert.equal(supportsAgyAcp('', {}), false);
  const models = [{ modelId: 'gemini-4-neon-low' }, { modelId: 'gemini-4-neon-medium' }, { modelId: 'gemini-3.8-flash-low' }];
  assert.equal(resolveAcpModelId(models, 'gemini-4-neon', 'low'), 'gemini-4-neon-low');
  assert.equal(resolveAcpModelId(models, 'gemini-3.8-flash-low', 'low'), 'gemini-3.8-flash-low');
  assert.equal(resolveAcpModelId(models, null, 'medium'), 'gemini-4-neon-medium');
  assert.equal(resolveAcpModelId([], 'm', 'low'), 'm');
});

test('acpUpdatesToAgyEvents feeds the existing agy grader (mcp_<server>_<tool> naming)', () => {
  const up = (sessionUpdate, status, name = 'mcp_echoflow_desktop', rawInput = { toolSummary: 'x', action: 'open' }) =>
    ({ params: { update: { sessionUpdate, toolCallId: name, name, status, rawInput } } });
  const events = acpUpdatesToAgyEvents([
    up('tool_call', 'in_progress'), up('tool_call_update', 'completed'),
    up('tool_call', 'in_progress', 'mcp_echoflow_target_act', { instruction: 'OK' }), up('tool_call_update', 'completed', 'mcp_echoflow_target_act', { instruction: 'OK' }),
    up('tool_call', 'completed', 'run_command', { command: 'dir' }),
    { params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'Resposta ' } } } },
    { params: { update: { sessionUpdate: 'agent_message_chunk', text: 'final.' } } },
  ], { stopReason: 'end_turn', usage: { total_tokens: 3 } });
  const norm = normalizeEvents(events, 'agy', 'desktop');
  assert.equal(norm.echoflowCalls, 2, 'desktop + target_act (same session) both count');
  assert.deepEqual(norm.calls, [{ action: 'open' }]);
  assert.equal(norm.turnCompleted, true);
  assert.deepEqual(norm.foreignTools, ['run_command']);
  assert.equal(events.at(-1).type, 'result');
  assert.equal(events.at(-1).result.text, 'Resposta final.');
  assert.equal(normalizeEvents(acpUpdatesToAgyEvents([], { stopReason: 'cancelled' }), 'agy', 'desktop').turnCompleted, false);
});

test('AgyAcpSessionHost: 1 initialize on one warm process for 2+ runTask calls, isolated sessions, clean teardown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echoflow-acp-'));
  const log = join(dir, 'acp.log');
  await writeFile(log, '');
  const host = new AgyAcpSessionHost({ bin: process.execPath, args: ['-e', mockAcp], env: { ...process.env, ACP_LOG: log } });
  try {
    const run = prompt => host.runTask({
      cwd: dir, prompt, effort: 'low',
      mcpServers: [{ name: 'echoflow', command: 'node', args: ['dist/index.js'], env: { ECHOFLOW_DESKTOP: '1' } }],
    });
    const r1 = await run('Task 1');
    const r2 = await run('Task 2');
    const r3 = await run('Task 3');
    assert.deepEqual([r1.sessionId, r2.sessionId, r3.sessionId], ['sess-1', 'sess-2', 'sess-3']);
    assert.equal(r1.modelId, 'gemini-x-low', 'keeps current model family, swaps effort');
    assert.equal(r2.usage.total_tokens, 12);
    assert.equal(r1.updates.length, 2, 'updates of other sessions are not mixed in');
    assert.equal(normalizeEvents(r3.events, 'agy', 'desktop').echoflowCalls, 1);
    const lines = (await readFile(log, 'utf8')).trim().split('\n');
    assert.equal(lines.filter(l => l.startsWith('initialize ')).length, 1, 'single initialize');
    assert.equal(new Set(lines.map(l => l.split(' ')[1])).size, 1, 'single process');
    assert.equal(lines.filter(l => l.startsWith('session/new ')).length, 3);
    assert.equal(lines.filter(l => l.startsWith('session/close ')).length, 3);
    assert.equal(host.initializeCount, 1);

    // cancelAll resolves an in-flight prompt as cancelled instead of hanging.
    const hanging = run('hang');
    await new Promise(r => setTimeout(r, 100));
    host.cancelAll();
    assert.equal((await hanging).stopReason, 'cancelled');
  } finally {
    await host.close();
  }
  assert.equal(host.running, false);
  await assert.rejects(host.request('session/new', {}), /not running/);
  // Restarts lazily after close.
  await host.start();
  assert.equal(host.initializeCount, 2);
  await host.close();
  await rm(dir, { recursive: true, force: true });
});

test('runTextJsonTurn extracts agy ACP JSON plans from both eventsOutput.result.text and finalText', async () => {
  const payload = { stepsPlan: ['Abrir Chrome', 'Abrir Maps', 'Pesquisar origem', 'Pesquisar destino'] };
  const fromEventsHost = {
    runTask: async () => ({
      modelId: 'gemini-4-neon-low',
      eventsOutput: JSON.stringify({
        type: 'result',
        event: 'result',
        stopReason: 'end_turn',
        result: { status: 'SUCCESS', text: JSON.stringify(payload) },
      }) + '\n',
    }),
  };
  const r1 = await runTextJsonTurn({ engine: 'agy', system: 's', prompt: 'p', acpHost: fromEventsHost });
  assert.deepEqual(r1.data.stepsPlan, payload.stepsPlan);

  const fromFinalTextHost = {
    runTask: async () => ({
      modelId: 'gemini-4-neon-low',
      eventsOutput: '{"type":"result","event":"result","result":{"status":"SUCCESS"}}\n',
      finalText: `\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``,
    }),
  };
  const r2 = await runTextJsonTurn({ engine: 'agy', system: 's', prompt: 'p', acpHost: fromFinalTextHost });
  assert.deepEqual(r2.data.stepsPlan, payload.stepsPlan);
});
