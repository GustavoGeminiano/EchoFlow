import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolveHarnessBinary } from '../claude-desktop-autonomous.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_LABELS_PATH = resolve(ROOT, 'datasets/grounding/labels.jsonl');
const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434/api/generate';
const DEFAULT_TIMEOUT_MS = 120_000;

export const PROVIDERS = ['claude', 'agy', 'ollama', 'mock'];

export function resolveModel(providerName, options = {}) {
  const explicit = options.model ?? process.env.ECHOFLOW_GROUNDING_MODEL;
  if (explicit) return explicit;
  switch (providerName) {
    case 'claude': return 'sonnet';
    case 'agy': return null;
    case 'ollama': return 'lfm3-vl';
    case 'mock': return 'mock';
    default: return null;
  }
}

export function mediaTypeForPath(imagePath) {
  const ext = extname(imagePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

export function parseCoordinateJson(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error(`Expected JSON coordinate string, got: ${JSON.stringify(rawText)}`);
  }
  let candidate = rawText.trim();
  const fenceMatch = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(candidate);
  if (fenceMatch) {
    candidate = fenceMatch[1].trim();
  }
  let parsed;
  try {
    parsed = JSON.parse(candidate);
  } catch (err) {
    throw new Error(`Failed to parse strict JSON coordinates from ${JSON.stringify(rawText)}: ${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Coordinate payload must be a JSON object, got: ${candidate}`);
  }
  if (!Number.isInteger(parsed.x) || !Number.isInteger(parsed.y)) {
    throw new Error(`Coordinates x and y must be integers, got: ${candidate}`);
  }
  if (parsed.x < 0 || parsed.y < 0) {
    throw new Error(`Coordinates must be non-negative integers, got: ${candidate}`);
  }
  return { x: parsed.x, y: parsed.y };
}

export function buildGroundingPrompt({ width, height, instruction }) {
  return [
    `Locate the UI target in the attached ${width}x${height} screenshot (pixel coordinates, origin (0,0) at top-left).`,
    `Instruction (pt-BR): ${instruction}`,
    'Respond ONLY with strict JSON {"x":<int>,"y":<int>} with integer pixel coordinates inside the target element.',
    'No markdown, no code fences, no extra text.',
  ].join('\n');
}

export function buildClaudeArgs(model) {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--tools', '',
    '--strict-mcp-config',
    '--permission-mode', 'dontAsk',
    '--no-session-persistence',
    '--model', model,
  ];
}

export function buildClaudeStreamInput({ base64Data, mediaType = 'image/png', prompt }) {
  return JSON.stringify({
    type: 'user',
    message: {
      role: 'user',
      content: [
        {
          type: 'image',
          source: {
            type: 'base64',
            media_type: mediaType,
            data: base64Data,
          },
        },
        {
          type: 'text',
          text: prompt,
        },
      ],
    },
  });
}

export function parseClaudeEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    throw new Error('Claude returned no stream-json events');
  }
  let resultEvent = null;
  let lastAssistant = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!resultEvent && e?.type === 'result') resultEvent = e;
    if (!lastAssistant && e?.type === 'assistant') lastAssistant = e;
    if (resultEvent && lastAssistant) break;
  }
  if (!resultEvent) {
    throw new Error('Claude output missing final result event');
  }
  if (resultEvent.is_error) {
    throw new Error(`Claude error (${resultEvent.subtype ?? 'unknown'}): ${resultEvent.result ?? 'no details'}`);
  }
  let raw = typeof resultEvent.result === 'string' && resultEvent.result.trim() ? resultEvent.result : '';
  if (!raw && Array.isArray(lastAssistant?.message?.content)) {
    raw = lastAssistant.message.content
      .filter(b => b?.type === 'text' && typeof b.text === 'string')
      .map(b => b.text)
      .join('\n');
  }
  const { x, y } = parseCoordinateJson(raw);
  return {
    x,
    y,
    raw,
    usage: resultEvent.usage ?? lastAssistant?.message?.usage ?? null,
    costUsd: resultEvent.total_cost_usd ?? null,
  };
}

export function buildAgyPrompt({ imagePath, width, height, instruction }) {
  const absPath = resolve(imagePath);
  return [
    `Locate the UI target in the ${width}x${height} screenshot (pixel coordinates, origin (0,0) at top-left).`,
    `Open the screenshot with read_file before answering.`,
    `Instruction (pt-BR): ${instruction}`,
    `Image: ${absPath}`,
    'Respond ONLY with strict JSON {"x":<int>,"y":<int>} with no markdown or extra text.',
  ].join(' ');
}

export function buildAgyArgs({ prompt, model }) {
  return [
    '-p', prompt,
    '--output-format', 'stream-json',
    '--dangerously-skip-permissions',
    ...(model ? ['--model', model] : []),
  ];
}

