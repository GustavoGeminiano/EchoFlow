import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createAcceptanceServer } from './acceptance-server.mjs';
import { gradeDesktopAutonomous } from './grade-desktop-autonomous.mjs';
import { gradeDualDesktopAutonomous } from './grade-dual-desktop-autonomous.mjs';
import { prepareDesktopScenario } from './desktop-autonomous-scenario.mjs';
import { parseJsonlSafe } from './jsonl.mjs';

/** Builds the environment variables forwarded to the EchoFlow desktop MCP server under Codex. */
export function buildCodexDesktopEnv({ baseEnv = process.env, platform = process.platform, auditDir } = {}) {
  const env = {
    ECHOFLOW_DESKTOP: '1',
    ECHOFLOW_BROWSER: '0',
    ECHOFLOW_AUDIT_DIR: auditDir,
    ECHOFLOW_HARNESS: 'codex-exec-desktop',
  };
  const forwarded = platform === 'win32'
    ? ['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PATH', 'PATHEXT', 'ECHOFLOW_POWERSHELL', 'ECHOFLOW_SESSION_MS']
    : ['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE', 'ECHOFLOW_PYTHON', 'ECHOFLOW_SESSION_MS'];
  for (const key of forwarded) {
    if (baseEnv[key]) env[key] = baseEnv[key];
  }
  return env;
}

/** Builds the Codex `-c` TOML override entries for EchoFlow desktop MCP. */
export function buildCodexDesktopConfig({
  rootDir = fileURLToPath(new URL('../', import.meta.url)),
  auditDir,
  baseEnv = process.env,
  platform = process.platform,
  nodeBin = process.execPath,
} = {}) {
  const env = buildCodexDesktopEnv({ baseEnv, platform, auditDir });
  return {
    'mcp_servers.echoflow.command': JSON.stringify(nodeBin),
    'mcp_servers.echoflow.args': JSON.stringify([resolve(rootDir, 'dist', 'index.js')]),
    'mcp_servers.echoflow.enabled_tools': '["desktop"]',
    'mcp_servers.echoflow.tools.desktop.approval_mode': '"approve"',
    'mcp_servers.echoflow.tool_timeout_sec': '60',
    'mcp_servers.echoflow.env': `{ ${Object.entries(env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} }`,
  };
}

/** Builds the single-monitor or dual-monitor Codex desktop acceptance prompt. */
export function buildCodexDesktopPrompt({ dual = false, platform = process.platform } = {}) {
  const osLabel = platform === 'win32' ? 'Windows' : 'Ubuntu';
  const openInstruction = platform === 'win32'
    ? 'Call action="open" FIRST before list_monitors or select_monitor to enumerate authorized screens and receive the initial screenshot.'
    : 'open requests the Ubuntu portal permission; the human may accept that system dialog, but must not perform the task.';
  const dualHumanNote = platform === 'win32'
    ? 'Human interaction is not expected on Windows; wait for completion.'
    : 'Human interaction is limited to accepting the Ubuntu portal dialog, granting BOTH screens and remote interaction; the human will not do the task.';

  if (dual) {
    return `This is a real two-monitor EchoFlow acceptance run on ${osLabel}, not a coding task. Use ONLY echoflow desktop MCP and its screenshots. Do not use shell, files, DOM/browser tools, web search, other MCP servers or subagents. Two local fixture windows are already visible, one on EACH physical monitor, labelled with their screen connector names. Goal: in BOTH windows separately, fill exactly EchoFlow OK, confirm and observe the visible success, download that window's sample CSV through its visible link, then reset and observe the empty initial state. Finally stop the desktop session. Choose your own actions and coordinates from observations; none are predetermined. Discover/select the granted monitors as necessary. A monitor ID is session-local; coordinates belong to its screenshot. Selecting a screen does not focus its window: click the intended field before typing. ${dualHumanNote} Stay within the two fixture windows; do not move them, open apps/sites or interact with personal desktop content. If a fixture is not visible on its shared screen, stop and explain. The outer harness independently checks each window, both actual downloads, input on both streams and reset. Do not read artifacts or claim you verified file bytes. Finish with a truthful concise summary.`;
  }

  return `This is a real-desktop EchoFlow acceptance run on ${osLabel}, not a coding task. Use ONLY echoflow desktop MCP. Do not use shell, file tools, browsers/DOM, web search, other MCP servers or subagents. The visible local EchoFlow fixture is already open. Goal: fill its confirmation field with exactly EchoFlow OK, confirm and observe the visible success, download the sample CSV using its visible link, then reset and observe the empty initial state. Finally stop the desktop session. Choose coordinates and actions from the screenshots you receive; no selectors or predetermined coordinates are supplied. ${openInstruction} Use list_monitors and select_monitor when necessary to find the fixture among the authorized screens. Stay within the fixture window; if it is not visible on any shared screen, stop and report honestly. Selecting a monitor does not focus a window: click the intended field before typing. Do not open other apps/sites or interact with personal desktop content. Summarize only what you observed. The outer harness independently verifies the form, download bytes and reset; do not try to read artifacts or claim you verified their contents yourself.`;
}

