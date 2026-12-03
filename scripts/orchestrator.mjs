/**
 * EchoFlow Orchestrator (thin policy & role wrapper over runFast):
 * - Builds the role team from preflight capabilities using existing AI options.
 * - Enables UIA-first target_act ($0) + anchorCache inside runFast (no duplicated loop).
 * - Escalates surgically on stagnation (preferring in-process VLMs over blind CLI spawns).
 * - Adds an independent Judge only when the executor is local and a cloud VLM is available.
 */

import { DesktopSession } from '../dist/desktop.js';
import { resolveProfile } from '../dist/profiles.js';
import { ImageHistoryBuffer, createMotor, parseDecision, runFast } from './fast-run.mjs';
import { act, createAnchorCache } from './executor/act.mjs';

const DIRECT_MOTORS = ['anthropic', 'openai', 'local'];
const GROUNDING_PROVIDERS = ['local', 'ollama', 'claude', 'agy'];

function pickLocalModels(localInfo = {}, env = process.env) {
  const models = Array.isArray(localInfo?.models) ? localInfo.models : [];
  const vlm = localInfo?.model || env.ECHOFLOW_LOCAL_VLM_MODEL || 'lfm3-vl';
  const text = models.find(m => !/vl|vision|llava|minicpm-v/i.test(m)) || vlm;
  return { vlm, text };
}

function withModelEnv(baseEnv, engine, model) {
  if (!model) return baseEnv;
  return {
    ...baseEnv,
    ...(engine === 'local' ? { ECHOFLOW_LOCAL_VLM_MODEL: model } : {}),
    ...(engine === 'anthropic' ? { ECHOFLOW_ANTHROPIC_MODEL: model } : {}),
    ...(engine === 'openai' ? { ECHOFLOW_CLOUD_MODEL: model } : {}),
  };
}

/**
 * Builds a role-specialized team from preflight capabilities using only engines already present.
 * Degrades gracefully when only 1 engine (e.g. only Ollama or only agy) is available.
 */
export function buildOrchestratorTeam(preflight = {}, { mode = 'desktop', env = process.env } = {}) {
  const h = preflight?.harnesses ?? {};
  const claudeReady = Boolean(h.claude?.available && !h.claude?.needsLogin);
  const codexReady = Boolean(h.codex?.available && !h.codex?.needsLogin);
  const agyReady = Boolean(h.agy?.available);
  const anthropicReady = Boolean(h.anthropic?.available || env?.ANTHROPIC_API_KEY);
  const openaiReady = Boolean(h.openai?.available || env?.OPENAI_API_KEY);
  const localReady = Boolean(h.local?.available);
  const { vlm: localVlmModel, text: localTextModel } = pickLocalModels(h.local, env);

  const mk = (engine, model = null, label = engine) => (engine ? { engine, model, label } : null);
  const anthropicModel = h.anthropic?.model || env?.ECHOFLOW_ANTHROPIC_MODEL || 'claude-haiku-5-5';
  const openaiModel = h.openai?.model || env?.ECHOFLOW_CLOUD_MODEL || 'gpt-4.1-mini';

  const planner = anthropicReady ? mk('anthropic', anthropicModel, 'Haiku')
    : openaiReady ? mk('openai', openaiModel, openaiModel)
    : agyReady ? mk('agy', null, 'Antigravity')
    : localReady ? mk('local', localTextModel, localTextModel)
    : claudeReady ? mk('claude', null, 'Claude')
    : codexReady ? mk('codex', null, 'Codex')
    : null;

  const executor = mode === 'desktop'
    ? (anthropicReady ? mk('anthropic', anthropicModel, 'Haiku')
      : openaiReady ? mk('openai', openaiModel, openaiModel)
      : localReady ? mk('local', localVlmModel, localVlmModel)
      : null)
    : null;

  // Only providers supported by scripts/grounding/providers.mjs (local Ollama lfm3-vl, claude, agy).
  const grounder = localReady ? mk('local', localVlmModel, localVlmModel)
    : claudeReady ? mk('claude', null, 'Claude')
    : agyReady ? mk('agy', null, 'Antigravity')
    : null;

  // Prefer in-process VLM escalators (with screenshot context) before blind CLI spawns.
  let escalator = null;
  if (executor?.engine === 'local') {
    escalator = anthropicReady ? mk('anthropic', anthropicModel, 'Haiku')
      : openaiReady ? mk('openai', openaiModel, openaiModel)
      : claudeReady ? mk('claude', null, 'Claude')
      : codexReady ? mk('codex', null, 'Codex')
      : agyReady ? mk('agy', null, 'Antigravity')
      : mk('local', localVlmModel, localVlmModel);
  } else if (executor?.engine === 'anthropic') {
    escalator = mk('anthropic', 'claude-sonnet-5-5', 'Sonnet');
  } else if (executor?.engine === 'openai') {
    escalator = anthropicReady ? mk('anthropic', anthropicModel, 'Haiku')
      : claudeReady ? mk('claude', null, 'Claude')
      : codexReady ? mk('codex', null, 'Codex')
      : agyReady ? mk('agy', null, 'Antigravity')
      : mk('openai', openaiModel, openaiModel);
  } else {
    escalator = claudeReady ? mk('claude', null, 'Claude')
      : codexReady ? mk('codex', null, 'Codex')
      : agyReady ? mk('agy', null, 'Antigravity')
      : null;
  }

  // Only add an independent Judge when the executor is local and a separate cloud VLM is available.
  const judge = executor?.engine === 'local'
    ? (anthropicReady ? mk('anthropic', anthropicModel, 'Haiku')
      : openaiReady ? mk('openai', openaiModel, openaiModel)
      : null)
    : null;

  const harnessFallback = agyReady ? 'agy'
    : (claudeReady ? 'claude' : (codexReady ? 'codex' : null));

  const ready = Boolean(executor || harnessFallback);
  const parts = [];
  if (executor) parts.push(`Execução: ${executor.label}`);
  if (grounder && grounder.engine !== executor?.engine) parts.push(`Visão: ${grounder.label}`);
  if (escalator && (escalator.engine !== executor?.engine || escalator.model !== executor?.model)) parts.push(`Revisão: ${escalator.label}`);
  if (!executor && harnessFallback) parts.push(`Harness: ${harnessFallback}`);

  return {
    ready,
    mode,
    supportsInProcess: Boolean(executor),
    planner,
    executor,
    grounder,
    escalator,
    judge,
    harnessFallback,
    summaryLabel: parts.join(' · ') || 'Nenhum motor pronto',
  };
}

