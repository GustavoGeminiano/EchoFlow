import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { agyConfigPath, withAgyEntry } from './harness-autonomous.mjs';
import { resolveHarnessBinary } from './claude-desktop-autonomous.mjs';
import { buildCodexExecSpec, killProcessTree, resolveBinInvocation } from './harness-run.mjs';
import { parseJsonlSafe } from './jsonl.mjs';
import { elementAtPoint, findAnchoredElement } from './executor/act.mjs';
import { chooseMethod } from './executor/route.mjs';
import { createProvider } from './grounding/providers.mjs';

export const TASK_VERSION = '1.0';
export const DEFAULT_HASH_THRESHOLD = 16;
export const SUPPORTED_FALLBACK_HARNESSES = ['claude', 'codex', 'agy'];
// Calibrated on Windows 20/11/2026: 128 px crops gave meanDiff <= 3 on the recorded page and >= 23 on other pages; 64 px overlapped (8.4 vs 8.6).
export const PRECONDITION_SIZE = 128;
export const PRECONDITION_GRID = 24;
export const PRECONDITION_MAX_MEAN_DIFF = 12;

const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_IMAGE_DIM = 8192;
const DESKTOP_MUTATING_ACTIONS = new Set(['click', 'double_click', 'right_click', 'click_mark', 'type', 'key', 'scroll', 'drag']);

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const REPO_ROOT_URL = new URL('../', import.meta.url).href;
const SERVER_ENTRY = resolve(REPO_ROOT, 'dist/index.js');
const FALLBACK_TIMEOUT_MS = Number(process.env.ECHOFLOW_FALLBACK_TIMEOUT_MS ?? 240000);
const NIBBLE_POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

function cleanObject(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function slugify(text) {
  const slug = String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'echoflow-task';
}

export function normalizeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      parsed.port = '';
    }
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 33 || sig.some((b, i) => buf[i] !== b)) {
    throw new Error('Invalid PNG signature');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  const idatChunks = [];
  while (pos + 8 <= buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) throw new Error(`Truncated PNG chunk: ${type}`);
    const chunk = buf.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      if (length !== 13) throw new Error('Invalid IHDR length');
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      const compression = chunk[10];
      const filter = chunk[11];
      interlace = chunk[12];
      if (compression !== 0 || filter !== 0) throw new Error('Unsupported PNG compression/filter method');
      if (interlace !== 0) throw new Error('Interlaced PNGs are not supported');
    } else if (type === 'PLTE') {
      palette = chunk;
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }
  if (!width || !height) throw new Error('Missing PNG IHDR');
  if (![8, 16].includes(bitDepth)) throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  const channelsByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsByType[colorType];
  if (!channels) throw new Error(`Unsupported PNG color type: ${colorType}`);
  if (colorType === 3 && !palette) throw new Error('Indexed PNG missing PLTE chunk');

  const raw = inflateSync(Buffer.concat(idatChunks));
  const sampleBytes = bitDepth / 8;
  const bpp = channels * sampleBytes;
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) {
    throw new Error('Truncated PNG image data');
  }
  const luma = new Uint8Array(width * height);
  let prev = new Uint8Array(stride);
  let offset = 0;

  for (let y = 0; y < height; y++) {
    const filterType = raw[offset++];
    const curr = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const x = raw[offset + i];
      const a = i >= bpp ? curr[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      if (filterType === 0) curr[i] = x;
      else if (filterType === 1) curr[i] = (x + a) & 0xff;
      else if (filterType === 2) curr[i] = (x + b) & 0xff;
      else if (filterType === 3) curr[i] = (x + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) curr[i] = (x + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unsupported PNG filter type: ${filterType}`);
    }
    offset += stride;
    const rowBase = y * width;
    for (let px = 0; px < width; px++) {
      const o = px * bpp;
      if (colorType === 0 || colorType === 4) {
        luma[rowBase + px] = curr[o];
      } else if (colorType === 2 || colorType === 6) {
        const r = curr[o];
        const g = curr[o + sampleBytes];
        const bl = curr[o + sampleBytes * 2];
        luma[rowBase + px] = Math.round(0.299 * r + 0.587 * g + 0.114 * bl);
      } else if (colorType === 3) {
        const pi = curr[o] * 3;
        const r = palette[pi] ?? 0;
        const g = palette[pi + 1] ?? 0;
        const bl = palette[pi + 2] ?? 0;
        luma[rowBase + px] = Math.round(0.299 * r + 0.587 * g + 0.114 * bl);
      }
    }
    prev = curr;
  }
  return { width, height, luma };
}

const PY_JPEG_LUMA = `
import sys, struct
from io import BytesIO
data = sys.stdin.buffer.read()
if not data:
    raise SystemExit(1)
try:
    from PIL import Image
    im = Image.open(BytesIO(data))
    w, h = im.size
    if w <= 0 or h <= 0 or w > ${MAX_IMAGE_DIM} or h > ${MAX_IMAGE_DIM}:
        raise ValueError(f'Unsupported image dimensions: {w}x{h}')
    raw = im.convert('L').tobytes()
except Exception:
    import gi
    gi.require_version('GdkPixbuf', '2.0')
    from gi.repository import GdkPixbuf, Gio, GLib
    pb = GdkPixbuf.Pixbuf.new_from_stream(Gio.MemoryInputStream.new_from_bytes(GLib.Bytes.new(data)), None)
    w, h, rs, nc, px = pb.get_width(), pb.get_height(), pb.get_rowstride(), pb.get_n_channels(), pb.get_pixels()
    if w <= 0 or h <= 0 or w > ${MAX_IMAGE_DIM} or h > ${MAX_IMAGE_DIM}:
        raise ValueError(f'Unsupported image dimensions: {w}x{h}')
    if nc == 1 and rs == w:
        raw = bytes(px)
    else:
        raw = bytes(round(0.299 * px[y * rs + x * nc] + 0.587 * px[y * rs + x * nc + 1] + 0.114 * px[y * rs + x * nc + 2]) for y in range(h) for x in range(w))
sys.stdout.buffer.write(struct.pack('>II', w, h) + raw)
`.trim();

const PS_JPEG_LUMA = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$inStream = [Console]::OpenStandardInput()
$ms = New-Object System.IO.MemoryStream
$inStream.CopyTo($ms)
$ms.Position = 0
$bmp = [System.Drawing.Bitmap]::FromStream($ms)
try {
  $w = $bmp.Width
  $h = $bmp.Height
  if ($w -le 0 -or $h -le 0 -or $w -gt ${MAX_IMAGE_DIM} -or $h -gt ${MAX_IMAGE_DIM}) { throw "Unsupported image dimensions" }
  $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
  $bd = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  try {
    $stride = [Math]::Abs($bd.Stride)
    $raw = New-Object byte[] ($stride * $h)
    [System.Runtime.InteropServices.Marshal]::Copy($bd.Scan0, $raw, 0, $raw.Length)
  } finally {
    $bmp.UnlockBits($bd)
  }
  $luma = New-Object byte[] ($w * $h)
  $idx = 0
  for ($y = 0; $y -lt $h; $y++) {
    $row = $y * $stride
    for ($x = 0; $x -lt $w; $x++) {
      $o = $row + $x * 3
      $b = $raw[$o]; $g = $raw[$o + 1]; $r = $raw[$o + 2]
      $luma[$idx++] = [byte][Math]::Min(255, [Math]::Round(0.299 * $r + 0.587 * $g + 0.114 * $b))
    }
  }
  $hdr = [byte[]]@(
    [byte](($w -shr 24) -band 0xff), [byte](($w -shr 16) -band 0xff), [byte](($w -shr 8) -band 0xff), [byte]($w -band 0xff),
    [byte](($h -shr 24) -band 0xff), [byte](($h -shr 16) -band 0xff), [byte](($h -shr 8) -band 0xff), [byte]($h -band 0xff)
  )
  $outStream = [Console]::OpenStandardOutput()
  $outStream.Write($hdr, 0, 8)
  $outStream.Write($luma, 0, $luma.Length)
} finally {
  $bmp.Dispose()
  $ms.Dispose()
}
`.trim();

export function decodeJpeg(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw new Error('Invalid JPEG signature');
  }
  if (buf.length > MAX_IMAGE_BYTES) {
    throw new Error(`JPEG input exceeds ${MAX_IMAGE_BYTES} bytes`);
  }
  const out = process.platform === 'win32'
    ? execFileSync(
        process.env.ECHOFLOW_POWERSHELL ?? 'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', PS_JPEG_LUMA],
        { input: buf, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: MAX_IMAGE_BYTES + 16, timeout: 10000, windowsHide: true },
      )
    : execFileSync(
        process.env.ECHOFLOW_PYTHON ?? '/usr/bin/python3',
        ['-B', '-c', PY_JPEG_LUMA],
        { input: buf, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: MAX_IMAGE_BYTES + 16, timeout: 10000 },
      );
  if (!Buffer.isBuffer(out) || out.length < 8) {
    throw new Error('Invalid JPEG decode output');
  }
  const width = out.readUInt32BE(0);
  const height = out.readUInt32BE(4);
  if (!width || !height || width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM || out.length !== 8 + width * height) {
    throw new Error(`Invalid decoded JPEG dimensions (${width}x${height})`);
  }
  return { width, height, luma: new Uint8Array(out.buffer, out.byteOffset + 8, width * height) };
}

function decodeImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) throw new Error('Invalid image buffer');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error(`Image input exceeds ${MAX_IMAGE_BYTES} bytes`);
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return decodePng(buf);
  if (buf[0] === 0xff && buf[1] === 0xd8) return decodeJpeg(buf);
  throw new Error('Unsupported image format (expected PNG or JPEG)');
}

// 1-entry cache by exact base64 string or full SHA-256 content hash + WeakMap for Buffer objects.
let lastDecodedFrame = { key: null, value: null };
const bufferFrameCache = new WeakMap();
function decodeImageInput(input) {
  if (typeof input === 'string') {
    if (lastDecodedFrame.key !== input) {
      lastDecodedFrame = { key: input, value: decodeImageBuffer(Buffer.from(input, 'base64')) };
    }
    return lastDecodedFrame.value;
  }
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const weakHit = Buffer.isBuffer(input) ? bufferFrameCache.get(input) : undefined;
  if (weakHit) return weakHit;
  const sigKey = createHash('sha256').update(buf).digest('hex');
  if (lastDecodedFrame.key !== sigKey) {
    lastDecodedFrame = { key: sigKey, value: decodeImageBuffer(buf) };
  }
  if (Buffer.isBuffer(input)) bufferFrameCache.set(input, lastDecodedFrame.value);
  return lastDecodedFrame.value;
}

