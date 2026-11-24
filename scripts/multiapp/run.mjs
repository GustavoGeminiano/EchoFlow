import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { normalizeEvents } from '../grade-autonomous.mjs';
import { agyConfigPath, withAgyEntry } from '../harness-autonomous.mjs';
import { resolveHarnessBinary } from '../claude-desktop-autonomous.mjs';
import { createMultiappServer } from './server.mjs';
import { verifySpreadsheet } from './verify.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_TIMEOUT_MS = 480000;
const NAME = 'echoflow';

export const WINDOWS_LIBREOFFICE_PATHS = [
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
  'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
];

export function detectLibreOffice({
  platform = process.platform,
  envBin = process.env.ECHOFLOW_LIBREOFFICE_BIN,
  fileExists = existsSync,
  whichFn = null,
} = {}) {
  if (envBin && fileExists(envBin)) {
    return { installed: true, bin: envBin, source: 'env' };
  }
  if (platform === 'win32') {
    for (const candidate of WINDOWS_LIBREOFFICE_PATHS) {
      if (fileExists(candidate)) {
        return { installed: true, bin: candidate, source: 'standard-path' };
      }
    }
    return {
      installed: false,
      bin: null,
      checked: WINDOWS_LIBREOFFICE_PATHS,
      hint: 'Install LibreOffice Calc (expected at C:\\Program Files\\LibreOffice\\program\\soffice.exe) or set ECHOFLOW_LIBREOFFICE_BIN.',
    };
  }
  const probe = whichFn ?? ((cmd) => {
    try {
      return execFileSync('which', [cmd], { encoding: 'utf8' }).trim() || null;
    } catch {
      return null;
    }
  });
  for (const cmd of ['soffice', 'libreoffice']) {
    const found = probe(cmd);
    if (found) return { installed: true, bin: found, source: 'path' };
  }
  return {
    installed: false,
    bin: null,
    checked: ['soffice', 'libreoffice'],
    hint: 'Install LibreOffice Calc (soffice) or set ECHOFLOW_LIBREOFFICE_BIN.',
  };
}

export function parseMultiappArgs(argv) {
  let harness;
  let format = 'ods';
  let outDir = null;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let allowMissingLibreOffice = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--harness') harness = argv[++i];
    else if (arg === '--format') format = argv[++i];
    else if (arg === '--out') outDir = argv[++i];
    else if (arg === '--timeout-ms') timeoutMs = Number(argv[++i]);
    else if (arg === '--allow-missing-libreoffice') allowMissingLibreOffice = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (!['claude', 'agy'].includes(harness) || !['ods', 'xlsx'].includes(format)) {
    throw new Error('Usage: run.mjs --harness claude|agy [--format ods|xlsx] [--out dir] [--allow-missing-libreoffice]');
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 10000) {
    throw new Error('Invalid --timeout-ms');
  }

  return {
    harness,
    format,
    outDir: resolve(outDir ?? `artifacts/multiapp-${harness}-${Date.now()}`),
    timeoutMs,
    allowMissingLibreOffice,
  };
}

export function buildMultiappPrompt({ harness, format, savePath, libreOfficeBin, downloadsDir, platform = process.platform }) {
  const toolRef = harness === 'agy'
    ? 'the echoflow MCP server desktop tool (call_mcp_tool with ServerName echoflow and ToolName desktop)'
    : 'the echoflow desktop MCP tool (mcp__echoflow__desktop)';
  const forbidden = harness === 'agy'
    ? 'Do not use shell, file tools, built-in browser tools, other MCP servers or subagents; the only file you may read is the echoflow tool schema.'
    : 'Do not use shell, file tools, built-in browser tools, web search, other MCP servers or subagents.';
  const osNote = platform === 'win32'
    ? 'On Windows, desktop open starts control immediately (no dialog).'
    : 'On Ubuntu, open requests the portal consent dialog.';

  return [
    `This is an EchoFlow multi-app desktop task (PDF-35) on ${platform === 'win32' ? 'Windows' : 'Linux'}, not a coding task.`,
    `Use ONLY ${toolRef}. ${forbidden}`,
    `${osNote} Use list_monitors and select_monitor if needed.`,
    'The local browser fixture page is already visible with a button to download "vendas.csv".',
    `Goal (pt-BR): 1) No navegador visível, clique para baixar o arquivo "vendas.csv" (salvo em "${downloadsDir}").`,
    `2) Abra o LibreOffice Calc${libreOfficeBin ? ` (${libreOfficeBin})` : ''} e abra o arquivo "vendas.csv" baixado (separado por vírgula).`,
    '3) Crie uma aba/planilha chamada "Resumo" contendo o total de "valor" para cada "regiao" (usando qualquer método no Calc: Tabela Dinâmica, SOMASES/SUMIF, ou fórmula equivalente).',
    `4) Salve a planilha no formato .${format} exatamente no caminho "${savePath}".`,
    '5) Encerre a sessão desktop (stop) e faça um resumo conciso apenas do que observou.',
  ].join(' ');
}