async function judgeDoneCriterion({ goal, criterion, summary, screenshot, mimeType = 'image/jpeg', recentSteps = [], judge, env, fetchImpl, signal }) {
  const sys = 'You are a strict completion judge. Verify whether the confirmed done criterion is visibly satisfied in the screenshot. Reply with ONE JSON object: {"approved":true|false,"missing":"short explanation if false"}.';
  const prompt = [
    `Goal: ${goal}`,
    `Confirmed criterion: ${criterion}`,
    `Executor summary: ${summary || '(none)'}`,
    `Recent actions:\n${recentSteps.slice(-5).join('\n') || '(none)'}`,
  ].join('\n');
  try {
    const motor = createMotor(judge.engine, { env: withModelEnv(env, judge.engine, judge.model), ...(fetchImpl ? { fetchImpl } : {}) });
    const buf = new ImageHistoryBuffer({ keep: 1, compactAt: 2 });
    buf.addObservation({ text: prompt, ...(screenshot ? { image: screenshot, mimeType } : {}) });
    const out = await motor.infer(buf, sys, signal);
    const parsed = parseDecision(out.text);
    return {
      approved: parsed.approved === true,
      missing: String(parsed.missing ?? '').trim() || 'Critério final ainda não comprovado.',
      usage: out.usage,
    };
  } catch (err) {
    // Fail closed when independent verification was required and the judge call failed.
    return { approved: false, missing: `Falha ao validar critério com juiz (${String(err?.message ?? err).slice(0, 80)}).` };
  }
}