/** Accepts a PNG or JPEG Buffer or its base64 string (hits the 1-entry decode cache). */
export function computePngAhash(buffer) {
  const { width, height, luma } = decodeImageInput(buffer);
  const cells = new Float64Array(256);
  let total = 0;
  for (let gy = 0; gy < 16; gy++) {
    const y0 = Math.min(height - 1, Math.floor((gy * height) / 16));
    const y1 = Math.max(y0 + 1, Math.min(height, Math.floor(((gy + 1) * height) / 16)));
    for (let gx = 0; gx < 16; gx++) {
      const x0 = Math.min(width - 1, Math.floor((gx * width) / 16));
      const x1 = Math.max(x0 + 1, Math.min(width, Math.floor(((gx + 1) * width) / 16)));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        const base = y * width;
        for (let x = x0; x < x1; x++) {
          sum += luma[base + x];
          count++;
        }
      }
      const avg = sum / count;
      cells[gy * 16 + gx] = avg;
      total += avg;
    }
  }
  const mean = total / 256;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 256; i++) {
    if (cells[i] > mean) {
      bytes[i >> 3] |= 1 << (7 - (i & 7));
    }
  }
  return Buffer.from(bytes).toString('hex');
}

// Grayscale grid x grid area-average of the size x size crop centered at (x, y), clamped to the image; base64.
export function computePatchGray(buffer, x, y, size = PRECONDITION_SIZE, grid = PRECONDITION_GRID) {
  const { width, height, luma } = decodeImageInput(buffer);
  const w = Math.min(size, width);
  const h = Math.min(size, height);
  const x0 = Math.max(0, Math.min(width - w, Math.round(x - w / 2)));
  const y0 = Math.max(0, Math.min(height - h, Math.round(y - h / 2)));
  const out = new Uint8Array(grid * grid);
  for (let gy = 0; gy < grid; gy++) {
    const ca = Math.min(h - 1, Math.floor((gy * h) / grid));
    const ya = y0 + ca;
    const yb = y0 + Math.max(ca + 1, Math.floor(((gy + 1) * h) / grid));
    for (let gx = 0; gx < grid; gx++) {
      const ra = Math.min(w - 1, Math.floor((gx * w) / grid));
      const xa = x0 + ra;
      const xb = x0 + Math.max(ra + 1, Math.floor(((gx + 1) * w) / grid));
      let sum = 0;
      for (let yy = ya; yy < yb; yy++) for (let xx = xa; xx < xb; xx++) sum += luma[yy * width + xx];
      out[gy * grid + gx] = Math.round(sum / ((yb - ya) * (xb - xa)));
    }
  }
  return Buffer.from(out).toString('base64');
}

export function patchMeanDiff(grayA, grayB) {
  const a = Buffer.from(grayA, 'base64');
  const b = Buffer.from(grayB, 'base64');
  if (a.length === 0 || a.length !== b.length) throw new Error('Patches must be non-empty and of equal size');
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

// Desktop steps that act on a screen point: {x, y} of the (start) target, else null.
export function pointOfStep(args) {
  const pointActions = ['click', 'double_click', 'right_click', 'move', 'scroll', 'drag'];
  if (!pointActions.includes(args?.action) || !Number.isFinite(args.x) || !Number.isFinite(args.y)) return null;
  return { x: args.x, y: args.y };
}

export function hammingDistance(hexA, hexB) {
  if (typeof hexA !== 'string' || typeof hexB !== 'string' || hexA.length !== hexB.length || hexA.length === 0) {
    throw new Error('Hashes must be non-empty hex strings of equal length');
  }
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    const a = Number.parseInt(hexA[i], 16);
    const b = Number.parseInt(hexB[i], 16);
    if (Number.isNaN(a) || Number.isNaN(b)) {
      throw new Error(`Invalid hex character in hash at position ${i}`);
    }
    dist += NIBBLE_POPCOUNT[a ^ b];
  }
  return dist;
}

export function validateTask(task) {
  if (!task || typeof task !== 'object' || Array.isArray(task)) throw new Error('Task must be an object');
  for (const field of ['version', 'name', 'goal']) {
    if (typeof task[field] !== 'string' || !task[field].trim()) {
      throw new Error(`Task.${field} must be a non-empty string`);
    }
  }
  if (!['browser', 'desktop'].includes(task.tool)) {
    throw new Error(`Task.tool must be 'browser' or 'desktop', got ${JSON.stringify(task.tool)}`);
  }
  if (!task.start || typeof task.start !== 'object' || Array.isArray(task.start)) {
    throw new Error('Task.start must be an object');
  }
  if (!Array.isArray(task.steps) || task.steps.length === 0) {
    throw new Error('Task.steps must be a non-empty array');
  }
  for (let i = 0; i < task.steps.length; i++) {
    const step = task.steps[i];
    if (!step || typeof step !== 'object') throw new Error(`Task.steps[${i}] must be an object`);
    if (!step.args || typeof step.args !== 'object' || typeof step.args.action !== 'string') {
      throw new Error(`Task.steps[${i}].args must be an object with string action`);
    }
    if (!step.expect || typeof step.expect !== 'object' || Array.isArray(step.expect)) {
      throw new Error(`Task.steps[${i}].expect must be an object`);
    }
  }
  if (!task.done || typeof task.done !== 'object' || typeof task.done.criterion !== 'string' || !task.done.criterion.trim()
    || !task.done.check || typeof task.done.check !== 'object') {
    throw new Error('Task.done must have non-empty criterion string and check object');
  }
  if (!Array.isArray(task.history)) {
    throw new Error('Task.history must be an array');
  }
  return task;
}

function browserExpectFromState(state = {}) {
  const expect = {};
  if (state.url !== undefined) expect.url = normalizeUrl(state.url);
  if (state.value !== undefined) expect.value = state.value;
  if (state.result !== undefined) expect.result = state.result;
  if (state.success !== undefined) expect.success = state.success;
  if (state.closed !== undefined) expect.closed = state.closed;
  if (state.download && typeof state.download === 'object') {
    expect.download = cleanObject({ bytes: state.download.bytes, sha256: state.download.sha256 });
  }
  return expect;
}

const isImageFile = name => typeof name === 'string' && /\.(png|jpe?g)$/i.test(name);
const isHexHash64 = hash => typeof hash === 'string' && /^[0-9a-f]{64}$/i.test(hash);

function tryReadImageBuffer(filePath) {
  return readFile(filePath).catch(() => null);
}

function tryComputeHash(buf) {
  if (!buf) return null;
  try {
    return computePngAhash(buf);
  } catch {
    return null;
  }
}

function tryComputePatch(buf, point) {
  if (!buf || !point) return null;
  try {
    return computePatchGray(buf, point.x, point.y);
  } catch {
    return null;
  }
}

/** Semantic UIA anchor of a recorded desktop step: click_mark target, or the element under a point click. */
function anchorFor(rec, args, recentElements) {
  const t = rec.result?.target;
  if (t && typeof t === 'object' && (t.name || t.automationId)) {
    return cleanObject({ windowTitle: t.windowTitle || undefined, name: t.name || undefined, controlType: t.controlType || undefined, automationId: t.automationId || undefined });
  }
  const point = pointOfStep(args);
  if (!point || !recentElements) return undefined;
  const el = elementAtPoint(recentElements.elements, point.x, point.y);
  if (!el) return undefined;
  return cleanObject({ windowTitle: recentElements.windowTitle || undefined, name: el.name || undefined, controlType: el.controlType || undefined, automationId: el.automationId || undefined });
}

export async function stepsFromAuditRecords(auditDir, tool, records) {
  const steps = [];
  let prevAfter = null;
  let frameStale = false;
  let prevMonitor = null;
  let recentElements = null;
  let sinceElements = 0;
  for (const rec of records) {
    if (tool === 'browser') {
      if (!rec.action || typeof rec.action !== 'object') continue;
      steps.push({
        args: cleanObject(rec.action),
        expect: browserExpectFromState(rec.state ?? {}),
      });
    } else if (tool === 'desktop') {
      if (rec.ok !== true || !rec.params || typeof rec.params !== 'object') continue;
      const args = cleanObject(rec.params);
      const recMonitor = Number.isInteger(args.monitor)
        ? args.monitor
        : (Number.isInteger(rec.result?.monitor) ? rec.result.monitor : prevMonitor);
      if (recMonitor !== prevMonitor) {
        frameStale = true;
        prevMonitor = recMonitor;
      }

      const hasFreshAfter = rec.after && rec.captured !== false && isImageFile(rec.after);
      const afterImg = hasFreshAfter ? await tryReadImageBuffer(resolve(auditDir, rec.after)) : null;
      const hash = (args.action === 'stop' || args.action === 'close') ? null : tryComputeHash(afterImg);
      const expect = hash
        ? { hash, threshold: DEFAULT_HASH_THRESHOLD }
        : { ok: true };

      const step = { args, expect };
      const point = pointOfStep(args);

      // Only build a precondition from a frame known to reflect screen state right before this step.
      const batchFollowup = Number.isInteger(rec.batchIndex) && rec.batchIndex > 0;
      let beforeFile = null;
      if (!(batchFollowup && frameStale)) {
        if (rec.before && !(frameStale && rec.before === prevAfter)) {
          beforeFile = rec.before;
        } else if (!rec.before && !frameStale) {
          beforeFile = prevAfter;
        }
      }

      // Elements are trusted for anchors only right after they were listed (the screen may have changed since).
      const anchor = anchorFor(rec, args, sinceElements <= 2 ? recentElements : null);
      if (anchor) step.anchor = anchor;
      if (args.action === 'elements' && Array.isArray(rec.result?.elements)) {
        recentElements = { elements: rec.result.elements, windowTitle: rec.result.windowTitle };
        sinceElements = 0;
      } else sinceElements++;

      if (point && beforeFile && isImageFile(beforeFile)) {
        const beforeBuf = await tryReadImageBuffer(resolve(auditDir, beforeFile));
        const gray = tryComputePatch(beforeBuf, point);
        if (gray) {
          step.precondition = {
            ...point, size: PRECONDITION_SIZE, grid: PRECONDITION_GRID, gray, maxMeanDiff: PRECONDITION_MAX_MEAN_DIFF,
          };
        }
      }
      steps.push(step);
      if (hasFreshAfter) {
        prevAfter = rec.after;
        frameStale = false;
      } else if (DESKTOP_MUTATING_ACTIONS.has(args.action) || rec.captured === false) {
        frameStale = true;
      }
    }
  }
  return steps;
}

