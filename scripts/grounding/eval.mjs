import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createProvider, isHit, PROVIDERS } from './providers.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_LABELS_PATH = resolve(ROOT, 'datasets/grounding/labels.jsonl');

function resolveImagePath(labelsPath, imageRef) {
  if (isAbsolute(imageRef)) return imageRef;
  const fromLabels = resolve(dirname(labelsPath), imageRef);
  if (existsSync(fromLabels)) return fromLabels;
  return resolve(ROOT, imageRef);
}

function sanitizeSegment(value) {
  return String(value ?? 'default').replace(/[^a-zA-Z0-9._-]+/g, '-');
}

export async function evalDataset({
  provider: providerName,
  model,
  limit,
  labelsPath = DEFAULT_LABELS_PATH,
  outDir,
} = {}) {
  if (!providerName || !PROVIDERS.includes(providerName)) {
    throw new Error(`--provider is required (${PROVIDERS.join('|')})`);
  }
  const resolvedLabels = resolve(labelsPath);
  const rawLabels = await readFile(resolvedLabels, 'utf8');
  let items = rawLabels
    .split(/\r?\n/)
    .filter(line => line.trim())
    .map(line => JSON.parse(line));

  if (Number.isInteger(limit) && limit > 0) {
    items = items.slice(0, limit);
  }

  const provider = createProvider(providerName, { model, labelsPath: resolvedLabels });
  const effectiveModel = provider.model ?? model ?? 'default';
  const targetDir = resolve(
    outDir ?? resolve(ROOT, `artifacts/grounding-${providerName}-${sanitizeSegment(effectiveModel)}-${Date.now()}`)
  );
  await mkdir(targetDir, { recursive: true });

  const results = [];
  let hits = 0;
  let errors = 0;
  let totalLatencyMs = 0;
  let totalCostUsd = 0;

  for (const item of items) {
    const imagePath = resolveImagePath(resolvedLabels, item.image);
    const t0 = performance.now();
    let record;
    try {
      const res = await provider.locate({
        imagePath,
        width: item.width,
        height: item.height,
        instruction: item.instruction,
      });
      const hit = isHit({ x: res.x, y: res.y }, item.bbox);
      if (hit) hits += 1;
      totalLatencyMs += res.latencyMs ?? 0;
      totalCostUsd += typeof res.costUsd === 'number' ? res.costUsd : 0;
      record = {
        id: item.id,
        image: item.image,
        width: item.width,
        height: item.height,
        instruction: item.instruction,
        bbox: item.bbox,
        predicted: { x: res.x, y: res.y },
        hit,
        latencyMs: res.latencyMs,
        costUsd: res.costUsd,
        usage: res.usage,
        raw: res.raw,
        error: null,
      };
    } catch (err) {
      errors += 1;
      const latencyMs = Math.round(performance.now() - t0);
      totalLatencyMs += latencyMs;
      record = {
        id: item.id,
        image: item.image,
        width: item.width,
        height: item.height,
        instruction: item.instruction,
        bbox: item.bbox,
        predicted: null,
        hit: false,
        latencyMs,
        costUsd: null,
        usage: null,
        raw: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    results.push(record);
  }

  const n = results.length;
  const summary = {
    n,
    accuracy: n > 0 ? Number((hits / n).toFixed(4)) : 0,
    meanLatencyMs: n > 0 ? Math.round(totalLatencyMs / n) : 0,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    hits,
    errors,
    provider: providerName,
    model: effectiveModel,
    timestamp: new Date().toISOString(),
    dataset: resolvedLabels,
  };

  await writeFile(
    resolve(targetDir, 'results.jsonl'),
    results.map(r => JSON.stringify(r)).join('\n') + (results.length ? '\n' : ''),
    'utf8'
  );
  await writeFile(resolve(targetDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  return { outDir: targetDir, summary, results };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--provider' && argv[i + 1]) opts.provider = argv[++i];
    else if (arg === '--model' && argv[i + 1]) opts.model = argv[++i];
    else if (arg === '--limit' && argv[i + 1]) opts.limit = Number.parseInt(argv[++i], 10);
    else if (arg === '--dataset' && argv[i + 1]) opts.labelsPath = argv[++i];
    else if (arg === '--out' && argv[i + 1]) opts.outDir = argv[++i];
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { outDir, summary } = await evalDataset(parseArgs(process.argv.slice(2)));
  console.log(JSON.stringify({ outDir, summary }));
}
