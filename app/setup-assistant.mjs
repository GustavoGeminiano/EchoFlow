import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { runTextJsonTurn } from './ai-helper.mjs';
import { loadAppConfig, saveAppConfig } from './env-setup.mjs';

export const ALLOWED_SETUP_ACTIONS = new Set([
  'install_local_cli',
  'prompt_oauth_login',
  'configure_ollama_vlm',
  'enable_global_space',
  'install_chromium',
  'link_discovered_binary',
  'smoke_test',
]);

export function buildSanitizedInventory(preflight) {
  const h = preflight?.harnesses ?? {};
  const pickCli = info => ({
    available: Boolean(info?.available),
    needsLogin: Boolean(info?.needsLogin),
    authenticated: info?.authenticated ?? null,
    version: info?.version ?? null,
    hasPath: Boolean(info?.path),
  });
  return {
    platform: preflight?.platform ?? process.platform,
    nodeOk: Boolean(preflight?.node?.ok),
    distReady: Boolean(preflight?.build?.distReady),
    desktopReady: Boolean(preflight?.desktop?.ready),
    globalSpaceReady: preflight?.desktop?.globalSpaceReady ?? null,
    chromiumInstalled: Boolean(preflight?.playwright?.chromiumInstalled),
    harnesses: {
      claude: pickCli(h.claude),
      codex: pickCli(h.codex),
      agy: { available: Boolean(h.agy?.available), version: h.agy?.version ?? null, hasPath: Boolean(h.agy?.path) },
      local: {
        available: Boolean(h.local?.available),
        model: h.local?.model ?? null,
        models: Array.isArray(h.local?.models) ? h.local.models.slice(0, 12) : [],
      },
      openai: { available: Boolean(h.openai?.available), model: h.openai?.model ?? null },
      anthropic: { available: Boolean(h.anthropic?.available), model: h.anthropic?.model ?? null },
    },
  };
}

export function discoverExtraBinaries({ homeDir = homedir(), platform = process.platform, existsFn = existsSync } = {}) {
  const discovered = {};
  if (platform !== 'win32') {
    const agyCandidates = [
      join(homeDir, '.antigravity', 'bin', 'agy'),
      join(homeDir, '.gemini', 'antigravity', 'bin', 'agy'),
      join(homeDir, '.gemini', 'bin', 'agy'),
      join(homeDir, '.bun', 'bin', 'agy'),
      '/opt/antigravity/bin/agy',
    ];
    for (const c of agyCandidates) {
      if (existsFn(c)) {
        discovered.agyBin = c;
        break;
      }
    }
    const claudeCandidates = [
      join(homeDir, '.claude', 'local', 'claude'),
      join(homeDir, '.claude', 'bin', 'claude'),
      join(homeDir, '.local', 'bin', 'claude'),
      join(homeDir, '.bun', 'bin', 'claude'),
    ];
    for (const c of claudeCandidates) {
      if (existsFn(c)) {
        discovered.claudeBin = c;
        break;
      }
    }
    const codexCandidates = [
      join(homeDir, '.codex', 'bin', 'codex'),
      join(homeDir, '.local', 'bin', 'codex'),
      join(homeDir, '.bun', 'bin', 'codex'),
    ];
    for (const c of codexCandidates) {
      if (existsFn(c)) {
        discovered.codexBin = c;
        break;
      }
    }
  }
  return discovered;
}