export function proposeDoneCriterion(task) {
  if (!task || !Array.isArray(task.steps) || task.steps.length === 0) {
    throw new Error('Cannot propose done criterion for task without steps');
  }
  if (task.tool === 'browser') {
    const last = task.steps[task.steps.length - 1];
    const expect = cleanObject(last.expect);
    const parts = [];
    if (expect.success !== undefined) parts.push(`success=${JSON.stringify(expect.success)}`);
    if (expect.result !== undefined) parts.push(`result=${JSON.stringify(expect.result)}`);
    if (expect.value !== undefined) parts.push(`value=${JSON.stringify(expect.value)}`);
    if (expect.download?.sha256) parts.push(`download=${expect.download.bytes}B (${expect.download.sha256.slice(0, 12)})`);
    const summary = parts.length > 0 ? parts.join(', ') : 'completed';
    return {
      criterion: `Final browser state at ${expect.url ?? '/'}: ${summary}`,
      check: {
        type: 'browser_state',
        expect,
      },
    };
  }
  const visualStep = [...task.steps].reverse().find(s => isHexHash64(s.expect?.hash));
  if (visualStep) {
    const threshold = visualStep.expect.threshold ?? DEFAULT_HASH_THRESHOLD;
    return {
      criterion: `Final desktop screenshot matches hash ${visualStep.expect.hash.slice(0, 16)}... (Hamming distance <= ${threshold})`,
      check: {
        type: 'desktop_hash',
        hash: visualStep.expect.hash,
        threshold,
      },
    };
  }
  return {
    criterion: 'Desktop session completed without errors',
    check: { type: 'desktop_ok' },
  };
}

const isValidThreshold = t => t === undefined || (Number.isFinite(t) && t >= 0 && t <= 256);

function isValidPrecondition(pre, expectedPoint = null) {
  if (!pre || typeof pre !== 'object') return false;
  if (!Number.isFinite(pre.x) || !Number.isFinite(pre.y)) return false;
  if (expectedPoint && (Math.round(pre.x) !== Math.round(expectedPoint.x) || Math.round(pre.y) !== Math.round(expectedPoint.y))) {
    return false;
  }
  if (pre.maxMeanDiff !== undefined && (!Number.isFinite(pre.maxMeanDiff) || pre.maxMeanDiff < 0 || pre.maxMeanDiff > 255)) {
    return false;
  }
  if (!Number.isInteger(pre.size) || pre.size < 8 || !Number.isInteger(pre.grid) || pre.grid < 4) return false;
  if (typeof pre.gray !== 'string' || Buffer.from(pre.gray, 'base64').length !== pre.grid * pre.grid) return false;
  return true;
}

export function inspectTaskVerification(task) {
  if (!task || typeof task !== 'object' || !Array.isArray(task.steps)) {
    return {
      status: 'unverified',
      canReplayStrict: false,
      pointStepsTotal: 0,
      pointStepsVerified: 0,
      missingPreconditionSteps: [],
      invalidPreconditionSteps: [],
      hashedStepsCount: 0,
      hasDoneCheck: false,
      hasDoneHash: false,
      invalidDoneCheck: true,
      summary: 'Tarefa inválida',
    };
  }
  if (task.tool === 'browser') {
    const hasDoneCheck = Boolean(task.done?.check?.type === 'browser_state' && task.done.check.expect);
    return {
      status: hasDoneCheck ? 'verified' : 'partial',
      canReplayStrict: true,
      pointStepsTotal: 0,
      pointStepsVerified: 0,
      missingPreconditionSteps: [],
      invalidPreconditionSteps: [],
      hashedStepsCount: 0,
      hasDoneCheck,
      hasDoneHash: false,
      invalidDoneCheck: false,
      summary: hasDoneCheck ? 'Verificação de estado do navegador OK' : 'Sem expectativa final do navegador',
    };
  }

  let pointStepsTotal = 0;
  let pointStepsVerified = 0;
  let hashedStepsCount = 0;
  const missingPreconditionSteps = [];
  const invalidPreconditionSteps = [];
  const invalidExpectSteps = [];

  for (let i = 0; i < task.steps.length; i++) {
    const step = task.steps[i];
    if (isHexHash64(step?.expect?.hash)) {
      if (!isValidThreshold(step.expect.threshold)) invalidExpectSteps.push(i + 1);
      else hashedStepsCount++;
    }
    const point = pointOfStep(step?.args);
    if (point) {
      pointStepsTotal++;
      if (!step.precondition) {
        missingPreconditionSteps.push(i + 1);
      } else if (!isValidPrecondition(step.precondition, point)) {
        invalidPreconditionSteps.push(i + 1);
      } else {
        pointStepsVerified++;
      }
    }
  }

  const check = task.done?.check;
  const checkType = check?.type;
  const hasDoneHash = Boolean(checkType === 'desktop_hash' && isHexHash64(check.hash) && isValidThreshold(check.threshold));
  const unknownDoneType = Boolean(checkType && !['desktop_hash', 'desktop_ok'].includes(checkType));
  const invalidDoneCheck = Boolean((checkType === 'desktop_hash' && !hasDoneHash) || unknownDoneType || !checkType);
  const hasDoneCheck = hasDoneHash || checkType === 'desktop_ok';
  const canReplayStrict = missingPreconditionSteps.length === 0
    && invalidPreconditionSteps.length === 0
    && invalidExpectSteps.length === 0
    && !invalidDoneCheck;

  let status = 'verified';
  if (!canReplayStrict) {
    status = pointStepsVerified > 0 || hasDoneHash ? 'partial' : 'unverified';
  } else if (!hasDoneHash && pointStepsTotal === 0) {
    status = 'partial';
  }

  const parts = [];
  if (missingPreconditionSteps.length > 0) {
    parts.push(`${missingPreconditionSteps.length} passo(s) com coordenadas sem pré-condição visual (#${missingPreconditionSteps.join(', #')})`);
  }
  if (invalidPreconditionSteps.length > 0) {
    parts.push(`${invalidPreconditionSteps.length} pré-condição(ões) inválida(s) ou com coordenadas divergentes (#${invalidPreconditionSteps.join(', #')})`);
  }
  if (invalidExpectSteps.length > 0) {
    parts.push(`limiar de hash inválido (#${invalidExpectSteps.join(', #')})`);
  }
  if (invalidDoneCheck) {
    parts.push(unknownDoneType ? `tipo de critério desconhecido (${checkType})` : 'critério final desktop_hash sem hash/limiar válido');
  }
  const summary = parts.length > 0
    ? parts.join('; ')
    : (hasDoneHash ? 'Pré-condições e hash final verificáveis' : 'Pré-condições ok (sem hash visual final)');

  return {
    status,
    canReplayStrict,
    pointStepsTotal,
    pointStepsVerified,
    missingPreconditionSteps,
    invalidPreconditionSteps,
    hashedStepsCount,
    hasDoneCheck,
    hasDoneHash,
    invalidDoneCheck,
    summary,
  };
}

export async function repairTaskFromAssetsDir(task, assetsDir) {
  validateTask(task);
  if (task.tool !== 'desktop') {
    return { task, repairedSteps: 0, repairedPreconditions: 0, repairedHashes: 0, updatedDoneHash: false };
  }
  let entries = [];
  try {
    entries = await readdir(assetsDir);
  } catch {
    return { task, repairedSteps: 0, repairedPreconditions: 0, repairedHashes: 0, updatedDoneHash: false };
  }
  const byStepIdx = new Map();
  for (const name of entries) {
    const m = name.match(/^step-(\d+)\.(png|jpe?g)$/i);
    if (m) byStepIdx.set(Number.parseInt(m[1], 10), resolve(assetsDir, name));
  }
  if (byStepIdx.size === 0) {
    return { task, repairedSteps: 0, repairedPreconditions: 0, repairedHashes: 0, updatedDoneHash: false };
  }

  let lastFreshIdx = -1;
  let lastFreshBuf = null;
  let frameStale = false;
  let prevMonitor = null;
  let repairedPreconditions = 0;
  let repairedHashes = 0;
  let lastVisualHash = null;

  const newSteps = [];
  for (let i = 0; i < task.steps.length; i++) {
    const orig = task.steps[i];
    const step = { ...orig, args: { ...orig.args }, expect: { ...orig.expect } };
    const mon = Number.isInteger(step.args.monitor) ? step.args.monitor : prevMonitor;
    if (mon !== prevMonitor) {
      frameStale = true;
      prevMonitor = mon;
    }

    const point = pointOfStep(step.args);
    if (point && !isValidPrecondition(step.precondition) && !frameStale && lastFreshIdx >= 0 && lastFreshBuf) {
      const gray = tryComputePatch(lastFreshBuf, point);
      if (gray) {
        step.precondition = {
          ...point,
          size: PRECONDITION_SIZE,
          grid: PRECONDITION_GRID,
          gray,
          maxMeanDiff: PRECONDITION_MAX_MEAN_DIFF,
        };
        repairedPreconditions++;
      }
    }

    const imgPath = byStepIdx.get(i) ?? null;
    const stepBuf = imgPath ? await tryReadImageBuffer(imgPath) : null;
    const isCleanup = step.args.action === 'stop' || step.args.action === 'close';
    if (stepBuf && !isCleanup) {
      const hash = isHexHash64(step.expect?.hash) ? step.expect.hash : tryComputeHash(stepBuf);
      if (hash && !isHexHash64(orig.expect?.hash)) {
        step.expect = { hash, threshold: step.expect?.threshold ?? DEFAULT_HASH_THRESHOLD };
        repairedHashes++;
      }
      if (hash) lastVisualHash = hash;
      lastFreshIdx = i;
      lastFreshBuf = stepBuf;
      frameStale = false;
    } else if (isHexHash64(step.expect?.hash) && !isCleanup) {
      lastVisualHash = step.expect.hash;
      if (stepBuf) {
        lastFreshIdx = i;
        lastFreshBuf = stepBuf;
        frameStale = false;
      }
    } else if (!isCleanup && DESKTOP_MUTATING_ACTIONS.has(step.args.action)) {
      frameStale = true;
    }

    newSteps.push(step);
  }

  let updatedDoneHash = false;
  let newDone = { ...task.done };
  const hadValidDoneHash = Boolean(task.done?.check?.type === 'desktop_hash' && isHexHash64(task.done.check.hash));
  if (!hadValidDoneHash && lastVisualHash) {
    newDone = {
      ...task.done,
      check: {
        type: 'desktop_hash',
        hash: lastVisualHash,
        threshold: task.done?.check?.threshold ?? DEFAULT_HASH_THRESHOLD,
      },
    };
    updatedDoneHash = true;
  }

  const repairedSteps = repairedPreconditions + repairedHashes;
  if (repairedSteps === 0 && !updatedDoneHash) {
    return { task, repairedSteps: 0, repairedPreconditions: 0, repairedHashes: 0, updatedDoneHash: false };
  }

  const repairedTask = validateTask({
    ...task,
    steps: newSteps,
    done: newDone,
    history: [
      ...task.history,
      {
        timestamp: new Date().toISOString(),
        event: 'verification-repaired',
        repairedPreconditions,
        repairedHashes,
        updatedDoneHash,
      },
    ],
  });
  return { task: repairedTask, repairedSteps, repairedPreconditions, repairedHashes, updatedDoneHash };
}

