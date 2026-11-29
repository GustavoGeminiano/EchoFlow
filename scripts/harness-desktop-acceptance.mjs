import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createAcceptanceServer } from './acceptance-server.mjs';
import { prepareDesktopScenario } from './desktop-autonomous-scenario.mjs';
import { gradeDualHarnessDesktop, gradeHarnessDesktop, sliceNewAuditRecords } from './grade-harness-desktop.mjs';

const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Builds the objective prompt for an interactive desktop harness session. */
export function buildInteractiveDesktopPrompt({ dual = false, harnessName = 'antigravity', platform = process.platform } = {}) {
  const isWin = platform === 'win32';
  const osLabel = isWin ? 'Windows' : 'Ubuntu';
  const scope = dual
    ? `This is a real two-monitor EchoFlow acceptance run on ${osLabel}, not a coding task. Two local fixture windows are already visible, one on EACH physical monitor, labelled with their screen connector names. Goal: in BOTH windows separately, fill the confirmation field with exactly EchoFlow OK, confirm and observe the visible success, download that window's sample CSV through its visible link, then reset and observe the empty initial state. Finally call action="stop" on echoflow desktop MCP.`
    : `This is a real-desktop EchoFlow acceptance run on ${osLabel}, not a coding task. The visible local EchoFlow fixture is already open. Goal: fill its confirmation field with exactly EchoFlow OK, confirm and observe the visible success, download the sample CSV using its visible link, then reset and observe the empty initial state. Finally call action="stop" on echoflow desktop MCP.`;

  const multiNote = dual
    ? ' A monitor ID is session-local; coordinates belong to its screenshot. Use select_monitor or pass monitor only AFTER action="open" succeeds.'
    : '';
  const openNote = isWin
    ? 'Always call action="open" FIRST before list_monitors, select_monitor, or any other action; open initializes the Windows session and returns the monitors list and initial screenshot.'
    : 'Always call action="open" FIRST before list_monitors, select_monitor, or any other action; open triggers the Ubuntu portal dialog and returns the authorized monitors list and initial screenshot.';
  const humanNote = isWin
    ? 'The human will not perform the task; keep mouse and keyboard free.'
    : 'Human interaction is limited to accepting the Ubuntu portal permission dialog; the human will not perform the task.';

  return `${scope} Use ONLY echoflow desktop MCP (${harnessName} session). Do not use shell, file tools, browsers/DOM tools, web search, other MCP servers or subagents. ${openNote}${multiNote} Choose your own actions and coordinates from the screenshots you receive; none are predetermined. Selecting a monitor does not focus a window: click the intended field before typing. Note that clicking the CSV download link in Chromium may open a download popup/bubble that absorbs the first click on the Reiniciar button; verify the screenshot after clicking Reiniciar and click Reiniciar a second time if the status has not returned to "Aguardando confirmação". ${humanNote} Stay within the fixture window(s); if a fixture is not visible, stop and report honestly. Do not move windows, open other apps/sites or interact with personal content. Do not read artifacts or claim you verified file bytes; the outer observer checks outcomes independently. Finish with a concise truthful summary of what you observed.`;
}

async function readPngMetadata(auditDir, records) {
  const screenshots = [];
  for (const file of new Set(records.filter(r => r.ok && r.after).map(r => r.after))) {
    if (basename(file) !== file) continue;
    const data = await readFile(resolve(auditDir, file)).catch(() => null);
    const validPng = Boolean(data && data.length > 24 && data.subarray(0, 8).equals(PNG_MAGIC));
    screenshots.push({
      file,
      validPng,
      width: validPng ? data.readUInt32BE(16) : null,
      height: validPng ? data.readUInt32BE(20) : null,
      sha256: data ? createHash('sha256').update(data).digest('hex') : null,
    });
  }
  return screenshots;
}

