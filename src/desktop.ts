import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { appendFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { resolveProfile } from './profiles.js';

const KEY_ALIASES: Readonly<Record<string, string>> = {
  return: 'Enter', enter: 'Enter', kp_enter: 'Enter',
  esc: 'Escape', escape: 'Escape',
  tab: 'Tab',
  backspace: 'Backspace',
  del: 'Delete', delete: 'Delete',
  left: 'Left', arrowleft: 'Left',
  right: 'Right', arrowright: 'Right',
  up: 'Up', arrowup: 'Up',
  down: 'Down', arrowdown: 'Down',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp', pgup: 'PageUp', prior: 'PageUp',
  pagedown: 'PageDown', pgdn: 'PageDown', next: 'PageDown',
  ctrl: 'Control', control: 'Control', control_l: 'Control', control_r: 'Control',
  shift: 'Shift', shift_l: 'Shift', shift_r: 'Shift',
  alt: 'Alt', alt_l: 'Alt', alt_r: 'Alt',
  super: 'Super', super_l: 'Super', super_r: 'Super', meta: 'Super', win: 'Super', command: 'Super',
  space: 'Space', ' ': 'Space',
};

function normalizeKeyName(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (value === ' ') return 'Space';
  const trimmed = value.trim();
  return KEY_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}

const VALID_SPECIAL_KEYS = new Set(['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'Left', 'Up', 'Right', 'Down', 'Home', 'End', 'PageUp', 'PageDown', 'Control', 'Shift', 'Alt', 'Super', 'Space']);
const keyName = z.preprocess(
  normalizeKeyName,
  z.string().refine(k => /^[a-zA-Z0-9]$/.test(k) || VALID_SPECIAL_KEYS.has(k), 'Unsupported key'),
);
const stepActionEnum = z.enum(['move','click','double_click','right_click','click_mark','type','key','scroll','drag','wait','wait_until']);
const waitConditionEnum = z.enum(['window_title_contains', 'element_appears', 'screen_changed', 'screen_stable', 'region_changed', 'region_stable']);

const roiSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().min(8).max(3840),
  height: z.number().int().min(8).max(3840),
}).strict();

const keyUntilSchema = z.object({
  condition: waitConditionEnum,
  text: z.string().min(1).max(200).optional(),
  window: z.string().max(200).refine(s => s.trim().length > 0, 'window must not be empty').optional(),
  roi: roiSchema.optional(),
  minChangedPct: z.number().finite().min(0.1).max(100).optional(),
  stableMs: z.number().int().min(100).max(5000).optional(),
  mode: z.enum(['hold', 'pulse']).optional(),
  maxMs: z.number().int().min(200).max(15000).optional(),
  checkEveryMs: z.number().int().min(40).max(1000).optional(),
  pulseMs: z.number().int().min(30).max(500).optional(),
}).strict().superRefine((u, ctx) => {
  if ((u.condition === 'window_title_contains' || u.condition === 'element_appears') && u.text === undefined) {
    ctx.addIssue({ code: 'custom', path: ['text'], message: `${u.condition} requires text` });
  }
  if ((u.condition === 'region_changed' || u.condition === 'region_stable') && u.roi === undefined) {
    ctx.addIssue({ code: 'custom', path: ['roi'], message: `${u.condition} requires roi` });
  }
  if (u.roi !== undefined && u.condition !== 'region_changed' && u.condition !== 'region_stable') {
    ctx.addIssue({ code: 'custom', path: ['roi'], message: 'roi is only valid for region_changed and region_stable' });
  }
  if (u.window !== undefined && u.condition !== 'element_appears') {
    ctx.addIssue({ code: 'custom', path: ['window'], message: 'window is only valid for element_appears' });
  }
  if (u.minChangedPct !== undefined && u.condition !== 'screen_changed' && u.condition !== 'region_changed') {
    ctx.addIssue({ code: 'custom', path: ['minChangedPct'], message: 'minChangedPct is only valid for screen_changed and region_changed' });
  }
  if (u.stableMs !== undefined && u.condition !== 'screen_stable' && u.condition !== 'region_stable') {
    ctx.addIssue({ code: 'custom', path: ['stableMs'], message: 'stableMs is only valid for screen_stable and region_stable' });
  }
});

/**
 * Default maxWidth for a "balanced" capture (ECHOFLOW_CAPTURE_MAX_WIDTH=balanced); unset env = native.
 * Sweep 2026-11-23, datasets/grounding-hard (60 items, 1280..1920 px wide), local Ollama lfm3-vl, hit rate
 * (small-targets, spatial) / mean latency / mean vision tokens (W*H/750):
 *   native 86.7% (7/10, 7/10) 4.5 s 1919 tok | 1280 90.0% (8/10, 8/10) 3.7 s 1308 tok
 *   1024   83.3% (6/10, 5/10) 3.4 s  837 tok |  896 76.7% (5/10, 6/10) 3.2 s  641 tok | 768 56.7% (1/10, 4/10)
 * 1280 is the smallest width with no loss vs native; 1024 already drops small-targets/spatial.
 */
export const DEFAULT_BALANCED_MAX_WIDTH = 1280;
const stepExpectSchema = z.object({
  kind: z.literal('window_title_contains'),
  text: z.string().min(1).max(200),
});

function validateSingleActionFields(
  a: {
    action: string;
    monitor?: number;
    toMonitor?: number;
    x?: number;
    y?: number;
    toX?: number;
    toY?: number;
    text?: string;
    keys?: string[];
    dx?: number;
    dy?: number;
    ms?: number;
    window?: string;
    marks?: boolean;
    mark?: number;
    repeat?: number;
    holdMs?: number;
    until?: z.infer<typeof keyUntilSchema>;
    roi?: z.infer<typeof roiSchema>;
    clearFirst?: boolean;
    condition?: string;
    timeoutMs?: number;
    minChangedPct?: number;
    stableMs?: number;
    smooth?: boolean;
    glideMs?: number;
  },
  ctx: z.RefinementCtx,
) {
  const required: string[] = ['move','click','double_click','right_click','drag'].includes(a.action) ? ['x','y'] : [];
  if (a.action === 'drag') required.push('toX','toY');
  if (a.action === 'select_monitor') required.push('monitor');
  if (a.action === 'click_mark') required.push('mark');
  if (a.toMonitor !== undefined && a.action !== 'drag') ctx.addIssue({ code: 'custom', path: ['toMonitor'], message: 'toMonitor is only valid for drag' });
  if (a.mark !== undefined && a.action !== 'click_mark') ctx.addIssue({ code: 'custom', path: ['mark'], message: 'mark is only valid for click_mark' });
  if (a.window !== undefined && a.action !== 'elements' && a.action !== 'wait_until') ctx.addIssue({ code: 'custom', path: ['window'], message: 'window is only valid for elements and wait_until' });
  if (a.repeat !== undefined && a.action !== 'key') ctx.addIssue({ code: 'custom', path: ['repeat'], message: 'repeat is only valid for key' });
  if (a.holdMs !== undefined && a.action !== 'key') ctx.addIssue({ code: 'custom', path: ['holdMs'], message: 'holdMs is only valid for key' });
  if (a.until !== undefined && a.action !== 'key') ctx.addIssue({ code: 'custom', path: ['until'], message: 'until is only valid for key' });
  if (a.until !== undefined && a.repeat !== undefined && a.repeat > 1) ctx.addIssue({ code: 'custom', path: ['repeat'], message: 'repeat cannot be combined with until' });
  if (a.until !== undefined && a.holdMs !== undefined && a.holdMs > 0) ctx.addIssue({ code: 'custom', path: ['holdMs'], message: 'holdMs cannot be combined with until' });
  if (a.clearFirst !== undefined && a.action !== 'type') ctx.addIssue({ code: 'custom', path: ['clearFirst'], message: 'clearFirst is only valid for type' });
  for (const field of ['condition', 'timeoutMs', 'minChangedPct', 'stableMs', 'roi'] as const) {
    if (a[field] !== undefined && a.action !== 'wait_until') ctx.addIssue({ code: 'custom', path: [field], message: `${field} is only valid for wait_until` });
  }
  if (a.action === 'wait_until') {
    required.push('condition');
    if (a.condition === 'window_title_contains' || a.condition === 'element_appears') required.push('text');
    if (a.condition === 'region_changed' || a.condition === 'region_stable') required.push('roi');
    if (a.roi !== undefined && a.condition !== 'region_changed' && a.condition !== 'region_stable') {
      ctx.addIssue({ code: 'custom', path: ['roi'], message: 'roi is only valid for region_changed and region_stable' });
    }
    if (a.minChangedPct !== undefined && a.condition !== 'screen_changed' && a.condition !== 'region_changed') ctx.addIssue({ code: 'custom', path: ['minChangedPct'], message: 'minChangedPct is only valid for screen_changed and region_changed' });
    if (a.stableMs !== undefined && a.condition !== 'screen_stable' && a.condition !== 'region_stable') ctx.addIssue({ code: 'custom', path: ['stableMs'], message: 'stableMs is only valid for screen_stable and region_stable' });
  }
  if (a.marks !== undefined && a.action !== 'screenshot' && a.action !== 'elements') ctx.addIssue({ code: 'custom', path: ['marks'], message: 'marks is only valid for screenshot and elements' });
  const isPointerAction = ['move', 'click', 'double_click', 'right_click', 'click_mark', 'drag', 'scroll'].includes(a.action);
  if (a.smooth !== undefined && !isPointerAction) ctx.addIssue({ code: 'custom', path: ['smooth'], message: 'smooth is only valid for pointer actions' });
  if (a.glideMs !== undefined && !isPointerAction) ctx.addIssue({ code: 'custom', path: ['glideMs'], message: 'glideMs is only valid for pointer actions' });
  if (a.action === 'type') required.push('text');
  if (a.action === 'key') required.push('keys');
  if (a.action === 'note') required.push('note');
  if (a.action === 'scroll' && a.dx === undefined && a.dy === undefined) required.push('dy');
  for (const field of required) if (a[field as keyof typeof a] === undefined) ctx.addIssue({ code: 'custom', path: [field], message: `${a.action} requires ${field}` });
}

export const desktopStepSchema = z.object({
  action: stepActionEnum,
  monitor: z.number().int().nonnegative().optional(),
  toMonitor: z.number().int().nonnegative().optional(),
  x: z.number().finite().nonnegative().optional(), y: z.number().finite().nonnegative().optional(),
  toX: z.number().finite().nonnegative().optional(), toY: z.number().finite().nonnegative().optional(),
  text: z.string().max(1000).optional(), keys: z.array(keyName).min(1).max(4).optional(),
  dx: z.number().finite().min(-2000).max(2000).optional(), dy: z.number().finite().min(-2000).max(2000).optional(),
  ms: z.number().int().min(0).max(3000).optional(),
  mark: z.number().int().positive().optional(),
  pauseMs: z.number().int().min(0).max(1500).optional(),
  expect: stepExpectSchema.optional(),
  window: z.string().max(200).refine(s => s.trim().length > 0, 'window must not be empty').optional(),
  repeat: z.number().int().min(1).max(50).optional(),
  holdMs: z.number().int().min(0).max(3000).optional(),
  until: keyUntilSchema.optional(),
  roi: roiSchema.optional(),
  settleMs: z.number().int().min(0).max(2000).optional(),
  clearFirst: z.boolean().optional(),
  condition: waitConditionEnum.optional(),
  timeoutMs: z.number().int().min(200).max(30000).optional(),
  minChangedPct: z.number().finite().min(0.1).max(100).optional(),
  stableMs: z.number().int().min(100).max(5000).optional(),
  smooth: z.boolean().optional(),
  glideMs: z.number().int().min(0).max(1500).optional(),
  note: z.string().max(400).optional(),
}).superRefine((a, ctx) => validateSingleActionFields(a, ctx));

export const desktopSchema = z.object({
  action: z.enum(['open','screenshot','move','click','double_click','right_click','type','key','scroll','drag','wait','wait_until','close','stop','list_monitors','select_monitor','elements','click_mark','steps','note']),
  monitor: z.number().int().nonnegative().optional(),
  toMonitor: z.number().int().nonnegative().optional(),
  x: z.number().finite().nonnegative().optional(), y: z.number().finite().nonnegative().optional(),
  toX: z.number().finite().nonnegative().optional(), toY: z.number().finite().nonnegative().optional(),
  text: z.string().max(1000).optional(), keys: z.array(keyName).min(1).max(4).optional(),
  dx: z.number().finite().min(-2000).max(2000).optional(), dy: z.number().finite().min(-2000).max(2000).optional(),
  ms: z.number().int().min(0).max(5000).optional(),
  window: z.string().max(200).refine(s => s.trim().length > 0, 'window must not be empty').optional(),
  marks: z.boolean().optional(),
  mark: z.number().int().positive().optional(),
  format: z.enum(['png', 'jpeg']).optional(),
  quality: z.number().int().min(1).max(100).optional(),
  maxWidth: z.number().int().min(320).max(3840).optional(),
  scale: z.number().finite().gt(0).max(1).optional(),
  includeImage: z.boolean().optional(),
  crop: z.object({
    x: z.number().int().nonnegative(), y: z.number().int().nonnegative(),
    width: z.number().int().min(8).max(3840), height: z.number().int().min(8).max(3840),
  }).strict().optional(),
  repeat: z.number().int().min(1).max(50).optional(),
  holdMs: z.number().int().min(0).max(3000).optional(),
  until: keyUntilSchema.optional(),
  roi: roiSchema.optional(),
  settleMs: z.number().int().min(0).max(2000).optional(),
  clearFirst: z.boolean().optional(),
  condition: waitConditionEnum.optional(),
  timeoutMs: z.number().int().min(200).max(30000).optional(),
  minChangedPct: z.number().finite().min(0.1).max(100).optional(),
  stableMs: z.number().int().min(100).max(5000).optional(),
  smooth: z.boolean().optional(),
  glideMs: z.number().int().min(0).max(1500).optional(),
  note: z.string().max(400).optional(),
  steps: z.array(desktopStepSchema).min(1).max(5).optional(),
}).superRefine((a, ctx) => {
  if (a.crop !== undefined) {
    if (a.action !== 'screenshot') ctx.addIssue({ code: 'custom', path: ['crop'], message: 'crop is only valid for screenshot' });
    if (a.marks) ctx.addIssue({ code: 'custom', path: ['crop'], message: 'crop cannot be combined with marks' });
    if (a.includeImage === false) ctx.addIssue({ code: 'custom', path: ['crop'], message: 'crop requires an image' });
  }
  if (a.action === 'steps') {
    if (!a.steps || a.steps.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['steps'], message: 'steps requires at least 1 step' });
      return;
    }
    let totalWait = 0;
    let totalPoll = 0;
    let targetMonitor = a.monitor;
    a.steps.forEach((step, idx) => {
      if (step.action === 'click_mark' && idx > 0) {
        ctx.addIssue({ code: 'custom', path: ['steps', idx, 'action'], message: 'click_mark is only allowed at index 0 of steps' });
      }
      if (step.monitor !== undefined) {
        if (targetMonitor === undefined) targetMonitor = step.monitor;
        else if (step.monitor !== targetMonitor) {
          ctx.addIssue({ code: 'custom', path: ['steps', idx, 'monitor'], message: 'All steps in a batch must target the same monitor' });
        }
      }
      totalWait += (step.ms ?? 0) + (step.pauseMs ?? 0);
      if (step.action === 'wait_until') totalPoll += step.timeoutMs ?? 10000;
      if (step.action === 'key' && step.until) totalPoll += step.until.maxMs ?? 8000;
    });
    if (totalWait > 4000) {
      ctx.addIssue({ code: 'custom', path: ['steps'], message: 'Total wait/pause time across steps must not exceed 4000ms' });
    }
    // Keeps a whole batch well inside the 55 s request timeout.
    if (totalPoll > 30000) {
      ctx.addIssue({ code: 'custom', path: ['steps'], message: 'Total wait_until/key.until polling time across steps must not exceed 30000ms' });
    }
    return;
  }
  if (a.steps !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['steps'], message: 'steps is only valid when action is steps' });
  }
  validateSingleActionFields(a, ctx);
});
// Session-safe outcomes: the session stays open and a step batch aborts at that step.
function isDomainFailure(status: unknown) {
  return status === 'expectation_failed' || status === 'timeout' || status === 'unsupported';
}