/** Returns Playwright launch options appropriate for single or dual monitor Codex runs on Linux or Windows. */
export function buildCodexBrowserLaunchOptions({ dual = false, platform = process.platform } = {}) {
  if (platform === 'linux') {
    return {
      headless: false,
      args: dual ? ['--ozone-platform=x11', '--window-size=1000,650'] : ['--start-maximized'],
    };
  }
  return {
    headless: false,
    args: dual ? ['--window-size=1000,650'] : ['--start-maximized'],
  };
}

/** Builds the `codex exec` CLI arguments for autonomous desktop execution. */
export function buildCodexCliArgs({ workDir, config }) {
  return [
    'exec',
    '--ignore-user-config',
    '--ephemeral',
    '--json',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '--disable',
    'shell_tool',
    '--disable',
    'multi_agent',
    '-C',
    workDir,
    ...Object.entries(config).flatMap(([k, v]) => ['-c', `${k}=${v}`]),
    '-',
  ];
}

function killProcessTree(child) {
  if (!child?.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    try { child.kill('SIGKILL'); } catch {}
  }
}

export async function runCodexDesktopAutonomous() {
  if (process.platform !== 'linux' && process.platform !== 'win32') {
    throw new Error(`Unsupported platform for Codex desktop acceptance: ${process.platform}`);
  }
  const dual = process.env.ECHOFLOW_DUAL_MONITOR === '1';
  const root = fileURLToPath(new URL('../', import.meta.url));
  const dir = resolve(process.argv[2] ?? `artifacts/codex-desktop-${dual ? 'dual-' : ''}autonomous-${Date.now()}`);
  await mkdir(dirname(dir), { recursive: true });
  await mkdir(dir); // Refuse reused evidence.
  const workDir = resolve(dir, 'workspace');
  await mkdir(workDir);
  const auditDir = resolve(dir, 'desktop');
  await mkdir(auditDir);
  const observations = [], events = [], downloads = [], downloadErrors = [];
  const report = {
    timestamp: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    harness: 'codex-exec',
    autonomousModel: true,
    desktopInput: true,
    dualMonitor: dual,
    success: false,
  };
  const fixture = createAcceptanceServer();
  let browser, child, timer, lines, output = '', errors = '';
  let scenario = { pages: [], fixtures: [] };
  let cancelled = false;
  const disconnect = () => killProcessTree(child);
  const abort = () => { cancelled = true; disconnect(); };
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);
  try {
    fixture.listen(0, '127.0.0.1');
    await once(fixture, 'listening');
    const url = `http://127.0.0.1:${fixture.address().port}/desktop`;
    browser = await chromium.launch(buildCodexBrowserLaunchOptions({ dual, platform: process.platform }));
    scenario = await prepareDesktopScenario({ browser, url, dir, dual, observations, downloads, downloadErrors });
    report.fixtures = scenario.fixtures;
    const config = buildCodexDesktopConfig({ rootDir: root, auditDir });
    const prompt = buildCodexDesktopPrompt({ dual, platform: process.platform });
    await writeFile(resolve(dir, 'prompt.txt'), prompt);
    const codex = process.env.ECHOFLOW_CODEX_BIN ?? 'codex';
    report.codexVersion = execFileSync(codex, ['--version'], { encoding: 'utf8' }).trim();
    if (process.platform === 'linux') {
      console.log(dual
        ? 'Modelo iniciando nas DUAS telas. Autorize ambas e interação remota no Ubuntu; depois deixe os controles livres.'
        : 'Modelo iniciando. Autorize um monitor e interação remota no Ubuntu; depois deixe os controles livres.');
    } else {
      console.log(dual
        ? 'Codex starting on TWO monitors on Windows. Leave mouse and keyboard idle until completion.'
        : 'Codex starting on Windows. Leave mouse and keyboard idle until completion.');
    }
    const args = buildCodexCliArgs({ workDir, config });
    if (cancelled) throw new Error('Cancelled before model start');
    child = spawn(codex, args, { cwd: workDir, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    timer = setTimeout(() => { report.timedOut = true; disconnect(); }, Number(process.env.ECHOFLOW_TIMEOUT_MS ?? 240000));
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
    child.stderr.on('data', b => { errors = (errors + b).slice(-12000); });
    lines = createInterface({ input: child.stdout });
    lines.on('line', line => {
      output += line + '\n';
      try {
        const event = JSON.parse(line);
        events.push(event);
        if (event.type === 'item.completed' && event.item?.type === 'mcp_tool_call') {
          console.log(JSON.stringify({ tool: event.item.tool, action: event.item.arguments?.action, status: event.item.status, error: event.item.error }));
        }
      } catch {}
    });
    const [exitCode] = await once(child, 'close');
    report.exitCode = exitCode;
    // Flush outer observations and downloads after the model's last action.
    await Promise.all(scenario.pages.map(page => page.evaluate(() => new Promise(r => setTimeout(r, 50))).catch(() => {})));
    await Promise.all(scenario.fixtures.map(f => f.getFinalBounds?.()));
    await Promise.all(downloads);
    if (downloadErrors.length) throw new Error(downloadErrors.join('; '));
    report.usage = events.find(e => e.type === 'turn.completed')?.usage ?? null;
  } catch (error) {
    report.error = String(error);
  } finally {
    clearTimeout(timer);
    lines?.close();
    disconnect();
    await browser?.close().catch(() => {});
    await new Promise(r => fixture.close(r));
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
    report.cancelled = cancelled;
    await writeFile(resolve(dir, 'events.jsonl'), output);
    await writeFile(resolve(dir, 'stderr.txt'), errors);
    await writeFile(resolve(dir, 'observations.json'), JSON.stringify(observations, null, 2));
    const text = await readFile(resolve(auditDir, 'desktop.jsonl'), 'utf8').catch(() => '');
    const records = parseJsonlSafe(text);
    const bytes = await readFile(resolve(dir, 'echoflow-sample.csv')).catch(() => null);
    const screenshots = [];
    for (const file of new Set(records.filter(r => r.ok && r.after).map(r => r.after))) {
      if (basename(file) !== file) continue;
      const data = await readFile(resolve(auditDir, file)).catch(() => null);
      const validPng = Boolean(data && data.length > 24 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
      screenshots.push({
        file,
        validPng,
        width: validPng ? data.readUInt32BE(16) : null,
        height: validPng ? data.readUInt32BE(20) : null,
        sha256: data ? createHash('sha256').update(data).digest('hex') : null,
      });
    }
    const proof = { records, observations, events, exitCode: report.exitCode, screenshots };
    if (dual) {
      const bytesByFixture = Object.fromEntries(await Promise.all(scenario.fixtures.map(async f => [f.id, await readFile(resolve(dir, f.filename)).catch(() => null)])));
      Object.assign(report, gradeDualDesktopAutonomous({ ...proof, fixtures: scenario.fixtures, bytesByFixture }));
    } else Object.assign(report, gradeDesktopAutonomous({ ...proof, bytes }));
    if (report.error || report.cancelled || report.timedOut) report.success = false;
    report.openState = records.find(r => r.ok && r.action === 'open')?.result ?? null;
    report.screenshots = screenshots;
    await writeFile(resolve(dir, 'report.json'), JSON.stringify(report, null, 2));
  }
  console.log(JSON.stringify({ success: report.success, report: resolve(dir, 'report.json'), criteria: report.criteria, error: report.error }));
  if (!report.success) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCodexDesktopAutonomous();
}
