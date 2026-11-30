import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createAcceptanceServer } from './acceptance-server.mjs';
import { resolveHarnessBinary } from './claude-desktop-autonomous.mjs';
import { agyConfigPath, withAgyEntry } from './harness-autonomous.mjs';
import { parseJsonlSafe } from './jsonl.mjs';
import { AgyAcpSessionHost, supportsAgyAcp } from './acp-client.mjs';
import { resolveProfile } from '../dist/profiles.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_TIMEOUT_MS = 300000;
const NAME = 'echoflow';
// agy loads a global "echoflow" MCP server instead of a session one with the same name,
// which would drop this run's audit folder and settings.
export const ACP_SERVER_NAME = 'echoflow-app';

export function resolveBinInvocation(bin, args) {
  if (/\.(mjs|cjs|js)$/i.test(bin)) {
    return { command: process.execPath, args: [bin, ...args], shell: false };
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
    return { command: bin, args, shell: true };
  }
  return { command: bin, args, shell: false };
}

export function killProcessTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      return;
    } catch {
      // Fallback to direct kill below if process already exited or taskkill failed.
    }
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      // Not a process group leader or already exited.
    }
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // Ignore if already dead.
    }
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already exited.
  }
}

export const PROFILE_HINTS = {
  eco: ' Accessibility-first (eco profile): first call elements with includeImage: false and act with click_mark (or target_act when available) on the matching UI Automation element; actions return no screenshot by default, so request action="screenshot" (or includeImage: true) only when UI Automation returns no elements, an ambiguous match, or you must verify the result visually. Batch predictable sequences with action="steps".',
  balanced: ' Balanced profile: screenshots are 1280 px JPEG. Batch predictable sequences with action="steps", use wait_until instead of fixed waits, type with clearFirst: true to replace a field, key repeat for repeated keys, and elements/click_mark when UI Automation exposes the target.',
  max: ' High-precision profile: screenshots are native PNG. For tiny or dense icons call screenshot with crop {x, y, width, height} around the area to see it 1:1 before clicking, then click at crop.x + px * crop.width / imageWidth (and likewise for y); the crop does not change the coordinate space.',
};

// agy saves MCP images and long results to disk instead of showing them inline, so the agent must read those files to see the screen.
const AGY_READABLE = "the only files you may read are the echoflow tool schema and the results agy saves from this session's echoflow calls (.system_generated/steps/<n>/media_<k>.jpg or .png, and output.txt). Read the saved image when a screenshot is not shown inline.";