async function main() {
  const opts = parseMultiappArgs(process.argv.slice(2));
  const lo = detectLibreOffice();
  if (!lo.installed && !opts.allowMissingLibreOffice) {
    throw new Error(`LibreOffice Calc not detected. ${lo.hint}`);
  }

  await mkdir(dirname(opts.outDir), { recursive: true });
  await mkdir(opts.outDir);
  const workDir = resolve(opts.outDir, 'workspace');
  const auditDir = resolve(opts.outDir, 'desktop');
  const downloadsDir = resolve(opts.outDir, 'downloads');
  const savePath = resolve(opts.outDir, `vendas-resumo.${opts.format}`);
  const csvPath = resolve(root, 'fixtures/multiapp/vendas.csv');
  await mkdir(workDir, { recursive: true });
  await mkdir(auditDir, { recursive: true });
  await mkdir(downloadsDir, { recursive: true });

  const fixture = createMultiappServer();
  const events = [];
  const downloads = [];
  const downloadErrors = [];
  let browser;
  let child;
  let timer;
  let output = '';
  let errors = '';

  const report = {
    timestamp: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    harness: opts.harness,
    harnessVersion: null,
    model: null,
    libreOffice: lo,
    format: opts.format,
    savePath,
    exitCode: null,
    timedOut: false,
    error: null,
    pass: false,
    verification: null,
  };

  try {
    fixture.listen(0, '127.0.0.1');
    await once(fixture, 'listening');
    const url = `http://127.0.0.1:${fixture.address().port}/`;
    browser = await chromium.launch({ headless: false, args: ['--start-maximized'] });
    const context = await browser.newContext({ acceptDownloads: true, viewport: null });
    await context.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.on('download', download => {
      downloads.push((async () => {
        const dest = resolve(downloadsDir, 'vendas.csv');
        await download.saveAs(dest);
        const bytes = await readFile(dest);
        report.downloadedCsv = { path: dest, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
      })().catch(err => { downloadErrors.push(String(err)); }));
    });
    await page.goto(url, { waitUntil: 'load' });

    if (process.platform === 'win32') {
      const cdp = await context.newCDPSession(page);
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
      const title = `EchoFlow-MultiApp-${process.pid}-${Date.now()}`;
      await page.evaluate(t => { document.title = t; }, title);
      execFileSync('powershell.exe', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        resolve(root, 'scripts/desktop/win-raise.ps1'), '-Title', title, '-Once',
      ], { stdio: 'pipe' });
    } else {
      await page.bringToFront();
      const title = `EchoFlow-MultiApp-${process.pid}-${Date.now()}`;
      await page.evaluate(t => { document.title = t; }, title).catch(() => {});
      try {
        execFileSync(process.env.ECHOFLOW_PYTHON ?? '/usr/bin/python3', [
          '-B', resolve(root, 'scripts/desktop/linux-raise.py'),
          '--title', title, '--once', '--best-effort',
        ], { stdio: 'ignore' });
      } catch {}
    }

    const prompt = buildMultiappPrompt({
      harness: opts.harness,
      format: opts.format,
      savePath,
      libreOfficeBin: lo.bin,
      downloadsDir,
    });
    await writeFile(resolve(opts.outDir, 'prompt.txt'), prompt, 'utf8');

    const env = { ECHOFLOW_DESKTOP: '1', ECHOFLOW_AUDIT_DIR: auditDir, ECHOFLOW_HARNESS: `${opts.harness}-multiapp` };
    for (const k of ['DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR']) {
      if (process.env[k]) env[k] = process.env[k];
    }
    const server = { command: process.execPath, args: [resolve(root, 'dist/index.js')] };
    const { command: bin } = resolveHarnessBinary(opts.harness);
    report.harnessVersion = execFileSync(bin, ['--version'], { encoding: 'utf8' }).trim();

    const spawnHarness = async (cmdArgs) => {
      child = spawn(bin, cmdArgs, { cwd: workDir, stdio: ['ignore', 'pipe', 'pipe'] });
      timer = setTimeout(() => { report.timedOut = true; child.kill(); }, opts.timeoutMs);
      child.stderr.on('data', d => { errors = (errors + d).slice(-12000); });
      createInterface({ input: child.stdout }).on('line', line => {
        output += line + '\n';
        try { events.push(JSON.parse(line)); } catch {}
      });
      const [code] = await once(child, 'close');
      return code;
    };

    if (opts.harness === 'claude') {
      const mcpConfig = resolve(opts.outDir, 'mcp-config.json');
      await writeFile(mcpConfig, JSON.stringify({ mcpServers: { [NAME]: { ...server, env } } }));
      report.model = process.env.ECHOFLOW_CLAUDE_MODEL ?? 'sonnet';
      report.exitCode = await spawnHarness([
        '-p', prompt,
        '--mcp-config', mcpConfig,
        '--strict-mcp-config',
        '--tools', '',
        '--allowedTools', 'mcp__echoflow__desktop',
        '--permission-mode', 'dontAsk',
        '--no-session-persistence',
        '--output-format', 'stream-json',
        '--verbose',
        '--model', report.model,
      ]);
    } else {
      report.model = process.env.ECHOFLOW_AGY_MODEL ?? null;
      report.exitCode = await withAgyEntry(
        agyConfigPath(),
        () => execFileSync(bin, ['mcp', 'add', ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), NAME, '--', server.command, ...server.args], { stdio: 'ignore' }),
        () => spawnHarness([
          '-p', prompt,
          '--output-format', 'stream-json',
          '--dangerously-skip-permissions',
          ...(report.model ? ['--model', report.model] : []),
        ]),
      );
    }

    await Promise.all(downloads);
    if (downloadErrors.length) throw new Error(downloadErrors.join('; '));

    const result = events.find(e => e.type === 'result' || e.event === 'result');
    report.model = events.find(e => e.type === 'system' && e.subtype === 'init')?.model ?? report.model;
    report.usage = result?.usage ?? result?.result?.usage ?? null;
    if (result?.total_cost_usd != null) report.costUsd = result.total_cost_usd;

    try {
      const verification = await verifySpreadsheet(savePath, { csvPath, sheetName: 'Resumo', format: opts.format });
      report.verification = verification;
      report.pass = Boolean(verification.pass) && Boolean(report.downloadedCsv) && !report.timedOut && report.exitCode === 0;
    } catch (verifyError) {
      report.verification = { pass: false, error: String(verifyError) };
      report.pass = false;
    }
  } catch (error) {
    report.error = String(error);
  } finally {
    clearTimeout(timer);
    child?.kill();
    await browser?.close().catch(() => {});
    await new Promise(r => fixture.close(r));
    await writeFile(resolve(opts.outDir, 'events.jsonl'), output);
    await writeFile(resolve(opts.outDir, 'stderr.txt'), errors);
    await writeFile(resolve(opts.outDir, 'trace-summary.jsonl'), normalizeEvents(events, opts.harness, 'desktop').trace.map(t => JSON.stringify(t) + '\n').join(''));
    await writeFile(resolve(opts.outDir, 'report.json'), JSON.stringify(report, null, 2));
  }

  console.log(JSON.stringify({ pass: report.pass, report: resolve(opts.outDir, 'report.json'), verification: report.verification, error: report.error }, null, 2));
  if (!report.pass) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
