import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateDataset } from '../scripts/grounding/make-dataset.mjs';
import { evalDataset } from '../scripts/grounding/eval.mjs';

test('grounding e2e: generate 3 seeded items in headless Chromium and evaluate mock provider', { timeout: 60000 }, async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'echoflow-grounding-'));
  const datasetDir = join(workDir, 'dataset');
  const artifactsDir = join(workDir, 'artifacts');

  try {
    const generated = await generateDataset({ count: 3, outDir: datasetDir, seedOffset: 1 });
    assert.equal(generated.count, 3);
    assert.equal(generated.items.length, 3);

    const labelsRaw = await readFile(generated.labelsPath, 'utf8');
    const labels = labelsRaw.trim().split('\n').map(l => JSON.parse(l));
    assert.equal(labels.length, 3);

    for (const item of labels) {
      assert.ok(item.id);
      assert.ok(item.instruction.length > 5);
      assert.ok(item.bbox.width > 0 && item.bbox.height > 0);
      assert.ok(item.bbox.x >= 0 && item.bbox.y >= 0);
      assert.ok(item.bbox.x + item.bbox.width <= item.width);
      assert.ok(item.bbox.y + item.bbox.height <= item.height);
      const st = await stat(join(datasetDir, item.image));
      assert.ok(st.size > 1000);
    }

    const evaluation = await evalDataset({
      provider: 'mock',
      labelsPath: generated.labelsPath,
      outDir: artifactsDir,
    });

    assert.equal(evaluation.summary.n, 3);
    assert.equal(evaluation.summary.hits, 3);
    assert.equal(evaluation.summary.accuracy, 1);
    assert.equal(evaluation.summary.totalCostUsd, 0);
    assert.equal(evaluation.summary.errors, 0);

    const resultsRaw = await readFile(join(artifactsDir, 'results.jsonl'), 'utf8');
    const resultLines = resultsRaw.trim().split('\n').map(l => JSON.parse(l));
    assert.equal(resultLines.length, 3);
    assert.equal(resultLines.every(r => r.hit === true), true);

    const summaryFile = JSON.parse(await readFile(join(artifactsDir, 'summary.json'), 'utf8'));
    assert.equal(summaryFile.n, 3);
    assert.equal(summaryFile.accuracy, 1);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});