type Reply = { ok: boolean; image?: string; error?: string; status?: string; captured?: boolean; workerTiming?: Record<string, unknown>; [key: string]: unknown };

export const RUST_WORKER_CANDIDATES = [
  fileURLToPath(new URL('../dist/echoflow-win-worker.exe', import.meta.url)),
  fileURLToPath(new URL('../native/win-worker/target/release/echoflow-win-worker.exe', import.meta.url)),
];

/**
 * Windows: ECHOFLOW_WINDOWS_WORKER=auto (default) spawns the native Rust worker when built and falls back
 * to windows.ps1; `rust` requires the binary; `ps1`/`powershell` (or an explicit ECHOFLOW_POWERSHELL) forces PowerShell.
 */
export function defaultDesktopWorker(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync) {
  if (platform === 'win32') {
    const choice = (env.ECHOFLOW_WINDOWS_WORKER || 'auto').trim().toLowerCase();
    if (!['auto', 'rust', 'ps1', 'powershell'].includes(choice)) {
      throw new Error(`Unsupported ECHOFLOW_WINDOWS_WORKER=${env.ECHOFLOW_WINDOWS_WORKER}; use auto, rust or ps1`);
    }
    if (choice === 'rust' || (choice === 'auto' && env.ECHOFLOW_POWERSHELL === undefined)) {
      const exe = RUST_WORKER_CANDIDATES.find(p => exists(p));
      if (exe) return { command: exe, args: [] as string[] };
      if (choice === 'rust') {
        throw new Error(`ECHOFLOW_WINDOWS_WORKER=rust but echoflow-win-worker.exe was not found (${RUST_WORKER_CANDIDATES.join(', ')}); run npm run build:win-worker`);
      }
    }
    return {
      command: env.ECHOFLOW_POWERSHELL ?? 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        fileURLToPath(new URL('../scripts/desktop/windows.ps1', import.meta.url)),
      ],
    };
  }
  return {
    command: env.ECHOFLOW_PYTHON ?? '/usr/bin/python3',
    args: [fileURLToPath(new URL('../scripts/desktop/portal.py', import.meta.url))],
  };
}

