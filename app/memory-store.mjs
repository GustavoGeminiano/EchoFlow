import { accessSync, constants as fsConstants, existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultDataDir } from './env-setup.mjs';

const DEFAULT_REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const MAX_MEMORY_BYTES = 16 * 1024;
const MAX_BULLETS = 40;

const SECRET_SCRUB_PATTERNS = [
  /\bsk-(?:ant|proj|live|test)-[A-Za-z0-9_-]{8,}\b/g,
  /\bsk-[A-Za-z0-9]{16,}\b/g,
  /\bghp_[A-Za-z0-9]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi,
  /(?:api[_-]?key|token|password|senha|secret)\s*[:=]\s*["']?[^\s"']{6,}/gi,
];

function isWritable(dir) {
  try {
    accessSync(dir, fsConstants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function defaultMemoriesDir(repoRoot = DEFAULT_REPO_ROOT, { env = process.env } = {}) {
  if (env.ECHOFLOW_MEMORIES_DIR && env.ECHOFLOW_MEMORIES_DIR.trim()) {
    return resolve(env.ECHOFLOW_MEMORIES_DIR.trim());
  }
  const localMemories = resolve(repoRoot, 'memories');
  const probe = existsSync(localMemories) ? localMemories : repoRoot;
  if (isWritable(probe)) return localMemories;
  return resolve(defaultDataDir(repoRoot, { env }), 'memories');
}

export function sanitizeMemoryId(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!cleaned || cleaned === 'readme' || cleaned.includes('..') || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function scrubSecrets(text) {
  let out = String(text ?? '');
  for (const re of SECRET_SCRUB_PATTERNS) {
    out = out.replace(re, '[REDACTED]');
  }
  return out;
}

function resolveMemoryPath(dir, id) {
  const cleanId = sanitizeMemoryId(id);
  if (!cleanId) throw Object.assign(new Error('ID de memória inválido.'), { statusCode: 400 });
  const absDir = resolve(dir);
  const target = resolve(absDir, `${cleanId}.md`);
  if (!target.startsWith(absDir + sep)) {
    throw Object.assign(new Error('Caminho de memória inválido.'), { statusCode: 400 });
  }
  return { id: cleanId, path: target };
}

export function isValidDurableBullet(rawBullet) {
  const clean = scrubSecrets(String(rawBullet ?? '').trim().replace(/^[-*]\s+/, '').replace(/\s+/g, ' '));
  if (!clean || clean.length < 18) return false;
  if (/\b(?:x\s*[:=]\s*\d{2,4}\s*[,;\s]+y\s*[:=]\s*\d{2,4})\b/i.test(clean)) return false;
  const words = clean.split(/\s+/);
  if (words.length <= 3 && !/[:.!?\->]/.test(clean)) return false;
  return true;
}

export function normalizeEntityMemoryId(raw) {
  const tokens = String(raw ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(w => w.length >= 2 && !MEMORY_STOPWORDS.has(w) && !['navegador', 'browser', 'google', 'site', 'pagina', 'tela', 'depois', 'feche', 'fechar', 'finalize', 'finalizar'].includes(w));
  const slug = tokens.slice(0, 5).join('-');
  return sanitizeMemoryId(slug || raw);
}

export function parseMemoryMarkdown(rawText, id) {
  const text = String(rawText ?? '').replace(/\r\n/g, '\n');
  let title = id;
  let tags = [];
  let apps = [];
  let aliases = [];
  let updatedAt = null;
  let sourceRunId = null;
  let body = text;

  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2] ?? '';
    for (const line of fm.split('\n')) {
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      if (key === 'title' && val) title = val.replace(/^["']|["']$/g, '');
      else if (key === 'updatedAt' && val) updatedAt = val.replace(/^["']|["']$/g, '');
      else if (key === 'sourceRunId' && val) sourceRunId = val.replace(/^["']|["']$/g, '');
      else if ((key === 'tags' || key === 'apps' || key === 'aliases') && val) {
        const inner = val.replace(/^\[|\]$/g, '');
        const list = inner
          .split(',')
          .map(s => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
        if (key === 'tags') tags = list;
        else if (key === 'apps') apps = list;
        else aliases = list;
      }
    }
  }

  const trimmedBody = body.trim();
  const bullets = trimmedBody
    .split('\n')
    .map(l => l.trim())
    .filter(l => /^[-*]\s+/.test(l))
    .map(l => l.replace(/^[-*]\s+/, '').trim())
    .filter(Boolean);

  return {
    id,
    filename: `${id}.md`,
    title,
    tags,
    apps,
    aliases,
    updatedAt,
    sourceRunId,
    body: trimmedBody,
    bullets,
  };
}

export function serializeMemoryMarkdown({ title, tags = [], apps = [], aliases = [], updatedAt, sourceRunId, body, bullets }) {
  const cleanTitle = scrubSecrets(String(title ?? '').trim() || 'Memória sem título').replace(/[\r\n]+/g, ' ').slice(0, 140);
  const cleanTags = [...new Set((Array.isArray(tags) ? tags : []).map(t => scrubSecrets(String(t).trim())).filter(Boolean))].slice(0, 16);
  const cleanApps = [...new Set((Array.isArray(apps) ? apps : []).map(a => scrubSecrets(String(a).trim())).filter(Boolean))].slice(0, 12);
  const cleanAliases = [...new Set((Array.isArray(aliases) ? aliases : []).map(a => scrubSecrets(String(a).trim())).filter(Boolean))].slice(0, 12);
  const ts = updatedAt || new Date().toISOString();

  let contentBody = typeof body === 'string' && body.trim()
    ? scrubSecrets(body.trim())
    : '';
  if (!contentBody && Array.isArray(bullets) && bullets.length > 0) {
    contentBody = bullets
      .map(b => scrubSecrets(String(b).trim().replace(/^[-*]\s+/, '')))
      .filter(Boolean)
      .slice(0, MAX_BULLETS)
      .map(b => `- ${b}`)
      .join('\n');
  }
  if (!contentBody) {
    throw Object.assign(new Error('Conteúdo da memória não pode ficar vazio.'), { statusCode: 400 });
  }

  const lines = [
    '---',
    `title: ${cleanTitle}`,
    `tags: [${cleanTags.join(', ')}]`,
    ...(cleanApps.length > 0 ? [`apps: [${cleanApps.join(', ')}]`] : []),
    ...(cleanAliases.length > 0 ? [`aliases: [${cleanAliases.join(', ')}]`] : []),
    `updatedAt: ${ts}`,
    ...(sourceRunId ? [`sourceRunId: ${String(sourceRunId).replace(/[\r\n]+/g, '')}`] : []),
    '---',
    '',
    contentBody,
    '',
  ];
  const full = lines.join('\n');
  if (Buffer.byteLength(full, 'utf8') > MAX_MEMORY_BYTES) {
    throw Object.assign(new Error(`Memória excede o limite de ${MAX_MEMORY_BYTES} bytes.`), { statusCode: 400 });
  }
  return full;
}

export async function listMemories(dir) {
  await mkdir(dir, { recursive: true });
  const entries = await readdir(dir, { withFileTypes: true });
  const memories = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    if (entry.name.toLowerCase() === 'readme.md') continue;
    const rawId = basename(entry.name, '.md');
    const id = sanitizeMemoryId(rawId);
    if (!id) continue;
    try {
      const fullPath = join(dir, entry.name);
      const [raw, info] = await Promise.all([readFile(fullPath, 'utf8'), stat(fullPath)]);
      const parsed = parseMemoryMarkdown(raw, id);
      memories.push({
        ...parsed,
        updatedAt: parsed.updatedAt || info.mtime.toISOString(),
        bytes: Buffer.byteLength(raw, 'utf8'),
      });
    } catch {
      // Ignore unreadable/corrupt markdown file.
    }
  }
  memories.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
  return memories;
}

export async function readMemory(dir, rawId) {
  const { id, path } = resolveMemoryPath(dir, rawId);
  const raw = await readFile(path, 'utf8').catch(err => {
    if (err.code === 'ENOENT') throw Object.assign(new Error(`Memória não encontrada: ${id}`), { statusCode: 404 });
    throw err;
  });
  return parseMemoryMarkdown(raw, id);
}

export async function saveMemory(dir, rawId, payload) {
  await mkdir(dir, { recursive: true });
  const requestedId = rawId || sanitizeMemoryId(payload?.id || payload?.title || `mem-${Date.now()}`);
  const { id, path } = resolveMemoryPath(dir, requestedId);
  const md = serializeMemoryMarkdown({ ...payload, updatedAt: new Date().toISOString() });
  const tmpPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmpPath, md, 'utf8');
  await rename(tmpPath, path);
  return parseMemoryMarkdown(md, id);
}

export async function mergeMemoryBullets(dir, rawId, { title, tags = [], apps = [], aliases = [], bullets = [], sourceRunId = null }) {
  const cleanId = sanitizeMemoryId(rawId || title || `mem-${Date.now()}`);
  if (!cleanId) throw Object.assign(new Error('ID/título inválido para memória.'), { statusCode: 400 });
  let existing = null;
  try {
    existing = await readMemory(dir, cleanId);
  } catch (err) {
    if (err?.statusCode !== 404) throw err;
  }

  const existingBullets = existing?.bullets ?? [];
  const seen = new Set(existingBullets.map(b => b.toLowerCase().replace(/\s+/g, ' ').trim()));
  const mergedBullets = [...existingBullets];
  let addedCount = 0;

  for (const rawBullet of bullets) {
    const clean = scrubSecrets(String(rawBullet ?? '').trim().replace(/^[-*]\s+/, '').replace(/\s+/g, ' '));
    if (!isValidDurableBullet(clean)) continue;
    const norm = clean.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    mergedBullets.push(clean);
    addedCount++;
  }

  if (existing && addedCount === 0) {
    return { memory: existing, addedCount: 0, created: false };
  }

  const saved = await saveMemory(dir, cleanId, {
    title: existing?.title || title || cleanId,
    tags: [...(existing?.tags ?? []), ...tags],
    apps: [...(existing?.apps ?? []), ...apps],
    aliases: [...(existing?.aliases ?? []), ...aliases],
    sourceRunId: sourceRunId ?? existing?.sourceRunId ?? null,
    bullets: mergedBullets.slice(-MAX_BULLETS),
  });
  return { memory: saved, addedCount, created: !existing };
}

export async function deleteMemory(dir, rawId) {
  const { id, path } = resolveMemoryPath(dir, rawId);
  await rm(path, { force: true });
  return { ok: true, id };
}

const MEMORY_STOPWORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'para', 'com', 'sem', 'por', 'em', 'no', 'na', 'nos', 'nas',
  'um', 'uma', 'uns', 'umas', 'que', 'como', 'qual', 'quais', 'ate', 'sobre', 'entre', 'apos',
  'abra', 'abrir', 'abre', 'inicie', 'iniciar', 'clique', 'clicar', 'digite', 'digitar',
  'pesquise', 'pesquisar', 'procure', 'procurar', 'busque', 'buscar', 'entre', 'entrar',
  'acesse', 'acessar', 'termine', 'terminar', 'complete', 'completar', 'mostre', 'mostrar',
  'the', 'and', 'for', 'with', 'without', 'from', 'into', 'that', 'this', 'open', 'click', 'type',
]);

function tokenize(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(w => w.length >= 2);
}

/**
 * Lexical pre-filter returning up to `limit` memories ordered by weighted relevance to `goal`.
 * Filters common stopwords and drops zero-score noise when `goal` contains meaningful tokens.
 */
export function selectCandidateMemories(memories, goal, { limit = 20, minScore = 1 } = {}) {
  if (!Array.isArray(memories) || memories.length === 0) return [];
  const rawGoalTokens = tokenize(goal);
  const meaningful = rawGoalTokens.filter(t => !MEMORY_STOPWORDS.has(t));
  const goalTokens = new Set(meaningful.length > 0 ? meaningful : rawGoalTokens);
  const scored = memories.map(mem => {
    const metaTokens = new Set([
      ...tokenize(mem.id),
      ...tokenize(mem.title),
      ...tokenize((mem.tags ?? []).join(' ')),
      ...tokenize((mem.apps ?? []).join(' ')),
      ...tokenize((mem.aliases ?? []).join(' ')),
    ]);
    const bodyTokens = new Set(tokenize(mem.body));
    let hits = 0;
    for (const t of goalTokens) {
      if (metaTokens.has(t)) hits += 3;
      else if (bodyTokens.has(t)) hits += 1;
    }
    return { mem, hits };
  });
  const filtered = goalTokens.size > 0 ? scored.filter(s => s.hits >= minScore) : scored;
  filtered.sort((a, b) => (b.hits - a.hits) || String(b.mem.updatedAt ?? '').localeCompare(String(a.mem.updatedAt ?? '')));
  return filtered.slice(0, limit).map(s => s.mem);
}

export function formatMemoriesForPrompt(memories, { maxBytes = 4096 } = {}) {
  if (!Array.isArray(memories) || memories.length === 0) return '';
  const blocks = [];
  let total = 0;
  for (const m of memories) {
    const block = `### ${m.title} (${m.id}.md)\n${m.body}`.trim();
    const bytes = Buffer.byteLength(block, 'utf8');
    if (total + bytes > maxBytes && blocks.length > 0) break;
    blocks.push(block);
    total += bytes;
  }
  return blocks.join('\n\n');
}