export function buildFreeformPrompt({ harness, mode, goal, criterion, monitor, allowSteps = false, profile, executor = false, serverName = NAME }) {
  const os = process.platform === 'win32' ? 'Windows' : 'Ubuntu';
  const normalizedGoal = String(goal ?? '').trim();
  const normalizedCriterion = String(criterion ?? '').trim();

  if (mode === 'browser') {
    const tool = harness === 'agy'
      ? `the ${serverName} MCP server's browser tool (call_mcp_tool with ServerName ${serverName} and ToolName browser)`
      : 'the echoflow browser MCP tool (mcp__echoflow__browser)';
    const forbidden = harness === 'agy'
      ? 'Do not use built-in browser_* tools, shell, other MCP servers or subagents; ' + AGY_READABLE
      : 'Do not use shell, file tools, other MCP servers or subagents.';
    const donePart = normalizedCriterion ? ` Confirmed done criterion: ${normalizedCriterion}.` : '';
    return `This is an EchoFlow live task run in the isolated local browser fixture, not a coding task. Use ONLY ${tool}. ${forbidden} User goal: ${normalizedGoal}.${donePart} Choose your own actions and selectors from the page observations and screenshots. Once the done criterion is met (or if you cannot proceed safely), verify the final state, close the browser session, and finish with a concise truthful summary of what you observed.`;
  }

  const toolRef = harness === 'agy'
    ? (executor
        ? `the ${serverName} MCP server desktop and target_act tools (call_mcp_tool ServerName ${serverName}, ToolName desktop or target_act)`
        : `the ${serverName} MCP server desktop tool (call_mcp_tool ServerName ${serverName}, ToolName desktop)`)
    : (executor
        ? 'the echoflow desktop and target_act MCP tools (mcp__echoflow__desktop, mcp__echoflow__target_act)'
        : 'the echoflow desktop MCP tool (mcp__echoflow__desktop)');
  const forbidden = harness === 'agy'
    ? 'Do not use shell, file tools, built-in browser tools, web search, other MCP servers or subagents; ' + AGY_READABLE
    : 'Do not use shell, file tools, built-in browser tools, web search, other MCP servers or subagents.';
  const consent = process.platform === 'win32'
    ? 'On Windows open starts control immediately (no dialog).'
    : 'open requests the Ubuntu portal permission; the human may accept that system dialog, but must not perform the task.';
  const monitorHint = Number.isInteger(monitor) && monitor >= 0
    ? ` Start on monitor ${monitor} (pass monitor: ${monitor} to open or call select_monitor).`
    : ' Use list_monitors and select_monitor if the target window is on another screen.';
  const donePart = normalizedCriterion ? ` Confirmed done criterion: ${normalizedCriterion}.` : '';
  const stepsHint = allowSteps
    ? ' For predictable sequences on one monitor (such as clicking an address bar, typing text, and pressing Enter), you may batch 2 to 5 actions in one call using action="steps" with steps=[...] to minimize roundtrips; never batch exploratory clicks before a target window is visible.'
    : '';
  const profileHint = PROFILE_HINTS[profile] ?? '';
  const executorHint = executor
    ? ' target_act (after open) locates a target from a natural-language instruction via UI Automation first and visual grounding only as fallback; use op fill with text to click a field and type in one call.'
    : '';

  return `This is a real-desktop EchoFlow task run on ${os}, not a coding task. Use ONLY ${toolRef}. ${forbidden} User goal: ${normalizedGoal}.${donePart} Choose coordinates and actions from the screenshots you receive; no predetermined coordinates are supplied. ${consent}${monitorHint}${stepsHint}${profileHint}${executorHint} Click the intended field before typing. Do not interact with unrelated personal desktop content or perform destructive actions outside the stated goal. If the target app or window is not visible or cannot be safely automated, stop and report honestly. Always stop the desktop session when finished and summarize only what you observed.`;
}

export function parseCliArgs(argv) {
  const opts = {
    harness: undefined,
    mode: 'desktop',
    goal: undefined,
    criterion: undefined,
    monitor: undefined,
    outDir: undefined,
    auditDir: undefined,
    fixtureUrl: undefined,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    effort: process.env.ECHOFLOW_AGY_EFFORT ?? 'low',
    model: undefined,
    allowSteps: process.env.ECHOFLOW_ALLOW_STEPS === '1',
    captureFormat: undefined,
    captureQuality: undefined,
    profile: undefined,
    acp: undefined,
    allowExecutor: process.env.ECHOFLOW_EXECUTOR === '1',
  };
  let effortGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[++i];
    };
    if (arg === '--harness') opts.harness = next();
    else if (arg === '--mode') opts.mode = next();
    else if (arg === '--goal') opts.goal = next();
    else if (arg === '--criterion') opts.criterion = next();
    else if (arg === '--monitor') {
      const parsed = Number.parseInt(next(), 10);
      if (!Number.isInteger(parsed) || parsed < 0) throw new Error('--monitor must be a non-negative integer');
      opts.monitor = parsed;
    } else if (arg === '--out-dir') opts.outDir = next();
    else if (arg === '--audit-dir') opts.auditDir = next();
    else if (arg === '--fixture-url') opts.fixtureUrl = next();
    else if (arg === '--timeout-ms') {
      const parsed = Number.parseInt(next(), 10);
      if (!Number.isInteger(parsed) || parsed <= 0) throw new Error('--timeout-ms must be a positive integer');
      opts.timeoutMs = parsed;
    } else if (arg === '--effort') {
      opts.effort = next();
      effortGiven = true;
    } else if (arg === '--profile') {
      const profile = resolveProfile(next());
      if (!profile) throw new Error('--profile must be eco, balanced or max');
      opts.profile = profile.name;
    } else if (arg === '--acp') {
      opts.acp = true;
    } else if (arg === '--no-acp') {
      opts.acp = false;
    } else if (arg === '--allow-executor') {
      opts.allowExecutor = true;
    } else if (arg === '--model') {
      opts.model = next();
    } else if (arg === '--allow-steps') {
      opts.allowSteps = true;
    } else if (arg === '--capture-format') {
      opts.captureFormat = next();
    } else if (arg === '--capture-quality') {
      opts.captureQuality = next();
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (opts.profile && !effortGiven && process.env.ECHOFLOW_AGY_EFFORT === undefined) opts.effort = resolveProfile(opts.profile).agyEffort;
  // Without a profile keep the legacy native PNG q75 defaults; with one, the server applies the profile.
  if (!opts.profile) {
    opts.captureFormat ??= process.env.ECHOFLOW_CAPTURE_FORMAT ?? 'png';
    opts.captureQuality ??= process.env.ECHOFLOW_CAPTURE_QUALITY ?? '75';
  }
  return opts;
}

