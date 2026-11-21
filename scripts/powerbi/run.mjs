import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeEvents } from '../grade-autonomous.mjs';
import { agyConfigPath, withAgyEntry } from '../harness-autonomous.mjs';
import { checkPowerBiUia, verifyPbix } from './verify.mjs';
import { resolveHarnessBinary } from '../claude-desktop-autonomous.mjs';
import { parseJsonlSafe } from '../jsonl.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_TIMEOUT_MS = 480000;
const NAME = 'echoflow';

export const LEVEL_SPECS = [
  {
    level: 1,
    id: 'L1',
    title: 'Abrir Power BI Desktop e carregar vendas.csv',
    startState: 'Power BI Desktop aberto na tela inicial ou relatório em branco.',
    goal: (ctx) =>
      `No Power BI Desktop, use "Obter dados" -> "Texto/CSV" para carregar o arquivo "${ctx.csvPath}" (tabela "vendas") no modelo de dados. Confirme que os dados foram carregados no painel de Campos/Dados e salve o arquivo em "${ctx.savePath}".`,
  },
  {
    level: 2,
    id: 'L2',
    title: 'Criar gráfico de colunas clusterizado (valor por regiao — PDF-47)',
    startState: 'Tabela "vendas" já carregada no Power BI Desktop.',
    goal: (ctx) =>
      `Crie um Gráfico de Colunas Clusterizado (Clustered Column Chart) na página do relatório. Arraste ou atribua o campo "regiao" para o Eixo X (Category/Axis) e o campo "valor" para o Eixo Y (Values). Confira visualmente que o gráfico mostra o total de valor por região e salve o arquivo em "${ctx.savePath}".`,
  },
  {
    level: 3,
    id: 'L3',
    title: 'Adicionar segmentação por produto e selecionar um item',
    startState: 'Relatório do nível anterior aberto com o gráfico de colunas.',
    goal: (ctx) =>
      `Adicione uma Segmentação de Dados (Slicer) usando o campo "produto" e selecione o produto "${ctx.slicerValue}". Salve o arquivo em "${ctx.savePath}".`,
  },
  {
    level: 4,
    id: 'L4',
    title: 'Criar medida DAX Ticket Medio e exibir em um Cartão',
    startState: 'Relatório do nível anterior aberto com o modelo "vendas".',
    goal: (ctx) =>
      `Crie uma nova medida DAX chamada "Ticket Medio" com a fórmula: Ticket Medio = DIVIDE(SUM(vendas[valor]), SUM(vendas[quantidade])) (ou DIVIDE(SUM(valor), SUM(quantidade))). Adicione um visual de Cartão (Card) exibindo a medida "Ticket Medio" e salve o arquivo em "${ctx.savePath}".`,
  },
  {
    level: 5,
    id: 'L5',
    title: 'Adicionar filtro de página e ordenar o gráfico decrescentemente',
    startState: 'Relatório do nível anterior aberto com gráfico, segmentação e cartão.',
    goal: (ctx) =>
      `Adicione um filtro no nível da página (Filters on this page) sobre a tabela "vendas" (por exemplo, filtrando "regiao" ou "quantidade"). Além disso, ordene o Gráfico de Colunas Clusterizado em ordem decrescente pelo campo "valor". Salve o arquivo em "${ctx.savePath}".`,
  },
  {
    level: 6,
    id: 'L6',
    title: 'Renomear a página e salvar o .pbix final',
    startState: 'Relatório do nível anterior completo.',
    goal: (ctx) =>
      `Renomeie a página atual do relatório para "${ctx.pageName}" e salve o arquivo final em "${ctx.savePath}".`,
  },
];

export function parsePowerBiRunArgs(argv) {
  let harness;
  let level = 'all';
  let outDir = null;
  let csvPath = resolve(root, 'fixtures/powerbi/vendas.csv');
  let pageName = 'Resumo Vendas';
  let slicerValue = 'Notebook';
  let uia = false;
  let timeoutMs = DEFAULT_TIMEOUT_MS;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--harness') harness = argv[++i];
    else if (arg === '--level') level = argv[++i];
    else if (arg === '--out') outDir = argv[++i];
    else if (arg === '--csv') csvPath = resolve(argv[++i]);
    else if (arg === '--page-name') pageName = argv[++i];
    else if (arg === '--slicer-value') slicerValue = argv[++i];
    else if (arg === '--uia') uia = true;
    else if (arg === '--timeout-ms') timeoutMs = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (!['claude', 'agy'].includes(harness)) {
    throw new Error('Usage: run.mjs --harness claude|agy --level 1..6|all [--out dir] [--csv path] [--page-name name] [--slicer-value item] [--uia]');
  }
  const levels = level === 'all'
    ? [1, 2, 3, 4, 5, 6]
    : level.split(',').map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n >= 1 && n <= 6);
  if (levels.length === 0) throw new Error(`Invalid --level: ${level}`);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 10000) throw new Error('Invalid --timeout-ms');

  return {
    harness,
    levels,
    outDir: resolve(outDir ?? `artifacts/powerbi-${harness}-${Date.now()}`),
    csvPath,
    pageName,
    slicerValue,
    uia,
    timeoutMs,
  };
}

