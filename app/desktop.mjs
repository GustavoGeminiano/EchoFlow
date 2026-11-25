import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  applyAppConfigToEnv,
  augmentProcessPath,
  defaultConfigPath,
  ensureBootstrap,
  findAppBrowser,
  loadAppConfig,
} from './env-setup.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const execFileAsync = promisify(execFile);

export async function findNativeWindowHost({
  platform = process.platform,
  repoRoot = REPO_ROOT,
  env = process.env,
} = {}) {
  if (env.ECHOFLOW_WINDOW_BACKEND === 'browser') return null;
  if (platform === 'linux') {
    const scriptPath = resolve(repoRoot, 'app', 'native-window.py');
    if (!existsSync(scriptPath)) return null;
    const py = env.ECHOFLOW_PYTHON ?? '/usr/bin/python3';
    try {
      const { stdout } = await execFileAsync(py, ['-B', scriptPath, '--check'], { timeout: 3000 });
      const parsed = JSON.parse(stdout.trim() || '{}');
      if (parsed?.ok) {
        return {
          kind: 'webkit2gtk',
          name: 'Janela nativa EchoFlow (GTK3 + WebKit2)',
          command: py,
          scriptPath,
          iconPath: resolve(repoRoot, 'app', 'icon.svg'),
        };
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function parseDesktopArgs(argv = process.argv.slice(2)) {
  const opts = {
    port: undefined,
    noWindow: false,
    noBootstrap: false,
    printUrl: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port') {
      const next = argv[++i];
      const parsed = Number.parseInt(next ?? '', 10);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        throw new Error(`Porta inválida para --port: ${next ?? ''}`);
      }
      opts.port = parsed;
    } else if (arg === '--no-window' || arg === '--server-only') {
      opts.noWindow = true;
    } else if (arg === '--no-bootstrap') {
      opts.noBootstrap = true;
    } else if (arg === '--print-url') {
      opts.printUrl = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else {
      throw new Error(`Argumento desconhecido: ${arg}`);
    }
  }
  return opts;
}

function openWithSystemDefault(url) {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.on('error', err => console.error(`Falha ao abrir navegador padrão: ${err?.message ?? err}`));
      child.unref();
      return true;
    }
    const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
    const child = spawn(opener, [url], { detached: true, stdio: 'ignore' });
    child.on('error', err => console.error(`Falha ao abrir navegador padrão (${opener}): ${err?.message ?? err}`));
    child.unref();
    return true;
  } catch {
    return false;
  }
}

export async function launchDesktopApp(argv = process.argv.slice(2)) {
  const opts = parseDesktopArgs(argv);
  if (opts.help) {
    console.log('Uso: node app/desktop.mjs [--port N] [--no-window] [--no-bootstrap] [--print-url]');
    return;
  }

  augmentProcessPath({ repoRoot: REPO_ROOT });
  const cfg = loadAppConfig(defaultConfigPath(REPO_ROOT));
  if (cfg.extraPathDirs?.length) {
    augmentProcessPath({ repoRoot: REPO_ROOT, extraDirs: cfg.extraPathDirs });
  }
  applyAppConfigToEnv(cfg, process.env);

  if (!opts.noBootstrap) {
    ensureBootstrap({
      repoRoot: REPO_ROOT,
      onStatus: msg => console.log(`[EchoFlow] ${msg}`),
    });
  }

  const { createAppServer } = await import('./server.mjs');
  let app = createAppServer({
    ownerPids: [process.pid],
    ...(opts.port !== undefined ? { port: opts.port } : {}),
  });
  try {
    await app.start();
  } catch (error) {
    if (error?.code === 'EADDRINUSE' && opts.port === undefined) {
      app = createAppServer({ port: 0 });
      await app.start();
    } else {
      throw error;
    }
  }

  console.log(`EchoFlow App pronto em:\n  ${app.url}\n`);
  console.log('Ligado exclusivamente em 127.0.0.1 com token aleatório por sessão.');
  if (opts.printUrl) console.log(app.url);

  let browserChild = null;
  let profileDir = null;
  let shuttingDown = false;

  const cleanup = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (browserChild && browserChild.exitCode === null && !browserChild.killed) {
      try { browserChild.kill('SIGTERM'); } catch {}
    }
    await app.close().catch(() => {});
    if (profileDir) {
      try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
    }
    process.exit(exitCode);
  };

  process.on('SIGINT', () => cleanup(0));
  process.on('SIGTERM', () => cleanup(0));
  process.on('SIGHUP', () => cleanup(0));

  if (opts.noWindow) {
    console.log('Modo servidor (--no-window). Pressione Ctrl+C para encerrar.');
    return;
  }

  const openBrowserFallback = async () => {
    const browser = await findAppBrowser({ env: process.env });
    if (!browser) {
      if (process.platform === 'linux') {
        console.log('Dica: instale gir1.2-webkit2-4.1 (sudo apt install -y gir1.2-webkit2-4.1) para abrir em janela nativa independente sem navegador.');
      } else {
        console.log('Nenhum host de janela independente detectado; abrindo no navegador padrão.');
      }
      openWithSystemDefault(app.url);
      console.log('Pressione Ctrl+C para encerrar o servidor.');
      return;
    }

    profileDir = mkdtempSync(join(tmpdir(), 'echoflow-app-'));
    const browserArgs = [
      `--app=${app.url}`,
      `--user-data-dir=${profileDir}`,
      '--window-size=1180,800',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate',
      ...(process.platform !== 'win32' ? ['--ozone-platform-hint=auto', '--class=EchoFlow'] : []),
    ];

    console.log(`Abrindo janela do EchoFlow (${browser.name}). Feche a janela ou pressione Ctrl+C para encerrar.`);
    let browserSpawnFailed = false;
    browserChild = spawn(browser.command, browserArgs, {
      stdio: 'ignore',
      detached: false,
    });

    browserChild.on('error', err => {
      browserSpawnFailed = true;
      console.error(`Falha ao abrir janela do aplicativo (${browser.name}): ${err?.message ?? err}`);
      openWithSystemDefault(app.url);
    });

    browserChild.on('close', () => {
      if (!browserSpawnFailed) cleanup(0);
    });
  };

  const nativeHost = await findNativeWindowHost({ env: process.env });
  if (nativeHost) {
    console.log(`Abrindo ${nativeHost.name} (independente de navegador). Feche a janela ou pressione Ctrl+C para encerrar.`);
    let nativeReady = false;
    let fallbackStarted = false;
    let outBuf = '';
    const nativeUrl = `${app.url}${app.url.includes('?') ? '&' : '?'}host=native`;
    const nativeArgs = [
      '-B',
      nativeHost.scriptPath,
      '--url', nativeUrl,
      '--title', 'EchoFlow',
      ...(existsSync(nativeHost.iconPath) ? ['--icon', nativeHost.iconPath] : []),
    ];
    const triggerFallback = reason => {
      if (fallbackStarted || shuttingDown) return;
      fallbackStarted = true;
      browserChild = null;
      app.setWindowPid?.(null);
      if (reason) console.error(reason);
      openBrowserFallback().catch(err => console.error(`Falha no fallback de janela: ${err?.message ?? err}`));
    };
    browserChild = spawn(nativeHost.command, nativeArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: false,
    });
    app.setWindowPid?.(browserChild.pid ?? null);
    browserChild.stdout?.on('data', chunk => {
      outBuf += String(chunk);
      if (!nativeReady && outBuf.includes('ECHOFLOW_NATIVE_READY')) {
        nativeReady = true;
      }
    });
    browserChild.stderr?.on('data', chunk => {
      const msg = String(chunk).trim();
      if (msg) console.error(`[EchoFlow UI] ${msg}`);
    });
    browserChild.on('error', err => {
      triggerFallback(`Falha ao iniciar janela nativa: ${err?.message ?? err}`);
    });
    browserChild.on('close', code => {
      if (!nativeReady) {
        triggerFallback(`Janela nativa encerrou antes de inicializar (código ${code ?? '?'}); alternando para fallback.`);
        return;
      }
      if (!fallbackStarted) cleanup(0);
    });
    return;
  }

  await openBrowserFallback();
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  launchDesktopApp().catch(err => {
    console.error(`Falha ao iniciar EchoFlow App: ${err?.message ?? err}`);
    process.exit(1);
  });
}
