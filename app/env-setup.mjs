import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { accessSync, constants as fsConstants, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_CONFIG_FILENAME = 'app-config.json';
export const APP_SECRETS_FILENAME = 'app-secrets.json';
export const DEFAULT_TOOLS_SUBDIR = 'artifacts/tools';
export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
export const DEFAULT_CLOUD_BASE_URL = 'https://api.openai.com/v1';
export const LINUX_WAYLAND_INSTALL_CMD = 'sudo apt install -y python3-gi gir1.2-gstreamer-1.0 gstreamer1.0-pipewire gstreamer1.0-plugins-base gstreamer1.0-plugins-good gir1.2-atspi-2.0 python3-pil gir1.2-gtk-3.0';

const DEFAULT_REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const CONFIG_FIELDS = ['claudeBin', 'codexBin', 'codexModel', 'agyBin', 'ollamaUrl', 'localVlmModel', 'cloudBaseUrl', 'cloudModel', 'anthropicModel'];
const CONFIG_ENV_MAP = {
  claudeBin: 'ECHOFLOW_CLAUDE_BIN',
  codexBin: 'ECHOFLOW_CODEX_BIN',
  codexModel: 'ECHOFLOW_CODEX_MODEL',
  agyBin: 'ECHOFLOW_AGY_BIN',
  ollamaUrl: 'ECHOFLOW_OLLAMA_URL',
  localVlmModel: 'ECHOFLOW_LOCAL_VLM_MODEL',
  cloudBaseUrl: 'ECHOFLOW_CLOUD_BASE_URL',
  cloudModel: 'ECHOFLOW_CLOUD_MODEL',
  anthropicModel: 'ECHOFLOW_ANTHROPIC_MODEL',
};
const SECRET_FIELDS = ['anthropicApiKey', 'openaiApiKey'];
const SECRET_ENV_MAP = {
  anthropicApiKey: 'ANTHROPIC_API_KEY',
  openaiApiKey: 'OPENAI_API_KEY',
};

function parseSemverTuple(name) {
  const m = String(name ?? '').match(/^v?(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
}

function listDescVersionBins(rootDir, suffixSegments) {
  if (!existsSync(rootDir)) return [];
  try {
    return readdirSync(rootDir)
      .sort((a, b) => {
        const av = parseSemverTuple(a);
        const bv = parseSemverTuple(b);
        for (let i = 0; i < 3; i++) {
          if (bv[i] !== av[i]) return bv[i] - av[i];
        }
        return b.localeCompare(a);
      })
      .map(ver => join(rootDir, ver, ...suffixSegments));
  } catch {
    return [];
  }
}

function isDirWritable(dir) {
  try {
    accessSync(dir, fsConstants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function defaultDataDir(repoRoot = DEFAULT_REPO_ROOT, { env = process.env, platform = process.platform, homeDir = homedir() } = {}) {
  if (env.ECHOFLOW_DATA_DIR && env.ECHOFLOW_DATA_DIR.trim()) {
    return resolve(env.ECHOFLOW_DATA_DIR.trim());
  }
  const localArtifacts = resolve(repoRoot, 'artifacts');
  const probeTarget = existsSync(localArtifacts) ? localArtifacts : repoRoot;
  if (isDirWritable(probeTarget)) {
    return localArtifacts;
  }
  if (platform === 'win32') {
    return join(env.LOCALAPPDATA ?? join(homeDir, 'AppData', 'Local'), 'EchoFlow');
  }
  return join(env.XDG_DATA_HOME ?? join(homeDir, '.local', 'share'), 'echoflow');
}

export function defaultConfigPath(repoRoot = DEFAULT_REPO_ROOT, opts) {
  return resolve(defaultDataDir(repoRoot, opts), APP_CONFIG_FILENAME);
}

export function defaultSecretsPath(repoRoot = DEFAULT_REPO_ROOT, opts) {
  return resolve(defaultDataDir(repoRoot, opts), APP_SECRETS_FILENAME);
}

export function defaultToolsDir(repoRoot = DEFAULT_REPO_ROOT, opts) {
  return resolve(defaultDataDir(repoRoot, opts), 'tools');
}

/** Returns standard PATH candidate directories on Windows and Linux (and macOS fallback). */
export function getStandardPathDirs({
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  repoRoot = DEFAULT_REPO_ROOT,
  execPath = process.execPath,
} = {}) {
  const dirs = [];
  if (execPath) dirs.push(dirname(execPath));
  if (repoRoot) dirs.push(resolve(defaultToolsDir(repoRoot, { env, homeDir, platform }), 'node_modules', '.bin'));

  if (platform === 'win32') {
    const appData = env.APPDATA ?? join(homeDir, 'AppData', 'Roaming');
    const localAppData = env.LOCALAPPDATA ?? join(homeDir, 'AppData', 'Local');
    dirs.push(
      join(appData, 'npm'),
      join(localAppData, 'Programs', 'nodejs'),
      join(homeDir, '.local', 'bin'),
      join(homeDir, '.gemini', 'bin'),
      join(homeDir, '.gemini', 'antigravity', 'bin'),
      join(appData, 'Antigravity', 'bin'),
      join(localAppData, 'Programs', 'antigravity'),
      join(homeDir, '.claude', 'local'),
      join(homeDir, '.claude', 'bin'),
      join(localAppData, 'Programs', 'claude-code'),
      join(homeDir, 'scoop', 'shims'),
      join(localAppData, 'Microsoft', 'WinGet', 'Links'),
      join(homeDir, '.volta', 'bin'),
      join(homeDir, '.cargo', 'bin'),
      'C:\\Program Files\\nodejs',
      'C:\\Program Files\\Git\\cmd',
    );
  } else {
    dirs.push(
      join(homeDir, '.local', 'bin'),
      join(homeDir, '.gemini', 'bin'),
      join(homeDir, '.gemini', 'antigravity', 'bin'),
      join(homeDir, '.claude', 'local'),
      join(homeDir, '.claude', 'bin'),
      join(homeDir, '.npm-global', 'bin'),
      join(homeDir, '.volta', 'bin'),
      join(homeDir, '.cargo', 'bin'),
      join(homeDir, '.asdf', 'shims'),
      join(homeDir, '.local', 'share', 'mise', 'shims'),
      ...listDescVersionBins(join(homeDir, '.nvm', 'versions', 'node'), ['bin']),
      ...listDescVersionBins(join(homeDir, '.local', 'share', 'fnm', 'node-versions'), ['installation', 'bin']),
      '/usr/local/bin',
      '/snap/bin',
    );
  }

  const seen = new Set();
  const out = [];
  for (const d of dirs) {
    if (!d) continue;
    const key = platform === 'win32' ? d.toLowerCase() : d;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

/** Appends existing standard tool directories to env PATH/Path without duplicating entries. */
export function augmentProcessPath({
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  repoRoot = DEFAULT_REPO_ROOT,
  extraDirs = [],
  existsSyncFn = existsSync,
  execPath = process.execPath,
} = {}) {
  const sep = platform === 'win32' ? ';' : ':';
  const pathKey = platform === 'win32'
    ? (Object.keys(env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH')
    : 'PATH';

  const currentRaw = String(env[pathKey] ?? '');
  const currentDirs = currentRaw.split(sep).map(s => s.trim()).filter(Boolean);
  const seen = new Set(currentDirs.map(d => (platform === 'win32' ? d.toLowerCase() : d)));

  const candidates = [
    ...extraDirs.filter(Boolean),
    ...getStandardPathDirs({ env, homeDir, platform, repoRoot, execPath }),
  ];

  const added = [];
  for (const dir of candidates) {
    const key = platform === 'win32' ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    if (!existsSyncFn(dir)) continue;
    seen.add(key);
    currentDirs.push(dir);
    added.push(dir);
  }

  const pathValue = currentDirs.join(sep);
  env[pathKey] = pathValue;
  return { pathKey, added, pathValue };
}

function sanitizeAppConfig(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const field of CONFIG_FIELDS) {
    if (typeof raw[field] === 'string' && raw[field].trim()) {
      out[field] = raw[field].trim();
    }
  }
  if (Array.isArray(raw.extraPathDirs)) {
    const dirs = raw.extraPathDirs.filter(d => typeof d === 'string' && d.trim()).map(d => d.trim());
    if (dirs.length > 0) out.extraPathDirs = dirs;
  }
  return out;
}

export function loadAppConfig(configPath = defaultConfigPath()) {
  try {
    const raw = readFileSync(configPath, 'utf8');
    return sanitizeAppConfig(JSON.parse(raw));
  } catch {
    return {};
  }
}

export async function saveAppConfig(configPath = defaultConfigPath(), patch = {}) {
  const existing = loadAppConfig(configPath);
  const merged = { ...existing };

  for (const field of CONFIG_FIELDS) {
    if (!(field in patch)) continue;
    const val = typeof patch[field] === 'string' ? patch[field].trim() : '';
    if (val) merged[field] = val;
    else delete merged[field];
  }
  if ('extraPathDirs' in patch) {
    if (Array.isArray(patch.extraPathDirs)) {
      const cleaned = patch.extraPathDirs.filter(d => typeof d === 'string' && d.trim()).map(d => d.trim());
      if (cleaned.length > 0) merged.extraPathDirs = cleaned;
      else delete merged.extraPathDirs;
    } else {
      delete merged.extraPathDirs;
    }
  }

  await mkdir(dirname(configPath), { recursive: true });
  await writeFile(configPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  return merged;
}

function sanitizeAppSecrets(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const field of SECRET_FIELDS) {
    if (typeof raw[field] === 'string' && raw[field].trim()) {
      out[field] = raw[field].trim();
    }
  }
  return out;
}

export function loadAppSecrets(secretsPath = defaultSecretsPath()) {
  try {
    const raw = readFileSync(secretsPath, 'utf8');
    return sanitizeAppSecrets(JSON.parse(raw));
  } catch {
    return {};
  }
}

export async function saveAppSecrets(secretsPath = defaultSecretsPath(), patch = {}) {
  const existing = loadAppSecrets(secretsPath);
  const merged = { ...existing };
  for (const field of SECRET_FIELDS) {
    if (!(field in patch)) continue;
    const val = typeof patch[field] === 'string' ? patch[field].trim() : '';
    if (val) merged[field] = val;
    else delete merged[field];
  }
  await mkdir(dirname(secretsPath), { recursive: true });
  await writeFile(secretsPath, JSON.stringify(merged, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    await chmod(secretsPath, 0o600).catch(() => {});
  }
  return merged;
}

function maskSecretValue(value) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  if (v.length <= 8) return '••••';
  return `${v.slice(0, 5)}…${v.slice(-4)}`;
}

export function summarizeSecrets(secrets = {}, env = process.env) {
  const anthropicEffective = String(env.ANTHROPIC_API_KEY ?? secrets.anthropicApiKey ?? '').trim();
  const openaiEffective = String(env.OPENAI_API_KEY ?? secrets.openaiApiKey ?? '').trim();
  return {
    anthropicApiKeyConfigured: Boolean(anthropicEffective),
    anthropicApiKeyHint: maskSecretValue(anthropicEffective),
    anthropicApiKeySource: env.ANTHROPIC_API_KEY ? 'env' : (secrets.anthropicApiKey ? 'saved' : null),
    openaiApiKeyConfigured: Boolean(openaiEffective),
    openaiApiKeyHint: maskSecretValue(openaiEffective),
    openaiApiKeySource: env.OPENAI_API_KEY ? 'env' : (secrets.openaiApiKey ? 'saved' : null),
  };
}

export function applyAppConfigToEnv(config = {}, env = process.env, { clearUnset = false } = {}) {
  for (const [field, envKey] of Object.entries(CONFIG_ENV_MAP)) {
    const val = typeof config[field] === 'string' ? config[field].trim() : '';
    if (val) env[envKey] = val;
    else if (clearUnset) delete env[envKey];
  }
  return env;
}

export function applyAppSecretsToEnv(secrets = {}, env = process.env, { clearUnset = false, overwrite = false } = {}) {
  for (const [field, envKey] of Object.entries(SECRET_ENV_MAP)) {
    const val = typeof secrets[field] === 'string' ? secrets[field].trim() : '';
    if (val) {
      if (overwrite || !env[envKey]) env[envKey] = val;
    } else if (clearUnset) {
      delete env[envKey];
    }
  }
  return env;
}

function collectNewestTsMtimeMs(dir) {
  let newest = 0;
  if (!existsSync(dir)) return newest;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = collectNewestTsMtimeMs(full);
      if (sub > newest) newest = sub;
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      const mtime = statSync(full).mtimeMs;
      if (mtime > newest) newest = mtime;
    }
  }
  return newest;
}

/** Returns true if dist/index.js or dist/profiles.js is missing or older than any src/*.ts file. */
export function isBuildStale(repoRoot = DEFAULT_REPO_ROOT) {
  const distIndex = resolve(repoRoot, 'dist', 'index.js');
  const distProfiles = resolve(repoRoot, 'dist', 'profiles.js');
  if (!existsSync(distIndex) || !existsSync(distProfiles)) return true;
  try {
    const distMtime = statSync(distIndex).mtimeMs;
    const newestSrc = collectNewestTsMtimeMs(resolve(repoRoot, 'src'));
    return newestSrc > distMtime;
  } catch {
    return true;
  }
}

/** Ensures Node >= 20, node_modules installed, and dist/ compiled before launching server. */
export function ensureBootstrap({ repoRoot = DEFAULT_REPO_ROOT, onStatus = () => {}, env = process.env } = {}) {
  const match = String(process.version ?? '').match(/^v(\d+)\./);
  const major = match ? Number.parseInt(match[1], 10) : 0;
  if (!Number.isInteger(major) || major < 20) {
    throw new Error(`Node.js >= 20 é obrigatório (encontrado: ${process.version}).`);
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const useShell = process.platform === 'win32';
  let installedDeps = false;
  let builtDist = false;

  const sdkMarker = resolve(repoRoot, 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json');
  if (!existsSync(sdkMarker)) {
    onStatus('Primeira execução: instalando dependências (npm ci)…');
    let res = spawnSync(npmCmd, ['ci'], { cwd: repoRoot, env, stdio: 'inherit', shell: useShell });
    if (res.status !== 0) {
      onStatus('Tentando fallback com npm install…');
      res = spawnSync(npmCmd, ['install'], { cwd: repoRoot, env, stdio: 'inherit', shell: useShell });
    }
    if (res.status !== 0) {
      throw new Error(`Falha ao instalar dependências (código ${res.status ?? 'desconhecido'}).`);
    }
    installedDeps = true;
  }

  if (isBuildStale(repoRoot)) {
    onStatus('Compilando servidor MCP (npm run build)…');
    const res = spawnSync(npmCmd, ['run', 'build'], { cwd: repoRoot, env, stdio: 'inherit', shell: useShell });
    if (res.status !== 0) {
      throw new Error(`Falha ao compilar o EchoFlow (npm run build, código ${res.status ?? 'desconhecido'}).`);
    }
    builtDist = true;
  }

  return { nodeVersion: process.version, installedDeps, builtDist };
}

async function resolvePlaywrightChromiumPath({ existsSyncFn = existsSync } = {}) {
  try {
    const pw = await import('playwright');
    const execPath = pw?.chromium?.executablePath?.();
    if (typeof execPath === 'string' && execPath && existsSyncFn(execPath)) {
      return execPath;
    }
  } catch {
    // Playwright not installed or browser binary missing.
  }
  return null;
}

/** Finds an installed Chromium-family browser (Edge, Chrome, Brave, or Playwright Chromium) for standalone `--app=` mode. */
export async function findAppBrowser({
  platform = process.platform,
  env = process.env,
  existsSyncFn = existsSync,
  whichFn,
  playwrightExecutablePath,
} = {}) {
  if (platform === 'win32') {
    const pf = env.ProgramFiles || env.PROGRAMFILES || 'C:\\Program Files';
    const pf86 = env['ProgramFiles(x86)'] || env.PROGRAMFILESX86 || 'C:\\Program Files (x86)';
    const local = env.LOCALAPPDATA || '';
    const candidates = [
      { name: 'Microsoft Edge', command: join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'Microsoft Edge', command: join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      ...(local ? [{ name: 'Microsoft Edge', command: join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe') }] : []),
      { name: 'Google Chrome', command: join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'Google Chrome', command: join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      ...(local ? [{ name: 'Google Chrome', command: join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') }] : []),
      { name: 'Brave', command: join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') },
      ...(local ? [{ name: 'Brave', command: join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') }] : []),
    ];
    for (const c of candidates) {
      if (existsSyncFn(c.command)) return { ...c, kind: 'chromium' };
    }
  } else {
    const names = [
      { bin: 'google-chrome', name: 'Google Chrome' },
      { bin: 'google-chrome-stable', name: 'Google Chrome' },
      { bin: 'chromium', name: 'Chromium' },
      { bin: 'chromium-browser', name: 'Chromium' },
      { bin: 'microsoft-edge', name: 'Microsoft Edge' },
      { bin: 'microsoft-edge-stable', name: 'Microsoft Edge' },
      { bin: 'brave-browser', name: 'Brave' },
    ];
    const pathDirs = String(env.PATH ?? '').split(delimiter).map(s => s.trim()).filter(Boolean);
    for (const { bin, name } of names) {
      if (typeof whichFn === 'function') {
        const hit = whichFn(bin);
        if (hit && existsSyncFn(hit)) return { name, command: hit, kind: 'chromium' };
      } else {
        for (const dir of pathDirs) {
          const full = join(dir, bin);
          if (existsSyncFn(full)) return { name, command: full, kind: 'chromium' };
        }
      }
    }
    const fixed = [
      { name: 'Chromium', command: '/snap/bin/chromium' },
      { name: 'Google Chrome', command: '/usr/bin/google-chrome' },
      { name: 'Chromium', command: '/usr/bin/chromium' },
      { name: 'Chromium', command: '/usr/bin/chromium-browser' },
    ];
    for (const c of fixed) {
      if (existsSyncFn(c.command)) return { ...c, kind: 'chromium' };
    }
  }

  const pwPath = playwrightExecutablePath !== undefined
    ? (playwrightExecutablePath && existsSyncFn(playwrightExecutablePath) ? playwrightExecutablePath : null)
    : await resolvePlaywrightChromiumPath({ existsSyncFn });
  if (pwPath) {
    return { name: 'Chromium (Playwright)', command: pwPath, kind: 'chromium' };
  }
  return null;
}

function execProbeAsync(command, args, { env, timeoutMs = 2500, shell = false } = {}) {
  return new Promise(resolvePromise => {
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(result);
    };
    let child;
    try {
      child = spawn(command, args, {
        env,
        shell,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch {
      finish({ ok: false, stdout: '', stderr: '' });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', d => { if (stdout.length < 16000) stdout += String(d); });
    child.stderr?.on('data', d => { if (stderr.length < 16000) stderr += String(d); });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      finish({ ok: false, stdout, stderr, timedOut: true });
    }, timeoutMs);
    timer.unref?.();
    child.on('error', () => finish({ ok: false, stdout, stderr }));
    child.on('close', code => finish({ ok: code === 0, code, stdout, stderr }));
  });
}

async function probeBinaryVersion(binPath, resolveBinInvocationFn, env) {
  try {
    const inv = resolveBinInvocationFn(binPath, ['--version']);
    const res = await execProbeAsync(inv.command, inv.args, { env, shell: inv.shell, timeoutMs: 2500 });
    return res.ok ? (res.stdout.trim() || null) : null;
  } catch {
    return null;
  }
}

async function probeClaudeAuth(binPath, resolveBinInvocationFn, env) {
  try {
    const inv = resolveBinInvocationFn
      ? resolveBinInvocationFn(binPath, ['auth', 'status', '--json'])
      : { command: binPath, args: ['auth', 'status', '--json'], shell: false };
    const res = await execProbeAsync(inv.command, inv.args, { env, shell: inv.shell, timeoutMs: 2500 });
    const raw = String(res.stdout ?? '').trim();
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(raw.slice(start, end + 1));
      if (parsed && typeof parsed.loggedIn === 'boolean') {
        return {
          checked: true,
          loggedIn: parsed.loggedIn,
          authMethod: parsed.authMethod ?? null,
          apiProvider: parsed.apiProvider ?? null,
        };
      }
    }
  } catch {
    // Custom wrapper or older CLI without `auth status --json`.
  }
  return { checked: false, loggedIn: null, authMethod: null, apiProvider: null };
}

async function probeCodexAuth(binPath, resolveBinInvocationFn, env) {
  try {
    const inv = resolveBinInvocationFn
      ? resolveBinInvocationFn(binPath, ['login', 'status'])
      : { command: binPath, args: ['login', 'status'], shell: false };
    const res = await execProbeAsync(inv.command, inv.args, { env, shell: inv.shell, timeoutMs: 2500 });
    const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
    if (/not logged in|logged out|unauthenticated/i.test(combined)) {
      return { checked: true, loggedIn: false, authMethod: 'none' };
    }
    if (/logged in/i.test(combined)) {
      return { checked: true, loggedIn: true, authMethod: /chatgpt/i.test(combined) ? 'chatgpt' : 'api-key' };
    }
  } catch {
    // Custom wrapper or older CLI without `login status`.
  }
  return { checked: false, loggedIn: null, authMethod: null };
}

async function probeHarnessCli({ name, resolver, resolveBinInvocationFn, env, homeDir, platform, toolsDir, missingHint }) {
  try {
    const resolved = resolver({ env, homeDir, platform, toolsDir });
    const cmd = resolved.command;
    const looksLikePath = cmd.includes('/') || cmd.includes('\\');
    if (looksLikePath && !existsSync(cmd)) {
      return { available: false, path: null, version: null, authenticated: null, authMethod: null, needsLogin: false, error: `Caminho configurado não encontrado: ${cmd}`, hint: missingHint };
    }
    const [version, auth] = await Promise.all([
      resolveBinInvocationFn ? probeBinaryVersion(cmd, resolveBinInvocationFn, env) : Promise.resolve(null),
      name === 'claude'
        ? probeClaudeAuth(cmd, resolveBinInvocationFn, env)
        : (name === 'codex'
            ? probeCodexAuth(cmd, resolveBinInvocationFn, env)
            : Promise.resolve({ checked: false, loggedIn: null, authMethod: null })),
    ]);
    const needsLogin = name === 'claude'
      ? Boolean(auth.loggedIn === false && !env.ANTHROPIC_API_KEY)
      : (name === 'codex' ? Boolean(auth.loggedIn === false && !env.OPENAI_API_KEY) : false);
    const loginLabel = name === 'claude' ? '"Entrar com Claude (navegador)"' : '"Entrar com ChatGPT (Codex)"';
    return {
      available: true,
      path: cmd,
      version,
      authenticated: auth.loggedIn,
      authMethod: auth.authMethod,
      needsLogin,
      error: null,
      hint: needsLogin ? `${name === 'claude' ? 'Claude Code' : 'Codex CLI'} instalado, mas sem sessão autenticada. Clique em ${loginLabel}.` : null,
    };
  } catch (error) {
    return { available: false, path: null, version: null, authenticated: null, authMethod: null, needsLogin: false, error: String(error?.message ?? error), hint: missingHint };
  }
}

async function probeOllama({ ollamaUrl, preferredModel, fetchImpl = fetch }) {
  const cleanUrl = (ollamaUrl || DEFAULT_OLLAMA_URL).replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${cleanUrl}/api/tags`, { signal: AbortSignal.timeout(800) });
    if (!res.ok) {
      return { available: false, url: cleanUrl, model: preferredModel || 'lfm3-vl', models: [], error: `HTTP ${res.status}` };
    }
    const data = await res.json().catch(() => ({}));
    const models = Array.isArray(data?.models) ? data.models.map(m => m?.name).filter(Boolean) : [];
    const chosen = preferredModel
      || models.find(m => /lfm3-vl/i.test(m))
      || models[0]
      || 'lfm3-vl';
    return { available: true, url: cleanUrl, model: chosen, models, error: null };
  } catch {
    return { available: false, url: cleanUrl, model: preferredModel || 'lfm3-vl', models: [], error: 'Ollama não respondeu em ' + cleanUrl };
  }
}

async function probeDesktopSupport({ repoRoot, env, platform }) {
  if (platform === 'win32') {
    const rustWorker = existsSync(resolve(repoRoot, 'dist', 'echoflow-win-worker.exe'));
    return {
      ready: true,
      fullReady: true,
      backend: rustWorker ? 'rust-dxgi-uia' : 'win32-powershell',
      rustWorker,
      sessionType: 'win32',
      note: rustWorker
        ? 'Worker nativo Rust (DXGI + UIA3) ativo.'
        : 'Usando worker PowerShell Win32 + UIA (funciona imediatamente).',
    };
  }
  const sessionType = env.XDG_SESSION_TYPE || (env.WAYLAND_DISPLAY ? 'wayland' : (env.DISPLAY ? 'x11' : 'unknown'));
  const pythonBin = env.ECHOFLOW_PYTHON || 'python3';
  const pyProbeCode = [
    'import glob, json, os',
    'out = {"gi": False, "gst": False, "pipewire": False, "atspi": False, "pil": False, "gtk": False, "webkit": False, "evdevSpace": False}',
    'try:',
    '  import gi; out["gi"] = True',
    '  for ns, ver, k in [("Gst","1.0","gst"), ("Atspi","2.0","atspi"), ("Gtk","3.0","gtk"), ("WebKit2","4.1","webkit")]:',
    '    try:',
    '      gi.require_version(ns, ver)',
    '      out[k] = True',
    '    except Exception: pass',
    '  if out["gst"]:',
    '    try:',
    '      from gi.repository import Gst; Gst.init(None)',
    '      out["pipewire"] = bool(Gst.ElementFactory.find("pipewiresrc"))',
    '    except Exception: pass',
    'except Exception: pass',
    'try:',
    '  import PIL; out["pil"] = True',
    'except Exception: pass',
    'for p in glob.glob("/dev/input/event*"):',
    '  try:',
    '    fd = os.open(p, os.O_RDONLY | os.O_NONBLOCK); os.close(fd); out["evdevSpace"] = True; break',
    '  except OSError: pass',
    'print(json.dumps(out))',
  ].join('\n');
  let probe = { gi: false, gst: false, pipewire: false, atspi: false, pil: false, gtk: false, webkit: false, evdevSpace: false };
  try {
    const res = await execProbeAsync(pythonBin, ['-B', '-c', pyProbeCode], { env, timeoutMs: 3000 });
    if (res.ok && res.stdout.trim()) {
      probe = { ...probe, ...JSON.parse(res.stdout.trim() || '{}') };
    }
  } catch {
    // Keep defaults false when python3 or modules are unavailable.
  }
  const hasPythonGiPipewire = Boolean(probe.gi && probe.gst && probe.pipewire);
  const missingModules = [];
  if (!probe.gi) missingModules.push('python3-gi');
  if (!probe.gst) missingModules.push('gir1.2-gstreamer-1.0', 'gstreamer1.0-plugins-base', 'gstreamer1.0-plugins-good');
  if (!probe.pipewire) missingModules.push('gstreamer1.0-pipewire');
  if (!probe.atspi) missingModules.push('gir1.2-atspi-2.0');
  if (!probe.pil) missingModules.push('python3-pil');
  if (!probe.gtk) missingModules.push('gir1.2-gtk-3.0');

  const ready = Boolean((env.WAYLAND_DISPLAY || env.DISPLAY) && hasPythonGiPipewire);
  const fullReady = ready && probe.atspi && probe.pil && probe.gtk;
  let note;
  if (!ready) {
    note = 'No Ubuntu/Wayland, verifique sessão gráfica ativa e dependências python3-gi / gstreamer1.0-pipewire.';
  } else if (!fullReady) {
    const optMissing = [];
    if (!probe.atspi) optMissing.push('AT-SPI2 (gir1.2-atspi-2.0)');
    if (!probe.pil) optMissing.push('Pillow (python3-pil)');
    if (!probe.gtk) optMissing.push('GTK3 (gir1.2-gtk-3.0)');
    note = `Sessão ${sessionType} pronta para captura; faltam extras recomendados: ${optMissing.join(', ')}.`;
  } else {
    note = `Sessão gráfica ${sessionType} com PyGObject, PipeWire, AT-SPI2 e Pillow prontos.`;
  }

  return {
    ready,
    fullReady,
    backend: 'xdg-desktop-portal',
    sessionType,
    hasPythonGiPipewire,
    hasAtspi: probe.atspi,
    hasPil: probe.pil,
    hasGtk: probe.gtk,
    hasWebkit: probe.webkit,
    globalSpaceReady: Boolean(probe.evdevSpace),
    globalSpaceCmd: 'sudo usermod -aG input "$USER" && sudo setfacl -m "u:$USER:r" /dev/input/event*',
    missingModules,
    installCmd: LINUX_WAYLAND_INSTALL_CMD,
    note,
  };
}

/** Runs non-destructive preflight checks for harnesses, browser, build, and desktop backend. */
export async function runPreflight({
  repoRoot = DEFAULT_REPO_ROOT,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  configPath = defaultConfigPath(repoRoot),
  secretsPath = resolve(dirname(configPath), APP_SECRETS_FILENAME),
  fetchImpl = fetch,
} = {}) {
  const config = loadAppConfig(configPath);
  const secrets = loadAppSecrets(secretsPath);
  const probeEnv = { ...env };
  applyAppConfigToEnv(config, probeEnv);
  applyAppSecretsToEnv(secrets, probeEnv);
  augmentProcessPath({ env: probeEnv, homeDir, platform, repoRoot, extraDirs: config.extraPathDirs ?? [] });

  const nodeMatch = String(process.version ?? '').match(/^v(\d+)\./);
  const nodeMajor = nodeMatch ? Number.parseInt(nodeMatch[1], 10) : 0;
  const distIndex = resolve(repoRoot, 'dist', 'index.js');
  const distReady = existsSync(distIndex) && existsSync(resolve(repoRoot, 'dist', 'profiles.js'));
  const rustWorker = platform === 'win32' && existsSync(resolve(repoRoot, 'dist', 'echoflow-win-worker.exe'));

  let resolveClaudeFn = null;
  let resolveAgyFn = null;
  let resolveCodexFn = null;
  let resolveBinInvocationFn = null;
  try {
    const mod = await import('../scripts/claude-desktop-autonomous.mjs');
    resolveClaudeFn = mod.resolveClaudeBinary;
    resolveAgyFn = mod.resolveAgyBinary;
    resolveCodexFn = mod.resolveCodexBinary;
  } catch {}
  try {
    const runMod = await import('../scripts/harness-run.mjs');
    resolveBinInvocationFn = runMod.resolveBinInvocation;
  } catch {}

  const toolsDir = defaultToolsDir(repoRoot, { env: probeEnv, homeDir, platform });
  const [browser, playwrightExec, claude, codex, agy, local, desktop] = await Promise.all([
    findAppBrowser({ platform, env: probeEnv }),
    resolvePlaywrightChromiumPath(),
    resolveClaudeFn
      ? probeHarnessCli({
          name: 'claude',
          resolver: resolveClaudeFn,
          resolveBinInvocationFn,
          env: probeEnv,
          homeDir,
          platform,
          toolsDir,
          missingHint: 'Clique em "Instalar Claude Code localmente" ou informe o caminho do executável.',
        })
      : Promise.resolve({ available: false, path: null, version: null, authenticated: null, authMethod: null, needsLogin: false, error: 'Dependências não instaladas', hint: 'Execute npm ci' }),
    resolveCodexFn
      ? probeHarnessCli({
          name: 'codex',
          resolver: resolveCodexFn,
          resolveBinInvocationFn,
          env: probeEnv,
          homeDir,
          platform,
          toolsDir,
          missingHint: 'Clique em "Instalar Codex localmente" ou informe o caminho do executável.',
        })
      : Promise.resolve({ available: false, path: null, version: null, authenticated: null, authMethod: null, needsLogin: false, error: 'Dependências não instaladas', hint: 'Execute npm ci' }),
    resolveAgyFn
      ? probeHarnessCli({
          name: 'agy',
          resolver: resolveAgyFn,
          resolveBinInvocationFn,
          env: probeEnv,
          homeDir,
          platform,
          toolsDir,
          missingHint: 'Instale o Antigravity CLI (agy) ou informe o caminho abaixo.',
        })
      : Promise.resolve({ available: false, path: null, version: null, authenticated: null, authMethod: null, needsLogin: false, error: 'Dependências não instaladas', hint: 'Execute npm ci' }),
    probeOllama({
      ollamaUrl: config.ollamaUrl || probeEnv.ECHOFLOW_OLLAMA_URL || DEFAULT_OLLAMA_URL,
      preferredModel: config.localVlmModel || probeEnv.ECHOFLOW_LOCAL_VLM_MODEL,
      fetchImpl,
    }),
    probeDesktopSupport({ repoRoot, env: probeEnv, platform }),
  ]);

  const secretSummary = summarizeSecrets(secrets, probeEnv);
  const anthropic = {
    available: secretSummary.anthropicApiKeyConfigured,
    model: config.anthropicModel || probeEnv.ECHOFLOW_ANTHROPIC_MODEL || 'claude-haiku-5-5',
    source: secretSummary.anthropicApiKeySource,
    hint: 'Cole sua ANTHROPIC_API_KEY em "Configurações" no topo (cobrança de API, sem harness).',
  };
  const openai = {
    available: secretSummary.openaiApiKeyConfigured,
    baseUrl: config.cloudBaseUrl || probeEnv.ECHOFLOW_CLOUD_BASE_URL || DEFAULT_CLOUD_BASE_URL,
    model: config.cloudModel || probeEnv.ECHOFLOW_CLOUD_MODEL || 'gpt-4.1-mini',
    source: secretSummary.openaiApiKeySource,
    hint: 'Cole sua OPENAI_API_KEY (ou endpoint OpenAI-compatível) em "Configurações" no topo.',
  };

  const claudeReady = claude.available && !claude.needsLogin;
  const codexReady = codex.available && !codex.needsLogin;
  const recommendedHarness = claudeReady
    ? 'claude'
    : (codexReady
      ? 'codex'
      : (agy.available
        ? 'agy'
        : (anthropic.available
          ? 'anthropic'
          : (openai.available
            ? 'openai'
            : (local.available ? 'local' : (claude.available ? 'claude' : (codex.available ? 'codex' : null)))))));
  const readyEngine = claudeReady || codexReady || agy.available || anthropic.available || openai.available || local.available;
  const target = `"${process.execPath}" "${distIndex}"`;

  return {
    platform,
    repoRoot,
    configPath,
    config,
    secrets: secretSummary,
    node: { version: process.version, path: process.execPath, ok: nodeMajor >= 20 },
    build: { distReady, rustWorker },
    browser,
    playwright: { chromiumInstalled: Boolean(playwrightExec), executablePath: playwrightExec },
    desktop,
    harnesses: { claude, codex, agy, anthropic, openai, local },
    recommendedHarness,
    ready: Boolean(readyEngine) && distReady && nodeMajor >= 20,
    mcpCommands: {
      claude: `claude mcp add --scope local --transport stdio echoflow -e ECHOFLOW_DESKTOP=1 -- ${target}`,
      codex: `codex mcp add echoflow --env ECHOFLOW_DESKTOP=1 -- ${target}`,
      agy: `agy mcp add -e ECHOFLOW_DESKTOP=1 echoflow ${target}`,
    },
  };
}

function runSpawnCaptured(command, args, { cwd, env, shell, timeoutMs }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    const append = chunk => {
      output = (output + String(chunk)).slice(-32000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      rejectPromise(new Error(`Instalação excedeu ${Math.round(timeoutMs / 1000)}s.\n${output}`));
    }, timeoutMs);
    timer.unref?.();
    child.on('error', err => {
      clearTimeout(timer);
      rejectPromise(err);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolvePromise({ ok: true, output });
      else rejectPromise(new Error(`Comando encerrou com código ${code}.\n${output}`));
    });
  });
}

/** Installs an allowlisted local tool ('claude' or 'codex' into toolsDir, or 'chromium' via Playwright). */
export async function installLocalTool({ target, repoRoot = DEFAULT_REPO_ROOT, env = process.env } = {}) {
  if (target !== 'claude' && target !== 'codex' && target !== 'chromium') {
    throw Object.assign(new Error(`Alvo de instalação inválido: ${target}. Use "claude", "codex" ou "chromium".`), { statusCode: 400 });
  }
  const useShell = process.platform === 'win32';
  const augmentedEnv = { ...env };
  augmentProcessPath({ env: augmentedEnv, repoRoot });

  const resolveCompanionBin = name => {
    const file = process.platform === 'win32' ? `${name}.cmd` : name;
    const sibling = join(dirname(process.execPath), file);
    return existsSync(sibling) ? sibling : file;
  };

  if (target === 'claude' || target === 'codex') {
    const pkgName = target === 'claude' ? '@anthropic-ai/claude-code' : '@openai/codex';
    const toolsDir = defaultToolsDir(repoRoot, { env: augmentedEnv });
    await mkdir(toolsDir, { recursive: true });
    const npmCmd = resolveCompanionBin('npm');
    const result = await runSpawnCaptured(
      npmCmd,
      ['install', '--prefix', toolsDir, '--no-audit', '--no-fund', pkgName],
      { cwd: repoRoot, env: augmentedEnv, shell: useShell, timeoutMs: 180_000 },
    );
    const binName = process.platform === 'win32' ? `${target}.cmd` : target;
    const binaryPath = resolve(toolsDir, 'node_modules', '.bin', binName);
    return {
      ok: true,
      target,
      output: result.output,
      binaryPath: existsSync(binaryPath) ? binaryPath : null,
    };
  }

  const npxCmd = resolveCompanionBin('npx');
  const result = await runSpawnCaptured(
    npxCmd,
    ['playwright', 'install', 'chromium'],
    { cwd: repoRoot, env: augmentedEnv, shell: useShell, timeoutMs: 300_000 },
  );
  return {
    ok: true,
    target,
    output: result.output,
    binaryPath: await resolvePlaywrightChromiumPath(),
  };
}

/** Triggers official browser OAuth login for an allowlisted local CLI ('claude' or 'codex'). */
export async function loginLocalTool({ target = 'claude', repoRoot = DEFAULT_REPO_ROOT, env = process.env, homeDir = homedir(), platform = process.platform } = {}) {
  if (target !== 'claude' && target !== 'codex') {
    throw Object.assign(new Error(`Login via navegador disponível apenas para "claude" ou "codex" (recebido: ${target}).`), { statusCode: 400 });
  }
  const augmentedEnv = { ...env };
  augmentProcessPath({ env: augmentedEnv, homeDir, platform, repoRoot });
  const toolsDir = defaultToolsDir(repoRoot, { env: augmentedEnv, homeDir, platform });

  const [{ resolveClaudeBinary, resolveCodexBinary }, { resolveBinInvocation }] = await Promise.all([
    import('../scripts/claude-desktop-autonomous.mjs'),
    import('../scripts/harness-run.mjs'),
  ]);
  const resolved = target === 'claude'
    ? resolveClaudeBinary({ env: augmentedEnv, homeDir, platform, toolsDir })
    : resolveCodexBinary({ env: augmentedEnv, homeDir, platform, toolsDir });
  const loginArgs = target === 'claude' ? ['auth', 'login', '--claudeai'] : ['login'];
  const inv = resolveBinInvocation(resolved.command, [...resolved.prefixArgs, ...loginArgs]);
  const result = await runSpawnCaptured(inv.command, inv.args, {
    cwd: repoRoot,
    env: augmentedEnv,
    shell: inv.shell,
    timeoutMs: 120_000,
  });
  const urlMatch = result.output.match(/https:\/\/[^\s"'<>]+/);
  const auth = target === 'claude'
    ? await probeClaudeAuth(resolved.command, resolveBinInvocation, augmentedEnv)
    : await probeCodexAuth(resolved.command, resolveBinInvocation, augmentedEnv);
  return {
    ok: Boolean(auth.loggedIn ?? true),
    target,
    authenticated: auth.loggedIn,
    authMethod: auth.authMethod,
    authUrl: urlMatch ? urlMatch[0] : null,
    output: result.output,
  };
}

/**
 * Grants non-root /dev/input/event* read permission via pkexec (group input + session ACL) on Linux Wayland.
 */
export async function enableGlobalSpaceLinux({
  platform = process.platform,
  execFileFn,
  userInfoFn,
} = {}) {
  if (platform !== 'linux') {
    return { ok: true, enabled: true, skipped: true, message: 'Disponível apenas no Linux.' };
  }
  const userObj = typeof userInfoFn === 'function' ? userInfoFn() : userInfo();
  const username = String(userObj?.username ?? process.env.USER ?? '').trim();
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(username)) {
    throw Object.assign(new Error('Nome de usuário Linux inválido para configurar permissão.'), { statusCode: 400 });
  }
  const runner = execFileFn ?? ((cmd, args, opts) => new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', d => { stdout = (stdout + d).slice(-8000); });
    child.stderr?.on('data', d => { stderr = (stderr + d).slice(-8000); });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      rejectPromise(new Error('Tempo limite excedido ao aguardar autorização do sistema (pkexec).'));
    }, 60_000);
    timer.unref?.();
    child.on('error', err => { clearTimeout(timer); rejectPromise(err); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolvePromise({ stdout, stderr });
      else rejectPromise(new Error(stderr.trim() || stdout.trim() || `pkexec encerrou com código ${code}`));
    });
  }));
  await runner(
    'pkexec',
    ['/bin/sh', '-c', 'usermod -aG input "$1" && setfacl -m "u:$1:r" /dev/input/event*', '_', username],
    { timeout: 60_000 },
  );
  return {
    ok: true,
    enabled: true,
    username,
    message: `Espaço global ativado para o usuário ${username} (/dev/input/event* liberado nesta sessão e grupo input adicionado).`,
  };
}
