import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createProvider } from '../grounding/providers.mjs';
import { chooseMethod, normalizeText } from './route.mjs';

export const DEFAULT_MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;
export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 30_000;

function isWithinBase(basePath, candidatePath) {
  const rel = relative(basePath, candidatePath);
  if (!rel || rel === '.' || rel === '..') return false;
  if (isAbsolute(rel)) return false;
  if (rel.startsWith(`..${sep}`) || rel.startsWith('../') || rel.startsWith('..\\')) return false;
  return true;
}

async function nearestExistingAncestor(targetPath) {
  let current = targetPath;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

export async function resolveWorkspacePath(workspaceDir, userPath) {
  if (typeof userPath !== 'string' || !userPath.trim() || userPath.includes('\0')) {
    throw new Error(`Caminho inválido: ${JSON.stringify(userPath)}`);
  }
  const baseDir = resolve(workspaceDir ?? process.cwd());
  const candidate = resolve(baseDir, userPath.trim());

  if (!isWithinBase(baseDir, candidate)) {
    throw new Error(`Caminho fora do workspace permitido: ${userPath}`);
  }

  const baseReal = await realpath(baseDir).catch(() => baseDir);
  if (existsSync(candidate)) {
    const candidateReal = await realpath(candidate);
    if (!isWithinBase(baseReal, candidateReal)) {
      throw new Error(`Symlink escapa do workspace permitido: ${userPath}`);
    }
  } else {
    const ancestor = await nearestExistingAncestor(dirname(candidate));
    const ancestorReal = await realpath(ancestor).catch(() => ancestor);
    const relAncestor = relative(baseReal, ancestorReal);
    if (
      relAncestor === '..' ||
      isAbsolute(relAncestor) ||
      relAncestor.startsWith(`..${sep}`) ||
      relAncestor.startsWith('../') ||
      relAncestor.startsWith('..\\')
    ) {
      throw new Error(`Diretório pai escapa do workspace permitido: ${userPath}`);
    }
  }

  return {
    baseDir,
    fullPath: candidate,
    relativePath: relative(baseDir, candidate),
  };
}

function validateHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`URL inválida: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Protocolo não permitido (${parsed.protocol}); apenas http: e https: são aceitos.`);
  }
  return parsed;
}