export function parseAgyEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    throw new Error('Agy returned no stream-json events');
  }
  let resultEvent = null;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]?.event === 'result') {
      resultEvent = events[i];
      break;
    }
  }
  if (!resultEvent) {
    throw new Error('Agy output missing final {event:"result"} event');
  }
  const res = resultEvent.result ?? {};
  if (res.status && res.status !== 'SUCCESS') {
    throw new Error(`Agy error (${res.status}): ${res.error ?? res.response ?? 'no details'}`);
  }
  if (res.error) {
    throw new Error(`Agy error: ${res.error}`);
  }
  const raw = res.response;
  const { x, y } = parseCoordinateJson(raw);
  return {
    x,
    y,
    raw,
    usage: res.usage ?? null,
    costUsd: res.total_cost_usd ?? resultEvent.total_cost_usd ?? null,
  };
}

export function parseOllamaResponse(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Ollama returned invalid JSON response');
  }
  if (data.error) {
    throw new Error(`Ollama error: ${data.error}`);
  }
  const raw = data.response;
  let x, y;
  try { ({ x, y } = parseCoordinateJson(raw)); } catch (error) {
    // Small VLMs often answer in their native box format ([x1,y1,x2,y2], possibly nested in a field): use its center.
    // shortcut: takes the first 4 numbers in the reply; upgrade to per-model parsers if a model mixes extra numbers in.
    const n = (String(raw).match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (n.length < 4) throw error;
    x = Math.round((n[0] + n[2]) / 2); y = Math.round((n[1] + n[3]) / 2);
  }
  return {
    x,
    y,
    raw,
    usage: (data.prompt_eval_count != null || data.eval_count != null)
      ? { inputTokens: data.prompt_eval_count ?? null, outputTokens: data.eval_count ?? null }
      : null,
    costUsd: 0,
  };
}

export function isHit(point, bbox) {
  if (!point || !bbox) return false;
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= bbox.x &&
    point.x <= bbox.x + bbox.width &&
    point.y >= bbox.y &&
    point.y <= bbox.y + bbox.height
  );
}

export async function loadLabelsIndex(labelsPath = DEFAULT_LABELS_PATH) {
  const byKey = new Map();
  if (!labelsPath || !existsSync(labelsPath)) return byKey;
  const labelsDir = dirname(resolve(labelsPath));
  const raw = await readFile(labelsPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const item = JSON.parse(line);
    if (item.image) {
      byKey.set(resolve(labelsDir, item.image), item);
      byKey.set(basename(item.image), item);
    }
    if (item.instruction) {
      byKey.set(`instr:${item.instruction}`, item);
    }
  }
  return byKey;
}

async function runCliJsonLines({ bin, args, stdinLine, cwd, timeoutMs }) {
  const events = [];
  let stderr = '';
  const child = spawn(bin, args, {
    cwd: cwd ?? tmpdir(),
    stdio: [stdinLine != null ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, timeoutMs);

  child.stderr.on('data', chunk => {
    stderr = (stderr + chunk.toString('utf8')).slice(-8000);
  });
  const rl = createInterface({ input: child.stdout });
  rl.on('line', line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // Ignore non-JSON diagnostic lines
    }
  });

  if (stdinLine != null) {
    child.stdin.write(stdinLine + '\n', 'utf8');
    child.stdin.end();
  }

  try {
    const [exitCode] = await once(child, 'close');
    if (timedOut) throw new Error(`${bin} timed out after ${timeoutMs}ms`);
    if (exitCode !== 0 && events.length === 0) {
      throw new Error(`${bin} exited with code ${exitCode}: ${stderr.trim()}`);
    }
    return { events, exitCode, stderr };
  } finally {
    clearTimeout(timer);
    rl.close();
  }
}

function resolveOllamaUrl(baseUrl) {
  const raw = baseUrl ?? process.env.ECHOFLOW_OLLAMA_URL ?? DEFAULT_OLLAMA_URL;
  const trimmed = raw.replace(/\/+$/, '');
  return trimmed.endsWith('/api/generate') ? trimmed : `${trimmed}/api/generate`;
}

