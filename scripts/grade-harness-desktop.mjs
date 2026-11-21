import { createHash } from 'node:crypto';

const EXPECTED_CSV = Buffer.from('id,name\n1,EchoFlow\n');
const POST_STOP_OBSERVATION_GRACE_MS = 2000;
const within = (b, p) => Boolean(b && p && b.left >= p.x && b.top >= p.y && b.left + b.width <= p.x + p.width && b.top + b.height <= p.y + p.height);

/** Parses only audit JSONL entries appended after `baselineCount` lines, tolerating a truncated final line. */
export function sliceNewAuditRecords(jsonlText, baselineCount = 0) {
  if (typeof jsonlText !== 'string' || !jsonlText.trim()) return [];
  const lines = jsonlText
    .trim()
    .split('\n')
    .filter(Boolean)
    .slice(Math.max(0, baselineCount));
  const records = [];
  for (let i = 0; i < lines.length; i++) {
    try {
      records.push(JSON.parse(lines[i]));
    } catch (error) {
      if (i === lines.length - 1) break;
      throw error;
    }
  }
  return records;
}

function summarizeLatency(input, openRec) {
  const durations = input
    .filter(r => r.action !== 'open')
    .map(r => r.durationMs)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  return {
    count: durations.length,
    openDurationMs: openRec?.durationMs ?? null,
    minMs: durations[0] ?? null,
    avgMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
    p95Ms: durations.length ? durations[Math.floor((durations.length - 1) * 0.95)] : null,
    maxMs: durations.at(-1) ?? null,
  };
}

/** Grades a single interactive harness run against audit records, PNGs and DOM/download observations. */
export function gradeHarnessDesktop({ records = [], observations = [], bytes = null, screenshots = [], harness } = {}) {
  const successfulAudit = records.filter(r => r.ok === true);
  const input = successfulAudit.filter(r => !['stop', 'close'].includes(r.action));
  const openIdx = successfulAudit.findIndex(r => r.action === 'open' && r.result?.inputGranted === true && r.result?.grantedDevices === 3);
  const stopIdx = openIdx >= 0 ? successfulAudit.findIndex((r, i) => i > openIdx && r.action === 'stop') : -1;
  const openRec = openIdx >= 0 ? successfulAudit[openIdx] : null;
  const stopRec = stopIdx >= 0 ? successfulAudit[stopIdx] : null;

  const expectedHash = bytes ? createHash('sha256').update(bytes).digest('hex') : null;
  const confirmed = observations.findIndex(o =>
    o.kind === 'confirmed' && o.value === 'EchoFlow OK' && o.success === 'true' && o.result === 'SUCESSO: EchoFlow OK');
  const downloaded = confirmed >= 0
    ? observations.findIndex((o, i) => i > confirmed && o.kind === 'download' && expectedHash !== null && o.sha256 === expectedHash)
    : -1;
  const reset = downloaded > confirmed
    ? observations.findIndex((o, i) => i > downloaded && o.kind === 'reset' && o.value === '' && o.success === 'false' && o.result === 'Aguardando confirmação')
    : -1;

  const openMs = Date.parse(openRec?.timestamp ?? '');
  const stopMs = Date.parse(stopRec?.timestamp ?? '');
  const withinWindow = Number.isFinite(openMs) && Number.isFinite(stopMs) && stopMs >= openMs
    && confirmed >= 0 && downloaded > confirmed && reset > downloaded
    && [confirmed, downloaded, reset].every(idx => {
      const obsMs = Date.parse(observations[idx]?.timestamp ?? '');
      return Number.isFinite(obsMs) && obsMs >= openMs && obsMs <= stopMs + POST_STOP_OBSERVATION_GRACE_MS;
    });

  const capturedFrames = input.filter(r => r.captured !== false);
  const frameNames = capturedFrames.map(r => r.after);
  const criteria = {
    harnessMatched: !harness || (successfulAudit.length > 0 && successfulAudit.every(r => typeof r.harness === 'string' && r.harness.includes(harness))),
    desktopMcpCalls: input.length > 0 && ['open', 'click', 'type'].every(a => input.some(r => r.action === a)),
    inputGranted: Boolean(openRec),
    freshScreenshots: capturedFrames.length > 0
      && new Set(frameNames).size === frameNames.length
      && capturedFrames.every(r => typeof r.after === 'string' && r.after.length > 0
        && screenshots?.some(s => s.file === r.after && (s.validImage ?? s.validPng) === true
          && s.width === r.result?.width && s.height === r.result?.height)),
    formConfirmed: confirmed >= 0,
    exactDownload: confirmed >= 0 && downloaded > confirmed && Boolean(bytes?.equals(EXPECTED_CSV)),
    resetObserved: downloaded > confirmed && reset > downloaded,
    withinSessionWindow: withinWindow,
    sessionStopped: Boolean(stopRec),
  };

  return {
    success: Object.values(criteria).every(Boolean),
    criteria,
    mcpCalls: successfulAudit.length,
    failedMcpCalls: records.filter(r => !r.ok).length,
    steps: records.length,
    failedOpenAttempts: records.filter(r => r.action === 'open' && !r.ok).length,
    latency: summarizeLatency(input, openRec),
  };
}

/** Grades a dual-monitor interactive harness run across two independent fixtures and streams. */
export function gradeDualHarnessDesktop({ fixtures = [], bytesByFixture = {}, observations = [], ...proof } = {}) {
  const results = fixtures.map(f => gradeHarnessDesktop({
    ...proof,
    observations: observations.filter(o => o.fixture === f.id),
    bytes: bytesByFixture[f.id] ?? null,
  }));
  const perFixture = fixtures.map((f, i) => ({ id: f.id, success: results[i].success, criteria: results[i].criteria }));
  const records = proof.records ?? [];
  const monitors = (records.find(r => r.ok && r.action === 'open' && r.result?.inputGranted === true)
    ?? records.find(r => r.ok && r.action === 'open'))?.result?.monitors ?? [];
  const mapping = fixtures.map(f => monitors.filter(m =>
    m.position?.[0] === f.physical?.x && m.position?.[1] === f.physical?.y
    && m.logicalWidth === f.physical?.width && m.logicalHeight === f.physical?.height));

  const criteria = {
    twoIndependentFixtures: fixtures.length === 2
      && new Set(fixtures.map(f => f.id)).size === 2
      && new Set(fixtures.map(f => `${f.physical?.x},${f.physical?.y}`)).size === 2,
    bothFixturesPassed: perFixture.length === 2 && perFixture.every(f => f.success),
    twoAuthorizedScreens: monitors.length === 2
      && mapping.every(m => m.length === 1)
      && new Set(mapping.map(m => m[0]?.id)).size === 2,
    nativeInputOnBothScreens: mapping.length === 2 && mapping.every(matches =>
      matches.length === 1
      && ['click', 'type'].every(action => records.some(r => r.ok && r.action === action && r.result?.monitor === matches[0].id))),
    fixturesStayedOnTheirScreens: fixtures.length === 2
      && fixtures.every(f => within(f.initialBounds, f.physical) && within(f.finalBounds, f.physical)),
  };

  return {
    success: Object.values(criteria).every(Boolean),
    criteria,
    perFixture,
    mcpCalls: results[0]?.mcpCalls ?? 0,
    failedMcpCalls: results[0]?.failedMcpCalls ?? 0,
    steps: records.length,
    failedOpenAttempts: results[0]?.failedOpenAttempts ?? 0,
    latency: results[0]?.latency ?? null,
  };
}