async function readResponseWithLimit(response, maxBytes, abortController) {
  const headerLen = response.headers?.get?.('content-length');
  if (headerLen !== null && headerLen !== undefined && headerLen !== '') {
    const expected = Number(headerLen);
    if (Number.isFinite(expected) && expected > maxBytes) {
      abortController?.abort();
      await response.body?.cancel?.().catch(() => {});
      throw new Error(`Download excede o limite de ${maxBytes} bytes (Content-Length: ${expected}).`);
    }
  }

  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new Error(`Download excede o limite de ${maxBytes} bytes (${buf.length} bytes).`);
    }
    return buf;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        abortController?.abort();
        await reader.cancel('size limit exceeded').catch(() => {});
        throw new Error(`Download excede o limite de ${maxBytes} bytes (recebidos > ${maxBytes} bytes).`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export async function executeCodeOp(
  opSpec,
  {
    workspaceDir = process.cwd(),
    maxDownloadBytes = DEFAULT_MAX_DOWNLOAD_BYTES,
    maxReadBytes = DEFAULT_MAX_DOWNLOAD_BYTES,
    timeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS,
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (!opSpec || typeof opSpec !== 'object') {
    throw new Error('Operação de código ausente ou inválida.');
  }

  if (opSpec.op === 'download') {
    const parsedUrl = validateHttpUrl(opSpec.url);
    let resolved = await resolveWorkspacePath(workspaceDir, opSpec.path);

    if (existsSync(resolved.fullPath)) {
      const st = await stat(resolved.fullPath);
      if (st.isDirectory()) {
        const name = basename(parsedUrl.pathname) || 'download';
        resolved = await resolveWorkspacePath(resolved.baseDir, join(resolved.relativePath, name));
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Download excedeu timeout de ${timeoutMs}ms`)), timeoutMs);
    let response;
    let buf;
    try {
      response = await fetchImpl(parsedUrl.href, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
      if (response.url) {
        validateHttpUrl(response.url);
      }
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        throw new Error(`Falha HTTP ${response.status} ao baixar ${parsedUrl.href}`);
      }
      buf = await readResponseWithLimit(response, maxDownloadBytes, controller);
    } finally {
      clearTimeout(timer);
    }

    await mkdir(dirname(resolved.fullPath), { recursive: true });
    await writeFile(resolved.fullPath, buf);

    return {
      op: 'download',
      url: parsedUrl.href,
      path: resolved.fullPath,
      relativePath: resolved.relativePath,
      bytes: buf.length,
      status: response.status,
      contentType: response.headers?.get?.('content-type') ?? null,
    };
  }

  if (opSpec.op === 'readFile') {
    const resolved = await resolveWorkspacePath(workspaceDir, opSpec.path);
    const st = await stat(resolved.fullPath);
    if (!st.isFile()) {
      throw new Error(`Caminho não é um arquivo regular: ${resolved.relativePath}`);
    }
    if (st.size > maxReadBytes) {
      throw new Error(`Arquivo excede o limite de ${maxReadBytes} bytes (${st.size} bytes).`);
    }
    const content = await readFile(resolved.fullPath, 'utf8');
    return {
      op: 'readFile',
      path: resolved.fullPath,
      relativePath: resolved.relativePath,
      bytes: Buffer.byteLength(content, 'utf8'),
      content,
    };
  }

  throw new Error(`Operação de código não suportada: ${String(opSpec.op)}`);
}

function parseDesktopReply(reply) {
  const blocks = Array.isArray(reply?.content) ? reply.content : [];
  const textBlocks = blocks.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text);
  const rawText = textBlocks.join('\n').trim();
  const imageBlock = blocks.find(b => b?.type === 'image' && typeof b.data === 'string') ?? null;

  if (reply?.isError) {
    throw new Error(rawText || 'Desktop tool returned an error');
  }

  let report = {};
  if (rawText) {
    try {
      report = JSON.parse(rawText);
    } catch {
      report = { rawText };
    }
  }
  return { report, imageBase64: imageBlock?.data ?? null };
}

function readImageDimensions(buffer, report = {}) {
  if (Number.isInteger(report.width) && report.width > 0 && Number.isInteger(report.height) && report.height > 0) {
    return { width: report.width, height: report.height };
  }
  if (buffer.length >= 24 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }
  throw new Error('Não foi possível determinar as dimensões (width, height) do screenshot.');
}

const OLLAMA_PROBE_TTL_MS = 15_000;
const ollamaReachable = new Map();

/** GET /api/tags with a short timeout; cached per base URL for a short TTL so transient unavailability recovers. */
export async function isOllamaReachable(baseUrl = process.env.ECHOFLOW_OLLAMA_URL ?? 'http://127.0.0.1:11434', timeoutMs = 500) {
  const base = String(baseUrl).replace(/\/+$/, '').replace(/\/api\/generate$/, '');
  const now = Date.now();
  const cached = ollamaReachable.get(base);
  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }
  const promise = fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) })
    .then(res => res.ok, () => false);
  ollamaReachable.set(base, { promise, expiresAt: now + OLLAMA_PROBE_TTL_MS });
  return promise;
}

/** Explicit provider > ECHOFLOW_GROUNDING_PROVIDER > local Ollama lfm3-vl when reachable ($0) > claude. */
export async function resolveGroundingProvider(provider, providerOptions, { probeOllama = isOllamaReachable } = {}) {
  if (provider && typeof provider === 'object' && typeof provider.locate === 'function') {
    return provider;
  }
  let name = typeof provider === 'string' && provider.trim() ? provider.trim() : process.env.ECHOFLOW_GROUNDING_PROVIDER?.trim();
  if (!name) name = (await probeOllama()) ? 'ollama' : 'claude';
  return createProvider(name, providerOptions);
}

export const ACT_OPS = ['click', 'double_click', 'right_click', 'fill', 'select'];

/** In-session UIA anchor cache: normalized windowTitle + instruction -> { name, controlType, automationId, center }. */
export function createAnchorCache() {
  return new Map();
}
const defaultAnchorCache = createAnchorCache();

export function anchorKey(windowTitle, instruction) {
  return `${normalizeText(windowTitle ?? '')}\u0000${normalizeText(instruction ?? '')}`;
}

function area(el) {
  return Math.max(0, el?.bounds?.width ?? 0) * Math.max(0, el?.bounds?.height ?? 0);
}

/**
 * Re-validates an anchor against fresh UIA elements: unique automationId(+controlType) first, then
 * unique exact name+controlType; ties break by distance to the cached center. Returns null when unsure.
 */
export function findAnchoredElement(elements, anchor) {
  if (!anchor || !Array.isArray(elements) || elements.length === 0) return null;
  const sameType = el => !anchor.controlType || el.controlType === anchor.controlType;
  const pick = list => {
    if (list.length === 1) return list[0];
    if (list.length > 1 && anchor.center) {
      const d = el => Math.hypot((el.center?.x ?? 0) - anchor.center.x, (el.center?.y ?? 0) - anchor.center.y);
      const sorted = [...list].sort((a, b) => d(a) - d(b));
      // Only trust the nearest one when it is clearly closer than the runner-up.
      if (d(sorted[1]) - d(sorted[0]) > 40) return sorted[0];
    }
    return null;
  };
  if (anchor.automationId) {
    const byId = pick(elements.filter(el => el.automationId === anchor.automationId && sameType(el)));
    if (byId) return byId;
  }
  const name = normalizeText(anchor.name ?? '');
  if (!name) return null;
  return pick(elements.filter(el => normalizeText(el.name ?? '') === name && sameType(el)));
}

/** Smallest named UIA element whose bounds contain the point (learns an anchor from a vision click). */
export function elementAtPoint(elements, x, y) {
  return (elements ?? [])
    .filter(el => el?.bounds && String(el.name ?? '').trim()
      && x >= el.bounds.x && y >= el.bounds.y && x < el.bounds.x + el.bounds.width && y < el.bounds.y + el.bounds.height)
    .sort((a, b) => area(a) - area(b))[0] ?? null;
}

function anchorOf(el, windowTitle) {
  return {
    name: String(el.name ?? ''),
    controlType: String(el.controlType ?? ''),
    automationId: String(el.automationId ?? ''),
    windowTitle: String(windowTitle ?? ''),
    ...(el.center ? { center: { x: el.center.x, y: el.center.y } } : {}),
  };
}

function textTail(op, text, clearFirst) {
  if (op !== 'fill' && !(op === 'select' && text)) return [];
  const typeStep = { action: 'type', text, ...(clearFirst ? { clearFirst: true } : {}) };
  return op === 'select' ? [typeStep, { action: 'key', keys: ['Enter'] }] : [typeStep];
}

/** One MCP call per op: click_mark (or point click) first, then type/Enter in the same steps batch. */
function buildOpCall({ op, mark, point, text, clearFirst, monitor }) {
  const mon = monitor !== undefined ? { monitor } : {};
  const tail = textTail(op, text, clearFirst);
  let first;
  if (mark !== undefined && (op === 'click' || op === 'fill' || op === 'select')) first = { action: 'click_mark', mark };
  else first = { action: op === 'double_click' || op === 'right_click' ? op : 'click', x: point.x, y: point.y };
  if (tail.length === 0) return { ...first, ...mon };
  return { action: 'steps', steps: [first, ...tail], ...mon };
}

export async function act({
  client,
  instruction,
  op = 'click',
  text,
  clearFirst,
  provider,
  workspaceDir = process.cwd(),
  platform = process.platform,
  window,
  monitor,
  maxDownloadBytes = DEFAULT_MAX_DOWNLOAD_BYTES,
  providerOptions,
  capabilities = {},
  anchorCache = defaultAnchorCache,
  probeOllama,
} = {}) {
  const t0 = performance.now();
  if (!ACT_OPS.includes(op)) throw new Error(`op inválida: ${op}. Use ${ACT_OPS.join(', ')}.`);
  if (op === 'fill' && typeof text !== 'string') throw new Error('op fill requer text.');

  // 1. Check pure code op first (avoids unnecessary UI/desktop calls)
  if (capabilities.code !== false && op === 'click') {
    const preDecision = chooseMethod({
      instruction,
      elements: [],
      capabilities: { code: true, uia: false, vision: true },
    });
    if (preDecision.method === 'code') {
      const result = await executeCodeOp(preDecision.target, {
        workspaceDir,
        maxDownloadBytes,
      });
      return {
        method: 'code',
        reason: preDecision.reason,
        result,
        latencyMs: Math.round(performance.now() - t0),
      };
    }
  }

  if (!client || typeof client.callTool !== 'function') {
    throw new Error('Cliente MCP inválido ou ausente para ação de desktop.');
  }

  // 2. Try native accessibility elements (Windows UIA / Ubuntu AT-SPI2) unless disabled (~100 ms, $0)
  let elements = [];
  let uiaAvailable = false;
  let latestReport = null;
  let latestImageBase64 = null;
  let windowTitle = '';

  if ((platform === 'win32' || platform === 'linux') && capabilities.uia !== false) {
    try {
      const elementsArgs = {
        action: 'elements',
        includeImage: false,
        ...(window ? { window } : {}),
        ...(monitor !== undefined ? { monitor } : {}),
      };
      const reply = await client.callTool({ name: 'desktop', arguments: elementsArgs });
      const parsed = parseDesktopReply(reply);
      if (Array.isArray(parsed.report?.elements)) {
        elements = parsed.report.elements;
        uiaAvailable = elements.length > 0;
      }
      windowTitle = String(parsed.report?.windowTitle ?? window ?? '');
      latestReport = parsed.report;
      latestImageBase64 = parsed.imageBase64;
    } catch {
      // Skip UIA on error and fall back to vision
      elements = [];
      uiaAvailable = false;
    }
  }

  // 3. Cached anchor (re-validated against fresh elements), else route between UIA and Vision
  const key = anchorKey(windowTitle, instruction);
  const cachedEl = uiaAvailable ? findAnchoredElement(elements, anchorCache?.get(key)) : null;
  const decision = cachedEl
    ? { method: 'uia', reason: `Âncora UIA em cache revalidada (mark ${cachedEl.id}).`, target: cachedEl.id, confidence: 1, fromCache: true }
    : chooseMethod({
        instruction,
        elements,
        capabilities: { code: false, uia: uiaAvailable, vision: capabilities.vision !== false },
      });

  if (decision.method === 'uia') {
    const el = elements.find(e => e.id === decision.target);
    const reply = await client.callTool({
      name: 'desktop',
      arguments: buildOpCall({ op, mark: decision.target, point: el?.center, text, clearFirst, monitor }),
    });
    const parsed = parseDesktopReply(reply);
    const uiaOk = parsed.report?.ok === true || (parsed.report?.ok === undefined && !parsed.report?.error);
    if (el && anchorCache && uiaOk) anchorCache.set(key, anchorOf(el, windowTitle));
    return {
      method: 'uia',
      op,
      reason: decision.reason,
      fromCache: Boolean(decision.fromCache),
      result: {
        mark: decision.target,
        report: parsed.report,
      },
      latencyMs: Math.round(performance.now() - t0),
    };
  }

  // 4. Vision path: ensure we have the latest screenshot, save to a temp file, ground, and act
  if (!latestImageBase64) {
    const screenshotArgs = {
      action: 'screenshot',
      ...(monitor !== undefined ? { monitor } : {}),
    };
    const shotReply = await client.callTool({ name: 'desktop', arguments: screenshotArgs });
    const parsedShot = parseDesktopReply(shotReply);
    latestReport = parsedShot.report;
    latestImageBase64 = parsedShot.imageBase64;
  }

  if (!latestImageBase64) {
    throw new Error('Desktop não retornou imagem de screenshot para grounding visual.');
  }

  const imageBuffer = Buffer.from(latestImageBase64, 'base64');
  const { width, height } = readImageDimensions(imageBuffer, latestReport ?? {});
  const groundingProvider = await resolveGroundingProvider(provider, providerOptions, probeOllama ? { probeOllama } : {});

  const tempDir = await mkdtemp(join(tmpdir(), 'echoflow-executor-'));
  const tempImagePath = join(tempDir, latestReport?.format === 'jpeg' ? 'screenshot.jpg' : 'screenshot.png');
  let located;
  try {
    await writeFile(tempImagePath, imageBuffer);
    located = await groundingProvider.locate({
      imagePath: tempImagePath,
      width,
      height,
      instruction,
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  if (!Number.isInteger(located?.x) || !Number.isInteger(located?.y) || located.x < 0 || located.y < 0) {
    throw new Error(`Coordenadas inválidas do provedor de grounding: ${JSON.stringify(located)}`);
  }

  const clickReply = await client.callTool({
    name: 'desktop',
    arguments: buildOpCall({ op, point: { x: located.x, y: located.y }, text, clearFirst, monitor }),
  });
  const parsedClick = parseDesktopReply(clickReply);
  // Next time the same target is found via UIA ($0) instead of another vision call (only cache verified successes).
  const visionOk = parsedClick.report?.ok === true || (parsedClick.report?.ok === undefined && !parsedClick.report?.error);
  const learned = visionOk ? elementAtPoint(elements, located.x, located.y) : null;
  if (learned && anchorCache) anchorCache.set(key, anchorOf(learned, windowTitle));

  return {
    method: 'vision',
    op,
    reason: decision.reason,
    provider: groundingProvider.name ?? null,
    result: {
      x: located.x,
      y: located.y,
      grounding: located,
      report: parsedClick.report,
    },
    latencyMs: Math.round(performance.now() - t0),
  };
}
