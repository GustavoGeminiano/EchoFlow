import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFreeformPrompt } from '../scripts/harness-run.mjs';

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
