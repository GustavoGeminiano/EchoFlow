import { createHash } from 'node:crypto';
import { normalizeEvents } from './grade-autonomous.mjs';

const successCall = e => e.type === 'item.completed' && e.item?.type === 'mcp_tool_call'
  && e.item.server === 'echoflow' && e.item.tool === 'desktop'
  && e.item.status === 'completed' && !e.item.error && e.item.result != null
  && e.item.result.isError !== true;
const signature = a => JSON.stringify(Object.fromEntries(Object.entries(a ?? {}).sort(([a],[b]) => a.localeCompare(b))));

// Uses the outer observer and actual artifact bytes; never grades the model's final prose.
export function gradeDesktopAutonomous({ records, observations, bytes, events, exitCode, screenshots, harness = 'codex' }) {
  // Codex keeps its original checks; Claude Code / agy go through the shared per-harness normalizer.
  const run = harness === 'codex' ? null : normalizeEvents(events, harness, 'desktop');
  const calls = run ? run.calls.map(a => ({ arguments: a })) : events.filter(successCall).map(e => e.item);
  const successfulAudit = records.filter(r => r.ok);
  const input = successfulAudit.filter(r => !['stop','close'].includes(r.action));
  const confirmed = observations.findIndex(o => o.kind === 'confirmed'
    && o.value === 'EchoFlow OK' && o.success === 'true' && o.result === 'SUCESSO: EchoFlow OK');
  const downloaded = observations.findIndex((o,i) => i > confirmed && o.kind === 'download'
    && o.sha256 === createHash('sha256').update(bytes ?? Buffer.alloc(0)).digest('hex'));
  const reset = observations.findIndex((o,i) => i > downloaded && o.kind === 'reset'
    && o.value === '' && o.success === 'false' && o.result === 'Aguardando confirmação');
  const modelActions = calls.map(c => c.arguments?.action);
  const capturedFrames = input.filter(r => r.captured !== false);
  const frameNames = capturedFrames.map(r => r.after);
  const criteria = {
    modelExitedSuccessfully: exitCode === 0 && (run ? run.turnCompleted : events.some(e => e.type === 'turn.completed')),
    desktopMcpCalls: calls.length > 0 && ['open','click','type'].every(a => modelActions.includes(a)),
    inputGranted: input.some(r => r.action === 'open' && r.result?.inputGranted === true && r.result?.grantedDevices === 3),
    auditedModelActions: successfulAudit.length > 0 && successfulAudit.length === calls.length
      && successfulAudit.every((r,i) => signature(calls[i].arguments) === signature(r.params)),
    freshScreenshots: capturedFrames.length > 0 && new Set(frameNames).size === frameNames.length
      && capturedFrames.every(r => screenshots?.some(s => s.file === r.after && (s.validImage ?? s.validPng) === true
        && s.width === r.result?.width && s.height === r.result?.height)),
    formConfirmed: confirmed >= 0,
    exactDownload: confirmed >= 0 && downloaded > confirmed && Boolean(bytes?.equals(Buffer.from('id,name\n1,EchoFlow\n'))),
    resetObserved: downloaded > confirmed && reset > downloaded,
    modelStoppedSession: records.some(r => r.ok && r.action === 'stop') && modelActions.includes('stop'),
    onlyDesktopTools: run ? run.foreignTools.length === 0 : !events.some(e => e.item?.type === 'command_execution' || e.item?.type === 'file_change'
      || e.item?.type === 'web_search' || e.item?.type === 'collab_tool_call'
      || (e.item?.type === 'mcp_tool_call' && (e.item.server !== 'echoflow' || e.item.tool !== 'desktop'))),
  };
  const durations = input.filter(r => r.action !== 'open').map(r => r.durationMs).filter(Number.isFinite).sort((a,b) => a-b);
  const latency = { count:durations.length, openDurationMs:input.find(r=>r.action==='open')?.durationMs??null,
    minMs:durations[0]??null, avgMs:durations.length?Math.round(durations.reduce((a,b)=>a+b,0)/durations.length):null,
    p95Ms:durations.length?durations[Math.floor((durations.length-1)*.95)]:null, maxMs:durations.at(-1)??null };
  return { success: Object.values(criteria).every(Boolean), criteria, mcpCalls: calls.length, steps: records.length,
    foreignTools: run?.foreignTools ?? [],
    failedOpenAttempts:records.filter(r=>r.action==='open' && !r.ok).length, latency };
}