export function createProvider(name, options = {}) {
  if (!PROVIDERS.includes(name)) {
    throw new Error(`Unknown grounding provider "${name}". Expected one of: ${PROVIDERS.join(', ')}`);
  }
  const model = resolveModel(name, options);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (name === 'claude') {
    const bin = options.bin ?? resolveHarnessBinary('claude').command;
    return {
      name,
      model,
      async locate({ imagePath, width, height, instruction }) {
        const t0 = performance.now();
        const absPath = resolve(imagePath);
        const base64Data = (await readFile(absPath)).toString('base64');
        const prompt = buildGroundingPrompt({ width, height, instruction });
        const stdinLine = buildClaudeStreamInput({
          base64Data,
          mediaType: mediaTypeForPath(absPath),
          prompt,
        });
        const { events } = await runCliJsonLines({
          bin,
          args: buildClaudeArgs(model),
          stdinLine,
          cwd: options.cwd ?? tmpdir(),
          timeoutMs,
        });
        const parsed = parseClaudeEvents(events);
        return { ...parsed, latencyMs: Math.round(performance.now() - t0) };
      },
    };
  }

  if (name === 'agy') {
    const bin = options.bin ?? resolveHarnessBinary('agy').command;
    return {
      name,
      model,
      async locate({ imagePath, width, height, instruction }) {
        const t0 = performance.now();
        const absPath = resolve(imagePath);
        const prompt = buildAgyPrompt({ imagePath: absPath, width, height, instruction });
        const { events } = await runCliJsonLines({
          bin,
          args: buildAgyArgs({ prompt, model }),
          stdinLine: null,
          cwd: options.cwd ?? dirname(absPath),
          timeoutMs,
        });
        const parsed = parseAgyEvents(events);
        return { ...parsed, latencyMs: Math.round(performance.now() - t0) };
      },
    };
  }

  if (name === 'ollama') {
    const url = resolveOllamaUrl(options.baseUrl);
    return {
      name,
      model,
      async locate({ imagePath, width, height, instruction }) {
        const t0 = performance.now();
        const absPath = resolve(imagePath);
        const base64Data = (await readFile(absPath)).toString('base64');
        // LFM3 is trained on boxes normalized to 0..1000; asking for its native format beats a pixel-point JSON.
        const nativeBox = /lfm3/i.test(model) && process.env.ECHOFLOW_GROUNDING_PROMPT !== 'point';
        const prompt = nativeBox
          ? `Locate the UI element for this instruction (pt-BR): ${instruction}\nAnswer only with its bounding box as [x1, y1, x2, y2], integers normalized to 0-1000.`
          : buildGroundingPrompt({ width, height, instruction });
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            model,
            prompt,
            images: [base64Data],
            ...(nativeBox ? {} : { format: 'json' }),
            stream: false,
            think: false, // Grounding needs one point; reasoning only adds latency.
            // Official LFM2.5-VL generation config (model card); others (incl. lfm3-vl) ship theirs in the Modelfile.
            ...(/lfm2/i.test(model) ? { options: { temperature: 0.1, min_p: 0.15, repeat_penalty: 1.05 } } : {}),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          throw new Error(`Ollama HTTP ${res.status}: ${await res.text().catch(() => '')}`);
        }
        const data = await res.json();
        const parsed = parseOllamaResponse(data);
        // Qwen-VL models answer in a normalized 0..1000 grid regardless of the pixel size in the prompt.
        if (/qwen.*vl|lfm/i.test(model)) { parsed.x = Math.round(parsed.x * width / 1000); parsed.y = Math.round(parsed.y * height / 1000); }
        return { ...parsed, latencyMs: Math.round(performance.now() - t0) };
      },
    };
  }

  // mock provider
  let labelsPromise = null;
  const getLabels = () => {
    if (!labelsPromise) {
      labelsPromise = options.labels
        ? Promise.resolve(new Map(options.labels.flatMap(item => [
            ...(item.image ? [[item.image, item], [basename(item.image), item]] : []),
            ...(item.instruction ? [[`instr:${item.instruction}`, item]] : []),
          ])))
        : loadLabelsIndex(options.labelsPath ?? DEFAULT_LABELS_PATH);
    }
    return labelsPromise;
  };

  return {
    name,
    model,
    async locate({ imagePath, instruction, bbox }) {
      const t0 = performance.now();
      let targetBox = bbox;
      if (!targetBox) {
        const index = await getLabels();
        const abs = imagePath ? resolve(imagePath) : null;
        const found = (abs && index.get(abs))
          ?? (imagePath && index.get(imagePath))
          ?? (imagePath && index.get(basename(imagePath)))
          ?? (instruction && index.get(`instr:${instruction}`));
        targetBox = found?.bbox;
      }
      if (!targetBox) {
        throw new Error(`Mock provider could not find bbox for image=${imagePath ?? 'none'}`);
      }
      const x = Math.round(targetBox.x + targetBox.width / 2);
      const y = Math.round(targetBox.y + targetBox.height / 2);
      return {
        x,
        y,
        raw: JSON.stringify({ x, y }),
        usage: { inputTokens: 0, outputTokens: 0 },
        costUsd: 0,
        latencyMs: Math.round(performance.now() - t0),
      };
    },
  };
}
