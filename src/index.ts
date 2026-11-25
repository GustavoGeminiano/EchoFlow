import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

function parseOwnerPids(raw: string | undefined): number[] {
  if (!raw) return [];
  const out: number[] = [];
  for (const part of raw.split(',')) {
    const pid = Number.parseInt(part.trim(), 10);
    if (Number.isInteger(pid) && pid > 1 && pid !== process.pid && !out.includes(pid)) {
      out.push(pid);
    }
  }
  return out;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code !== 'ESRCH';
  }
}

const server = createServer();
const startPpid = process.ppid;
const ownerPids = parseOwnerPids(process.env.ECHOFLOW_OWNER_PIDS);
let closed = false;
let watchdog: NodeJS.Timeout | undefined;

async function shutdown(_reason: string) {
  if (closed) return;
  closed = true;
  if (watchdog) clearInterval(watchdog);
  const hardExit = setTimeout(() => process.exit(0), 2000);
  hardExit.unref?.();
  await server.close().catch(() => {});
  process.exit(0);
}

process.stdin.on('end', () => {
  const timer = setTimeout(() => void shutdown('stdin end'), 50);
  timer.unref?.();
});
process.stdin.on('close', () => {
  const timer = setTimeout(() => void shutdown('stdin close'), 50);
  timer.unref?.();
});
process.stdout.on('error', () => void shutdown('stdout error'));
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(sig, () => void shutdown(sig));
}

watchdog = setInterval(() => {
  if (process.platform !== 'win32' && startPpid > 1 && process.ppid !== startPpid) {
    void shutdown('parent exited');
    return;
  }
  if (ownerPids.some(pid => !isPidAlive(pid))) {
    void shutdown('owner exited');
  }
}, 300);
watchdog.unref?.();

try {
  await server.connect(new StdioServerTransport());
} catch (error) {
  console.error('EchoFlow startup failed:', error);
  if (watchdog) clearInterval(watchdog);
  process.exitCode = 1;
}