/** Capture settings of the recorded session ({ format, maxWidth, scale, width, height }) so replay matches coordinates. */
export function captureFromAuditRecords(records) {
  const rec = records.find(r => r?.ok === true && r.result && typeof r.result.format === 'string' && !r.params?.crop);
  if (!rec) return null;
  const { format, scale, width, height } = rec.result;
  const maxWidth = rec.params?.maxWidth ?? (Number.isFinite(scale) && scale < 1 && Number.isInteger(width) ? width : undefined);
  return cleanObject({ format, maxWidth, scale, width, height });
}

export async function recordTask({ auditDir, tool, goal, name, start = {} }) {
  if (!['browser', 'desktop'].includes(tool)) {
    throw new Error(`--tool must be 'browser' or 'desktop', got ${JSON.stringify(tool)}`);
  }
  if (typeof goal !== 'string' || !goal.trim()) {
    throw new Error('--goal must be a non-empty string');
  }
  const absAuditDir = resolve(auditDir);
  const logName = tool === 'browser' ? 'browser.jsonl' : 'desktop.jsonl';
  const raw = await readFile(resolve(absAuditDir, logName), 'utf8');
  const records = parseJsonlSafe(raw);
  if (records.length === 0) {
    throw new Error(`No audit records found in ${resolve(absAuditDir, logName)}`);
  }
  const steps = await stepsFromAuditRecords(absAuditDir, tool, records);
  if (steps.length === 0) {
    throw new Error(`No valid steps recorded from ${resolve(absAuditDir, logName)}`);
  }
  const resolvedStart = { ...start };
  if (tool === 'browser') {
    if (!resolvedStart.fixturePath) resolvedStart.fixturePath = 'fixtures/acceptance/index.html';
    if (!resolvedStart.urlPath && records[0]?.state?.url) {
      try { resolvedStart.urlPath = new URL(records[0].state.url).pathname; } catch {}
    }
    if (!resolvedStart.notes) resolvedStart.notes = 'EchoFlow browser fixture';
  } else {
    if (!resolvedStart.platform) resolvedStart.platform = records[0]?.platform ?? process.platform;
    if (!resolvedStart.notes) resolvedStart.notes = 'EchoFlow desktop session';
    if (!resolvedStart.capture) {
      const capture = captureFromAuditRecords(records);
      if (capture) resolvedStart.capture = capture;
    }
  }

  const draftTask = {
    version: TASK_VERSION,
    name: name?.trim() || slugify(goal),
    goal: goal.trim(),
    tool,
    start: resolvedStart,
    steps,
    done: { criterion: 'Pending', check: {} },
    history: [
      {
        timestamp: new Date().toISOString(),
        event: 'recorded',
        tool,
        auditDir: basename(absAuditDir),
        stepsCount: steps.length,
      },
    ],
  };
  draftTask.done = proposeDoneCriterion(draftTask);
  return validateTask(draftTask);
}

export function extractState(result) {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const textBlock = (result.content ?? []).find(c => c.type === 'text');
  if (!textBlock) return {};
  try {
    return JSON.parse(textBlock.text);
  } catch {
    if (textBlock.text === 'closed') return { closed: true };
    return { rawText: textBlock.text };
  }
}

export function extractImageBase64(result) {
  const imageBlock = (result.content ?? []).find(c => c.type === 'image' && typeof c.data === 'string');
  return imageBlock?.data ?? null;
}

export function checkBrowserExpect(expect, state) {
  for (const [key, expectedVal] of Object.entries(expect ?? {})) {
    if (key === 'url') {
      const normExp = normalizeUrl(expectedVal);
      const normAct = normalizeUrl(state?.url);
      if (normExp !== normAct) {
        return { ok: false, reason: `Expected url=${JSON.stringify(normExp)}, got ${JSON.stringify(normAct)}`, expected: expectedVal, actual: state?.url };
      }
      continue;
    }
    if (key === 'download') {
      const actDl = state?.download;
      if (!actDl) {
        return { ok: false, reason: 'Expected download metadata, got none', expected: expectedVal, actual: null };
      }
      if (expectedVal?.bytes !== undefined && actDl.bytes !== expectedVal.bytes) {
        return { ok: false, reason: `Expected download.bytes=${expectedVal.bytes}, got ${actDl.bytes}`, expected: expectedVal, actual: actDl };
      }
      if (expectedVal?.sha256 !== undefined && actDl.sha256 !== expectedVal.sha256) {
        return { ok: false, reason: `Expected download.sha256=${expectedVal.sha256}, got ${actDl.sha256}`, expected: expectedVal, actual: actDl };
      }
      continue;
    }
    if (state?.[key] !== expectedVal) {
      return {
        ok: false,
        reason: `Expected ${key}=${JSON.stringify(expectedVal)}, got ${JSON.stringify(state?.[key])}`,
        expected: expectedVal,
        actual: state?.[key],
      };
    }
  }
  return { ok: true };
}

export function checkDesktopExpect(expect, state, imageBase64) {
  if (expect?.ok !== undefined && state?.ok !== expect.ok) {
    return { ok: false, reason: `Expected ok=${expect.ok}, got ${state?.ok}`, expected: expect.ok, actual: state?.ok };
  }
  if (typeof expect?.hash === 'string') {
    if (!imageBase64) {
      return { ok: false, reason: 'Expected screenshot image for desktop hash check, got none', expected: expect.hash, actual: null };
    }
    const actualHash = computePngAhash(imageBase64);
    const threshold = expect.threshold ?? DEFAULT_HASH_THRESHOLD;
    const distance = hammingDistance(actualHash, expect.hash);
    if (distance > threshold) {
      return {
        ok: false,
        reason: `Screenshot Hamming distance ${distance} exceeds threshold ${threshold}`,
        expected: { hash: expect.hash, threshold },
        actual: { hash: actualHash, distance },
      };
    }
    return { ok: true, distance };
  }
  return { ok: true };
}

export function checkDesktopPrecondition(pre, imageBase64) {
  if (!imageBase64) {
    return { ok: false, reason: `no screenshot available to verify target region at (${pre.x},${pre.y})`, expected: pre, actual: null };
  }
  const gray = computePatchGray(imageBase64, pre.x, pre.y, pre.size, pre.grid);
  const meanDiff = patchMeanDiff(gray, pre.gray);
  const max = pre.maxMeanDiff ?? PRECONDITION_MAX_MEAN_DIFF;
  if (meanDiff > max) {
    return {
      ok: false,
      reason: `target region at (${pre.x},${pre.y}) differs from recording: meanDiff=${meanDiff.toFixed(2)} exceeds ${max}`,
      expected: { x: pre.x, y: pre.y, maxMeanDiff: max },
      actual: { meanDiff },
    };
  }
  return { ok: true, meanDiff };
}

export function checkDone(done, tool, lastState, lastImageBase64, options = {}) {
  const check = done?.check;
  if (!check || typeof check !== 'object' || !check.type) {
    return options.allowUnverified
      ? { ok: true, unverified: true, reason: 'No done check configured' }
      : { ok: false, unverified: true, reason: 'No done check configured' };
  }
  if (check.type === 'browser_state' && check.expect) {
    return checkBrowserExpect(check.expect, lastState ?? {});
  }
  if (check.type === 'desktop_hash') {
    if (isHexHash64(check.hash) && isValidThreshold(check.threshold)) {
      return checkDesktopExpect({ hash: check.hash, threshold: check.threshold }, lastState ?? {}, lastImageBase64);
    }
    if (options.allowUnverified) {
      return { ok: true, unverified: true, reason: 'desktop_hash check has no valid 64-hex hash or threshold' };
    }
    return { ok: false, unverified: true, reason: 'desktop_hash check has no valid 64-hex hash or threshold', expected: { type: 'desktop_hash', hash: '64-hex' }, actual: check };
  }
  if (check.type === 'desktop_ok') {
    return { ...checkDesktopExpect({ ok: true }, lastState ?? {}, lastImageBase64), unverified: true };
  }
  if (options.allowUnverified) {
    return { ok: true, unverified: true, reason: `Unknown done check type: ${check.type}` };
  }
  return { ok: false, unverified: true, reason: `Unknown done check type: ${check.type}`, expected: 'browser_state | desktop_hash | desktop_ok', actual: check.type };
}

function buildFallbackPrompt(task, harness, deviation) {
  const toolDesc = harness === 'agy'
    ? `the echoflow MCP server's ${task.tool} tool (call_mcp_tool with ServerName echoflow and ToolName ${task.tool})`
    : (harness === 'codex'
        ? `the echoflow ${task.tool} MCP tool`
        : `the echoflow ${task.tool} MCP tool (mcp__echoflow__${task.tool})`);
  const forbidden = harness === 'agy'
    ? 'Do not use built-in browser_* tools, shell, other MCP servers or subagents; the only file you may read is the echoflow tool schema.'
    : 'Do not use shell, file tools, other MCP servers or subagents.';
  return [
    `EchoFlow task fallback recovery for "${task.name}".`,
    `Goal: ${task.goal}`,
    `Done criterion: ${task.done.criterion}`,
    `Deviation detected at step ${deviation.stepIndex} (${JSON.stringify(deviation.args)}): ${deviation.reason}.`,
    `Use only ${toolDesc}. ${forbidden}`,
    `Open the session/fixture, verify the current screen before repeating actions, perform all steps needed to satisfy the done criterion, verify with a fresh screenshot, and stop cleanly.`,
  ].join('\n');
}