function buildHeuristicSetupPlan(inventory, discovered) {
  const recommendations = [];
  if (discovered.agyBin && !inventory.harnesses.agy.available) {
    recommendations.push({
      action: 'link_discovered_binary',
      target: 'agy',
      title: 'Vincular binário Antigravity (agy) encontrado',
      reason: `Encontrado em ${discovered.agyBin}.`,
      params: { field: 'agyBin', path: discovered.agyBin },
    });
  }
  if (!inventory.harnesses.claude.available) {
    recommendations.push({
      action: discovered.claudeBin ? 'link_discovered_binary' : 'install_local_cli',
      target: 'claude',
      title: discovered.claudeBin ? 'Vincular Claude Code encontrado' : 'Instalar Claude Code localmente',
      reason: discovered.claudeBin ? `Binário encontrado em ${discovered.claudeBin}.` : 'Permite usar sua assinatura Claude Pro/Max.',
      params: discovered.claudeBin ? { field: 'claudeBin', path: discovered.claudeBin } : {},
    });
  } else if (inventory.harnesses.claude.needsLogin) {
    recommendations.push({
      action: 'prompt_oauth_login',
      target: 'claude',
      title: 'Conectar conta Claude (OAuth)',
      reason: 'Claude Code está instalado, mas sem sessão autenticada.',
      params: {},
    });
  }
  if (!inventory.harnesses.codex.available) {
    recommendations.push({
      action: discovered.codexBin ? 'link_discovered_binary' : 'install_local_cli',
      target: 'codex',
      title: discovered.codexBin ? 'Vincular Codex CLI encontrado' : 'Instalar Codex CLI localmente',
      reason: discovered.codexBin ? `Binário encontrado em ${discovered.codexBin}.` : 'Permite usar sua assinatura ChatGPT Plus/Pro.',
      params: discovered.codexBin ? { field: 'codexBin', path: discovered.codexBin } : {},
    });
  } else if (inventory.harnesses.codex.needsLogin) {
    recommendations.push({
      action: 'prompt_oauth_login',
      target: 'codex',
      title: 'Conectar conta ChatGPT / Codex',
      reason: 'Codex CLI está instalado, mas precisa de login.',
      params: {},
    });
  }
  if (inventory.platform === 'linux' && inventory.globalSpaceReady === false) {
    recommendations.push({
      action: 'enable_global_space',
      target: 'linux',
      title: 'Ativar parada global com Espaço (Wayland)',
      reason: 'Libera leitura de /dev/input/event* para parar de qualquer janela.',
      params: {},
    });
  }
  if (inventory.harnesses.local.available && inventory.harnesses.local.models.length > 0) {
    const vlm = inventory.harnesses.local.models.find(m => /vl|vision|lfm|llava|qwen.*vl/i.test(m));
    if (vlm && vlm !== inventory.harnesses.local.model) {
      recommendations.push({
        action: 'configure_ollama_vlm',
        target: 'local',
        title: `Selecionar modelo com visão no Ollama (${vlm})`,
        reason: 'O modelo padrão atual pode não suportar imagens.',
        params: { model: vlm },
      });
    }
  }
  return {
    source: 'heuristic',
    summary: recommendations.length > 0
      ? `Identificamos ${recommendations.length} ajuste(s) seguro(s) para deixar outros motores prontos.`
      : 'Todos os motores detectáveis já estão configurados.',
    recommendations,
  };
}

export async function diagnoseSetupWithAi({
  sourceEngine,
  preflight,
  env = process.env,
  toolsDir,
  acpHost = null,
  runTextTurnFn = runTextJsonTurn,
  homeDir = homedir(),
  platform = process.platform,
}) {
  const inventory = buildSanitizedInventory(preflight);
  const discovered = discoverExtraBinaries({ homeDir, platform });
  const heuristic = buildHeuristicSetupPlan(inventory, discovered);
  const engine = sourceEngine || preflight?.recommendedHarness;
  if (!engine) {
    return { ...heuristic, engine: null, inventory, discovered };
  }

  const system = [
    'Você é o assistente de configuração do EchoFlow.',
    'Recebe apenas fatos sanitizados (sem segredos/tokens) e deve recomendar apenas ações do catálogo fechado.',
    'Catálogo permitido de action:',
    '- "link_discovered_binary" (target: "claude"|"codex"|"agy", params: {"field":"claudeBin"|"codexBin"|"agyBin","path":"..."})',
    '- "install_local_cli" (target: "claude"|"codex")',
    '- "prompt_oauth_login" (target: "claude"|"codex")',
    '- "configure_ollama_vlm" (target: "local", params: {"model":"..."})',
    '- "enable_global_space" (target: "linux")',
    '- "install_chromium" (target: "chromium")',
    '- "smoke_test" (target: "claude"|"codex"|"agy"|"local"|"openai"|"anthropic")',
    'Nunca sugira comandos shell arbitrários.',
  ].join('\n');

  const prompt = [
    `Inventário sanitizado:\n${JSON.stringify(inventory, null, 2)}`,
    `Binários extras encontrados localmente:\n${JSON.stringify(discovered, null, 2)}`,
    'Retorne JSON estrito: {"summary":"resumo em português","recommendations":[{"action":"...","target":"...","title":"...","reason":"...","params":{}}]}',
  ].join('\n');

  try {
    const res = await runTextTurnFn({
      engine,
      system,
      prompt,
      env,
      toolsDir,
      acpHost,
      timeoutMs: 14_000,
    });
    const rawRecs = Array.isArray(res.data?.recommendations) ? res.data.recommendations : [];
    const recommendations = rawRecs
      .filter(r => r && ALLOWED_SETUP_ACTIONS.has(String(r.action)))
      .slice(0, 8)
      .map(r => ({
        action: String(r.action),
        target: String(r.target ?? ''),
        title: String(r.title ?? r.action).slice(0, 120),
        reason: String(r.reason ?? '').slice(0, 240),
        params: r.params && typeof r.params === 'object' ? r.params : {},
      }));
    return {
      source: 'ai',
      engine,
      model: res.model ?? null,
      summary: typeof res.data?.summary === 'string' && res.data.summary.trim()
        ? res.data.summary.trim()
        : heuristic.summary,
      recommendations: recommendations.length > 0 ? recommendations : heuristic.recommendations,
      inventory,
      discovered,
    };
  } catch (error) {
    return {
      ...heuristic,
      engine,
      aiError: String(error?.message ?? error),
      inventory,
      discovered,
    };
  }
}

