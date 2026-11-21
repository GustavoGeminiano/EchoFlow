import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gradeAutonomous } from '../scripts/grade-autonomous.mjs';
import { withAgyEntry } from '../scripts/harness-autonomous.mjs';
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

const claudeEvents = (tools = [], result = { type: 'result', subtype: 'success', is_error: false }) => [
  { type: 'system', subtype: 'init' },
  ...tools.flatMap(([name, isError], i) => [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${i}`, name, input: {} }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'x', is_error: isError ?? false }] } },
  ]),
  result,
];
const browser = ['mcp__echoflow__browser'];
test('claude: success, ToolSearch allowed, foreign tools and errors fail', () => {
  const grade = ev => gradeAutonomous(records, bytes, ev, 0, 'claude');
  assert.equal(grade(claudeEvents([['ToolSearch'], browser, browser])).success, true);
  assert.equal(grade(claudeEvents([browser])).mcpCalls, 1);
  assert.equal(grade(claudeEvents([browser, ['Bash']])).criteria.noForeignTools, false);
  assert.equal(grade(claudeEvents([['mcp__echoflow__diagnostics']])).criteria.noForeignTools, false);
  assert.equal(grade(claudeEvents([['mcp__echoflow__browser', true]])).criteria.actualMcpCalls, false);
  assert.equal(grade(claudeEvents([browser], { type: 'result', subtype: 'success', is_error: true })).success, false);
  assert.equal(grade(claudeEvents([browser], { type: 'result', subtype: 'error_max_turns', is_error: true })).criteria.turnCompleted, false);
});

const step = (tool_name, parameters, extra = {}) => ({ event: 'step_update', step_update: { step_index: extra.i ?? 1, state: 'DONE', step_type: 'tool', tool_name, tool_info: { name: tool_name, parameters, output: 'ok' } } });
const agyBrowser = (i = 1) => step('call_mcp_tool', { ServerName: 'echoflow', ToolName: 'browser', Arguments: '{}' }, { i });
const agyResult = { event: 'result', result: { status: 'SUCCESS' } };
test('agy: success, schema read allowed, other tools fail', () => {
  const grade = ev => gradeAutonomous(records, bytes, ev, 0, 'agy');
  const schema = 'C:\\Users\\x\\.gemini\\antigravity-cli\\mcp\\echoflow\\browser.json';
  assert.equal(grade([step('read_file', { AbsolutePath: schema }, { i: 0 }), agyBrowser(), agyResult]).success, true);
  assert.equal(grade([step('read_file', { AbsolutePath: 'C:/Users/x/.gemini/antigravity-cli/mcp/echoflow/browser.json' }, { i: 0 }), agyBrowser(), agyResult]).success, true);
  assert.equal(grade([agyBrowser(), step('browser_navigate', { Url: 'x' }, { i: 2 }), agyResult]).criteria.noForeignTools, false);
  assert.equal(grade([agyBrowser(), step('run_command', { CommandLine: 'ls' }, { i: 2 }), agyResult]).criteria.noForeignTools, false);
  assert.equal(grade([agyBrowser(), step('read_file', { AbsolutePath: 'C:\\Users\\x\\secret.txt' }, { i: 2 }), agyResult]).criteria.noForeignTools, false);
  assert.equal(grade([agyBrowser(), step('read_file', { AbsolutePath: schema + '\\..\\..\\..\\..\\secret' }, { i: 2 }), agyResult]).criteria.noForeignTools, false);
  assert.equal(grade([agyBrowser(), step('call_mcp_tool', { ServerName: 'echoflow', ToolName: 'diagnostics' }, { i: 2 }), agyResult]).criteria.noForeignTools, false);
  // Rule v2: agy's own saved MCP images are observation; other brain files are not.
  const media = 'C:/Users/x/.gemini/antigravity-cli/brain/bb6078d3-8e74-4528-8bf3-e30bba4cd03d/.system_generated/steps/7/media_0.png';
  assert.equal(grade([agyBrowser(), step('read_file', { Path: media }, { i: 2 }), agyResult]).criteria.noForeignTools, true);
  assert.equal(grade([agyBrowser(), step('read_file', { Path: media.replace('media_0.png', 'notes.md') }, { i: 2 }), agyResult]).criteria.noForeignTools, false);
  assert.equal(grade([agyBrowser()], ).criteria.turnCompleted, false);
  assert.equal(gradeAutonomous(records, bytes, [agyBrowser(), agyResult], 1, 'agy').success, false);
});

test('agy MCP config: refuse existing entry, restore exact bytes or delete', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-cfg-'));
  const file = join(dir, 'mcp_config.json');
  const original = Buffer.from('{\r\n  "mcpServers": {"other": {"command": "x"}}\r\n}  ');
  await writeFile(file, original);
  await assert.rejects(withAgyEntry(file, async () => { await writeFile(file, '{"mcpServers":{"echoflow":{}}}'); throw new Error('boom'); }, async () => 1), /boom/);
  assert.deepEqual(await readFile(file), original);
  const out = await withAgyEntry(file, () => writeFile(file, '{"mcpServers":{"echoflow":{}}}'), async () => 'ran');
  assert.equal(out, 'ran');
  assert.deepEqual(await readFile(file), original);
  await writeFile(file, '{"mcpServers":{"echoflow":{"command":"x"}}}');
  let ran = false;
  await assert.rejects(withAgyEntry(file, async () => { ran = true; }, async () => { ran = true; }), /already has/);
  assert.equal(ran, false);
  await writeFile(file, '{"mcpServers":{"echoflow":{"command":"x"}}}'); // untouched by the refusal
  assert.match(await readFile(file, 'utf8'), /"command":"x"/);
  const absent = join(dir, 'absent.json');
  await withAgyEntry(absent, () => writeFile(absent, '{"mcpServers":{"echoflow":{}}}'), async () => {});
  await assert.rejects(access(absent));
});