async function runFallbackHarness({ task, harness, deviation, fixtureUrl, env: callerEnv, toolsDir, signal }) {
  if (!SUPPORTED_FALLBACK_HARNESSES.includes(harness)) {
    throw new Error(`--fallback must be 'claude', 'codex' or 'agy', got ${JSON.stringify(harness)}`);
  }
  if (signal?.aborted) {
    throw new Error('Replay aborted before launching fallback');
  }
  const baseEnv = callerEnv ?? process.env;
  const fallbackDir = await mkdtemp(join(tmpdir(), `echoflow-fallback-${harness}-`));
  const auditDir = resolve(fallbackDir, 'audit');
  const workDir = resolve(fallbackDir, 'workspace');
  await mkdir(auditDir, { recursive: true });
  await mkdir(workDir, { recursive: true });

  const env = task.tool === 'browser'
    ? {
        ECHOFLOW_BROWSER: '1',
        ECHOFLOW_FIXTURE_URL: fixtureUrl,
        ECHOFLOW_ARTIFACT_DIR: auditDir,
        ECHOFLOW_AUDIT_DIR: auditDir,
        ECHOFLOW_HARNESS: harness,
        ...(baseEnv.ECHOFLOW_OWNER_PIDS ? { ECHOFLOW_OWNER_PIDS: baseEnv.ECHOFLOW_OWNER_PIDS } : {}),
        ...(baseEnv.ECHOFLOW_ABORT_FILE ? { ECHOFLOW_ABORT_FILE: baseEnv.ECHOFLOW_ABORT_FILE } : {}),
      }
    : {
        ECHOFLOW_DESKTOP: '1',
        ECHOFLOW_AUDIT_DIR: auditDir,
        ECHOFLOW_HARNESS: `${harness}-desktop`,
        ...Object.fromEntries(
          (process.platform === 'win32'
            ? ['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PATH', 'PATHEXT', 'ECHOFLOW_POWERSHELL', 'ECHOFLOW_OWNER_PIDS', 'ECHOFLOW_ABORT_FILE']
            : ['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'ECHOFLOW_PYTHON', 'ECHOFLOW_OWNER_PIDS', 'ECHOFLOW_ABORT_FILE'])
            .filter(k => baseEnv[k])
            .map(k => [k, baseEnv[k]]),
        ),
      };

  const { command: bin } = resolveHarnessBinary(harness, { env: baseEnv, toolsDir });
  const prompt = buildFallbackPrompt(task, harness, deviation);
  const events = [];
  let output = '';
  let errors = '';
  let child;
  let timer;
  const onAbort = () => {
    if (child?.pid) killProcessTree(child.pid);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const spawnHarness = async () => {
    let cmdArgs;
    let stdinText;
    if (harness === 'claude') {
      const mcpConfig = resolve(fallbackDir, 'mcp-config.json');
      await writeFile(
        mcpConfig,
        JSON.stringify({ mcpServers: { echoflow: { command: process.execPath, args: [SERVER_ENTRY], env } } }, null, 2),
      );
      const model = baseEnv.ECHOFLOW_CLAUDE_MODEL ?? 'sonnet';
      cmdArgs = [
        '-p', prompt,
        '--mcp-config', mcpConfig,
        '--strict-mcp-config',
        '--tools', '',
        '--allowedTools', `mcp__echoflow__${task.tool}`,
        '--permission-mode', 'dontAsk',
        '--no-session-persistence',
        '--output-format', 'stream-json',
        '--verbose',
        '--model', model,
      ];
    } else if (harness === 'codex') {
      const model = baseEnv.ECHOFLOW_CODEX_MODEL ?? null;
      cmdArgs = buildCodexExecSpec({
        server: { command: process.execPath, args: [SERVER_ENTRY] },
        env,
        enabledTools: [task.tool],
        workDir,
        model,
        serverName: 'echoflow',
      });
      stdinText = prompt;
    } else {
      cmdArgs = [
        '-p', prompt,
        '--output-format', 'stream-json',
        '--dangerously-skip-permissions',
        ...(baseEnv.ECHOFLOW_AGY_MODEL ? ['--model', baseEnv.ECHOFLOW_AGY_MODEL] : []),
      ];
    }
    const resolved = resolveBinInvocation(bin, cmdArgs);
    child = spawn(resolved.command, resolved.args, {
      cwd: workDir,
      env: baseEnv,
      shell: resolved.shell,
      detached: process.platform !== 'win32',
      stdio: [stdinText !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    if (stdinText !== undefined && child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdinText);
    }
    if (signal?.aborted && child?.pid) killProcessTree(child.pid);
    timer = setTimeout(() => {
      if (child?.pid) killProcessTree(child.pid);
    }, FALLBACK_TIMEOUT_MS);
    child.stderr.on('data', d => { errors = (errors + d).slice(-12000); });
    createInterface({ input: child.stdout }).on('line', line => {
      output += line + '\n';
      try { events.push(JSON.parse(line)); } catch {}
    });
    const [exitCode] = await once(child, 'close');
    return exitCode;
  };

  try {
    const exitCode = harness === 'agy'
      ? await withAgyEntry(
          agyConfigPath(),
          () => {
            const addArgs = [
              'mcp', 'add',
              ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
              'echoflow', '--', process.execPath, SERVER_ENTRY,
            ];
            const addCmd = resolveBinInvocation(bin, addArgs);
            execFileSync(addCmd.command, addCmd.args, { env: baseEnv, stdio: 'ignore', shell: addCmd.shell, windowsHide: true });
          },
          spawnHarness,
        )
      : await spawnHarness();

    if (signal?.aborted) {
      throw new Error('Replay aborted by user');
    }
    if (exitCode !== 0) {
      throw new Error(`Fallback harness '${harness}' exited with code ${exitCode}${errors ? `: ${errors.trim()}` : ''}`);
    }
    const logName = task.tool === 'browser' ? 'browser.jsonl' : 'desktop.jsonl';
    const rawAudit = await readFile(resolve(auditDir, logName), 'utf8').catch(() => '');
    const records = parseJsonlSafe(rawAudit);
    const fallbackSteps = await stepsFromAuditRecords(auditDir, task.tool, records);
    if (fallbackSteps.length === 0) {
      throw new Error(`Fallback harness '${harness}' recorded 0 MCP steps in ${logName}`);
    }
    const lastRec = records[records.length - 1];
    const lastImgRec = [...records].reverse().find(r => r?.ok !== false && r?.captured !== false && r?.after);
    let lastState = task.tool === 'browser' ? (lastRec?.state ?? {}) : (lastRec?.result ?? { ok: lastRec?.ok });
    let lastImageBase64 = null;
    if (task.tool === 'desktop' && lastImgRec?.after) {
      lastImageBase64 = (await readFile(resolve(auditDir, lastImgRec.after))).toString('base64');
    }
    const fallbackCapture = task.tool === 'desktop' ? captureFromAuditRecords(records) : null;
    const stepAssets = [];
    let idx = 0;
    for (const rec of records) {
      const isBrowser = rec?.action && typeof rec.action === 'object';
      if (isBrowser) {
        if (!rec.action || typeof rec.action !== 'object') continue;
      } else if (rec?.ok !== true || !rec?.params || typeof rec.params !== 'object') {
        continue;
      }
      const imgFile = isBrowser ? rec.screenshot : (rec.captured !== false ? (rec.after ?? rec.result?.screenshot) : null);
      if (typeof imgFile === 'string' && basename(imgFile) === imgFile && isImageFile(imgFile)) {
        const buf = await tryReadImageBuffer(resolve(auditDir, imgFile));
        if (buf) {
          stepAssets.push({
            filename: `step-${String(idx).padStart(3, '0')}.${imgFile.toLowerCase().endsWith('.png') ? 'png' : 'jpg'}`,
            buf,
          });
        }
      }
      idx++;
    }
    return { fallbackSteps, fallbackCapture, stepAssets, lastState, lastImageBase64, eventsCount: events.length, output };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    clearTimeout(timer);
    if (child?.pid) killProcessTree(child.pid);
    await rm(fallbackDir, { recursive: true, force: true });
  }
}

/**
 * The fallback agent re-runs the task from the initial state (open included), so its recording
 * replaces every step; keeping the pre-deviation prefix would duplicate open and those steps.
 */
export function applyFallback(task, deviation, fallbackSteps, harness, fallbackCapture = null) {
  return {
    ...task,
    ...(fallbackCapture ? { start: { ...task.start, capture: fallbackCapture } } : {}),
    steps: [...fallbackSteps],
    history: [
      ...task.history,
      {
        timestamp: new Date().toISOString(),
        event: 'fallback',
        harness,
        failedStep: deviation.stepIndex,
        reason: deviation.reason,
        replacedTailCount: task.steps.length,
        newTailCount: fallbackSteps.length,
        totalSteps: fallbackSteps.length,
      },
    ],
  };
}

/** Replay must capture like the recording: PNG whenever hashes/patches were recorded, and the same maxWidth. */
export function replayCaptureOptions(task) {
  if (task?.tool !== 'desktop') return {};
  const rec = task.start?.capture ?? {};
  const needsPng = task.steps.some(st => typeof st.expect?.hash === 'string' || st.precondition?.gray !== undefined)
    || typeof task.done?.check?.hash === 'string';
  const format = needsPng ? 'png' : (rec.format === 'jpeg' ? 'jpeg' : 'png');
  return cleanObject({ format, maxWidth: Number.isInteger(rec.maxWidth) ? rec.maxWidth : undefined });
}

function withCapture(args, capture) {
  if (!capture.format || args.action === 'stop' || args.action === 'close') return args;
  return { ...args, ...capture };
}

function anchorInstruction(anchor) {
  return `clique no ${anchor.controlType || 'elemento'} "${anchor.name}"`;
}

function sameWindow(a, b) {
  const na = String(a ?? '').trim().toLowerCase();
  const nb = String(b ?? '').trim().toLowerCase();
  return !na || !nb || na.includes(nb) || nb.includes(na);
}

/** UIA relocation ($0, ~100 ms): exact anchor match first, then the router's confident UIA match. */
async function relocateByAnchor(client, anchor) {
  const reply = await client.callTool({ name: 'desktop', arguments: { action: 'elements', includeImage: false } });
  if (reply?.isError) return null;
  const report = extractState(reply) ?? {};
  const elements = Array.isArray(report.elements) ? report.elements : [];
  if (!elements.length || !sameWindow(anchor.windowTitle, report.windowTitle)) return null;
  const exact = findAnchoredElement(elements, anchor);
  if (exact) return exact;
  if (!anchor.name) return null;
  const decision = chooseMethod({ instruction: anchorInstruction(anchor), elements, capabilities: { code: false, uia: true, vision: false } });
  return decision.method === 'uia' ? elements.find(e => e.id === decision.target) ?? null : null;
}

function repairedArgs(args, { mark, point }) {
  const keepMonitor = args.monitor !== undefined ? { monitor: args.monitor } : {};
  if (mark !== undefined && (args.action === 'click' || args.action === 'click_mark')) return { action: 'click_mark', mark, ...keepMonitor };
  if (!point) return null;
  if (args.action === 'click_mark') return { action: 'click', x: point.x, y: point.y, ...keepMonitor };
  const dx = point.x - args.x;
  const dy = point.y - args.y;
  return {
    ...args, x: point.x, y: point.y,
    ...(args.action === 'drag' ? { toX: Math.max(0, args.toX + dx), toY: Math.max(0, args.toY + dy) } : {}),
  };
}

function imageSize(base64, report = {}) {
  if (Number.isInteger(report.width) && Number.isInteger(report.height)) return { width: report.width, height: report.height };
  const buf = Buffer.from(base64, 'base64');
  if (buf.length >= 24 && buf.readUInt32BE(12) === 0x49484452) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let pos = 2;
    while (pos + 9 < buf.length) {
      if (buf[pos] !== 0xff) { pos++; continue; }
      const marker = buf[pos + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) { pos += 2; continue; }
      const len = buf.readUInt16BE(pos + 2);
      if (len < 2) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && pos + 8 < buf.length) {
        return { width: buf.readUInt16BE(pos + 7), height: buf.readUInt16BE(pos + 5) };
      }
      pos += 2 + len;
    }
  }
  return null;
}

/** Single-step self-healing: UIA anchor first, then local visual grounding of just this step. Null = escalate. */
async function repairDesktopStep({ client, step, imageBase64, capture, provider }) {
  if (step.anchor) {
    const el = await relocateByAnchor(client, step.anchor).catch(() => null);
    if (el) {
      const args = repairedArgs(step.args, { mark: el.id, point: el.center });
      if (args) return { method: 'uia', args, to: el.center ? { x: el.center.x, y: el.center.y, mark: el.id } : { mark: el.id } };
    }
  }
  const instruction = step.description ?? (step.anchor?.name ? anchorInstruction(step.anchor) : null);
  if (!provider || !instruction) return null;
  let image = imageBase64;
  let report = {};
  if (!image) {
    const shot = await client.callTool({ name: 'desktop', arguments: withCapture({ action: 'screenshot' }, capture) });
    image = extractImageBase64(shot);
    report = extractState(shot) ?? {};
  }
  const size = image ? imageSize(image, report) : null;
  if (!size) return null;
  const dir = await mkdtemp(join(tmpdir(), 'echoflow-repair-'));
  let located;
  try {
    const imagePath = join(dir, Buffer.from(image, 'base64')[0] === 0x89 ? 'frame.png' : 'frame.jpg');
    await writeFile(imagePath, Buffer.from(image, 'base64'));
    located = await provider.locate({ imagePath, ...size, instruction });
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  if (!Number.isInteger(located?.x) || !Number.isInteger(located?.y) || located.x < 0 || located.y < 0
    || located.x >= size.width || located.y >= size.height) return null;
  const args = repairedArgs(step.args, { point: located });
  return args ? { method: 'local-vlm', args, to: { x: located.x, y: located.y } } : null;
}

export async function replayTask(task, options = {}) {
  validateTask(task);
  const verification = inspectTaskVerification(task);
  if (task.tool === 'desktop' && !options.allowUnverified) {
    if (verification.missingPreconditionSteps.length > 0) {
      const idx = verification.missingPreconditionSteps[0] - 1;
      throw new Error(`Refusing to replay: desktop step ${idx} (${task.steps[idx].args.action}) has no precondition, so a wrong screen would go undetected. Re-record the task or pass --allow-unverified.`);
    }
    if (verification.invalidPreconditionSteps.length > 0) {
      const idx = verification.invalidPreconditionSteps[0] - 1;
      throw new Error(`Refusing to replay: desktop step ${idx} (${task.steps[idx].args.action}) has malformed precondition data. Re-record or repair verification, or pass --allow-unverified.`);
    }
    if (verification.invalidDoneCheck) {
      throw new Error('Refusing to replay: desktop done check specifies desktop_hash without a valid 64-hex hash. Re-record or repair verification, or pass --allow-unverified.');
    }
  }
  const fixtureUrl = options.fixtureUrl
    ?? process.env.ECHOFLOW_FIXTURE_URL
    ?? task.start?.fixtureUrl
    ?? 'http://127.0.0.1:4317';
  const tempArtifacts = !options.artifactDir && !process.env.ECHOFLOW_ARTIFACT_DIR
    ? await mkdtemp(join(tmpdir(), 'echoflow-replay-'))
    : null;
  const artifactDir = options.artifactDir ?? process.env.ECHOFLOW_ARTIFACT_DIR ?? tempArtifacts;
  const auditDir = options.auditDir ?? process.env.ECHOFLOW_AUDIT_DIR;

  const childEnv = {
    ...process.env,
    ...(options.env ?? {}),
    ECHOFLOW_ARTIFACT_DIR: artifactDir,
  };
  delete childEnv.ECHOFLOW_HEADED;
  if (task.tool === 'browser') {
    childEnv.ECHOFLOW_BROWSER = '1';
    childEnv.ECHOFLOW_FIXTURE_URL = fixtureUrl;
    delete childEnv.ECHOFLOW_DESKTOP;
  } else {
    childEnv.ECHOFLOW_DESKTOP = '1';
    delete childEnv.ECHOFLOW_BROWSER;
  }
  if (auditDir) childEnv.ECHOFLOW_AUDIT_DIR = auditDir;
  else delete childEnv.ECHOFLOW_AUDIT_DIR;
  const capture = replayCaptureOptions(task);
  if (task.tool === 'desktop') {
    // A profile inherited from the shell must not change the recorded capture format/scale.
    delete childEnv.ECHOFLOW_PROFILE;
    if (capture.format) childEnv.ECHOFLOW_CAPTURE_FORMAT = capture.format;
    if (capture.maxWidth) childEnv.ECHOFLOW_CAPTURE_MAX_WIDTH = String(capture.maxWidth);
    else delete childEnv.ECHOFLOW_CAPTURE_MAX_WIDTH;
  }
  const repairProvider = options.localRepairProvider
    ?? (options.localRepair ? createProvider('ollama', { model: options.localRepairModel ?? 'lfm3-vl' }) : null);
  const repairs = [];

  const client = options.client ?? new Client({ name: 'echoflow-task-replay', version: '0.1.0' });
  const transport = options.client ? undefined : new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_ENTRY],
    env: childEnv,
    stderr: 'pipe',
  });

  const abortFile = typeof childEnv.ECHOFLOW_ABORT_FILE === 'string' && childEnv.ECHOFLOW_ABORT_FILE.trim()
    ? childEnv.ECHOFLOW_ABORT_FILE.trim()
    : null;
  let deviation = null;
  let lastState = null;
  let lastImageBase64 = null;
  let lastImageMonitor = undefined;
  let replayFrameStale = false;
  let executed = 0;
  let doneUnverified = false;
  let aborted = Boolean(options.signal?.aborted) || Boolean(abortFile && existsSync(abortFile));

  const onAbort = () => {
    aborted = true;
    const pid = transport?._process?.pid;
    if (pid) killProcessTree(pid);
    client.callTool({ name: task.tool, arguments: { action: task.tool === 'browser' ? 'close' : 'stop' } }).catch(() => {});
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    if (aborted) throw new Error('Replay aborted by user');
    await client.connect(transport);
    for (let i = 0; i < task.steps.length; i++) {
      if (aborted || options.signal?.aborted || (abortFile && existsSync(abortFile))) {
        aborted = true;
        deviation = { stepIndex: i, args: task.steps[i].args, reason: 'Replay aborted by user', expected: task.steps[i].expect, actual: { aborted: true } };
        break;
      }
      const step = task.steps[i];
      let args = step.args;
      let repaired = false;
      if (task.tool === 'desktop') {
        const stepMonitor = Number.isInteger(args.monitor) ? args.monitor : lastImageMonitor;
        const monitorChanged = stepMonitor !== undefined && lastImageMonitor !== undefined && stepMonitor !== lastImageMonitor;
        if (step.precondition && (!lastImageBase64 || replayFrameStale || monitorChanged)) {
          const freshArgs = { action: 'screenshot', ...(stepMonitor !== undefined ? { monitor: stepMonitor } : {}) };
          const freshShot = await client.callTool({ name: 'desktop', arguments: withCapture(freshArgs, capture) });
          if (!freshShot?.isError) {
            const freshState = extractState(freshShot);
            const freshImg = extractImageBase64(freshShot);
            if (freshImg && freshState?.captured !== false) {
              lastImageBase64 = freshImg;
              lastImageMonitor = Number.isInteger(freshState?.monitor) ? freshState.monitor : stepMonitor;
              replayFrameStale = false;
            }
          }
        }
        const pre = step.precondition ? checkDesktopPrecondition(step.precondition, lastImageBase64) : { ok: true };
        // Marks are renumbered on every elements call, so anchored click_mark steps are always re-resolved.
        if (!pre.ok || (step.anchor && step.args.action === 'click_mark')) {
          const fix = await repairDesktopStep({ client, step, imageBase64: lastImageBase64, capture, provider: repairProvider });
          const changed = fix && (!pre.ok || fix.args.action !== step.args.action || fix.args.mark !== step.args.mark);
          if (fix) args = fix.args;
          if (changed) {
            repaired = true;
            repairs.push(cleanObject({
              timestamp: new Date().toISOString(),
              event: 'step-repaired',
              stepIndex: i,
              method: fix.method,
              reason: pre.ok ? 'UIA mark renumbered' : pre.reason,
              from: pointOfStep(step.args) ?? (step.args.mark !== undefined ? { mark: step.args.mark } : undefined),
              to: fix.to,
              anchor: step.anchor,
            }));
          } else if (!pre.ok) {
            deviation = { stepIndex: i, args: step.args, reason: pre.reason, expected: pre.expected, actual: pre.actual };
            break;
          }
        }
      }
      const result = await client.callTool({ name: task.tool, arguments: task.tool === 'desktop' ? withCapture(args, capture) : args });
      if (result.isError) {
        const msg = (result.content ?? []).find(c => c.type === 'text')?.text ?? 'MCP tool returned isError';
        deviation = { stepIndex: i, args: step.args, reason: `Tool error: ${msg}`, expected: step.expect, actual: { isError: true, error: msg } };
        break;
      }
      const state = extractState(result);
      const imageBase64 = extractImageBase64(result);
      // A relocated step legitimately lands on a shifted screen: verify ok only; later preconditions/done still guard.
      const check = task.tool === 'browser'
        ? checkBrowserExpect(step.expect, state)
        : checkDesktopExpect(repaired ? { ok: true } : step.expect, state, imageBase64);
      if (!check.ok) {
        deviation = { stepIndex: i, args: step.args, reason: check.reason, expected: check.expected, actual: check.actual };
        break;
      }
      executed++;
      lastState = state;
      if (task.tool === 'desktop') {
        const nextMon = Number.isInteger(args.monitor) ? args.monitor : (Number.isInteger(state?.monitor) ? state.monitor : lastImageMonitor);
        if (imageBase64 && state?.captured !== false) {
          lastImageBase64 = imageBase64;
          lastImageMonitor = nextMon;
          replayFrameStale = false;
        } else if (DESKTOP_MUTATING_ACTIONS.has(args.action) || (nextMon !== undefined && nextMon !== lastImageMonitor)) {
          replayFrameStale = true;
          if (nextMon !== undefined && nextMon !== lastImageMonitor) lastImageBase64 = null;
        }
      } else if (imageBase64) {
        lastImageBase64 = imageBase64;
      }
    }

    if (!deviation && !aborted && !options.signal?.aborted) {
      const doneRes = checkDone(task.done, task.tool, lastState, lastImageBase64, { allowUnverified: Boolean(options.allowUnverified) });
      doneUnverified = Boolean(doneRes.unverified);
      if (!doneRes.ok) {
        deviation = {
          stepIndex: task.steps.length,
          args: null,
          reason: `Done check failed: ${doneRes.reason}`,
          expected: doneRes.expected,
          actual: doneRes.actual,
        };
      }
    }
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    const closeAction = task.tool === 'browser' ? { action: 'close' } : { action: 'stop' };
    await client.callTool({ name: task.tool, arguments: closeAction }).catch(() => {});
    await client.close().catch(() => {});
    if (tempArtifacts) await rm(tempArtifacts, { recursive: true, force: true });
  }

  if (repairs.length) {
    task = { ...task, history: [...task.history, ...repairs] };
    if (!deviation && options.taskPath) await writeFile(resolve(options.taskPath), JSON.stringify(task, null, 2) + '\n', 'utf8');
  }

  const unverified = Boolean(doneUnverified || (options.allowUnverified && !verification.canReplayStrict) || !verification.hasDoneCheck);

  if (abortFile && existsSync(abortFile)) aborted = true;
  if (aborted || options.signal?.aborted) {
    return {
      ok: false,
      aborted: true,
      mode: 'replay',
      stepsExecuted: executed,
      fallbackUsed: false,
      unverified,
      verification,
      repairs,
      deviation: deviation ?? { stepIndex: executed, args: null, reason: 'Replay aborted by user' },
      task,
    };
  }

  if (!deviation) {
    return { ok: true, mode: 'replay', stepsExecuted: executed, fallbackUsed: false, unverified, verification, repairs, task };
  }

  if (!options.fallback) {
    return { ok: false, mode: 'replay', stepsExecuted: executed, fallbackUsed: false, unverified, verification, repairs, deviation, task };
  }

  const fb = await runFallbackHarness({
    task,
    harness: options.fallback,
    deviation,
    fixtureUrl,
    env: options.env,
    toolsDir: options.toolsDir,
    signal: options.signal,
  });
  const doneAfterFb = checkDone(task.done, task.tool, fb.lastState, fb.lastImageBase64, { allowUnverified: Boolean(options.allowUnverified) });
  if (!doneAfterFb.ok) {
    throw new Error(`Fallback completed but done.check failed: ${doneAfterFb.reason}`);
  }

  const updatedTask = applyFallback(task, deviation, fb.fallbackSteps, options.fallback, fb.fallbackCapture);
  const fbVerification = inspectTaskVerification(updatedTask);
  if (updatedTask.tool === 'desktop' && !options.allowUnverified && !fbVerification.canReplayStrict) {
    throw new Error(`Fallback completed but recorded steps failed verification: ${fbVerification.summary}`);
  }
  const { replacedTailCount } = updatedTask.history[updatedTask.history.length - 1];

  if (options.taskPath) {
    const absTaskPath = resolve(options.taskPath);
    const targetAssetsDir = options.assetsDir ? resolve(options.assetsDir) : `${absTaskPath.replace(/\.json$/i, '')}.assets`;
    if (Array.isArray(fb.stepAssets) && fb.stepAssets.length > 0) {
      await rm(targetAssetsDir, { recursive: true, force: true }).catch(() => {});
      await mkdir(targetAssetsDir, { recursive: true });
      for (const item of fb.stepAssets) {
        await writeFile(resolve(targetAssetsDir, item.filename), item.buf);
      }
    }
    await writeFile(absTaskPath, JSON.stringify(updatedTask, null, 2) + '\n', 'utf8');
  }

  return {
    ok: true,
    mode: 'replay',
    stepsExecuted: executed,
    fallbackUsed: true,
    unverified: Boolean(doneAfterFb.unverified || !fbVerification.canReplayStrict),
    verification: fbVerification,
    harness: options.fallback,
    failedStep: deviation.stepIndex,
    replacedTailCount,
    newTailCount: fb.fallbackSteps.length,
    totalSteps: updatedTask.steps.length,
    task: updatedTask,
  };
}

export function compileTask(task) {
  validateTask(task);
  // shortcut: the standalone script lacks the pre-action region check (checkDesktopPrecondition); add it before allowing desktop compile.
  if (task.tool === 'desktop') throw new Error('compile supports browser tasks only; replay desktop tasks with `task replay`, which checks each target region before acting');
  const taskLiteral = JSON.stringify(task, null, 2);
  const repoRootUrlLiteral = JSON.stringify(REPO_ROOT_URL);
  return `// Auto-generated standalone EchoFlow task replay script (CP4 / PDF-27)
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';

const REPO_ROOT_URL = ${repoRootUrlLiteral};
const DEFAULT_HASH_THRESHOLD = ${DEFAULT_HASH_THRESHOLD};
const NIBBLE_POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

export const TASK = ${taskLiteral};

async function loadSdk(specifier, fallbackSubpath) {
  try {
    return await import(specifier);
  } catch {
    return await import(new URL(fallbackSubpath, REPO_ROOT_URL).href);
  }
}

function normalizeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') parsed.port = '';
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 33 || sig.some((b, i) => buf[i] !== b)) throw new Error('Invalid PNG signature');
  let pos = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0, palette = null;
  const idatChunks = [];
  while (pos + 8 <= buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const chunk = buf.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4);
      bitDepth = chunk[8]; colorType = chunk[9]; interlace = chunk[12];
      if (interlace !== 0) throw new Error('Interlaced PNGs are not supported');
    } else if (type === 'PLTE') palette = chunk;
    else if (type === 'IDAT') idatChunks.push(chunk);
    else if (type === 'IEND') break;
    pos += 12 + length;
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error('Unsupported PNG color type: ' + colorType);
  const raw = inflateSync(Buffer.concat(idatChunks));
  const sampleBytes = bitDepth / 8;
  const bpp = channels * sampleBytes;
  const stride = width * bpp;
  const luma = new Uint8Array(width * height);
  let prev = new Uint8Array(stride);
  let offset = 0;
  for (let y = 0; y < height; y++) {
    const filterType = raw[offset++];
    const curr = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const x = raw[offset + i];
      const a = i >= bpp ? curr[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      if (filterType === 0) curr[i] = x;
      else if (filterType === 1) curr[i] = (x + a) & 0xff;
      else if (filterType === 2) curr[i] = (x + b) & 0xff;
      else if (filterType === 3) curr[i] = (x + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) curr[i] = (x + paethPredictor(a, b, c)) & 0xff;
      else throw new Error('Unsupported PNG filter type: ' + filterType);
    }
    offset += stride;
    for (let px = 0; px < width; px++) {
      const o = px * bpp;
      if (colorType === 0 || colorType === 4) luma[y * width + px] = curr[o];
      else if (colorType === 2 || colorType === 6) {
        luma[y * width + px] = Math.round(0.299 * curr[o] + 0.587 * curr[o + sampleBytes] + 0.114 * curr[o + sampleBytes * 2]);
      } else {
        const pi = curr[o] * 3;
        luma[y * width + px] = Math.round(0.299 * (palette[pi] ?? 0) + 0.587 * (palette[pi + 1] ?? 0) + 0.114 * (palette[pi + 2] ?? 0));
      }
    }
    prev = curr;
  }
  return { width, height, luma };
}

function computePngAhash(buffer) {
  const { width, height, luma } = decodePng(buffer);
  const cells = new Float64Array(256);
  let total = 0;
  for (let gy = 0; gy < 16; gy++) {
    const y0 = Math.min(height - 1, Math.floor((gy * height) / 16));
    const y1 = Math.max(y0 + 1, Math.min(height, Math.floor(((gy + 1) * height) / 16)));
    for (let gx = 0; gx < 16; gx++) {
      const x0 = Math.min(width - 1, Math.floor((gx * width) / 16));
      const x1 = Math.max(x0 + 1, Math.min(width, Math.floor(((gx + 1) * width) / 16)));
      let sum = 0, count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) { sum += luma[y * width + x]; count++; }
      }
      const avg = sum / count;
      cells[gy * 16 + gx] = avg;
      total += avg;
    }
  }
  const mean = total / 256;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 256; i++) if (cells[i] > mean) bytes[i >> 3] |= 1 << (7 - (i & 7));
  return Buffer.from(bytes).toString('hex');
}

function hammingDistance(hexA, hexB) {
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    dist += NIBBLE_POPCOUNT[Number.parseInt(hexA[i], 16) ^ Number.parseInt(hexB[i], 16)];
  }
  return dist;
}

function extractState(result) {
  if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
  const textBlock = (result.content ?? []).find(c => c.type === 'text');
  if (!textBlock) return {};
  try { return JSON.parse(textBlock.text); }
  catch { return textBlock.text === 'closed' ? { closed: true } : { rawText: textBlock.text }; }
}

function checkExpect(tool, expect, state, imageBase64) {
  if (tool === 'browser') {
    for (const [key, expectedVal] of Object.entries(expect ?? {})) {
      if (key === 'url') {
        if (normalizeUrl(expectedVal) !== normalizeUrl(state?.url)) {
          return 'Expected url=' + JSON.stringify(normalizeUrl(expectedVal)) + ', got ' + JSON.stringify(normalizeUrl(state?.url));
        }
      } else if (key === 'download') {
        const dl = state?.download;
        if (!dl) return 'Expected download metadata, got none';
        if (expectedVal?.bytes !== undefined && dl.bytes !== expectedVal.bytes) return 'Download bytes mismatch';
        if (expectedVal?.sha256 !== undefined && dl.sha256 !== expectedVal.sha256) return 'Download sha256 mismatch';
      } else if (state?.[key] !== expectedVal) {
        return 'Expected ' + key + '=' + JSON.stringify(expectedVal) + ', got ' + JSON.stringify(state?.[key]);
      }
    }
    return null;
  }
  if (expect?.ok !== undefined && state?.ok !== expect.ok) return 'Expected ok=' + expect.ok + ', got ' + state?.ok;
  if (typeof expect?.hash === 'string') {
    if (!imageBase64) return 'Expected screenshot image, got none';
    const distance = hammingDistance(computePngAhash(Buffer.from(imageBase64, 'base64')), expect.hash);
    const threshold = expect.threshold ?? DEFAULT_HASH_THRESHOLD;
    if (distance > threshold) return 'Screenshot Hamming distance ' + distance + ' exceeds threshold ' + threshold;
  }
  return null;
}

export async function run() {
  const { Client } = await loadSdk('@modelcontextprotocol/sdk/client/index.js', 'node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js');
  const { StdioClientTransport } = await loadSdk('@modelcontextprotocol/sdk/client/stdio.js', 'node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js');
  const serverPath = process.env.ECHOFLOW_SERVER_PATH ?? fileURLToPath(new URL('dist/index.js', REPO_ROOT_URL));
  const tempDir = process.env.ECHOFLOW_ARTIFACT_DIR ? null : await mkdtemp(join(tmpdir(), 'echoflow-compiled-'));
  const env = { ...process.env, ECHOFLOW_ARTIFACT_DIR: process.env.ECHOFLOW_ARTIFACT_DIR ?? tempDir };
  delete env.ECHOFLOW_HEADED;
  if (TASK.tool === 'browser') {
    env.ECHOFLOW_BROWSER = '1';
    env.ECHOFLOW_FIXTURE_URL = process.env.ECHOFLOW_FIXTURE_URL ?? TASK.start?.fixtureUrl ?? 'http://127.0.0.1:4317';
    delete env.ECHOFLOW_DESKTOP;
  } else {
    env.ECHOFLOW_DESKTOP = '1';
    delete env.ECHOFLOW_BROWSER;
  }

  const client = new Client({ name: 'echoflow-compiled-task', version: '0.1.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], env, stderr: 'pipe' });
  let lastState = null, lastImage = null;
  try {
    await client.connect(transport);
    for (let i = 0; i < TASK.steps.length; i++) {
      const step = TASK.steps[i];
      const result = await client.callTool({ name: TASK.tool, arguments: step.args });
      if (result.isError) {
        const msg = (result.content ?? []).find(c => c.type === 'text')?.text ?? 'Tool error';
        throw new Error('Deviation at step ' + i + ': ' + msg);
      }
      const state = extractState(result);
      const imageBase64 = (result.content ?? []).find(c => c.type === 'image')?.data ?? null;
      const err = checkExpect(TASK.tool, step.expect, state, imageBase64);
      if (err) throw new Error('Deviation at step ' + i + ': ' + err);
      lastState = state;
      if (imageBase64) lastImage = imageBase64;
    }
    const check = TASK.done?.check;
    if (check?.type === 'browser_state' && check.expect) {
      const err = checkExpect('browser', check.expect, lastState ?? {}, lastImage);
      if (err) throw new Error('Done check failed: ' + err);
    } else if (check?.type === 'desktop_hash' && typeof check.hash === 'string') {
      const err = checkExpect('desktop', { hash: check.hash, threshold: check.threshold }, lastState ?? {}, lastImage);
      if (err) throw new Error('Done check failed: ' + err);
    }
    return { ok: true, name: TASK.name, stepsExecuted: TASK.steps.length };
  } finally {
    const closeAction = TASK.tool === 'browser' ? { action: 'close' } : { action: 'stop' };
    await client.callTool({ name: TASK.tool, arguments: closeAction }).catch(() => {});
    await client.close().catch(() => {});
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const summary = await run();
    console.log(JSON.stringify(summary));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  }
}
`;
}

export async function confirmCriterion(taskPath, { yes = false, input = process.stdin, output = process.stdout } = {}) {
  const absPath = resolve(taskPath);
  const task = validateTask(JSON.parse(await readFile(absPath, 'utf8')));
  const proposed = proposeDoneCriterion(task);
  output.write(`Proposed done.criterion: ${proposed.criterion}\n`);
  output.write(`Proposed done.check: ${JSON.stringify(proposed.check)}\n`);

  let accepted = Boolean(yes);
  if (!yes) {
    output.write('Confirm done criterion? [y/N] ');
    const rl = createInterface({ input });
    const answer = await new Promise(res => {
      let resolved = false;
      rl.once('line', line => { resolved = true; rl.close(); res(line); });
      rl.once('close', () => { if (!resolved) res(''); });
    });
    accepted = /^(y|yes|s|sim)$/i.test(String(answer).trim());
  }

  if (!accepted) {
    output.write('Criterion not confirmed; task file unchanged.\n');
    return { confirmed: false, proposed, task };
  }

  const now = new Date().toISOString();
  const updatedTask = {
    ...task,
    done: {
      ...proposed,
      confirmed: true,
      confirmedAt: now,
    },
    history: [
      ...task.history,
      { timestamp: now, event: 'criterion-confirmed', criterion: proposed.criterion },
    ],
  };
  await writeFile(absPath, JSON.stringify(updatedTask, null, 2) + '\n', 'utf8');
  return { confirmed: true, proposed, task: updatedTask };
}

function parseFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--yes' || a === '-y') {
      flags.yes = true;
    } else if (a === '--allow-unverified') {
      flags.allowUnverified = true;
    } else if (a === '--local-repair') {
      flags.localRepair = true;
    } else if (a.startsWith('--') || a === '-o') {
      const key = a === '-o' ? 'output' : a.slice(2);
      const val = args[i + 1];
      if (val === undefined) throw new Error(`Missing value for flag ${a}`);
      flags[key] = val;
      i++;
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function usage() {
  return [
    'Usage:',
    '  node scripts/task.mjs record <audit-dir> --tool browser|desktop --goal "..." [-o task.json] [--name "..."]',
    '  node scripts/task.mjs compile <task.json> [-o replay.mjs]',
    '  node scripts/task.mjs replay <task.json> [--fallback claude|codex|agy] [--allow-unverified] [--local-repair]',
    '  node scripts/task.mjs criterion <task.json> [--yes]',
  ].join('\n');
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    console.log(usage());
    return;
  }
  const { positional, flags } = parseFlags(rest);

  if (command === 'record') {
    const auditDir = positional[0];
    if (!auditDir) throw new Error('record requires <audit-dir>\n' + usage());
    const start = {};
    if (flags['start-url']) start.fixtureUrl = flags['start-url'];
    if (flags['fixture-path']) start.fixturePath = flags['fixture-path'];
    if (flags['start-notes']) start.notes = flags['start-notes'];
    const task = await recordTask({ auditDir, tool: flags.tool, goal: flags.goal, name: flags.name, start });
    const outPath = resolve(flags.output ?? 'task.json');
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, JSON.stringify(task, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({ ok: true, output: outPath, steps: task.steps.length }));
    return;
  }

  if (command === 'compile') {
    const taskPath = positional[0];
    if (!taskPath) throw new Error('compile requires <task.json>\n' + usage());
    const task = JSON.parse(await readFile(resolve(taskPath), 'utf8'));
    const code = compileTask(task);
    const outPath = resolve(flags.output ?? 'replay.mjs');
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, code, 'utf8');
    console.log(JSON.stringify({ ok: true, output: outPath, steps: task.steps.length }));
    return;
  }

  if (command === 'replay') {
    const taskPath = positional[0];
    if (!taskPath) throw new Error('replay requires <task.json>\n' + usage());
    const absTaskPath = resolve(taskPath);
    const task = JSON.parse(await readFile(absTaskPath, 'utf8'));
    const result = await replayTask(task, {
      taskPath: absTaskPath,
      fallback: flags.fallback,
      fixtureUrl: flags['fixture-url'],
      allowUnverified: Boolean(flags.allowUnverified),
      localRepair: Boolean(flags.localRepair),
    });
    const { task: _task, ...summary } = result;
    console.log(JSON.stringify(summary));
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (command === 'criterion') {
    const taskPath = positional[0];
    if (!taskPath) throw new Error('criterion requires <task.json>\n' + usage());
    const res = await confirmCriterion(taskPath, { yes: Boolean(flags.yes) });
    if (!res.confirmed) process.exitCode = 1;
    return;
  }

  throw new Error(`Unknown subcommand: ${command}\n${usage()}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
