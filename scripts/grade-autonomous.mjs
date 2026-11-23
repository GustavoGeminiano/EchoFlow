import { createHash } from 'node:crypto';

// Reading the MCP tool schema that agy itself materialises is legit; any other path is foreign.
const AGY_SCHEMA_PATH = /^(?:file:\/\/\/?)?(?:[a-z]:)?(?:\/[^/]+)*\/\.gemini\/antigravity-cli\/mcp\/echoflow\/[^/]+$/i;
// Rule v2 (20/11/2026, set before any desktop battery): agy shows MCP images to the model by saving them as
// brain/<conversation>/.system_generated/steps/<n>/media_<k>.png; re-reading those is observation, not a shortcut.
const AGY_MEDIA_PATH = /^(?:file:\/\/\/?)?(?:[a-z]:)?(?:\/[^/]+)*\/\.gemini\/antigravity-cli\/brain\/[0-9a-f-]+\/\.system_generated\/steps\/\d+\/media_\d+\.(?:png|jpe?g)$/i;
const agyReadAllowed = parameters => {
  const paths = Object.values(parameters ?? {}).filter(v => typeof v === 'string');
  return paths.length > 0 && paths.every(p => {
    const n = p.replaceAll('\\', '/');
    return !n.split('/').includes('..') && (AGY_SCHEMA_PATH.test(n) || AGY_MEDIA_PATH.test(n));
  });
};

// Each normalizer returns { echoflowCalls, calls, turnCompleted, foreignTools, trace }; calls = arguments of successful echoflow/<tool> calls in order.
// trace has tool names only (no paths, no ids) so it is publishable.
const normalizers = {
  codex(events, tool) {
    const calls = events.filter(e => e.type === 'item.completed' && e.item?.type === 'mcp_tool_call'
      && e.item.server === 'echoflow' && e.item.tool === tool && !e.item.error && e.item.result != null);
    return {
      echoflowCalls: calls.length,
      calls: calls.map(e => e.item.arguments),
      turnCompleted: events.some(e => e.type === 'turn.completed'),
      foreignTools: events.filter(e => e.item?.type === 'command_execution').map(() => 'command_execution'),
      trace: events.filter(e => e.type === 'item.completed' && e.item?.type === 'mcp_tool_call')
        .map(e => ({ tool: e.item.tool, server: e.item.server, ok: !e.item.error && e.item.result != null })),
    };
  },
  claude(events, tool) {
    const ECHOFLOW_TOOL = `mcp__echoflow__${tool}`;
    // target_act (opt-in hybrid executor) drives the same desktop session, so it is not a foreign tool.
    const companion = tool === 'desktop' ? 'mcp__echoflow__target_act' : null;
    const results = new Map();
    for (const e of events) if (e.type === 'user') for (const b of e.message?.content ?? [])
      if (b.type === 'tool_result') results.set(b.tool_use_id, !b.is_error);
    const trace = [];
    for (const e of events) if (e.type === 'assistant') for (const b of e.message?.content ?? [])
      if (b.type === 'tool_use') {
        const mcp = /^mcp__(.+?)__(.+)$/.exec(b.name);
        trace.push({ tool: mcp ? mcp[2] : b.name, server: mcp ? mcp[1] : null, ok: results.get(b.id) === true, name: b.name, input: b.input });
      }
    const result = events.find(e => e.type === 'result');
    return {
      echoflowCalls: trace.filter(t => (t.name === ECHOFLOW_TOOL || t.name === companion) && t.ok).length,
      calls: trace.filter(t => t.name === ECHOFLOW_TOOL && t.ok).map(t => t.input),
      turnCompleted: result?.subtype === 'success' && result.is_error === false,
      foreignTools: trace.filter(t => t.name !== ECHOFLOW_TOOL && t.name !== companion && t.name !== 'ToolSearch').map(t => t.name),
      trace: trace.map(({ name, input, ...t }) => t),
    };
  },
  agy(events, tool) {
    const steps = new Map(); // step_index -> latest tool step (ACTIVE then DONE)
    for (const e of events) {
      const s = e.event === 'step_update' ? e.step_update : null;
      if (s?.tool_name) steps.set(s.step_index ?? steps.size, s);
    }
    const trace = [];
    const foreignTools = [];
    for (const s of steps.values()) {
      const p = s.tool_info?.parameters;
      const ok = s.state === 'DONE' && !s.error && !s.tool_info?.error;
      const isEchoflow = s.tool_name === 'call_mcp_tool' && p?.ServerName === 'echoflow'
        && (p?.ToolName === tool || (tool === 'desktop' && p?.ToolName === 'target_act'));
      const isMcp = s.tool_name === 'call_mcp_tool';
      trace.push({ tool: isMcp ? p?.ToolName ?? 'call_mcp_tool' : s.tool_name, server: isMcp ? p?.ServerName ?? null : null, ok });
      if (isEchoflow) continue;
      if (s.tool_name === 'read_file' && agyReadAllowed(p)) continue;
      foreignTools.push(isMcp ? `call_mcp_tool:${p?.ServerName}/${p?.ToolName}` : s.tool_name);
    }
    const result = events.find(e => e.event === 'result');
    const done = [...steps.values()].filter(s => s.tool_name === 'call_mcp_tool' && s.tool_info?.parameters?.ServerName === 'echoflow'
      && (s.tool_info.parameters.ToolName === tool || (tool === 'desktop' && s.tool_info.parameters.ToolName === 'target_act'))
      && s.state === 'DONE' && !s.error && !s.tool_info.error);
    return {
      echoflowCalls: done.length,
      calls: done.filter(s => s.tool_info.parameters.ToolName === tool).map(s => s.tool_info.parameters.Arguments),
      turnCompleted: result?.result?.status === 'SUCCESS',
      foreignTools,
      trace,
    };
  },
};

export function normalizeEvents(events, harness = 'codex', tool = 'browser') {
  const normalize = normalizers[harness];
  if (!normalize) throw new Error(`Unknown harness: ${harness}`);
  return normalize(events, tool);
}

export function gradeAutonomous(records, bytes, events, exitCode, harness = 'codex') {
  const run = normalizeEvents(events, harness);
  const confirmation = records.find(r => r.state?.value === 'EchoFlow OK'
    && r.state?.success === 'true' && r.state?.result === 'SUCESSO: EchoFlow OK');
  const downloaded = records.find(r => r.action?.action === 'download' && r.state?.download);
  const reset = confirmation && records.find(r => r.timestamp >= confirmation.timestamp
    && r.action?.action === 'click' && r.state?.value === '' && r.state?.success === 'false');
  const criteria = {
    modelExitedSuccessfully: exitCode === 0,
    turnCompleted: run.turnCompleted,
    actualMcpCalls: run.echoflowCalls > 0,
    formConfirmed: Boolean(confirmation),
    exactDownload: Boolean(bytes?.equals(Buffer.from('id,name\n1,EchoFlow\n'))),
    downloadHashMatches: Boolean(bytes && downloaded?.state.download.sha256 === createHash('sha256').update(bytes).digest('hex')),
    resetObserved: Boolean(reset),
    noForeignTools: run.foreignTools.length === 0,
  };
  return { success: Object.values(criteria).every(Boolean), criteria, mcpCalls: run.echoflowCalls, foreignTools: run.foreignTools };
}