/** Runs the external observer for an interactive desktop harness session. */
export async function runHarnessDesktopAcceptance(options = {}) {
  const dual = options.dual ?? (process.env.ECHOFLOW_DUAL_MONITOR === '1');
  const headless = options.headless ?? (process.env.ECHOFLOW_HEADLESS === '1');
  if (!headless && !['linux', 'win32'].includes(process.platform)) {
    throw new Error('This runner supports Ubuntu Wayland and Windows desktop only');
  }
  if (!headless && dual && process.platform !== 'linux') {
    throw new Error('Dual-monitor interactive runner is currently supported on Ubuntu Wayland only');
  }

  const harnessName = options.harnessName ?? process.env.ECHOFLOW_HARNESS_NAME ?? 'antigravity';
  const expectedHarness = options.expectedHarness ?? process.env.ECHOFLOW_HARNESS ?? `${harnessName}-desktop`;
  const timeoutMs = Number(options.timeoutMs ?? process.env.ECHOFLOW_TIMEOUT_MS ?? (dual ? 420000 : 240000));
  const dir = resolve(options.dir ?? process.argv[2] ?? `artifacts/${harnessName}-desktop-${dual ? 'dual-' : ''}acceptance-${Date.now()}`);
  await mkdir(dirname(dir), { recursive: true });
  await mkdir(dir); // Refuse reusing an existing evidence directory.

  const auditDir = resolve(options.auditDir ?? process.env.ECHOFLOW_AUDIT_DIR ?? resolve(dir, 'desktop'));
  await mkdir(auditDir, { recursive: true });
  const auditFile = resolve(auditDir, 'desktop.jsonl');
  const existingJsonl = await readFile(auditFile, 'utf8').catch(() => '');
  const baselineCount = existingJsonl.trim() ? existingJsonl.trim().split('\n').filter(Boolean).length : 0;

  const observations = [];
  const downloads = [];
  const downloadErrors = [];
  const report = {
    timestamp: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    harness: expectedHarness,
    interactiveHarness: true,
    toolRestrictionVerifiedByCliTrace: false,
    autonomousModel: true,
    desktopInput: true,
    dualMonitor: dual,
    auditDir,
    success: false,
  };

  const fixture = createAcceptanceServer();
  let browser;
  let scenario = { pages: [], fixtures: [] };
  let cancelled = false;
  const abort = () => { cancelled = true; };
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);

  try {
    fixture.listen(0, '127.0.0.1');
    await once(fixture, 'listening');
    const url = `http://127.0.0.1:${fixture.address().port}/desktop`;
    browser = await chromium.launch({
      headless,
      ...(headless ? {} : { args: dual ? ['--ozone-platform=x11', '--window-size=1000,650'] : ['--start-maximized'] }),
    });
    scenario = await prepareDesktopScenario({ browser, url, dir, dual, observations, downloads, downloadErrors });
    report.fixtures = scenario.fixtures;

    const prompt = buildInteractiveDesktopPrompt({ dual, harnessName });
    const promptFile = resolve(dir, 'prompt.txt');
    await writeFile(promptFile, prompt);

    if (!options.quiet) {
      console.log(JSON.stringify({
        ready: true,
        harness: expectedHarness,
        dualMonitor: dual,
        dir,
        auditDir,
        baselineCount,
        promptFile,
        timeoutMs,
        instruction: process.platform === 'win32'
          ? `Inicie o turno no ${harnessName} com o prompt salvo em promptFile e mantenha mouse/teclado livres; esta janela aguarda até action="stop" em desktop.jsonl ou timeout.`
          : `Inicie o turno no ${harnessName} com o prompt salvo em promptFile e aceite o diálogo Ubuntu; esta janela aguarda até action="stop" em desktop.jsonl ou timeout.`,
      }, null, 2));
    }

    const readyWork = options.onReady
      ? Promise.resolve(options.onReady({ dir, auditDir, url, pages: scenario.pages, fixtures: scenario.fixtures, promptFile, prompt }))
      : null;

    const deadline = Date.now() + timeoutMs;
    while (!cancelled) {
      if (Date.now() >= deadline) {
        report.timedOut = true;
        break;
      }
      const text = await readFile(auditFile, 'utf8').catch(() => '');
      const records = sliceNewAuditRecords(text, baselineCount);
      const openIdx = records.findIndex(r => r.ok === true && r.action === 'open');
      if (openIdx >= 0 && records.some((r, i) => i > openIdx && r.ok === true && r.action === 'stop')) {
        break;
      }
      await delay(options.pollMs ?? 500);
    }
    if (readyWork) await readyWork;

    await Promise.all(scenario.pages.map(page => page.evaluate(() => new Promise(r => setTimeout(r, 150))).catch(() => {})));
    await Promise.all(scenario.fixtures.map(f => f.getFinalBounds?.().catch(() => {})));
    await Promise.all(downloads);
    if (downloadErrors.length) throw new Error(downloadErrors.join('; '));
  } catch (error) {
    report.error = String(error);
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
    await browser?.close().catch(() => {});
    await new Promise(r => fixture.close(r));
    report.cancelled = cancelled;

    const finalJsonl = await readFile(auditFile, 'utf8').catch(() => '');
    const records = sliceNewAuditRecords(finalJsonl, baselineCount);
    await writeFile(resolve(dir, 'desktop.jsonl'), records.map(r => JSON.stringify(r)).join('\n') + (records.length ? '\n' : ''));
    await writeFile(resolve(dir, 'observations.json'), JSON.stringify(observations, null, 2));

    const screenshots = await readPngMetadata(auditDir, records);
    const proof = { records, observations, screenshots, harness: expectedHarness };
    if (dual) {
      const bytesByFixture = Object.fromEntries(await Promise.all(
        scenario.fixtures.map(async f => [f.id, await readFile(resolve(dir, f.filename)).catch(() => null)])));
      Object.assign(report, gradeDualHarnessDesktop({ ...proof, fixtures: scenario.fixtures, bytesByFixture }));
    } else {
      const bytes = await readFile(resolve(dir, 'echoflow-sample.csv')).catch(() => null);
      Object.assign(report, gradeHarnessDesktop({ ...proof, bytes }));
    }
    if (report.error || report.cancelled || report.timedOut) report.success = false;
    report.openState = records.find(r => r.ok && r.action === 'open')?.result ?? null;
    report.screenshots = screenshots;
    await writeFile(resolve(dir, 'report.json'), JSON.stringify(report, null, 2));
  }

  return { report, dir, auditDir, reportPath: resolve(dir, 'report.json') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { report, reportPath } = await runHarnessDesktopAcceptance();
  console.log(JSON.stringify({
    success: report.success,
    report: reportPath,
    criteria: report.criteria,
    error: report.error,
  }));
  if (!report.success) process.exitCode = 1;
}
