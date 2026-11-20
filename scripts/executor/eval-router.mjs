import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chooseMethod } from './route.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const DEFAULT_CASES_PATH = resolve(ROOT, 'test/fixtures/router-cases.json');

function matchExpected(decision, expected) {
  if (decision.method !== expected.method) return false;
  if (expected.method === 'code') {
    if (!decision.target || decision.target.op !== expected.op) return false;
    if (expected.url !== undefined && decision.target.url !== expected.url) return false;
    if (expected.path !== undefined && decision.target.path !== expected.path) return false;
    return true;
  }
  if (expected.method === 'uia') {
    return decision.target === expected.target;
  }
  return decision.target === null || decision.target === undefined;
}

export async function evaluateRouter({ casesPath = DEFAULT_CASES_PATH, cases } = {}) {
  const items = cases ?? JSON.parse(await readFile(resolve(casesPath), 'utf8'));
  const results = [];
  const byMethod = {
    code: { total: 0, hits: 0 },
    uia: { total: 0, hits: 0 },
    vision: { total: 0, hits: 0 },
  };

  let hits = 0;
  for (const item of items) {
    const decision = chooseMethod({
      instruction: item.instruction,
      elements: item.elements ?? [],
      capabilities: item.capabilities ?? {},
    });
    const ok = matchExpected(decision, item.expected);
    if (ok) hits += 1;
    const expectedMethod = item.expected.method;
    if (!byMethod[expectedMethod]) byMethod[expectedMethod] = { total: 0, hits: 0 };
    byMethod[expectedMethod].total += 1;
    if (ok) byMethod[expectedMethod].hits += 1;

    results.push({
      id: item.id,
      category: item.category ?? null,
      ok,
      expected: item.expected,
      actual: {
        method: decision.method,
        target: decision.target,
        confidence: decision.confidence,
        reason: decision.reason,
      },
    });
  }

  const total = items.length;
  const accuracy = total > 0 ? Number((hits / total).toFixed(4)) : 0;
  return {
    total,
    hits,
    misses: total - hits,
    accuracy,
    accuracyPct: Number((accuracy * 100).toFixed(2)),
    byMethod,
    results,
  };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--cases' && argv[i + 1]) {
      opts.casesPath = argv[++i];
    } else if (argv[i] === '--json') {
      opts.json = true;
    }
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const opts = parseArgs(process.argv.slice(2));
  const summary = await evaluateRouter({ casesPath: opts.casesPath ?? DEFAULT_CASES_PATH });
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`Router eval: ${summary.hits}/${summary.total} (${summary.accuracyPct}%)`);
    for (const [method, stats] of Object.entries(summary.byMethod)) {
      const pct = stats.total > 0 ? ((stats.hits / stats.total) * 100).toFixed(1) : '0.0';
      console.log(`  ${method}: ${stats.hits}/${stats.total} (${pct}%)`);
    }
    const misses = summary.results.filter(r => !r.ok);
    if (misses.length > 0) {
      console.log('Mismatches:');
      for (const m of misses) {
        console.log(`  - ${m.id}: expected=${JSON.stringify(m.expected)} actual=${JSON.stringify(m.actual)}`);
      }
    }
  }
  if (summary.misses > 0) {
    process.exitCode = 1;
  }
}
