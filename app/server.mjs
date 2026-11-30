import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { watch } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createAcceptanceServer } from '../scripts/acceptance-server.mjs';
import { killProcessTree, runHarnessGoal } from '../scripts/harness-run.mjs';
import { AgyAcpSessionHost, supportsAgyAcp } from '../scripts/acp-client.mjs';
import { resolveHarnessBinary } from '../scripts/claude-desktop-autonomous.mjs';
import { PROFILE_NAMES } from '../dist/profiles.js';
import { recordTask, replayTask, slugify, validateTask } from '../scripts/task.mjs';

const APP_DIR = fileURLToPath(new URL('./', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCREENSHOT_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const HARNESS_RUN_SCRIPT = resolve(REPO_ROOT, 'scripts/harness-run.mjs');
const MCP_SERVER_ENTRY = resolve(REPO_ROOT, 'dist/index.js');

const MAX_BODY_BYTES = 256 * 1024;
const SSE_POLL_MS = 150;

export function isLoopbackHost(hostHeader) {
  if (typeof hostHeader !== 'string' || !hostHeader.trim()) return false;
  const host = hostHeader.trim().toLowerCase();
  return /^127\.0\.0\.1(?::\d+)?$/.test(host)
    || /^localhost(?::\d+)?$/.test(host)
    || /^\[::1\](?::\d+)?$/.test(host);
}

function isLoopbackOrigin(originHeader) {
  if (!originHeader) return true;
  try {
    const parsed = new URL(originHeader);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]' || parsed.hostname === '::1';
  } catch {
    return false;
  }
}

function safeTokenMatch(expected, candidate) {
  if (typeof candidate !== 'string' || !candidate) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function extractRequestToken(req, urlObj) {
  const queryToken = urlObj.searchParams.get('token');
  if (queryToken) return queryToken;
  const headerToken = req.headers['x-echoflow-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function sanitizeId(raw) {
  const cleaned = String(raw ?? '').trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(cleaned)) return null;
  if (cleaned === '.' || cleaned === '..' || cleaned.includes('..')) return null;
  return cleaned;
}

export function proposeGoalCriterion({ goal, mode = 'desktop', monitor = 0 }) {
  const cleanGoal = String(goal ?? '').trim().replace(/\s+/g, ' ');
  if (!cleanGoal) {
    throw new Error('Objetivo obrigatório para propor o critério de pronto.');
  }
  const lower = cleanGoal.toLowerCase();
  const checklist = [];

  if (/(baixar|download|csv|arquivo|exportar)/i.test(lower)) {
    checklist.push('Arquivo ou download solicitado concluído e verificado');
  }
  if (/(preencher|digitar|escrever|formul[aá]rio|campo|enviar|confirmar)/i.test(lower)) {
    checklist.push('Texto inserido no campo correto e confirmação visível na tela');
  }
  if (/(reiniciar|limpar|reset|voltar)/i.test(lower)) {
    checklist.push('Estado final limpo ou reiniciado conforme solicitado');
  }
  if (/(abrir|navegar|acessar|clicar|selecionar)/i.test(lower)) {
    checklist.push('Tela/elemento alvo visível e no estado esperado na captura final');
  }
  if (checklist.length === 0) {
    checklist.push('Estado visual final na tela comprova que o objetivo foi concluído');
  }
  checklist.push(
    mode === 'browser'
      ? 'Sessão do navegador fixture encerrada sem erros após verificação final'
      : `Sessão do desktop real (monitor ${Number.isInteger(monitor) ? monitor : 0}) encerrada com stop ao concluir`,
  );

  const surface = mode === 'browser'
    ? 'no navegador fixture'
    : `no desktop real (monitor ${Number.isInteger(monitor) ? monitor : 0})`;
  const criterion = `Concluído quando a captura final ${surface} comprovar: "${cleanGoal}", com ${checklist[0].toLowerCase()} e sem erros pendentes.`;

  return {
    goal: cleanGoal,
    mode,
    monitor: mode === 'desktop' ? (Number.isInteger(monitor) ? monitor : 0) : null,
    criterion,
    checklist,
  };
}

export function classifyStepMutation(step) {
  const action = String(step?.args?.action ?? '').toLowerCase();
  if (action === 'type' || action === 'fill') {
    const sample = typeof step?.args?.text === 'string' && step.args.text.length > 0
      ? `: "${step.args.text.slice(0, 32)}${step.args.text.length > 32 ? '…' : ''}"`
      : '';
    return {
      altersContent: true,
      label: 'altera conteúdo',
      reason: `Digita texto${sample}`,
    };
  }
  if (action === 'key') {
    const keys = Array.isArray(step?.args?.keys) ? step.args.keys.map(k => String(k)) : [];
    const mutating = keys.filter(k => ['enter', 'delete', 'backspace'].includes(k.toLowerCase()));
    if (mutating.length > 0) {
      return {
        altersContent: true,
        label: 'altera conteúdo',
        reason: `Pressiona ${mutating.join(' + ')}`,
      };
    }
  }
  return {
    altersContent: false,
    label: null,
    reason: null,
  };
}

export function normalizeAuditLine(record, index, runId) {
  if (!record || typeof record !== 'object') return null;
  const isBrowser = record.action && typeof record.action === 'object';
  const action = isBrowser ? String(record.action.action ?? 'unknown') : String(record.action ?? 'unknown');
  const params = isBrowser ? record.action : (record.params ?? { action });
  const screenshot = isBrowser
    ? (typeof record.screenshot === 'string' ? record.screenshot : null)
    : (typeof record.after === 'string' ? record.after : (typeof record.result?.screenshot === 'string' ? record.result.screenshot : null));
  const ok = isBrowser ? !record.error : record.ok !== false;
  return {
    index,
    step: record.step ?? index + 1,
    timestamp: record.timestamp ?? new Date().toISOString(),
    action,
    params,
    ok,
    durationMs: typeof record.durationMs === 'number' ? record.durationMs : null,
    screenshot,
    screenshotUrl: screenshot && basename(screenshot) === screenshot
      ? `/api/runs/${encodeURIComponent(runId)}/screenshots/${encodeURIComponent(screenshot)}`
      : null,
    state: isBrowser ? (record.state ?? null) : (record.result ?? null),
    error: record.error ?? null,
    stopReason: record.stopReason ?? null,
  };
}

async function queryMonitorsViaMcp({ probe = false } = {}) {
  const fallback = [{ id: 0, primary: true, width: null, height: null, deviceName: 'Monitor 0 (padrão)' }];
  if (!probe && process.platform !== 'win32' && process.env.ECHOFLOW_APP_PROBE_MONITORS !== '1') {
    return {
      monitors: fallback,
      source: 'fallback',
      note: 'No Linux Wayland, clique em "Detectar monitores" para consultar list_monitors (pode pedir permissão do portal).',
    };
  }
  if (process.env.ECHOFLOW_APP_MONITORS_JSON) {
    try {
      const parsed = JSON.parse(process.env.ECHOFLOW_APP_MONITORS_JSON);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return { monitors: parsed, source: 'env' };
      }
    } catch {
      // Fall through to MCP query.
    }
  }
  const client = new Client({ name: 'echoflow-app-monitors', version: '0.1.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_SERVER_ENTRY],
    env: { ...process.env, ECHOFLOW_DESKTOP: '1' },
    stderr: 'pipe',
  });
  let timeoutId;
  try {
    const queryPromise = (async () => {
      await client.connect(transport);
      await client.callTool({ name: 'desktop', arguments: { action: 'open' } });
      const res = await client.callTool({ name: 'desktop', arguments: { action: 'list_monitors' } });
      const textBlock = (res.content ?? []).find(c => c.type === 'text');
      const parsed = textBlock ? JSON.parse(textBlock.text) : {};
      const monitors = Array.isArray(parsed.monitors) && parsed.monitors.length > 0 ? parsed.monitors : fallback;
      return { monitors, source: 'mcp-list_monitors' };
    })();
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('list_monitors timed out')), 8000);
      timeoutId.unref?.();
    });
    return await Promise.race([queryPromise, timeoutPromise]);
  } catch (error) {
    return {
      monitors: fallback,
      source: 'fallback',
      note: `Usando monitor padrão (${String(error?.message ?? error)})`,
    };
  } finally {
    clearTimeout(timeoutId);
    await client.callTool({ name: 'desktop', arguments: { action: 'stop' } }).catch(() => {});
    await client.close().catch(() => {});
  }
}

