import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseJsonlSafe } from './jsonl.mjs';

function roundOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

export function summarizeReport(id, report, extra = {}) {
  const steps = Array.isArray(report.steps)
    ? report.steps.length
    : (report.totalSteps ?? report.steps ?? 0);

  let mode = 'playwright-browser (determinístico)';
  if (report.openState?.backend) {
    mode = report.openState.backend + (report.autonomousModel ? (report.dualMonitor ? ' (autônomo, 2 telas)' : ' (autônomo)') : '');
  } else if (report.autonomousModel && report.desktopInput) {
    mode = (report.platform === 'win32' ? 'win32-user32' : 'xdg-desktop-portal') + (report.dualMonitor ? ' (autônomo, 2 telas)' : ' (autônomo)');
  } else if (report.autonomousModel) {
    mode = 'playwright-browser (autônomo)';
  }

  const harness = report.harness ?? extra.harness ?? 'desktop-acceptance';
  const scale = report.platform === 'win32' && report.display?.devicePixelRatio
    ? `${report.display.devicePixelRatio}x (${report.display.width}x${report.display.height})`
    : report.display?.portalScaleX
    ? `${report.display.portalScaleX}x (${report.display.logicalWidth}x${report.display.logicalHeight})`
    : 'n/a';

  let avgActionMs = null;
  let totalDurationMs = null;

  if (Array.isArray(report.steps) && report.steps.length > 0) {
    const durations = report.steps.map(s => s.durationMs).filter(n => typeof n === 'number');
    if (durations.length > 0) {
      totalDurationMs = roundOrNull(durations.reduce((sum, n) => sum + n, 0));
      avgActionMs = roundOrNull(totalDurationMs / durations.length);
    }
  } else if (Array.isArray(extra.auditRecords) && extra.auditRecords.length > 0) {
    const durations = extra.auditRecords.map(r => r.durationMs).filter(n => typeof n === 'number');
    if (durations.length > 0) {
      totalDurationMs = roundOrNull(durations.reduce((sum, n) => sum + n, 0));
      avgActionMs = report.latency?.avgMs != null
        ? roundOrNull(report.latency.avgMs)
        : roundOrNull(totalDurationMs / durations.length);
    }
  } else if (report.latency?.count > 0) {
    avgActionMs = roundOrNull(report.latency.avgMs);
    totalDurationMs = roundOrNull((report.latency.openDurationMs ?? 0) + (report.latency.avgMs ?? 0) * report.latency.count);
  }

  return {
    id,
    timestamp: report.timestamp ?? null,
    harness,
    mode,
    platform: report.platform ?? 'unknown',
    scale,
    success: Boolean(report.success),
    steps,
    totalDurationMs,
    avgActionMs,
    // Claude reports cache reads/writes outside input_tokens; agy reports cache_read_tokens separately.
    inputTokens: report.usage?.input_tokens == null ? null : report.usage.input_tokens
      + (report.usage.cache_creation_input_tokens ?? 0) + (report.usage.cache_read_input_tokens ?? 0) + (report.usage.cache_read_tokens ?? 0),
    outputTokens: report.usage?.output_tokens ?? null,
    costUsd: typeof report.costUsd === 'number' ? report.costUsd : null,
  };
}

export function buildMetricsMarkdown(rows) {
  const header = [
    '| Execução | Data (UTC) | Harness / Runner | Modo / Backend | SO / Escala | Sucesso | Passos | Tempo (s) | Latência média (ms) | Tokens (in/out) | Custo (USD) |',
    '| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |',
  ];
  const body = rows.map(row => {
    const date = row.timestamp ? row.timestamp.slice(0, 19).replace('T', ' ') : '-';
    const osScale = row.scale !== 'n/a' ? `${row.platform} (${row.scale})` : row.platform;
    const status = row.success ? 'Sim' : 'Não';
    const timeSec = row.totalDurationMs != null ? (row.totalDurationMs / 1000).toFixed(2) : '-';
    const avgMs = row.avgActionMs != null ? String(row.avgActionMs) : '-';
    const tokens = row.inputTokens != null ? `${row.inputTokens} / ${row.outputTokens ?? 0}` : '-';
    const cost = row.costUsd != null ? row.costUsd.toFixed(4) : 'n/a';
    return `| ${row.id} | ${date} | ${row.harness} | ${row.mode} | ${osScale} | ${status} | ${row.steps} | ${timeSec} | ${avgMs} | ${tokens} | ${cost} |`;
  });
  return [...header, ...body].join('\n');
}