export async function applySetupAction({
  action,
  target,
  params = {},
  repoRoot,
  env = process.env,
  configPath,
  installToolFn,
  loginToolFn,
  enableGlobalSpaceFn,
  saveConfigFn = saveAppConfig,
  runTextTurnFn = runTextJsonTurn,
  toolsDir,
  acpHost = null,
}) {
  if (!ALLOWED_SETUP_ACTIONS.has(action)) {
    throw Object.assign(new Error(`Ação de configuração não permitida: ${action}`), { statusCode: 400 });
  }
  if (action === 'install_local_cli') {
    if (target !== 'claude' && target !== 'codex') {
      throw Object.assign(new Error('install_local_cli aceita apenas claude ou codex.'), { statusCode: 400 });
    }
    return installToolFn({ target, repoRoot, env });
  }
  if (action === 'install_chromium') {
    return installToolFn({ target: 'chromium', repoRoot, env });
  }
  if (action === 'prompt_oauth_login') {
    if (target !== 'claude' && target !== 'codex') {
      throw Object.assign(new Error('prompt_oauth_login aceita apenas claude ou codex.'), { statusCode: 400 });
    }
    return loginToolFn({ target, repoRoot, env });
  }
  if (action === 'enable_global_space') {
    return enableGlobalSpaceFn();
  }
  if (action === 'link_discovered_binary') {
    const field = params?.field;
    const binPath = String(params?.path ?? '').trim();
    if (!['claudeBin', 'codexBin', 'agyBin'].includes(field) || !binPath || !existsSync(binPath)) {
      throw Object.assign(new Error('Caminho do binário descoberto é inválido ou não existe.'), { statusCode: 400 });
    }
    const saved = await saveConfigFn(configPath, { [field]: binPath });
    return { ok: true, config: saved, message: `${field} configurado para ${binPath}` };
  }
  if (action === 'configure_ollama_vlm') {
    const model = String(params?.model ?? '').trim();
    if (!model) throw Object.assign(new Error('Modelo Ollama inválido.'), { statusCode: 400 });
    const saved = await saveConfigFn(configPath, { localVlmModel: model });
    return { ok: true, config: saved, message: `Modelo VLM local definido para ${model}` };
  }
  if (action === 'smoke_test') {
    const engine = String(target ?? '').trim();
    if (!['claude', 'codex', 'agy', 'local', 'openai', 'anthropic'].includes(engine)) {
      throw Object.assign(new Error('Motor inválido para smoke_test.'), { statusCode: 400 });
    }
    const res = await runTextTurnFn({
      engine,
      system: 'Responda apenas JSON: {"ok":true}',
      prompt: 'Retorne {"ok":true}',
      env,
      toolsDir,
      acpHost,
      timeoutMs: 12_000,
    });
    return { ok: Boolean(res?.ok), engine, model: res?.model ?? null, message: `Smoke test de ${engine} passou.` };
  }
  return { ok: false };
}