export function summarizeHarnessTiming({ records = [], eventsOutput = '', marks = {} } = {}) {
  const events = parseJsonlSafe(eventsOutput);
  const resultEvent = events.find(e => e.type === 'result' || e.event === 'result');
  const usage = resultEvent?.usage ?? resultEvent?.result?.usage ?? null;
  const agyMediaReads = events.filter(e =>
    (e.type === 'tool_use' && e.tool_name === 'read_file' && /media_\d+\./i.test(String(e.parameters?.file_path ?? e.parameters?.path ?? '')))
    || (e.type === 'assistant' && Array.isArray(e.message?.content) && e.message.content.some(b =>
      b?.type === 'tool_use' && b.name === 'read_file' && /media_\d+\./i.test(String(b.input?.file_path ?? b.input?.path ?? ''))))
  ).length;

  const openRec = records.find(r => r.action === 'open' && r.ok);
  const nonStop = records.filter(r => !['open', 'stop', 'close'].includes(r.action));
  const batchIds = new Set(records.map(r => r.batchId).filter(Boolean));
  const singleCalls = records.filter(r => !r.batchId).length;
  const mcpCalls = singleCalls + batchIds.size;
  const imageSizes = records.map(r => r.result?.imageBytes).filter(Number.isFinite);
  const totalImageBytes = imageSizes.reduce((a, b) => a + b, 0);

  const callWindows = [];
  for (const r of records) {
    const startMs = Date.parse(r.startedAt ?? '');
    const endMs = Date.parse(r.endedAt ?? r.timestamp ?? '');
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    if (r.batchId && callWindows.length && callWindows.at(-1).batchId === r.batchId) {
      callWindows.at(-1).endMs = Math.max(callWindows.at(-1).endMs, endMs);
    } else {
      callWindows.push({ batchId: r.batchId ?? null, startMs, endMs });
    }
  }
  let harnessInterCallMs = 0;
  for (let i = 1; i < callWindows.length; i++) {
    const gap = callWindows[i].startMs - callWindows[i - 1].endMs;
    if (gap > 0) harnessInterCallMs += gap;
  }
  const firstMcpMs = callWindows[0]?.startMs ?? null;
  const lastMcpEndMs = callWindows.at(-1)?.endMs ?? null;

  return {
    startup: {
      versionCheckMs: marks.versionCheckMs ?? null,
      mcpSetupMs: marks.mcpSetupMs ?? null,
      harnessSpawnToFirstMcpMs: marks.childSpawnMs != null && firstMcpMs != null ? Math.max(0, firstMcpMs - marks.childSpawnMs) : null,
    },
    phases: {
      openMs: openRec?.durationMs ?? null,
      restoredWithoutPrompt: openRec?.result?.restoredWithoutPrompt ?? null,
      mcpActionsDurationMs: nonStop.reduce((a, r) => a + (Number.isFinite(r.durationMs) ? r.durationMs : 0), 0),
      harnessInterCallMs,
      postLastMcpToExitMs: marks.childExitMs != null && lastMcpEndMs != null ? Math.max(0, marks.childExitMs - lastMcpEndMs) : null,
      wallClockMs: marks.runEndMs != null && marks.runStartMs != null ? Math.max(0, marks.runEndMs - marks.runStartMs) : null,
    },
    counts: {
      mcpCalls,
      subSteps: records.length,
      capturedFrames: records.filter(r => r.captured !== false && Boolean(r.after)).length,
      agyMediaReads,
    },
    payload: {
      captures: imageSizes.length,
      totalImageBytes,
      avgImageBytes: imageSizes.length ? Math.round(totalImageBytes / imageSizes.length) : 0,
    },
    usage,
  };
}

