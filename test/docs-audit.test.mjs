import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectEvidenceMetrics } from '../scripts/metrics.mjs';

const rootDir = fileURLToPath(new URL('../', import.meta.url));

async function listMarkdownFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(full);
    }
  }
  return files;
}

function stripFencedCodeBlocks(markdown) {
  return markdown.replace(/```[\s\S]*?```/g, '');
}

test('all relative markdown links in README, AGENTS, CLAUDE and docs/ resolve to existing files', async () => {
  const mdFiles = [
    resolve(rootDir, 'README.md'),
    resolve(rootDir, 'AGENTS.md'),
    resolve(rootDir, 'CLAUDE.md'),
    ...await listMarkdownFiles(resolve(rootDir, 'docs')),
  ];

  const broken = [];
  const linkPattern = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

  for (const file of mdFiles) {
    const raw = stripFencedCodeBlocks(await readFile(file, 'utf8'));
    let match;
    while ((match = linkPattern.exec(raw)) !== null) {
      const target = match[1].split('#')[0];
      if (!target || /^(https?:|mailto:|#)/i.test(target)) continue;
      const resolved = resolve(dirname(file), target);
      if (!existsSync(resolved)) {
        broken.push(`${file.slice(rootDir.length)}: ${match[1]}`);
      }
    }
  }

  assert.deepEqual(broken, [], `Broken markdown links found:\n${broken.join('\n')}`);
});

test('docs/metricas.md table matches collectEvidenceMetrics() output', async () => {
  const { markdown } = await collectEvidenceMetrics(rootDir);
  const metricasContent = (await readFile(resolve(rootDir, 'docs', 'metricas.md'), 'utf8')).replace(/\r\n/g, '\n');
  assert.ok(metricasContent.includes(markdown), 'docs/metricas.md table is out of sync with scripts/metrics.mjs');
});
