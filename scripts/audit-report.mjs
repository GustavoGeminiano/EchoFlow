// Reads an existing desktop.jsonl and shows where the time went. Read-only: it never opens a desktop session.
// Usage: npm run audit:report -- <folder or desktop.jsonl> [--json]
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const round = value => Math.round(value);

function summarizeSession(records) {
  const end = r => Date.parse(r.endedAt ?? r.timestamp);
  const duration = r => Math.max(0, Number(r.durationMs) || 0);
  const start = r => (r.startedAt ? Date.parse(r.startedAt) : end(r) - duration(r));
  const totalMs = Math.max(...records.map(end)) - Math.min(...records.map(start));
  const toolMs = records.reduce((sum, r) => sum + duration(r), 0);
  const waits = records.filter(r => r.action === 'wait');
  const actions = {};
  for (const r of records) actions[r.action] = (actions[r.action] ?? 0) + 1;
  return {
    records: records.length,
    totalMs: round(totalMs),
    toolMs: round(toolMs),
    // Model, harness and transport time: everything outside the recorded actions.
    outsideMs: round(Math.max(0, totalMs - toolMs)),
    fixedWaits: waits.length,
    fixedWaitMs: round(waits.reduce((sum, r) => sum + duration(r), 0)),
    // Older logs have no "captured" field: there, a new file name means a new capture.
    captures: records.filter(r => r.captured ?? Boolean(r.after && r.after !== r.before)).length,
    batches: new Set(records.map(r => r.batchId).filter(Boolean)).size,
    batchedActions: records.filter(r => r.batchId).length,
    failed: records.filter(r => r.ok === false).length,
    actions,
  };
}

/** One summary per session. A session starts at each "open". */
export function summarizeAudit(text) {
  const sessions = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    let record;
    try { record = JSON.parse(line); } catch { throw new Error(`Linha ${index + 1}: JSON inválido.`); }
    if (record?.action === 'open' || !sessions.length) sessions.push([]);
    sessions[sessions.length - 1].push(record);
  });
  return sessions.map(summarizeSession);
}

export function formatReport(sessions) {
  const seconds = ms => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
  return sessions.map((s, i) => {
    const share = ms => (s.totalMs ? ` (${Math.round((ms / s.totalMs) * 100)}%)` : '');
    const list = Object.entries(s.actions).sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n}`).join(', ');
    return [
      `Sessão ${i + 1}: ${s.records} registros em ${seconds(s.totalMs)}${s.failed ? `, ${s.failed} com falha` : ''}`,
      `  Ações do EchoFlow: ${seconds(s.toolMs)}${share(s.toolMs)}`,
      `    Pausas fixas (wait): ${s.fixedWaits}, ${seconds(s.fixedWaitMs)}${share(s.fixedWaitMs)}`,
      `  Fora das ações (modelo, agente e comunicação): ${seconds(s.outsideMs)}${share(s.outsideMs)}`,
      `  Capturas registradas: ${s.captures}`,
      `  Grupos de ações (steps): ${s.batches}, com ${s.batchedActions} ações`,
      `  Por tipo: ${list}`,
    ].join('\n');
  }).join('\n\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const target = args.find(a => !a.startsWith('--'));
  try {
    if (!target) throw new Error('Uso: npm run audit:report -- <pasta ou desktop.jsonl> [--json]');
    const file = (await stat(target)).isDirectory() ? join(target, 'desktop.jsonl') : target;
    const sessions = summarizeAudit(await readFile(file, 'utf8'));
    if (!sessions.length) throw new Error('O log está vazio.');
    console.log(args.includes('--json') ? JSON.stringify(sessions, null, 2) : formatReport(sessions));
  } catch (error) {
    console.error(error.code === 'ENOENT' ? `Arquivo não encontrado: ${error.path}` : error.message);
    process.exitCode = 1;
  }
}