async function defaultDesktopStop(run) {
  const client = new Client({ name: 'echoflow-app-stop', version: '0.1.0' });
  const env = { ...process.env, ECHOFLOW_DESKTOP: '1', ECHOFLOW_HARNESS: 'echoflow-app-stop' };
  if (run?.auditDir) env.ECHOFLOW_AUDIT_DIR = run.auditDir;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_SERVER_ENTRY],
    env,
    stderr: 'pipe',
  });
  let timeoutId;
  try {
    const stopPromise = (async () => {
      await client.connect(transport);
      const res = await client.callTool({ name: 'desktop', arguments: { action: 'stop' } });
      return { ok: !res.isError, called: true };
    })();
    const timeoutPromise = new Promise(resolveTimeout => {
      timeoutId = setTimeout(() => resolveTimeout({ ok: false, called: true, timedOut: true }), 5000);
      timeoutId.unref?.();
    });
    return await Promise.race([stopPromise, timeoutPromise]);
  } catch (error) {
    return { ok: false, called: true, error: String(error?.message ?? error) };
  } finally {
    clearTimeout(timeoutId);
    await client.close().catch(() => {});
  }
}

async function readJsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Payload too large'), { statusCode: 413 });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { statusCode: 400 });
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, statusCode, text, contentType = 'text/plain; charset=utf-8') {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function writeSseEvent(res, event, data) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function readAuditRecords(auditDir, mode) {
  const fileName = mode === 'browser' ? 'browser.jsonl' : 'desktop.jsonl';
  const filePath = resolve(auditDir, fileName);
  const raw = await readFile(filePath, 'utf8').catch(err => {
    if (err.code === 'ENOENT') return '';
    throw err;
  });
  if (!raw.trim()) return [];
  const lines = raw.split(/\r?\n/).filter(l => l.trim().length > 0);
  const records = [];
  for (const line of lines) {
    try {
      records.push(JSON.parse(line));
    } catch {
      // Incomplete trailing line while writer is flushing; ignore until complete.
    }
  }
  return records;
}

export function createAppServer(options = {}) {
  const token = options.token ?? process.env.ECHOFLOW_APP_TOKEN ?? randomBytes(24).toString('hex');
  const host = '127.0.0.1';
  const requestedPort = options.port ?? Number(process.env.ECHOFLOW_APP_PORT ?? 4320);
  const runsDir = resolve(options.runsDir ?? process.env.ECHOFLOW_APP_RUNS_DIR ?? resolve(REPO_ROOT, 'artifacts/app-runs'));
  const tasksDir = resolve(options.tasksDir ?? process.env.ECHOFLOW_TASKS_DIR ?? resolve(REPO_ROOT, 'artifacts/tasks'));
  const listMonitorsFn = options.listMonitors ?? queryMonitorsViaMcp;
  const onDesktopStopFn = options.onDesktopStop ?? defaultDesktopStop;
  const harnessEnv = options.harnessEnv ?? {};
  const replayTaskFn = options.replayTask ?? replayTask;
  const runHarnessGoalFn = options.runHarnessGoal ?? runHarnessGoal;

  // One warm agy ACP host per app instance, created on the first agy run and reused by every later one.
  let acpHost = null;
  function sharedAcpHost() {
    if (acpHost) return acpHost;
    if ((harnessEnv.ECHOFLOW_AGY_ACP ?? process.env.ECHOFLOW_AGY_ACP) === '0') return null;
    const bin = options.agyBin ?? harnessEnv.ECHOFLOW_AGY_BIN ?? resolveHarnessBinary('agy').command;
    if (!supportsAgyAcp(bin, { ...process.env, ...harnessEnv })) return null;
    const HostClass = options.AcpHostClass ?? AgyAcpSessionHost;
    acpHost = new HostClass({ bin, env: { ...process.env, ...harnessEnv } });
    return acpHost;
  }

  const runs = new Map();
  let runSeq = 0;

  function serializeRun(run) {
    return {
      id: run.id,
      kind: run.kind,
      status: run.status,
      goal: run.goal,
      criterion: run.criterion,
      harness: run.harness,
      mode: run.mode,
      monitor: run.monitor,
      profile: run.profile ?? null,
      acp: run.acp ?? null,
      taskId: run.taskId ?? null,
      fallback: run.fallback ?? null,
      auditDir: run.auditDir,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      exitCode: run.exitCode,
      error: run.error,
      stepsCount: run.steps.length,
      canSave: run.steps.length > 0 && run.status !== 'running',
      replayResult: run.replayResult ?? null,
    };
  }

  function broadcast(run, event, data) {
    for (const res of run.clients) {
      writeSseEvent(res, event, data);
    }
  }

  async function syncRunAudit(run) {
    if (!run.auditDir) return;
    const records = await readAuditRecords(run.auditDir, run.mode);
    if (records.length <= run.steps.length) return;
    for (let i = run.steps.length; i < records.length; i++) {
      const step = normalizeAuditLine(records[i], i, run.id);
      if (step) {
        run.steps.push(step);
        broadcast(run, 'step', step);
      }
    }
  }

  function ensureAuditWatcher(run) {
    if (run.pollTimer || !run.auditDir) return;
    const tick = () => {
      syncRunAudit(run).catch(() => {});
    };
    run.pollTimer = setInterval(tick, SSE_POLL_MS);
    run.pollTimer.unref?.();
    try {
      run.fsWatcher = watch(run.auditDir, () => tick());
      run.fsWatcher.on('error', () => {});
    } catch {
      // Directory might not exist yet; poll timer will still pick up lines once created.
    }
  }

  function stopAuditWatcherIfIdle(run) {
    if (run.clients.size > 0 || run.status === 'running') return;
    if (run.pollTimer) {
      clearInterval(run.pollTimer);
      run.pollTimer = null;
    }
    if (run.fsWatcher) {
      run.fsWatcher.close();
      run.fsWatcher = null;
    }
  }

  function createRunRecord(meta) {
    const id = meta.id ?? `run-${Date.now()}-${++runSeq}`;
    const run = {
      id,
      kind: meta.kind ?? 'freeform',
      status: meta.status ?? 'running',
      goal: meta.goal ?? '',
      criterion: meta.criterion ?? '',
      harness: meta.harness ?? 'claude',
      mode: meta.mode ?? 'desktop',
      monitor: meta.monitor ?? 0,
      profile: meta.profile ?? null,
      acp: null,
      acpPromise: null,
      taskId: meta.taskId ?? null,
      fallback: meta.fallback ?? null,
      outDir: meta.outDir ?? null,
      auditDir: meta.auditDir,
      startedAt: meta.startedAt ?? new Date().toISOString(),
      finishedAt: meta.finishedAt ?? null,
      exitCode: meta.exitCode ?? null,
      error: meta.error ?? null,
      replayResult: meta.replayResult ?? null,
      steps: [],
      logs: [],
      child: null,
      clients: new Set(),
      pollTimer: null,
      fsWatcher: null,
      stopRequested: false,
    };
    runs.set(id, run);
    return run;
  }

  async function listSavedTasks() {
    await mkdir(tasksDir, { recursive: true });
    const entries = await readdir(tasksDir, { withFileTypes: true });
    const tasks = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.endsWith('.meta.json')) continue;
      const fullPath = resolve(tasksDir, entry.name);
      try {
        const raw = await readFile(fullPath, 'utf8');
        const parsed = JSON.parse(raw);
        validateTask(parsed);
        const info = await stat(fullPath);
        const id = entry.name.replace(/\.json$/i, '');
        const mutatingStepsCount = parsed.steps.filter(s => classifyStepMutation(s).altersContent).length;
        tasks.push({
          id,
          filename: entry.name,
          name: parsed.name,
          goal: parsed.goal,
          tool: parsed.tool,
          stepsCount: parsed.steps.length,
          mutatingStepsCount,
          done: parsed.done,
          history: parsed.history,
          updatedAt: info.mtime.toISOString(),
        });
      } catch {
        // Ignore invalid or non-task JSON files in tasksDir.
      }
    }
    tasks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return tasks;
  }

  async function loadSavedTask(rawId) {
    const id = sanitizeId(rawId);
    if (!id) throw Object.assign(new Error('Invalid task id'), { statusCode: 400 });
    const taskPath = resolve(tasksDir, `${id}.json`);
    const raw = await readFile(taskPath, 'utf8').catch(err => {
      if (err.code === 'ENOENT') throw Object.assign(new Error(`Task not found: ${id}`), { statusCode: 404 });
      throw err;
    });
    const task = validateTask(JSON.parse(raw));
    return { id, taskPath, task };
  }

  async function buildTaskPreview(rawId) {
    const { id, task } = await loadSavedTask(rawId);
    const assetsDir = resolve(tasksDir, `${id}.assets`);
    let assetFiles = new Set();
    try {
      const files = await readdir(assetsDir);
      assetFiles = new Set(files.filter(f => f.toLowerCase().endsWith('.png')));
    } catch {
      // No recorded thumbnails sidecar directory.
    }

    const steps = task.steps.map((step, index) => {
      const mutation = classifyStepMutation(step);
      const thumbName = `step-${String(index).padStart(3, '0')}.png`;
      const hasThumb = assetFiles.has(thumbName);
      return {
        index,
        stepNumber: index + 1,
        action: step.args.action,
        args: step.args,
        expect: step.expect,
        altersContent: mutation.altersContent,
        alterLabel: mutation.label,
        alterReason: mutation.reason,
        thumbnailUrl: hasThumb
          ? `/api/tasks/${encodeURIComponent(id)}/thumbnails/${encodeURIComponent(thumbName)}`
          : null,
      };
    });

    const mutatingSteps = steps.filter(s => s.altersContent);
    return {
      id,
      name: task.name,
      goal: task.goal,
      tool: task.tool,
      start: task.start,
      done: task.done,
      history: task.history,
      stepsCount: steps.length,
      mutatingStepsCount: mutatingSteps.length,
      requiresConfirmation: true,
      steps,
    };
  }

  async function stopRun(run) {
    run.stopRequested = true;
    let processKilled = false;
    if (run.child?.pid) {
      killProcessTree(run.child.pid);
      processKilled = true;
    }
    if (run.acpPromise && acpHost) {
      // Cancel the ACP prompt; if the agent ignores it, kill the warm host (recreated lazily next run).
      acpHost.cancelAll();
      const settled = await Promise.race([run.acpPromise.then(() => true, () => true), new Promise(r => setTimeout(() => r(false), 5000))]);
      if (!settled) {
        const host = acpHost;
        acpHost = null;
        await host.close().catch(() => {});
      }
      processKilled = true;
    }
    let desktopStop = { ok: true, called: false };
    if (run.mode === 'desktop') {
      desktopStop = await onDesktopStopFn(run);
    }
    run.status = 'stopped';
    run.finishedAt = run.finishedAt ?? new Date().toISOString();
    await syncRunAudit(run).catch(() => {});
    broadcast(run, 'status', serializeRun(run));
    broadcast(run, 'done', serializeRun(run));
    stopAuditWatcherIfIdle(run);
    return { ok: true, id: run.id, status: run.status, processKilled, desktopStop };
  }

  async function handleRequest(req, res) {
    // 1. Strict loopback Host check (anti-DNS-rebinding) on EVERY request.
    if (!isLoopbackHost(req.headers.host)) {
      return sendText(res, 403, 'Forbidden: non-loopback Host header');
    }
    // 2. Origin check on mutating requests.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method ?? 'GET') && !isLoopbackOrigin(req.headers.origin)) {
      return sendText(res, 403, 'Forbidden: non-loopback Origin header');
    }

    const urlObj = new URL(req.url ?? '/', `http://${req.headers.host}`);
    const pathname = urlObj.pathname;

    // 3. Token verification on EVERY request (including static assets, API, SSE, screenshots).
    const providedToken = extractRequestToken(req, urlObj);
    if (!safeTokenMatch(token, providedToken)) {
      if (pathname.startsWith('/api/')) {
        return sendJson(res, 401, { error: 'Token ausente ou inválido.' });
      }
      return sendText(res, 401, 'Unauthorized: missing or invalid token');
    }

    // Static assets (HTML/CSS/JS)
    if (req.method === 'GET' && pathname === '/') {
      const html = await readFile(resolve(APP_DIR, 'index.html'), 'utf8');
      const tokenized = html
        .replace('href="./styles.css"', `href="/styles.css?token=${encodeURIComponent(token)}"`)
        .replace('src="./app.js"', `src="/app.js?token=${encodeURIComponent(token)}"`);
      return sendText(res, 200, tokenized, 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && pathname === '/styles.css') {
      const css = await readFile(resolve(APP_DIR, 'styles.css'), 'utf8');
      return sendText(res, 200, css, 'text/css; charset=utf-8');
    }
    if (req.method === 'GET' && pathname === '/app.js') {
      const js = await readFile(resolve(APP_DIR, 'app.js'), 'utf8');
      return sendText(res, 200, js, 'application/javascript; charset=utf-8');
    }

    // API routes
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        platform: process.platform,
        node: process.version,
        activeRunId: [...runs.values()].find(r => r.status === 'running')?.id ?? null,
      });
    }

    if (req.method === 'GET' && pathname === '/api/monitors') {
      const probe = urlObj.searchParams.get('probe') === '1';
      const result = await listMonitorsFn({ probe });
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && pathname === '/api/criterion/propose') {
      const body = await readJsonBody(req);
      const proposal = proposeGoalCriterion({
        goal: body.goal,
        mode: body.mode === 'browser' ? 'browser' : 'desktop',
        monitor: Number.isInteger(body.monitor) ? body.monitor : Number.parseInt(String(body.monitor ?? '0'), 10) || 0,
      });
      return sendJson(res, 200, proposal);
    }

    if (req.method === 'GET' && pathname === '/api/runs') {
      return sendJson(res, 200, {
        runs: [...runs.values()].map(serializeRun).reverse(),
      });
    }

    if (req.method === 'POST' && pathname === '/api/runs') {
      const body = await readJsonBody(req);
      const goal = String(body.goal ?? '').trim();
      const criterion = String(body.criterion ?? '').trim();
      const harness = body.harness === 'agy' ? 'agy' : (body.harness === 'claude' ? 'claude' : null);
      const mode = body.mode === 'browser' ? 'browser' : (body.mode === 'desktop' ? 'desktop' : null);
      const monitor = Number.isInteger(body.monitor) ? body.monitor : Number.parseInt(String(body.monitor ?? '0'), 10);
      const profile = body.profile === undefined || body.profile === null || body.profile === '' ? null : body.profile;

      if (!goal) return sendJson(res, 400, { error: 'Informe o objetivo da tarefa.' });
      if (profile !== null && !PROFILE_NAMES.includes(profile)) {
        return sendJson(res, 400, { error: `Perfil inválido. Use ${PROFILE_NAMES.join(', ')}.` });
      }
      if (!harness) return sendJson(res, 400, { error: 'Harness inválido. Use claude ou agy.' });
      if (!mode) return sendJson(res, 400, { error: 'Modo inválido. Use desktop ou browser.' });
      if (body.criterionConfirmed !== true || !criterion) {
        return sendJson(res, 400, { error: 'Confirme o critério de pronto antes de iniciar a execução.' });
      }
      const existingActive = [...runs.values()].find(r => r.status === 'running');
      if (existingActive) {
        return sendJson(res, 409, {
          error: `Já existe uma execução ativa (${existingActive.id}). Pare-a antes de iniciar outra.`,
          activeRunId: existingActive.id,
        });
      }

      const id = `run-${Date.now()}-${++runSeq}`;
      const outDir = resolve(runsDir, id);
      const auditDir = resolve(outDir, mode);
      await mkdir(auditDir, { recursive: true });

      const run = createRunRecord({
        id,
        kind: 'freeform',
        status: 'running',
        goal,
        criterion,
        harness,
        mode,
        monitor: mode === 'desktop' && Number.isInteger(monitor) && monitor >= 0 ? monitor : 0,
        profile,
        outDir,
        auditDir,
      });

      const cliArgs = [
        HARNESS_RUN_SCRIPT,
        '--harness', harness,
        '--mode', mode,
        '--goal', goal,
        '--criterion', criterion,
        '--out-dir', outDir,
        '--audit-dir', auditDir,
      ];
      if (mode === 'desktop') cliArgs.push('--monitor', String(run.monitor));
      if (typeof body.fixtureUrl === 'string' && body.fixtureUrl.trim()) {
        cliArgs.push('--fixture-url', body.fixtureUrl.trim());
      }
      if (profile) cliArgs.push('--profile', profile);
      if (body.allowExecutor === true && mode === 'desktop') cliArgs.push('--allow-executor');

      const finishRun = async (code, error) => {
        run.exitCode = code;
        run.child = null;
        if (error && !run.error) run.error = error;
        await syncRunAudit(run).catch(() => {});
        if (!run.stopRequested) {
          run.status = code === 0 ? 'completed' : 'failed';
          if (code !== 0 && !run.error) {
            run.error = `Harness encerrou com código ${code}`;
          }
          run.finishedAt = run.finishedAt ?? new Date().toISOString();
          broadcast(run, 'status', serializeRun(run));
          broadcast(run, 'done', serializeRun(run));
        }
        stopAuditWatcherIfIdle(run);
      };

      const host = harness === 'agy' ? sharedAcpHost() : null;
      if (host) {
        // In-process so the ACP process stays warm across runs (same args as the CLI path).
        const warm = host.running;
        run.acp = { warm };
        ensureAuditWatcher(run);
        run.acpPromise = runHarnessGoalFn({
          harness, mode, goal, criterion, outDir, auditDir,
          ...(mode === 'desktop' ? { monitor: run.monitor } : {}),
          ...(typeof body.fixtureUrl === 'string' && body.fixtureUrl.trim() ? { fixtureUrl: body.fixtureUrl.trim() } : {}),
          ...(profile ? { profile } : {}),
          ...(body.allowExecutor === true ? { allowExecutor: true } : {}),
          acpHost: host,
        }).then(async report => {
          run.acp = { warm, ...(report.acp ?? {}) };
          const entry = { timestamp: new Date().toISOString(), stream: 'stdout', text: JSON.stringify(report) + '\n' };
          run.logs.push(entry);
          if (run.logs.length > 200) run.logs.shift();
          broadcast(run, 'output', entry);
          const failed = report.error || report.timedOut || (report.exitCode !== 0 && report.exitCode !== null);
          await finishRun(failed ? (report.exitCode || 1) : 0, report.error ?? null);
        }, async err => finishRun(1, String(err?.message ?? err)));
        return sendJson(res, 201, { run: serializeRun(run) });
      }

      const child = spawn(process.execPath, cliArgs, {
        cwd: REPO_ROOT,
        env: { ...process.env, ...harnessEnv },
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      run.child = child;
      ensureAuditWatcher(run);

      const pushLog = (stream, chunk) => {
        const text = String(chunk);
        const entry = { timestamp: new Date().toISOString(), stream, text };
        run.logs.push(entry);
        if (run.logs.length > 200) run.logs.shift();
        broadcast(run, 'output', entry);
      };
      child.stdout.on('data', chunk => pushLog('stdout', chunk));
      child.stderr.on('data', chunk => pushLog('stderr', chunk));
      child.on('error', err => {
        run.error = String(err?.message ?? err);
      });
      child.on('close', code => finishRun(code));

      return sendJson(res, 201, { run: serializeRun(run) });
    }

    // /api/runs/:id/*
    const runMatch = pathname.match(/^\/api\/runs\/([^/]+)(?:\/(.*))?$/);
    if (runMatch) {
      const runId = decodeURIComponent(runMatch[1]);
      const sub = runMatch[2] ?? '';
      const run = runs.get(runId);
      if (!run) return sendJson(res, 404, { error: `Execução não encontrada: ${runId}` });

      if (req.method === 'GET' && sub === '') {
        await syncRunAudit(run);
        return sendJson(res, 200, { run: serializeRun(run), steps: run.steps, logs: run.logs });
      }

      if (req.method === 'GET' && sub === 'events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer',
        });
        res.flushHeaders?.();
        run.clients.add(res);
        ensureAuditWatcher(run);

        await syncRunAudit(run).catch(() => {});
        writeSseEvent(res, 'status', serializeRun(run));
        for (const step of run.steps) {
          writeSseEvent(res, 'step', step);
        }
        for (const log of run.logs.slice(-40)) {
          writeSseEvent(res, 'output', log);
        }
        if (run.status !== 'running') {
          writeSseEvent(res, 'done', serializeRun(run));
        }

        const keepAlive = setInterval(() => {
          if (!res.writableEnded && !res.destroyed) res.write(': keepalive\n\n');
        }, 15000);
        keepAlive.unref?.();

        req.on('close', () => {
          clearInterval(keepAlive);
          run.clients.delete(res);
          stopAuditWatcherIfIdle(run);
        });
        return;
      }

      if (req.method === 'POST' && sub === 'stop') {
        const result = await stopRun(run);
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && sub === 'save') {
        await syncRunAudit(run);
        const body = await readJsonBody(req);
        if (run.steps.length === 0) {
          return sendJson(res, 400, { error: 'Nenhum passo gravado na auditoria desta execução.' });
        }
        const rawName = String(body.name ?? '').trim();
        const taskName = rawName ? slugify(rawName) : slugify(run.goal || run.id);
        const task = await recordTask({
          auditDir: run.auditDir,
          tool: run.mode,
          goal: run.goal || taskName,
          name: taskName,
        });
        if (run.criterion) {
          task.done = {
            ...task.done,
            criterion: run.criterion,
            confirmed: true,
            confirmedAt: new Date().toISOString(),
          };
        }
        validateTask(task);
        await mkdir(tasksDir, { recursive: true });
        let id = taskName;
        let suffix = 1;
        while (await stat(resolve(tasksDir, `${id}.json`)).then(() => true, () => false)) {
          id = `${taskName}-${++suffix}`;
        }
        const taskPath = resolve(tasksDir, `${id}.json`);
        await writeFile(taskPath, JSON.stringify(task, null, 2) + '\n', 'utf8');

        // Copy recorded PNG thumbnails into sidecar <id>.assets/ for Preview screen.
        const records = await readAuditRecords(run.auditDir, run.mode);
        const assetsDir = resolve(tasksDir, `${id}.assets`);
        let stepIdx = 0;
        for (const rec of records) {
          const isBrowser = rec?.action && typeof rec.action === 'object';
          if (!isBrowser && rec?.ok === false) continue;
          const pngFile = isBrowser ? rec.screenshot : (rec.after ?? rec.result?.screenshot);
          if (typeof pngFile === 'string' && basename(pngFile) === pngFile && pngFile.toLowerCase().endsWith('.png')) {
            const src = resolve(run.auditDir, pngFile);
            const exists = await stat(src).then(() => true, () => false);
            if (exists) {
              await mkdir(assetsDir, { recursive: true });
              await copyFile(src, resolve(assetsDir, `step-${String(stepIdx).padStart(3, '0')}.png`)).catch(() => {});
            }
          }
          stepIdx++;
        }

        return sendJson(res, 201, { id, filename: `${id}.json`, task });
      }

      const shotMatch = sub.match(/^screenshots\/([^/]+)$/);
      if (req.method === 'GET' && shotMatch) {
        const file = decodeURIComponent(shotMatch[1]);
        // The eco and balanced profiles save JPEG captures.
        const type = SCREENSHOT_TYPES[extname(file).toLowerCase()];
        if (basename(file) !== file || !type) {
          return sendText(res, 400, 'Invalid screenshot filename');
        }
        const imgPath = resolve(run.auditDir, file);
        const bytes = await readFile(imgPath).catch(err => {
          if (err.code === 'ENOENT') return null;
          throw err;
        });
        if (!bytes) return sendText(res, 404, 'Screenshot not found');
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': bytes.length,
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'no-store',
        });
        res.end(bytes);
        return;
      }
    }

    // Saved tasks endpoints
    if (req.method === 'GET' && pathname === '/api/tasks') {
      const tasks = await listSavedTasks();
      return sendJson(res, 200, { tasks });
    }

    const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)(?:\/(.*))?$/);
    if (taskMatch) {
      const taskId = decodeURIComponent(taskMatch[1]);
      const sub = taskMatch[2] ?? '';

      if (req.method === 'GET' && sub === 'preview') {
        const preview = await buildTaskPreview(taskId);
        return sendJson(res, 200, preview);
      }

      const thumbMatch = sub.match(/^thumbnails\/([^/]+)$/);
      if (req.method === 'GET' && thumbMatch) {
        const id = sanitizeId(taskId);
        const file = decodeURIComponent(thumbMatch[1]);
        if (!id || basename(file) !== file || !file.toLowerCase().endsWith('.png')) {
          return sendText(res, 400, 'Invalid thumbnail path');
        }
        const thumbPath = resolve(tasksDir, `${id}.assets`, file);
        const bytes = await readFile(thumbPath).catch(err => {
          if (err.code === 'ENOENT') return null;
          throw err;
        });
        if (!bytes) return sendText(res, 404, 'Thumbnail not found');
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': bytes.length,
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'no-store',
        });
        res.end(bytes);
        return;
      }

      if (req.method === 'POST' && sub === 'replay') {
        const body = await readJsonBody(req);
        if (body.confirmed !== true) {
          return sendJson(res, 400, { error: 'É obrigatório revisar o preview e confirmar antes de reexecutar.' });
        }
        const fallback = body.fallback === 'claude' || body.fallback === 'agy' ? body.fallback : undefined;
        const { id, taskPath, task } = await loadSavedTask(taskId);

        const existingActive = [...runs.values()].find(r => r.status === 'running');
        if (existingActive) {
          return sendJson(res, 409, {
            error: `Já existe uma execução ativa (${existingActive.id}). Pare-a antes de reexecutar.`,
            activeRunId: existingActive.id,
          });
        }

        const runId = `replay-${Date.now()}-${++runSeq}`;
        const outDir = resolve(runsDir, runId);
        const auditDir = resolve(outDir, task.tool);
        await mkdir(auditDir, { recursive: true });

        const run = createRunRecord({
          id: runId,
          kind: 'replay',
          status: 'running',
          goal: task.goal,
          criterion: task.done.criterion,
          harness: fallback ?? 'replay',
          mode: task.tool,
          monitor: 0,
          taskId: id,
          fallback: fallback ?? null,
          outDir,
          auditDir,
        });
        ensureAuditWatcher(run);

        // Execute replay asynchronously so UI streams live steps via SSE.
        (async () => {
          let fixture = null;
          let fixtureUrl = typeof body.fixtureUrl === 'string' && body.fixtureUrl.trim() ? body.fixtureUrl.trim() : undefined;
          try {
            if (task.tool === 'browser' && !fixtureUrl) {
              fixture = createAcceptanceServer();
              fixture.listen(0, '127.0.0.1');
              await once(fixture, 'listening');
              fixtureUrl = `http://127.0.0.1:${fixture.address().port}`;
            }
            const result = await replayTaskFn(task, {
              auditDir,
              artifactDir: auditDir,
              taskPath,
              fallback,
              fixtureUrl,
            });
            run.replayResult = {
              ok: result.ok,
              stepsExecuted: result.stepsExecuted,
              fallbackUsed: Boolean(result.fallbackUsed),
              deviation: result.deviation ?? null,
            };
            if (!run.stopRequested) {
              run.status = result.ok ? 'completed' : 'failed';
              if (!result.ok && result.deviation) {
                run.error = `Desvio no passo ${result.deviation.stepIndex + 1}: ${result.deviation.reason}`;
              }
            }
          } catch (error) {
            if (!run.stopRequested) {
              run.status = 'failed';
              run.error = String(error?.message ?? error);
            }
          } finally {
            if (fixture) await new Promise(r => fixture.close(r));
            await syncRunAudit(run).catch(() => {});
            run.finishedAt = run.finishedAt ?? new Date().toISOString();
            broadcast(run, 'status', serializeRun(run));
            broadcast(run, 'done', serializeRun(run));
            stopAuditWatcherIfIdle(run);
          }
        })();

        return sendJson(res, 202, { run: serializeRun(run) });
      }
    }

    return sendJson(res, 404, { error: 'Rota não encontrada.' });
  }

  const server = createServer((req, res) => {
    handleRequest(req, res).catch(error => {
      const status = error?.statusCode ?? 500;
      if (!res.headersSent) {
        sendJson(res, status, { error: String(error?.message ?? error) });
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  const api = {
    server,
    token,
    host,
    runsDir,
    tasksDir,
    get port() {
      const addr = server.address();
      return typeof addr === 'object' && addr ? addr.port : requestedPort;
    },
    get url() {
      return `http://${host}:${api.port}/?token=${token}`;
    },
    attachRun(meta) {
      const run = createRunRecord(meta);
      ensureAuditWatcher(run);
      return serializeRun(run);
    },
    getRun(id) {
      const run = runs.get(id);
      return run ? serializeRun(run) : null;
    },
    async start() {
      await mkdir(runsDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      server.listen(requestedPort, host);
      await once(server, 'listening');
      return api;
    },
    async close() {
      for (const run of runs.values()) {
        if (run.child?.pid) killProcessTree(run.child.pid);
        if (run.pollTimer) clearInterval(run.pollTimer);
        if (run.fsWatcher) run.fsWatcher.close();
        for (const clientRes of run.clients) {
          try { clientRes.end(); } catch {}
        }
        run.clients.clear();
      }
      if (acpHost) {
        acpHost.cancelAll();
        const host = acpHost;
        acpHost = null;
        await host.close().catch(() => {});
      }
      await new Promise(resolveClose => server.close(resolveClose));
    },
  };

  return api;
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const args = process.argv.slice(2);
  const portIdx = args.indexOf('--port');
  const port = portIdx >= 0 ? Number.parseInt(args[portIdx + 1], 10) : undefined;
  const app = createAppServer({ ...(Number.isInteger(port) ? { port } : {}) });
  app.start()
    .then(() => {
      console.log(`EchoFlow App pronto em:\n  ${app.url}\n`);
      console.log('Ligado exclusivamente em 127.0.0.1 com token aleatório por sessão. Pressione Ctrl+C para encerrar.');
    })
    .catch(err => {
      console.error(`Falha ao iniciar EchoFlow App: ${err?.message ?? err}`);
      process.exit(1);
    });

  const shutdown = () => {
    app.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
