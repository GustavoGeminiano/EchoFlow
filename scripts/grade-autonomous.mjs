import { createHash } from 'node:crypto';
export function gradeAutonomous(records, bytes, events, exitCode) {
  const completed = events.filter(e => e.type === 'item.completed' && e.item?.type === 'mcp_tool_call'
    && e.item.server === 'echoflow' && e.item.tool === 'browser'
    && !e.item.error && e.item.result != null);
  const confirmation = records.find(r => r.state?.value === 'EchoFlow OK'
    && r.state?.success === 'true' && r.state?.result === 'SUCESSO: EchoFlow OK');
  const downloaded = records.find(r => r.action?.action === 'download' && r.state?.download);
  const reset = confirmation && records.find(r => r.timestamp >= confirmation.timestamp
    && r.action?.action === 'click' && r.state?.value === '' && r.state?.success === 'false');
  const criteria = {
    modelExitedSuccessfully: exitCode === 0,
    turnCompleted: events.some(e => e.type === 'turn.completed'),
    actualMcpCalls: completed.length > 0,
    formConfirmed: Boolean(confirmation),
    exactDownload: Boolean(bytes?.equals(Buffer.from('id,name\n1,EchoFlow\n'))),
    downloadHashMatches: Boolean(bytes && downloaded?.state.download.sha256 === createHash('sha256').update(bytes).digest('hex')),
    resetObserved: Boolean(reset),
    noShellCommands: !events.some(e => e.item?.type === 'command_execution'),
  };
  return { success: Object.values(criteria).every(Boolean), criteria, mcpCalls: completed.length };
}