export async function runHarnessGoal(options) {
  const runStartMs = Date.now();
  const harness = options.harness;
  const mode = options.mode ?? 'desktop';
  const goal = String(options.goal ?? '').trim();
  const criterion = String(options.criterion ?? '').trim();
  const monitor = Number.isInteger(options.monitor) && options.monitor >= 0 ? options.monitor : undefined;
  const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const profile = options.profile ? resolveProfile(String(options.profile)) : undefined;
  const allowSteps = Boolean(options.allowSteps ?? (process.env.ECHOFLOW_ALLOW_STEPS === '1')) || Boolean(profile);
  // A profile owns capture defaults unless the caller/env pins them explicitly.
  const captureFormat = options.captureFormat ?? process.env.ECHOFLOW_CAPTURE_FORMAT ?? (profile ? undefined : 'png');
  const rawQuality = options.captureQuality ?? process.env.ECHOFLOW_CAPTURE_QUALITY ?? (profile ? undefined : '75');
  const captureQuality = rawQuality === undefined ? undefined : String(rawQuality);
  const effort = options.effort !== undefined ? String(options.effort ?? '').trim() : (process.env.ECHOFLOW_AGY_EFFORT ?? profile?.agyEffort ?? 'low').trim();
  const executor = mode === 'desktop' && (Boolean(options.allowExecutor) || profile?.name === 'eco');

  if (!['claude', 'agy'].includes(harness)) {
    throw new Error('harness must be "claude" or "agy"');
  }
  if (!['desktop', 'browser'].includes(mode)) {
    throw new Error('mode must be "desktop" or "browser"');
  }
  if (!goal) {
    throw new Error('goal must be a non-empty string');
  }

  const outDir = resolve(options.outDir ?? resolve(ROOT, `artifacts/app-run-${harness}-${mode}-${Date.now()}`));
  const auditDir = resolve(options.auditDir ?? resolve(outDir, mode));
  const workDir = resolve(outDir, 'workspace');
  await mkdir(dirname(outDir), { recursive: true });
  await mkdir(outDir, { recursive: true });
  await mkdir(auditDir, { recursive: true });
  await mkdir(workDir, { recursive: true });

  let fixture = null;
  let fixtureUrl = options.fixtureUrl;
  if (mode === 'browser' && !fixtureUrl) {
    fixture = createAcceptanceServer();
    fixture.listen(0, '127.0.0.1');
    await once(fixture, 'listening');
    fixtureUrl = `http://127.0.0.1:${fixture.address().port}`;
  }

  const env = mode === 'browser'
    ? {
        ECHOFLOW_BROWSER: '1',
        ECHOFLOW_FIXTURE_URL: fixtureUrl,
        ECHOFLOW_ARTIFACT_DIR: auditDir,
        ECHOFLOW_AUDIT_DIR: auditDir,
        ECHOFLOW_HARNESS: `${harness}-app`,
      }
    : {
        ECHOFLOW_DESKTOP: '1',
        ECHOFLOW_AUDIT_DIR: auditDir,
        ECHOFLOW_HARNESS: `${harness}-desktop-app`,
        ...(captureFormat !== undefined ? { ECHOFLOW_CAPTURE_FORMAT: captureFormat } : {}),
        ...(captureQuality !== undefined ? { ECHOFLOW_CAPTURE_QUALITY: captureQuality } : {}),
        ...(profile ? { ECHOFLOW_PROFILE: profile.name } : {}),
        ...(executor ? { ECHOFLOW_EXECUTOR: '1' } : {}),
      };

  if (mode === 'desktop') {
    for (const key of ['DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE', 'ECHOFLOW_PYTHON', 'ECHOFLOW_OLLAMA_URL', 'ECHOFLOW_GROUNDING_PROVIDER']) {
      if (process.env[key]) env[key] = process.env[key];
    }
  }

  const server = { command: process.execPath, args: [resolve(ROOT, 'dist/index.js')] };
  const { command: bin } = resolveHarnessBinary(harness);
  const agyBin = harness === 'agy' ? bin : null;
  const useAcp = harness === 'agy' && (Boolean(options.acpHost)
    || ((options.acp ?? process.env.ECHOFLOW_AGY_ACP === '1') && supportsAgyAcp(agyBin)));
  const prompt = buildFreeformPrompt({ harness, mode, goal, criterion, monitor, allowSteps, profile: profile?.name, executor, ...(useAcp ? { serverName: ACP_SERVER_NAME } : {}) });
  await writeFile(resolve(outDir, 'prompt.txt'), prompt, 'utf8');

  let harnessVersion = null;
  const vStart = Date.now();
  try {
    const vInv = resolveBinInvocation(bin, ['--version']);
    harnessVersion = execFileSync(vInv.command, vInv.args, {
      encoding: 'utf8',
      shell: vInv.shell,
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim() || null;
  } catch {
    harnessVersion = null;
  }
  const versionCheckMs = Date.now() - vStart;

  const report = {
    timestamp: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    harness,
    harnessVersion,
    mode,
    profile: profile?.name ?? null,
    executor,
    acp: null,
    monitor: monitor ?? null,
    goal,
    criterion: criterion || null,
    model: null,
    auditDir,
    exitCode: null,
    timedOut: false,
    stoppedBySignal: null,
    error: null,
  };

  let child = null;
  let timer = null;
  let output = '';
  let errors = '';
  const marks = { runStartMs, versionCheckMs, mcpSetupMs: 0, childSpawnMs: null, childExitMs: null, runEndMs: null };

  const ownAcpHost = useAcp && !options.acpHost;
  const acpHost = useAcp ? (options.acpHost ?? new AgyAcpSessionHost({ bin: agyBin })) : null;

  const onSignal = sig => {
    report.stoppedBySignal = sig;
    if (child?.pid) killProcessTree(child.pid);
    acpHost?.cancelAll();
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  const runChild = async cmdArgs => {
    const inv = resolveBinInvocation(bin, cmdArgs);
    const childEnv = { ...process.env, ...env };
    marks.childSpawnMs = Date.now();
    child = spawn(inv.command, inv.args, {
      cwd: workDir,
      env: childEnv,
      shell: inv.shell,
      // Same process group as harness-run, so the app's group kill (SIGKILL to -pid) also reaches the harness.
      detached: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    timer = setTimeout(() => {
      report.timedOut = true;
      if (child?.pid) killProcessTree(child.pid);
    }, timeoutMs);
    child.stderr.on('data', chunk => {
      const str = String(chunk);
      errors = (errors + str).slice(-16000);
      process.stderr.write(str);
    });
    createInterface({ input: child.stdout }).on('line', line => {
      output += line + '\n';
    });
    const [code] = await once(child, 'close');
    marks.childExitMs = Date.now();
    return code;
  };

  try {
    if (harness === 'claude') {
      const mcpConfig = resolve(outDir, 'mcp-config.json');
      await writeFile(mcpConfig, JSON.stringify({ mcpServers: { [NAME]: { ...server, env } } }, null, 2), 'utf8');
      report.model = options.model ?? process.env.ECHOFLOW_CLAUDE_MODEL ?? profile?.claudeModel ?? 'sonnet';
      const allowedTool = mode === 'browser' ? 'mcp__echoflow__browser'
        : executor ? 'mcp__echoflow__desktop,mcp__echoflow__target_act' : 'mcp__echoflow__desktop';
      report.exitCode = await runChild([
        '-p', prompt,
        '--mcp-config', mcpConfig,
        '--strict-mcp-config',
        '--tools', '',
        '--allowedTools', allowedTool,
        '--permission-mode', 'dontAsk',
        '--no-session-persistence',
        '--output-format', 'stream-json',
        '--verbose',
        '--model', report.model,
      ]);
    } else if (acpHost) {
      // Warm ACP: MCP servers are passed per session, so the global agy mcp_config.json is never touched.
      report.model = options.model ?? process.env.ECHOFLOW_AGY_MODEL ?? null;
      const warm = acpHost.running;
      marks.childSpawnMs = Date.now();
      try {
        const r = await acpHost.runTask({
          cwd: workDir,
          mcpServers: [{ name: ACP_SERVER_NAME, ...server, env }],
          model: report.model,
          effort,
          prompt,
          timeoutMs,
        });
        output = r.eventsOutput;
        marks.mcpSetupMs = r.mcpSetupMs;
        report.model = r.modelId ?? report.model;
        report.exitCode = r.stopReason === 'end_turn' ? 0 : 1;
        report.acp = { warm, sessionId: r.sessionId, stopReason: r.stopReason, initializeCount: acpHost.initializeCount };
      } catch (error) {
        if (/timed out/i.test(String(error?.message))) report.timedOut = true;
        report.acp = { warm, error: String(error?.message ?? error) };
        throw error;
      } finally {
        marks.childExitMs = Date.now();
        errors = acpHost.stderr.slice(-16000);
      }
    } else {
      report.model = options.model ?? process.env.ECHOFLOW_AGY_MODEL ?? null;
      const envFlags = Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
      const addInv = resolveBinInvocation(bin, ['mcp', 'add', ...envFlags, NAME, '--', server.command, ...server.args]);
      const modelHasEffortSuffix = typeof report.model === 'string' && /-(low|medium|high|xhigh)$/i.test(report.model);
      report.exitCode = await withAgyEntry(
        agyConfigPath(),
        () => {
          const setupStart = Date.now();
          execFileSync(addInv.command, addInv.args, { stdio: 'ignore', shell: addInv.shell, windowsHide: true });
          marks.mcpSetupMs = Date.now() - setupStart;
        },
        () => runChild([
          '-p', prompt,
          '--output-format', 'stream-json',
          '--dangerously-skip-permissions',
          ...(effort && !modelHasEffortSuffix ? ['--effort', effort] : []),
          ...(report.model ? ['--model', report.model] : []),
        ]),
      );
    }
  } catch (error) {
    report.error = String(error?.message ?? error);
  } finally {
    clearTimeout(timer);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    if (child?.pid && child.exitCode === null) killProcessTree(child.pid);
    if (ownAcpHost) await acpHost.close().catch(() => {});
    if (fixture) await new Promise(r => fixture.close(r));
    await writeFile(resolve(outDir, 'events.jsonl'), output, 'utf8').catch(() => {});
    await writeFile(resolve(outDir, 'stderr.txt'), errors, 'utf8').catch(() => {});
    marks.runEndMs = Date.now();
    const auditFile = mode === 'desktop' ? 'desktop.jsonl' : 'browser.jsonl';
    const auditText = await readFile(resolve(auditDir, auditFile), 'utf8').catch(() => '');
    report.timing = summarizeHarnessTiming({ records: parseJsonlSafe(auditText), eventsOutput: output, marks });
    await writeFile(resolve(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8').catch(() => {});
  }

  return report;
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  runHarnessGoal(parseCliArgs(process.argv.slice(2)))
    .then(report => {
      console.log(JSON.stringify(report));
      if (report.error || report.timedOut || report.stoppedBySignal || (report.exitCode !== 0 && report.exitCode !== null)) {
        process.exitCode = 1;
      }
    })
    .catch(error => {
      console.error(String(error?.message ?? error));
      process.exitCode = 1;
    });
}