function defaultLimits() {
  const rawSession = process.env.ECHOFLOW_SESSION_MS?.trim();
  let sessionMs = 1800000;
  if (rawSession === '0' || rawSession?.toLowerCase() === 'infinity') {
    sessionMs = Number.POSITIVE_INFINITY;
  } else if (rawSession !== undefined && rawSession !== '') {
    const parsed = Number(rawSession);
    if (Number.isFinite(parsed) && parsed > 0) sessionMs = parsed;
  }
  const rawSteps = process.env.ECHOFLOW_MAX_STEPS?.trim();
  let steps = 600;
  if (rawSteps === '0' || rawSteps?.toLowerCase() === 'infinity') {
    steps = Number.POSITIVE_INFINITY;
  } else if (rawSteps !== undefined && rawSteps !== '') {
    const parsed = Number(rawSteps);
    if (Number.isFinite(parsed) && parsed > 0) steps = parsed;
  }
  return { steps, sessionMs, requestMs: 55000 };
}

export class DesktopSession {
  private child?: ChildProcessWithoutNullStreams;
  private overlay?: ChildProcessWithoutNullStreams;
  private pending?: { resolve: (r: Reply) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
  private deadline?: NodeJS.Timeout;
  private operation?: symbol;
  private generation = 0;
  private steps = 0;
  private stopped = true;
  private stopReason = 'Not started';
  /** Number of the last audit screenshot; undefined until the folder has been read. */
  private auditSeq: number | undefined;
  private auditDirReady = false;
  private lastScreenshot: string | null = null;
  private abortedByUser = false;
  private noOpStreak = 0;
  private lastWindowTitle = '';
  private lastImageSample: string | null = null;
  private lastImageSample2: string | null = null;
  private lastKeySignature = '';
  private keyNoOpStreak = 0;
  private workingMemoryNotes: string[] = [];
  private workingMemoryReady = false;
  constructor(
    private command = defaultDesktopWorker().command,
    private args = defaultDesktopWorker().args,
    private limits = defaultLimits(),
    private auditDir = process.env.ECHOFLOW_AUDIT_DIR,
    private harness = process.env.ECHOFLOW_HARNESS ?? 'mcp-stdio',
    private writeScreenshot: typeof writeFile = writeFile,
    private workerEnv?: NodeJS.ProcessEnv,
  ) {}

  private abortFilePath(): string | undefined {
    const raw = this.workerEnv?.ECHOFLOW_ABORT_FILE ?? process.env.ECHOFLOW_ABORT_FILE;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  }

  private isDefaultWindowsWorker(): boolean {
    if (process.platform !== 'win32') return false;
    let winWorker: { command: string; args: string[] } | undefined;
    try { winWorker = defaultDesktopWorker(); } catch { return false; }
    return Boolean(
      winWorker
      && this.command === winWorker.command
      && this.args.length === winWorker.args.length
      && this.args.every((arg, i) => arg === winWorker.args[i]),
    );
  }

  private startWinOverlay(): void {
    this.stopWinOverlay();
    if (!this.isDefaultWindowsWorker()) return;
    if (process.env.ECHOFLOW_OVERLAY === '0' || process.env.ECHOFLOW_HEADLESS === '1' || process.env.ECHOFLOW_WIN32_LIB_ONLY === '1') {
      return;
    }
    const overlayScript = fileURLToPath(new URL('../scripts/desktop/overlay.ps1', import.meta.url));
    if (!existsSync(overlayScript)) return;
    try {
      const ps = process.env.ECHOFLOW_POWERSHELL ?? 'powershell.exe';
      const proc = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', overlayScript], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      proc.on('error', () => { if (this.overlay === proc) this.overlay = undefined; });
      proc.stdin.on('error', () => {});
      proc.stdout.resume();
      proc.stderr.resume();
      proc.on('exit', () => { if (this.overlay === proc) this.overlay = undefined; });
      this.overlay = proc;
    } catch {
      this.overlay = undefined;
    }
  }

  private stopWinOverlay(): void {
    const proc = this.overlay;
    this.overlay = undefined;
    if (!proc) return;
    try {
      if (proc.stdin?.writable) {
        proc.stdin.write('stop\n');
        proc.stdin.end();
      }
    } catch {}
    const killTimer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch {}
    }, 500);
    killTimer.unref?.();
    proc.once?.('exit', () => clearTimeout(killTimer));
  }

  stop(reason = 'Stopped by caller'): Promise<void> {
    this.generation++;
    this.stopped = true;
    this.stopReason = reason;
    clearTimeout(this.deadline);
    this.stopWinOverlay();
    const pending = this.pending;
    this.pending = undefined;
    if (pending) { clearTimeout(pending.timer); pending.reject(new Error(reason)); }
    // Give the worker a brief window to tear down overlay/notify and release held inputs before emergency SIGKILL.
    const child = this.child;
    this.child = undefined;
    if (!child) return Promise.resolve();
    return new Promise<void>(resolveStop => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        resolveStop();
      };
      const killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        done();
      }, 1200);
      killTimer.unref?.();
      child.once?.('exit', done);
      child.once?.('close', done);
      let wroteStop = false;
      try {
        if (child.stdin?.writable) {
          child.stdin.write('{"action":"stop"}\n');
          child.stdin.end();
          wroteStop = true;
        }
      } catch {
        wroteStop = false;
      }
      if (!wroteStop) {
        try { child.kill('SIGTERM'); } catch {}
      }
      if (process.platform === 'win32') {
        let winWorker: { command: string; args: string[] } | undefined;
        try { winWorker = defaultDesktopWorker(); } catch {}
        // Both windows.ps1 and echoflow-win-worker.exe accept -ReleaseOnly.
        if (winWorker && this.command === winWorker.command && this.args.length === winWorker.args.length && this.args.every((arg, i) => arg === winWorker.args[i])) {
          try {
            const release = spawn(this.command, [...this.args, '-ReleaseOnly'], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            });
            release.on('error', () => {});
            release.unref();
          } catch {
            // Best-effort cleanup; ignore spawn failures.
          }
        }
      }
      if (child.exitCode !== null || child.killed) done();
    });
  }

  private async ensureAuditDir() {
    if (!this.auditDir || this.auditDirReady) return;
    await mkdir(resolve(this.auditDir), { recursive: true });
    this.auditDirReady = true;
  }

  private async audit(
    action: Record<string, unknown>,
    before: string | null,
    after: string | null,
    started: number,
    ok: boolean,
    extra: Record<string, unknown>,
  ) {
    if (!this.auditDir) return;
    const dir = resolve(this.auditDir);
    await this.ensureAuditDir();
    const ended = Date.now();
    await appendFile(
      resolve(dir, 'desktop.jsonl'),
      JSON.stringify({
        timestamp: new Date(ended).toISOString(),
        startedAt: new Date(started).toISOString(),
        endedAt: new Date(ended).toISOString(),
        step: this.steps,
        platform: process.platform,
        harness: this.harness,
        action: action.action,
        params: action,
        before,
        after,
        durationMs: ended - started,
        ok,
        stopReason: this.stopped ? this.stopReason : null,
        ...extra,
      }) + '\n',
    );
  }

  private sendWorkerCommand(payload: Record<string, unknown>): Promise<Reply> {
    return new Promise<Reply>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => this.stop('Desktop request timed out'), this.limits.requestMs);
      timer.unref?.();
      this.pending = { resolve: resolvePromise, reject: rejectPromise, timer };
      this.child!.stdin.write(JSON.stringify(payload) + '\n');
    });
  }

  private async persistAuditScreenshot(actionName: string, imageBase64: string, format: unknown, ensureActive: () => void) {
    const buf = Buffer.from(imageBase64, 'base64');
    let after: string | null = this.lastScreenshot;
    if (this.auditDir) {
      const dir = resolve(this.auditDir);
      await this.ensureAuditDir();
      // A reused folder keeps counting, so the log never points to a screenshot from another session.
      if (this.auditSeq === undefined) {
        let last = 0;
        for (const name of await readdir(dir)) {
          last = Math.max(last, Number(/^(\d{3,})-.+\.(?:png|jpg)$/.exec(name)?.[1] ?? 0));
        }
        this.auditSeq = last;
      }
      const ext = format === 'jpeg' ? 'jpg' : 'png';
      let file = '';
      for (;;) {
        ensureActive();
        file = `${String(++this.auditSeq).padStart(3, '0')}-${actionName}.${ext}`;
        try {
          // wx never overwrites: if another session has just used this name, try the next number.
          await this.writeScreenshot(resolve(dir, file), buf, { flag: 'wx' });
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      ensureActive();
      after = file;
      this.lastScreenshot = file;
    }
    return { after, imageBytes: buf.length };
  }

  private captureDefaults(action: { format?: 'png' | 'jpeg'; quality?: number; maxWidth?: number; scale?: number }) {
    // Precedence: per-call option > explicit ECHOFLOW_CAPTURE_* env > ECHOFLOW_PROFILE > native PNG.
    const profile = resolveProfile();
    const envFmt = process.env.ECHOFLOW_CAPTURE_FORMAT;
    const format = action.format ?? (envFmt === 'jpeg' || envFmt === 'png' ? envFmt : profile?.format);
    const envQ = Number.parseInt(process.env.ECHOFLOW_CAPTURE_QUALITY ?? '', 10);
    const quality = action.quality ?? (Number.isInteger(envQ) && envQ >= 1 && envQ <= 100 ? envQ : profile?.quality);
    const envMax = process.env.ECHOFLOW_CAPTURE_MAX_WIDTH;
    const envW = envMax === 'balanced' ? DEFAULT_BALANCED_MAX_WIDTH : Number.parseInt(envMax ?? '', 10);
    const maxWidth = action.maxWidth ?? (Number.isInteger(envW) && envW >= 320 && envW <= 3840 ? envW : profile?.maxWidth);
    return {
      ...(format ? { format } : {}),
      ...(quality !== undefined ? { quality } : {}),
      ...(maxWidth !== undefined ? { maxWidth } : {}),
      ...(action.scale !== undefined ? { scale: action.scale } : {}),
    };
  }

  private mouseDefaults(action: { action: string; x?: number; y?: number; smooth?: boolean; glideMs?: number }) {
    const isPointer = ['move', 'click', 'double_click', 'right_click', 'click_mark', 'drag'].includes(action.action)
      || (action.action === 'scroll' && action.x !== undefined && action.y !== undefined);
    if (!isPointer) return {};
    if (action.smooth === false) return { glideMs: 0 };
    if (action.glideMs !== undefined) return { glideMs: action.glideMs };
    const envFlag = (this.workerEnv?.ECHOFLOW_MOUSE_GLIDE ?? process.env.ECHOFLOW_MOUSE_GLIDE ?? '').trim().toLowerCase();
    if (envFlag === '0' || envFlag === 'false' || envFlag === 'off') return { glideMs: 0 };
    const envMs = Number.parseInt(this.workerEnv?.ECHOFLOW_MOUSE_GLIDE_MS ?? process.env.ECHOFLOW_MOUSE_GLIDE_MS ?? '', 10);
    if (Number.isInteger(envMs) && envMs >= 0 && envMs <= 1500) return { glideMs: envMs };
    const profileGlide = resolveProfile(this.workerEnv ?? process.env)?.mouseGlideMs;
    return { glideMs: profileGlide ?? 360 };
  }

  private getWorkingMemoryPath(): string | null {
    if (process.env.ECHOFLOW_WORKING_MEMORY_PATH?.trim()) {
      return resolve(process.env.ECHOFLOW_WORKING_MEMORY_PATH.trim());
    }
    if (this.auditDir) {
      return resolve(this.auditDir, '..', 'working-memory.md');
    }
    return null;
  }

  private async appendWorkingMemory(entry: string) {
    const clean = String(entry ?? '').replace(/\s+/g, ' ').trim().slice(0, 360);
    if (!clean) return;
    this.workingMemoryNotes.push(`- ${clean}`);
    if (this.workingMemoryNotes.length > 60) this.workingMemoryNotes.shift();
    const path = this.getWorkingMemoryPath();
    if (!path) return;
    try {
      if (!this.workingMemoryReady) {
        await mkdir(resolve(path, '..'), { recursive: true });
        if (!existsSync(path)) {
          await writeFile(path, '# Memória Temporária da Execução (Working Memory)\n\n', 'utf8');
        }
        this.workingMemoryReady = true;
      }
      await appendFile(path, `- ${clean}\n`, 'utf8');
    } catch {
      // Best-effort working memory log; never fail desktop action on scratchpad I/O.
    }
  }

  private computePerception(actionName: string, rawReply: Reply, keys?: string[]) {
    const nextWin = String(rawReply.windowTitle ?? '').trim();
    const windowChanged = Boolean(this.lastWindowTitle && nextWin && this.lastWindowTitle !== nextWin);
    if (nextWin) this.lastWindowTitle = nextWin;

    let changedPct: number | null = typeof rawReply.changedPct === 'number' && Number.isFinite(rawReply.changedPct)
      ? Number(rawReply.changedPct.toFixed(2))
      : null;
    let netChangedPct: number | null = typeof rawReply.netChangedPct === 'number' && Number.isFinite(rawReply.netChangedPct)
      ? Number(rawReply.netChangedPct.toFixed(2))
      : null;

    if (typeof rawReply.image === 'string' && rawReply.image.length > 0) {
      const sample = `${rawReply.image.length}:${rawReply.image.slice(0, 128)}:${rawReply.image.slice(Math.floor(rawReply.image.length / 2), Math.floor(rawReply.image.length / 2) + 128)}:${rawReply.image.slice(-128)}`;
      if (changedPct === null && this.lastImageSample !== null) {
        changedPct = sample === this.lastImageSample ? 0 : (Math.abs(rawReply.image.length - Number(this.lastImageSample.split(':')[0])) / Math.max(1, rawReply.image.length) * 100);
        changedPct = Number(Math.min(100, changedPct).toFixed(2));
      }
      if (netChangedPct === null && this.lastImageSample2 !== null) {
        netChangedPct = sample === this.lastImageSample2 ? 0 : (Math.abs(rawReply.image.length - Number(this.lastImageSample2.split(':')[0])) / Math.max(1, rawReply.image.length) * 100);
        netChangedPct = Number(Math.min(100, netChangedPct).toFixed(2));
      }
      if (this.lastImageSample !== null) this.lastImageSample2 = this.lastImageSample;
      this.lastImageSample = sample;
    }

    const keySignature = Array.isArray(keys) && keys.length > 0 ? [...keys].sort().join('+') : '';
    const oscillating = Boolean(!windowChanged && netChangedPct !== null && netChangedPct < 0.8 && changedPct !== null && changedPct >= 0.8);
    const nonMutating = actionName === 'screenshot' || actionName === 'elements' || actionName === 'open' || actionName === 'list_monitors' || actionName === 'select_monitor' || actionName === 'wait' || actionName === 'wait_until' || actionName === 'note';
    if (!nonMutating) {
      const hasNetProgress = windowChanged || (changedPct !== null && changedPct >= 0.8 && (netChangedPct === null || netChangedPct >= 0.8));
      if (hasNetProgress) {
        this.noOpStreak = 0;
        this.keyNoOpStreak = 0;
        this.lastKeySignature = keySignature;
      } else if (changedPct !== null && (changedPct < 0.8 || oscillating)) {
        this.noOpStreak++;
        if (keySignature && keySignature === this.lastKeySignature) {
          this.keyNoOpStreak++;
        } else {
          this.lastKeySignature = keySignature;
          this.keyNoOpStreak = keySignature ? 1 : 0;
        }
      }
    }
    const stalled = this.noOpStreak >= 2;
    return {
      ...(changedPct !== null ? { changedPct } : {}),
      ...(netChangedPct !== null ? { netChangedPct } : {}),
      ...(oscillating ? { oscillating: true } : {}),
      ...(keySignature ? { keySignature, keyNoOpStreak: this.keyNoOpStreak } : {}),
      noOpStreak: this.noOpStreak,
      windowChanged,
      stalled,
    };
  }

  private buildStallWarning(
    perception: { changedPct?: number; netChangedPct?: number; oscillating?: boolean; noOpStreak: number; keySignature?: string },
  ) {
    const oscNote = perception.oscillating ? ' (bate-e-volta sem avanço líquido)' : '';
    const keyNote = perception.keySignature ? ` com tecla(s) [${perception.keySignature}]` : '';
    return `ATENÇÃO: ${perception.noOpStreak} ações seguidas sem progresso visual${keyNote}${oscNote} (changedPct=${perception.changedPct ?? 0}%${perception.netChangedPct !== undefined ? `, netChangedPct=${perception.netChangedPct}%` : ''}). Verifique: (1) foco da janela/canvas; (2) auto-obstrução — há personagem embaixo de plataforma/porta impedindo que ela desça? Recue para desocupar a área; (3) acionamento remoto — o outro personagem precisa pisar/soltar botão ou alavanca.`;
  }

  async execute(input: unknown): Promise<Reply> {
    const action = desktopSchema.parse(input);
    // Accessibility-first profiles (eco) only return pixels when asked: screenshot, marks or includeImage:true.
    if (action.includeImage === undefined && action.action !== 'screenshot' && !action.marks
      && resolveProfile()?.includeImageDefault === false) action.includeImage = false;
    const started = Date.now();
    const before = this.lastScreenshot;
    let operation: symbol | undefined;
    let generation = this.generation;
    const ensureActive = () => {
      if (this.stopped || generation !== this.generation) throw new Error(this.stopReason || 'Desktop session interrupted');
    };
    try {
      if (action.action === 'stop' || action.action === 'close') {
        await this.stop('Stopped by caller');
        const reply: Reply = {
          ok: true,
          stopped: true,
          reason: this.stopReason,
          step: this.steps,
          durationMs: Date.now() - started,
        };
        if (this.auditDir) await this.audit(action, before, this.lastScreenshot, started, true, { result: reply });
        return reply;
      }
      if (this.operation) throw new Error('Desktop is busy; stop remains available');
      operation = Symbol('desktop action');
      this.operation = operation;
      const abortFile = this.abortFilePath();
      if (this.abortedByUser || (abortFile && existsSync(abortFile))) {
        this.abortedByUser = true;
        await this.stop('Controle interrompido pelo usuário (Espaço).');
        throw new Error('Controle interrompido pelo usuário (Espaço).');
      }
      if (action.action === 'open') {
        await this.stop('Reopening session');
        generation = this.generation;
        this.stopped = false;
        this.steps = 0;
        this.lastScreenshot = null;
        this.noOpStreak = 0;
        this.lastWindowTitle = '';
        this.lastImageSample = null;
        this.lastImageSample2 = null;
        this.lastKeySignature = '';
        this.keyNoOpStreak = 0;
        this.stopReason = '';
        const child = spawn(this.command, this.args, {
          stdio: ['pipe', 'pipe', 'pipe'],
          ...(this.workerEnv ? { env: this.workerEnv } : {}),
        });
        this.child = child;
        let stderr = '';
        child.stderr.on('data', b => { stderr = (stderr + b).slice(-2000); });
        const lines = createInterface({ input: child.stdout });
        lines.on('line', line => {
          if (this.child !== child) return;
          try {
            const reply = JSON.parse(line) as Reply & { abortedByUser?: boolean };
            if (reply.abortedByUser) {
              this.abortedByUser = true;
              if (abortFile && !existsSync(abortFile)) {
                try { writeFileSync(abortFile, 'abortedByUser\n', 'utf8'); } catch {}
              }
              const message = String(reply.error ?? 'Controle interrompido pelo usuário (Espaço).');
              const pending = this.pending;
              if (pending) {
                this.pending = undefined;
                clearTimeout(pending.timer);
                pending.reject(new Error(message));
              }
              void this.stop(message);
              return;
            }
            if (!this.pending) return;
            const pending = this.pending;
            this.pending = undefined; clearTimeout(pending.timer);
            if (!reply.ok) {
              const message = reply.error ?? 'Desktop worker failed';
              this.stop(message);
              pending.reject(new Error(message));
            } else {
              pending.resolve(reply);
            }
          } catch (error) {
            const message = (error as Error).message;
            const active = this.pending;
            if (active) {
              this.pending = undefined;
              clearTimeout(active.timer);
              active.reject(error as Error);
            }
            this.stop(message);
          }
        });
        child.on('error', e => { if (this.child === child) this.stop(e.message); });
        child.stdin.on('error', e => { if (this.child === child) this.stop(e.message); });
        child.on('exit', code => { lines.close(); if (this.child === child) this.stop(`Desktop worker exited (${code}): ${stderr}`); });
        if (Number.isFinite(this.limits.sessionMs) && this.limits.sessionMs > 0) {
          this.deadline = setTimeout(() => this.stop('Desktop session time limit reached; open a new session'), this.limits.sessionMs);
          this.deadline.unref?.();
        }
      }
      if (this.stopped || !this.child) {
        const prefix = this.stopReason && !['Not started', 'Stopped by caller'].includes(this.stopReason)
          ? `${this.stopReason} · `
          : '';
        throw new Error(`${prefix}Desktop is stopped; call open first`);
      }

      if (action.action === 'note') {
        const text = String(action.note ?? '').trim();
        await this.appendWorkingMemory(`[step ${this.steps} | nota] ${text}`);
        return {
          ok: true,
          action: 'note',
          noted: true,
          workingMemoryEntries: this.workingMemoryNotes.slice(-6),
        };
      }

      if (action.action === 'steps') {
        const steps = action.steps!;
        if (this.steps + steps.length > this.limits.steps) {
          this.stop('Desktop action limit reached');
          throw new Error('Desktop action limit reached');
        }
        const batchId = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        let attempted = 0;
        let completed = 0;
        let lastReply: Reply | undefined;
        let lastAfter: string | null = before;
        let lastImageBytes: number | undefined;
        for (let i = 0; i < steps.length; i++) {
          ensureActive();
          const sub = steps[i];
          const subStarted = Date.now();
          const subBefore = this.lastScreenshot;
          const isLast = i === steps.length - 1;
          const shouldCapture = (isLast && action.includeImage !== false) || Boolean(sub.expect);
          const capOpts = shouldCapture ? this.captureDefaults(action) : {};
          const payload: Record<string, unknown> = {
            ...sub,
            ...(sub.monitor === undefined && action.monitor !== undefined ? { monitor: action.monitor } : {}),
            ...capOpts,
            ...this.mouseDefaults({
              ...sub,
              smooth: sub.smooth ?? action.smooth,
              glideMs: sub.glideMs ?? action.glideMs,
            }),
            capture: shouldCapture,
            settleMs: sub.pauseMs ?? ((sub.action === 'wait_until' || (sub.action === 'key' && Boolean(sub.until))) ? 0 : shouldCapture ? 60 : 20),
          };
          ++this.steps;
          attempted++;
          const rawSubReply = await this.sendWorkerCommand(payload);
          ensureActive();
          const domainFailed = isDomainFailure(rawSubReply.status);
          if (domainFailed && typeof rawSubReply.image !== 'string' && action.includeImage !== false) {
            const fallbackFrame = await this.sendWorkerCommand({
              action: 'screenshot',
              ...(payload.monitor !== undefined ? { monitor: payload.monitor } : {}),
              ...this.captureDefaults(action),
              capture: true,
              settleMs: 0,
            });
            Object.assign(rawSubReply, fallbackFrame, { status: rawSubReply.status, error: rawSubReply.error });
          }
          let subAfter: string | null = null;
          let imageBytes: number | undefined;
          if (typeof rawSubReply.image === 'string') {
            const saved = await this.persistAuditScreenshot(sub.action, rawSubReply.image, rawSubReply.format, ensureActive);
            subAfter = saved.after;
            imageBytes = saved.imageBytes;
            lastAfter = subAfter;
            lastImageBytes = imageBytes;
          }
          const subDurationMs = Date.now() - subStarted;
          const subCaptured = Boolean(subAfter);
          if (!domainFailed) completed++;
          lastReply = {
            ...rawSubReply,
            step: this.steps,
            durationMs: subDurationMs,
            captured: subCaptured,
            ...(subAfter ? { screenshot: subAfter } : {}),
            ...(imageBytes !== undefined ? { imageBytes } : {}),
          };
          if (this.auditDir) {
            const { image: _image, ...result } = lastReply;
            await this.audit(sub, subBefore, subAfter, subStarted, !domainFailed, {
              captured: subCaptured,
              batchId,
              batchIndex: i,
              batchSize: steps.length,
              result,
            });
          }
          if (domainFailed) {
            return {
              ...lastReply,
              ok: true,
              status: rawSubReply.status,
              attempted,
              completed,
              abortedAt: i,
              durationMs: Date.now() - started,
              ...(lastAfter ? { screenshot: lastAfter } : {}),
              ...(lastImageBytes !== undefined ? { imageBytes: lastImageBytes } : {}),
            };
          }
        }
        const lastStep = steps[steps.length - 1];
        const perception = lastReply ? this.computePerception(lastStep.action, lastReply, lastStep.keys) : undefined;
        if (action.note) {
          await this.appendWorkingMemory(`[step ${this.steps} | nota] ${action.note}`);
        }
        if (perception?.stalled) {
          await this.appendWorkingMemory(`[step ${this.steps} | estagnação] ${perception.noOpStreak} ações seguidas sem progresso após steps (${lastStep.action}${perception.keySignature ? ` ${perception.keySignature}` : ''})`);
        }
        return {
          ...(lastReply ?? { ok: true }),
          attempted,
          completed,
          durationMs: Date.now() - started,
          ...(perception ? { perception } : {}),
          ...(perception?.stalled
            ? {
                warning: this.buildStallWarning(perception),
                ...(this.workingMemoryNotes.length > 0 ? { workingMemory: this.workingMemoryNotes.slice(-5) } : {}),
              }
            : {}),
          ...(lastAfter ? { screenshot: lastAfter } : {}),
          ...(lastImageBytes !== undefined ? { imageBytes: lastImageBytes } : {}),
        };
      }

      if (++this.steps > this.limits.steps) {
        this.stop('Desktop action limit reached');
        throw new Error('Desktop action limit reached');
      }
      const rawReply = await this.sendWorkerCommand({
        ...action,
        ...this.captureDefaults(action),
        ...this.mouseDefaults(action),
        ...(action.includeImage === false ? { capture: false } : {}),
      });
      ensureActive();
      if (action.action === 'open') this.startWinOverlay();
      const durationMs = Date.now() - started;
      let after = this.lastScreenshot;
      let imageBytes: number | undefined;
      if (typeof rawReply.image === 'string') {
        const saved = await this.persistAuditScreenshot(action.action, rawReply.image, rawReply.format, ensureActive);
        after = saved.after;
        imageBytes = saved.imageBytes;
      }
      const perception = this.computePerception(action.action, rawReply, action.keys);
      if (action.note) {
        await this.appendWorkingMemory(`[step ${this.steps} | nota] ${action.note}`);
      }
      if (action.action === 'key' && perception.changedPct !== undefined) {
        const dur = action.until ? `until=${action.until.condition}` : `holdMs=${action.holdMs ?? 0}`;
        const winLabel = rawReply.windowTitle ? ` janela="${String(rawReply.windowTitle).slice(0, 50)}"` : '';
        await this.appendWorkingMemory(`[step ${this.steps} | calibração] key ${JSON.stringify(action.keys)} (${dur}) -> changedPct=${perception.changedPct}%${winLabel}`);
      }
      if (perception.stalled) {
        await this.appendWorkingMemory(`[step ${this.steps} | estagnação] ${perception.noOpStreak} ações seguidas sem progresso após ${action.action}${perception.keySignature ? ` (${perception.keySignature})` : ''}`);
      }
      const reply: Reply = {
        ...rawReply,
        step: this.steps,
        durationMs,
        captured: Boolean(typeof rawReply.image === 'string'),
        perception,
        ...(perception.stalled
          ? {
              warning: this.buildStallWarning(perception),
              ...(this.workingMemoryNotes.length > 0 ? { workingMemory: this.workingMemoryNotes.slice(-5) } : {}),
            }
          : {}),
        ...(after ? { screenshot: after } : {}),
        ...(imageBytes !== undefined ? { imageBytes } : {}),
      };
      if (this.auditDir) {
        const { image: _image, ...result } = reply;
        await this.audit(action, before, after, started, true, { captured: reply.captured, result });
      }
      ensureActive();
      return reply;
    } catch (error) {
      if (operation && generation === this.generation && !this.stopped) await this.stop((error as Error).message);
      if (this.auditDir) await this.audit(action, before, null, started, false, { captured: false, error: (error as Error).message });
      throw error;
    } finally {
      if (operation && this.operation === operation) this.operation = undefined;
    }
  }
}

export const targetActSchema = z.object({
  instruction: z.string().trim().min(1).max(300),
  op: z.enum(['click', 'double_click', 'right_click', 'fill', 'select']).optional(),
  text: z.string().max(1000).optional(),
  clearFirst: z.boolean().optional(),
  window: z.string().max(200).refine(s => s.trim().length > 0, 'window must not be empty').optional(),
  monitor: z.number().int().nonnegative().optional(),
}).strict().superRefine((a, ctx) => {
  if (a.op === 'fill' && a.text === undefined) ctx.addIssue({ code: 'custom', path: ['text'], message: 'fill requires text' });
  if (a.clearFirst !== undefined && a.op !== 'fill' && a.op !== 'select') ctx.addIssue({ code: 'custom', path: ['clearFirst'], message: 'clearFirst is only valid for fill and select' });
});

type ToolContent = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string };

