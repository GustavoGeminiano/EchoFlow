import { createHash } from 'node:crypto';

const ECHOFLOW_TOOL = 'mcp__echoflow__browser';
// Reading the MCP tool schema that agy itself materialises is legit; any other path is foreign.
const AGY_SCHEMA_PATH = /^(?:file:\/\/\/?)?(?:[a-z]:)?(?:\/[^/]+)*\/\.gemini\/antigravity-cli\/mcp\/echoflow\/[^/]+$/i;
const agyReadAllowed = parameters => {
  const paths = Object.values(parameters ?? {}).filter(v => typeof v === 'string');
  return paths.length > 0 && paths.every(p => {
    const n = p.replaceAll('\\', '/');
    return !n.split('/').includes('..') && AGY_SCHEMA_PATH.test(n);
  });
};

// Each normalizer returns { echoflowCalls, turnCompleted, foreignTools, trace }.
// trace has tool names only (no paths, no ids) so it is publishable.
const normalizers = {
  codex(events) {
    const calls = events.filter(e => e.type === 'item.completed' && e.item?.type === 'mcp_tool_call'
      && e.item.server === 'echoflow' && e.item.tool === 'browser' && !e.item.error && e.item.result != null);
    return {
      echoflowCalls: calls.length,
      turnCompleted: events.some(e => e.type === 'turn.completed'),
      foreignTools: events.filter(e => e.item?.type === 'command_execution').map(() => 'command_execution'),
      trace: events.filter(e => e.type === 'item.completed' && e.item?.type === 'mcp_tool_call')
        .map(e => ({ tool: e.item.tool, server: e.item.server, ok: !e.item.error && e.item.result != null })),
    };
  },
  claude(events) {
    const results = new Map();
    for (const e of events) if (e.type === 'user') for (const b of e.message?.content ?? [])
      if (b.type === 'tool_result') results.set(b.tool_use_id, !b.is_error);
    const trace = [];
    for (const e of events) if (e.type === 'assistant') for (const b of e.message?.content ?? [])
      if (b.type === 'tool_use') {
        const mcp = /^mcp__(.+?)__(.+)$/.exec(b.name);
        trace.push({ tool: mcp ? mcp[2] : b.name, server: mcp ? mcp[1] : null, ok: results.get(b.id) === true, name: b.name });
      }
    const result = events.find(e => e.type === 'result');
    return {
      echoflowCalls: trace.filter(t => t.name === ECHOFLOW_TOOL && t.ok).length,
      turnCompleted: result?.subtype === 'success' && result.is_error === false,
      foreignTools: trace.filter(t => t.name !== ECHOFLOW_TOOL && t.name !== 'ToolSearch').map(t => t.name),
      trace: trace.map(({ name, ...t }) => t),
    };
  },
  agy(events) {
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
      const isEchoflow = s.tool_name === 'call_mcp_tool' && p?.ServerName === 'echoflow' && p?.ToolName === 'browser';
      const isMcp = s.tool_name === 'call_mcp_tool';
      trace.push({ tool: isMcp ? p?.ToolName ?? 'call_mcp_tool' : s.tool_name, server: isMcp ? p?.ServerName ?? null : null, ok });
      if (isEchoflow) continue;
      if (s.tool_name === 'read_file' && agyReadAllowed(p)) continue;
      foreignTools.push(isMcp ? `call_mcp_tool:${p?.ServerName}/${p?.ToolName}` : s.tool_name);
    }
    const result = events.find(e => e.event === 'result');
    return {
      echoflowCalls: [...steps.values()].filter(s => s.tool_name === 'call_mcp_tool' && s.tool_info?.parameters?.ServerName === 'echoflow'
        && s.tool_info.parameters.ToolName === 'browser' && s.state === 'DONE' && !s.error && !s.tool_info.error).length,
      turnCompleted: result?.result?.status === 'SUCCESS',
      foreignTools,
      trace,
    };
  },
};

export function normalizeEvents(events, harness = 'codex') {
  const normalize = normalizers[harness];
  if (!normalize) throw new Error(`Unknown harness: ${harness}`);
  return normalize(events);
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
