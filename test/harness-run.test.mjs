import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFreeformPrompt, summarizeHarnessTiming } from '../scripts/harness-run.mjs';

test('buildFreeformPrompt instructs safe simultaneous chords and causal self-obstruction check', () => {
  const prompt = buildFreeformPrompt({
    harness: 'codex',
    mode: 'desktop',
    goal: 'Passar a fase 1 do Fireboy e Watergirl',
    criterion: 'Tela Level Complete visível',
    monitor: 0,
    allowSteps: true,
    profile: 'balanced',
  });
  assert.match(prompt, /simultaneous chords/i);
  assert.match(prompt, /\["d","Right"\]/);
  assert.match(prompt, /self-obstruction/i);
  assert.match(prompt, /working-memory\.md/);
});

test('non-game agy compact prompt prioritizes native eager tool and desktop efficiency rules', () => {
  const prompt = buildFreeformPrompt({
    harness: 'agy',
    mode: 'desktop',
    goal: 'Abra o Google Chrome e pesquise uma rota no Maps',
    criterion: 'Rota exibida',
    monitor: 0,
    allowSteps: true,
    profile: 'balanced',
    executor: true,
    serverName: 'echoflow-app',
    compactSchema: true,
  });
  assert.match(prompt, /native eager tools mcp_echoflow-app_desktop and mcp_echoflow-app_target_act directly/);
  assert.match(prompt, /Desktop efficiency rules:/);
  assert.match(prompt, /NEVER waste a whole turn on a standalone action="wait"/);
  assert.doesNotMatch(prompt, /Fireboy|Watergirl/);
});

test('summarizeHarnessTiming counts ACP step_update media_0 reads', () => {
  const eventsOutput = [
    JSON.stringify({ event: 'step_update', step_update: { step_index: 0, tool_name: 'read_file', state: 'ACTIVE', tool_info: { parameters: { Path: '/tmp/steps/3/media_0.jpg' } } } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 0, tool_name: 'read_file', state: 'DONE', tool_info: { parameters: { Path: '/tmp/steps/3/media_0.jpg' } } } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 1, tool_name: 'read_file', state: 'DONE', tool_info: { parameters: { Path: 'desktop.json' } } } }),
  ].join('\n');
  const timing = summarizeHarnessTiming({ records: [], eventsOutput });
  assert.equal(timing.counts.agyMediaReads, 1);
});