export async function collectEvidenceMetrics(rootDir = fileURLToPath(new URL('../', import.meta.url))) {
  const readJson = async rel => JSON.parse(await readFile(resolve(rootDir, rel), 'utf8'));
  const readJsonl = async rel => {
    const text = await readFile(resolve(rootDir, rel), 'utf8').catch(() => '');
    return parseJsonlSafe(text);
  };

  const codexDeterministic = await readJson('docs/evidence/codex-ubuntu/report.json');
  const codexBlocked = await readJson('docs/evidence/codex-autonomous-ubuntu/blocked-attempt.json');
  const codexAutonomous = await readJson('docs/evidence/codex-autonomous-ubuntu/report.json');
  const codexBrowserLog = await readJsonl('docs/evidence/codex-autonomous-ubuntu/browser.jsonl');
  const desktop100 = await readJson('docs/evidence/desktop-ubuntu/report.json');
  const desktop100Log = await readJsonl('docs/evidence/desktop-ubuntu/desktop.jsonl');
  const desktop125 = await readJson('docs/evidence/desktop-ubuntu/report-scale-125.json');

  const nativeAutonomous = await readJson('docs/evidence/codex-desktop-autonomous-ubuntu/report.json');
  const nativeAutonomousLog = await readJsonl('docs/evidence/codex-desktop-autonomous-ubuntu/desktop.jsonl');

  const preStopDesktop100 = desktop100Log.filter(r => r.action !== 'stop' && r.action !== 'close' && r.ok);

  const rows = [
    summarizeReport('codex-ubuntu', codexDeterministic),
    summarizeReport('codex-autonomous-blocked', codexBlocked),
    summarizeReport('codex-autonomous-ubuntu', codexAutonomous, { auditRecords: codexBrowserLog }),
    summarizeReport('desktop-ubuntu-100', desktop100, { auditRecords: preStopDesktop100 }),
    summarizeReport('desktop-ubuntu-125', desktop125),
    summarizeReport('codex-desktop-autonomous-ubuntu', nativeAutonomous, {auditRecords:nativeAutonomousLog}),
  ];

  const repeat = await readJson('docs/evidence/codex-desktop-repeatability-ubuntu/report.json');
  for (const attempt of repeat.attempts) {
    const base = `docs/evidence/codex-desktop-repeatability-ubuntu/${attempt.directory}`;
    rows.push(summarizeReport(`desktop-repeat-${String(attempt.index).padStart(2, '0')}`,
      await readJson(`${base}/report.json`), { auditRecords: await readJsonl(`${base}/desktop.jsonl`) }));
  }
  const dual = await readJson('docs/evidence/codex-dual-monitor-autonomous-ubuntu/report.json');
  rows.push(summarizeReport('codex-dual-autonomous-ubuntu', dual, {auditRecords:await readJsonl('docs/evidence/codex-dual-monitor-autonomous-ubuntu/desktop.jsonl')}));
  const dualRepeat = await readJson('docs/evidence/codex-dual-monitor-repeatability-ubuntu/report.json');
  for (const attempt of dualRepeat.attempts) {
    const base = `docs/evidence/codex-dual-monitor-repeatability-ubuntu/${attempt.directory}`;
    rows.push(summarizeReport(`dual-repeat-${String(attempt.index).padStart(2, '0')}`,
      await readJson(`${base}/report.json`), {auditRecords: await readJsonl(`${base}/desktop.jsonl`)}));
  }
  // Windows guided desktop suite (20 targets) per monitor.
  for (const tag of ['monitor0-100', 'monitor1-150']) {
    const report = await readJson(`docs/evidence/desktop-windows/report-${tag}.json`).catch(() => null);
    if (report) rows.push(summarizeReport(`desktop-windows-${tag}`, report));
  }
  // Claude Code / Antigravity real-desktop batteries.
  for (const [prefix, base] of [
    ['claude-desktop-win', 'docs/evidence/claude-desktop-windows'],
    ['agy-desktop-win', 'docs/evidence/agy-desktop-windows'],
    ['agy-desktop-ubuntu', 'docs/evidence/agy-desktop-ubuntu'],
  ]) {
    const battery = await readJson(`${base}/report.json`).catch(() => null);
    for (const attempt of battery?.attempts ?? []) {
      const dir = `${base}/${attempt.directory}`;
      const report = await readJson(`${dir}/report.json`).catch(() => null);
      if (report) rows.push(summarizeReport(`${prefix}-${String(attempt.index).padStart(2, '0')}`, report,
        { auditRecords: (await readJsonl(`${dir}/desktop.jsonl`)).filter(r => r.ok && r.action !== 'open') }));
    }
  }
  // Claude Code / Antigravity browser batteries (scripts/desktop-repeatability.mjs --harness X); optional until published.
  for (const [prefix, base] of [['claude-browser-win', 'docs/evidence/claude-browser-windows'], ['agy-browser-win', 'docs/evidence/agy-browser-windows']]) {
    const battery = await readJson(`${base}/report.json`).catch(() => null);
    for (const attempt of battery?.attempts ?? []) {
      const dir = `${base}/${attempt.directory}`;
      const report = await readJson(`${dir}/report.json`).catch(() => null);
      if (report) rows.push(summarizeReport(`${prefix}-${String(attempt.index).padStart(2, '0')}`, report,
        { auditRecords: await readJsonl(`${dir}/browser.jsonl`) }));
    }
  }
  return { rows, markdown: buildMetricsMarkdown(rows) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await collectEvidenceMetrics();
  console.log(JSON.stringify(result.rows, null, 2));
  console.log('\n' + result.markdown);
}