export function buildLevelPrompt(spec, { harness, csvPath, savePath, pageName, slicerValue }) {
  const toolRef = harness === 'agy'
    ? 'the echoflow MCP server desktop tool (call_mcp_tool with ServerName echoflow and ToolName desktop)'
    : 'the echoflow desktop MCP tool (mcp__echoflow__desktop)';
  const forbidden = harness === 'agy'
    ? 'Do not use shell, file tools, built-in browser tools, other MCP servers or subagents; the only file you may read is the echoflow tool schema.'
    : 'Do not use shell, file tools, built-in browser tools, web search, other MCP servers or subagents.';

  return [
    `This is an EchoFlow Power BI Desktop benchmark run (${spec.id}) on Windows, not a coding task.`,
    `Use ONLY ${toolRef}. ${forbidden}`,
    'On Windows, desktop open starts control immediately (no consent dialog). Use list_monitors and select_monitor if Power BI Desktop is on another monitor.',
    'Choose all clicks, drags, and keyboard inputs from the screenshots and optional UIA elements/marks you observe; no coordinates are provided.',
    `Start state: ${spec.startState}`,
    `Goal (pt-BR): ${spec.goal({ csvPath, savePath, pageName, slicerValue })}`,
    `Make sure the .pbix file is saved to "${savePath}" before stopping.`,
    'Finally stop the desktop session and summarize only what you actually observed.',
  ].join(' ');
}

async function runSingleLevel(spec, opts) {
  const levelDir = resolve(opts.outDir, `level-${spec.level}`);
  const workDir = resolve(levelDir, 'workspace');
  const auditDir = resolve(levelDir, 'desktop');
  const savePath = resolve(levelDir, `vendas-l${spec.level}.pbix`);
  await mkdir(workDir, { recursive: true });
  await mkdir(auditDir, { recursive: true });

  const prompt = buildLevelPrompt(spec, {
    harness: opts.harness,
    csvPath: opts.csvPath,
    savePath,
    pageName: opts.pageName,
    slicerValue: opts.slicerValue,
  });
  await writeFile(resolve(levelDir, 'prompt.txt'), prompt, 'utf8');

  const env = {
    ECHOFLOW_DESKTOP: '1',
    ECHOFLOW_AUDIT_DIR: auditDir,
    ECHOFLOW_HARNESS: `${opts.harness}-powerbi-${spec.id.toLowerCase()}`,
  };
  const server = { command: process.execPath, args: [resolve(root, 'dist/index.js')] };
  const { command: bin } = resolveHarnessBinary(opts.harness);

  const events = [];
  let output = '';
  let errors = '';
  let child;
  let timer;

  const report = {
    timestamp: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    harness: opts.harness,
    harnessVersion: null,
    model: null,
    level: spec.level,
    levelId: spec.id,
    title: spec.title,
    savePath,
    exitCode: null,
    timedOut: false,
    error: null,
    pass: false,
    verification: null,
    uiaFallback: null,
  };

  try {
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
      const mcpConfig = resolve(levelDir, 'mcp-config.json');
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

    const result = events.find(e => e.type === 'result' || e.event === 'result');
    report.model = events.find(e => e.type === 'system' && e.subtype === 'init')?.model ?? report.model;
    report.usage = result?.usage ?? result?.result?.usage ?? null;
    if (result?.total_cost_usd != null) report.costUsd = result.total_cost_usd;

    try {
      const checkLevels = Array.from({ length: spec.level }, (_, i) => i + 1);
      const verification = await verifyPbix(savePath, {
        levels: checkLevels,
        slicerValue: opts.slicerValue,
        pageName: opts.pageName,
      });
      report.verification = verification;
      report.pass = Boolean(verification.levels[spec.id]?.pass) && !report.timedOut && report.exitCode === 0;
    } catch (verifyError) {
      report.verification = { pass: false, error: String(verifyError) };
      report.pass = false;
    }

    if (opts.uia) {
      report.uiaFallback = await checkPowerBiUia();
    }
  } catch (error) {
    report.error = String(error);
  } finally {
    clearTimeout(timer);
    child?.kill();
    await writeFile(resolve(levelDir, 'events.jsonl'), output);
    await writeFile(resolve(levelDir, 'stderr.txt'), errors);
    await writeFile(resolve(levelDir, 'trace-summary.jsonl'), normalizeEvents(events, opts.harness, 'desktop').trace.map(t => JSON.stringify(t) + '\n').join(''));
    const text = await readFile(resolve(auditDir, 'desktop.jsonl'), 'utf8').catch(() => '');
    const records = parseJsonlSafe(text);
    report.steps = records.length;
    report.screenshotsCount = new Set(records.filter(r => r.ok && r.after).map(r => r.after)).size;
    await writeFile(resolve(levelDir, 'report.json'), JSON.stringify(report, null, 2));
  }

  return report;
}

async function main() {
  const opts = parsePowerBiRunArgs(process.argv.slice(2));
  if (process.platform !== 'win32') {
    throw new Error('Power BI Desktop runner only supports Windows (win32)');
  }
  await mkdir(dirname(opts.outDir), { recursive: true });
  await mkdir(opts.outDir);

  const selected = LEVEL_SPECS.filter(s => opts.levels.includes(s.level));
  const reports = [];
  for (const spec of selected) {
    const r = await runSingleLevel(spec, opts);
    reports.push(r);
  }

  const summary = {
    timestamp: new Date().toISOString(),
    harness: opts.harness,
    outDir: opts.outDir,
    passed: reports.filter(r => r.pass).length,
    total: reports.length,
    allPass: reports.every(r => r.pass),
    levels: reports.map(r => ({
      level: r.levelId,
      pass: r.pass,
      savePath: r.savePath,
      details: r.verification?.levels?.[r.levelId]?.details ?? r.verification?.error ?? r.error,
    })),
  };
  await writeFile(resolve(opts.outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.allPass) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