export async function runOrchestrated({
  goal,
  criterion = '',
  adaptedPrompt = '',
  stepsPlan = [],
  memoriesContext = '',
  referenceContext = '',
  virtualMemories = false,
  virtualSearchImpl,
  distillTurnFn,
  team,
  preflight = null,
  profile: profileName = 'balanced',
  maxSteps = 120,
  monitor,
  timeoutMs = 1_800_000,
  env = process.env,
  toolsDir,
  acpHost = null,
  desktop,
  fetchImpl,
  signal: callerSignal,
  platform = process.platform,
  log = () => {},
  onRole = () => {},
} = {}) {
  if (typeof goal !== 'string' || !goal.trim()) throw new Error('Provide a goal');
  const resolvedTeam = team ?? buildOrchestratorTeam(preflight ?? {}, { mode: 'desktop', env });
  if (!resolvedTeam.supportsInProcess || !resolvedTeam.executor) {
    return { status: 'delegate', delegateHarness: resolvedTeam.harnessFallback, team: resolvedTeam };
  }

  const profile = resolveProfile(profileName);
  const execEngine = resolvedTeam.executor.engine;
  const execEnv = withModelEnv(env, execEngine, resolvedTeam.executor.model);

  const effectiveMaxSteps = maxSteps === 0 ? Number.POSITIVE_INFINITY : maxSteps;
  const effectiveTimeoutMs = timeoutMs === 0 ? 0 : (Number.isInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : 1_800_000);
  desktop ??= new DesktopSession(undefined, undefined, {
    steps: Number.isFinite(effectiveMaxSteps) ? 3 * effectiveMaxSteps + 5 : Number.POSITIVE_INFINITY,
    sessionMs: effectiveTimeoutMs > 0 ? effectiveTimeoutMs : Number.POSITIVE_INFINITY,
    requestMs: 55_000,
  });

  const anchorCache = createAnchorCache();
  let lastReply = null;
  const mcpClient = {
    async callTool({ arguments: args }) {
      const reply = await desktop.execute(args);
      lastReply = reply;
      const { image, mimeType, ...rest } = reply ?? {};
      const content = [{ type: 'text', text: JSON.stringify(rest) }];
      if (typeof image === 'string' && image.length > 0) {
        content.push({ type: 'image', data: image, mimeType: mimeType || 'image/jpeg' });
      }
      return { content };
    },
  };

  const grounderSupported = resolvedTeam.grounder && GROUNDING_PROVIDERS.includes(resolvedTeam.grounder.engine);
  const targetActHandler = async decision => {
    lastReply = null;
    if (typeof decision.instruction !== 'string' || !decision.instruction.trim()) {
      return { ok: false, error: 'target_act requires instruction' };
    }
    const op = ['click', 'double_click', 'right_click', 'fill', 'select'].includes(decision.op) ? decision.op : 'click';
    onRole({ role: 'grounder', label: 'Agindo no alvo (UIA/Visão)', engine: resolvedTeam.grounder?.engine ?? 'uia', model: resolvedTeam.grounder?.model ?? null });
    try {
      const actRes = await act({
        client: mcpClient,
        instruction: decision.instruction.trim(),
        op,
        ...(typeof decision.text === 'string' ? { text: decision.text } : {}),
        ...(typeof decision.clearFirst === 'boolean' ? { clearFirst: decision.clearFirst } : {}),
        platform,
        monitor,
        capabilities: { code: false, uia: true, vision: Boolean(grounderSupported) },
        anchorCache,
        provider: resolvedTeam.grounder?.engine === 'local' ? 'ollama' : (resolvedTeam.grounder?.engine || 'ollama'),
        ...(resolvedTeam.grounder?.model ? { providerOptions: { model: resolvedTeam.grounder.model } } : {}),
        probeOllama: async () => resolvedTeam.grounder?.engine === 'local',
      });
      onRole({ role: 'executor', label: `Agindo · ${resolvedTeam.executor.label}`, engine: execEngine, model: resolvedTeam.executor.model });
      const report = lastReply ?? actRes.result?.report ?? { ok: true };
      return {
        ok: report.ok !== false && !report.error && report.status !== 'failed' && report.status !== 'not_found',
        method: actRes.method,
        fromCache: Boolean(actRes.fromCache),
        reply: report,
      };
    } catch (err) {
      onRole({ role: 'executor', label: `Agindo · ${resolvedTeam.executor.label}`, engine: execEngine, model: resolvedTeam.executor.model });
      return { ok: false, error: String(err?.message ?? err), reply: lastReply ?? { ok: false, error: String(err?.message ?? err) } };
    }
  };

  const onStall = ({ activeModel, escalations, stag }) => {
    const esc = resolvedTeam.escalator;
    if (!esc || escalations >= 2) return null;
    const sameMotor = esc.engine === activeModel.name && (!esc.model || esc.model === activeModel.model);
    if (sameMotor || !DIRECT_MOTORS.includes(esc.engine)) return null;
    onRole({ role: 'escalator', label: `Destravando · ${esc.label}`, engine: esc.engine, model: esc.model, reason: stag.reason });
    const escalatedMotor = createMotor(esc.engine, {
      env: withModelEnv(execEnv, esc.engine, esc.model),
      profile,
      ...(fetchImpl ? { fetchImpl } : {}),
    });
    return { escalatedMotor, steps: 2 };
  };

  const onBeforeDone = resolvedTeam.judge
    ? async info => {
        onRole({ role: 'judge', label: `Verificando · ${resolvedTeam.judge.label}`, engine: resolvedTeam.judge.engine, model: resolvedTeam.judge.model });
        const verdict = await judgeDoneCriterion({ ...info, judge: resolvedTeam.judge, env: execEnv, fetchImpl });
        if (!verdict.approved) {
          onRole({ role: 'executor', label: `Continuando · ${resolvedTeam.executor.label}`, engine: execEngine, model: resolvedTeam.executor.model });
        }
        return verdict;
      }
    : null;

  onRole({ role: 'executor', label: `Iniciando · ${resolvedTeam.executor.label}`, engine: execEngine, model: resolvedTeam.executor.model });
  const result = await runFast({
    goal,
    criterion,
    adaptedPrompt,
    stepsPlan,
    memoriesContext,
    referenceContext,
    virtualMemories,
    ...(virtualSearchImpl ? { virtualSearchImpl } : {}),
    ...(distillTurnFn ? { distillTurnFn } : {}),
    toolsDir,
    acpHost,
    enableTargetAct: true,
    targetActHandler,
    onStall,
    onBeforeDone,
    onRole,
    profile: profileName,
    motor: execEngine,
    maxSteps,
    monitor,
    timeoutMs,
    env: execEnv,
    desktop,
    fetchImpl,
    signal: callerSignal,
    platform,
    log,
  });

  return { ...result, motor: 'orchestrator', team: resolvedTeam };
}