export function registerDesktop(server: McpServer) {
  const session = new DesktopSession();
  const callDesktop = async (input: unknown): Promise<{ isError?: boolean; content: ToolContent[] }> => {
    try {
      const { image, workerTiming: _wt, ...report } = await session.execute(input);
      const act = (input as { action?: string } | null)?.action;
      if (act && !['open', 'list_monitors', 'select_monitor'].includes(act)) {
        delete report.monitors;
      }
      const mimeType = report.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      return { content: [{ type: 'text' as const, text: JSON.stringify(report) },
        ...(image ? [{ type: 'image' as const, mimeType, data: image }] : [])] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text' as const, text: (error as Error).message }] };
    }
  };
  const compactSchema = process.env.ECHOFLOW_COMPACT_SCHEMA === '1';
  if (process.env.ECHOFLOW_EXECUTOR === '1') {
    const executorUrl = new URL('../scripts/executor/act.mjs', import.meta.url).href;
    server.registerTool('target_act', {
      description: compactSchema
        ? 'Hybrid desktop target executor (call desktop open first). Finds target via accessibility/vision. Args: instruction, op (click|double_click|right_click|fill|select), text, clearFirst, window, monitor.'
        : 'Hybrid executor on the same desktop session (call desktop action="open" first): finds the target via native accessibility (Windows UI Automation or Ubuntu AT-SPI2: elements without image + click_mark, ~100 ms, no vision tokens), re-validating an in-session anchor cache, and only falls back to visual grounding (local Ollama lfm3-vl when reachable, else ECHOFLOW_GROUNDING_PROVIDER/claude). instruction describes the target in natural language (quote exact labels, e.g. clique no botão "Salvar"). op: click (default), double_click, right_click, fill (click + type text, clearFirst optional) or select (click, then type text + Enter when text is given). Returns method (uia|vision), mark or x/y and the desktop report; no image.',
      inputSchema: (compactSchema ? z.object({ instruction: z.string() }).passthrough() : targetActSchema) as typeof targetActSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    }, async rawInput => {
      try {
        const input = targetActSchema.parse(rawInput);
        const { act } = await import(executorUrl);
        const result = await act({
          ...input,
          client: { callTool: ({ arguments: args }: { arguments: unknown }) => callDesktop(args).then(r => {
            if (r.isError) throw new Error(r.content[0]?.type === 'text' ? r.content[0].text : 'desktop error');
            return r;
          }) },
          platform: process.platform,
          capabilities: { code: false }, // no file/network ops through the MCP surface
        });
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text' as const, text: (error as Error).message }] };
      }
    });
  }
  server.registerTool('desktop', {
    description: compactSchema
      ? 'Always call action="open" first before list_monitors, select_monitor, or any other action on Ubuntu or Windows. Supports open, screenshot, elements, click_mark, move, click, double_click, right_click, drag, scroll, type, key, wait, wait_until, steps (1..5), note, stop.'
      : 'Always call action="open" first before list_monitors, select_monitor, or any other action; open requests consent on Ubuntu and returns the authorized monitors list and initial screenshot. Control the REAL Ubuntu or Windows desktop (opt-in ECHOFLOW_DESKTOP=1). Ubuntu uses a consented portal session (+ AT-SPI2 accessibility); Windows uses win32-user32 (+ UI Automation). Both backends support list_monitors and select_monitor (zero-based session ID), optional monitor per action, toMonitor for drag destination, and action="steps" with steps (1..5 sequential actions on one monitor, returning only the final screenshot). Coordinates are pixels of that monitor screenshot, never global desktop coordinates. Both backends also support elements (UI Automation on Windows / AT-SPI2 on Ubuntu of the foreground window or matching window title, max 200), marks: true on screenshot/elements (numbered boxes), and click_mark (clicks the center of mark from the last elements call). Each action returns a fresh screenshot with monitor metadata unless includeImage: false (no capture; use for elements/list_monitors/select_monitor or chained actions). maxWidth (320..3840) or scale (0..1] downscale the screenshot: width/height are then screenshot pixels, coordinateWidth/coordinateHeight native pixels, and x/y you send stay in screenshot pixels of the last capture (mapped back automatically). screenshot accepts crop {x,y,width,height} (screenshot pixels of the last full capture) and returns that region at native 1:1 resolution to zoom on tiny icons; it does not change the coordinate space, so click at crop.x + px*crop.width/imageWidth. ECHOFLOW_PROFILE=eco|balanced|max sets capture defaults (eco: 1024px JPEG and no image unless screenshot/marks/includeImage:true; balanced: 1280px JPEG; max: native PNG). key accepts repeat (1..50), fixed holdMs (0..3000), or closed-loop until {condition, roi?, mode?: "hold"|"pulse", maxMs?: 200..15000, checkEveryMs?: 40..1000, pulseMs?: 30..500} (prefer until over guessing fixed durations: holds or pulses the key and releases automatically when the condition is met or maxMs/abort triggers); type accepts clearFirst (select-all + Backspace first). wait_until polls locally (timeoutMs 200..30000, default 10000) for condition window_title_contains/element_appears (text), screen_changed/region_changed (minChangedPct, default 1.5; region_* requires roi {x,y,width,height}), or screen_stable/region_stable (stableMs, default 400); a timeout returns ok with status "timeout" and keeps the session. Selecting/capturing a monitor does not focus its windows; click a field before typing. stop releases held inputs and disconnects. Session limit 5 minutes (ECHOFLOW_SESSION_MS) / 100 calls (ECHOFLOW_MAX_STEPS=0 disables).',
    inputSchema: (compactSchema ? z.object({ action: z.string() }).passthrough() : desktopSchema) as typeof desktopSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, async input => callDesktop(input));
  return () => session.stop('MCP disconnected');
}
