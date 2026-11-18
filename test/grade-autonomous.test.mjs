import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gradeAutonomous } from '../scripts/grade-autonomous.mjs';
const bytes = Buffer.from('id,name\n1,EchoFlow\n');
const records = [
  { timestamp: '1', action: { action: 'click' }, state: { value: 'EchoFlow OK', success: 'true', result: 'SUCESSO: EchoFlow OK' } },
  { timestamp: '2', action: { action: 'download' }, state: { download: { sha256: createHash('sha256').update(bytes).digest('hex') } } },
  { timestamp: '3', action: { action: 'click' }, state: { value: '', success: 'false' } },
];
const events = [{ type: 'turn.completed' }, { type: 'item.completed', item: { type: 'mcp_tool_call', server: 'echoflow', tool: 'browser', result: { content: [] } } }];
test('independent grader requires real MCP, verified file, confirmation, reset and successful model exit', () => {
  assert.equal(gradeAutonomous(records, bytes, events, 0).success, true);
  assert.equal(gradeAutonomous([], bytes, [{ type: 'agent_message', text: 'success' }], 0).success, false);
  assert.equal(gradeAutonomous(records, Buffer.from('tampered'), events, 0).success, false);
  assert.equal(gradeAutonomous(records.slice(0, 2), bytes, events, 0).success, false);
  assert.equal(gradeAutonomous(records, bytes, [], 0).success, false);
  assert.equal(gradeAutonomous(records, bytes, events, 1).success, false);
  assert.equal(gradeAutonomous(records, bytes, [...events, { item: { type: 'command_execution' } }], 0).success, false);
});
