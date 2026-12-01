import { chromium, type Browser, type Page } from 'playwright';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, win32 } from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/** Locates an installed system Chromium/Edge/Brave binary for browser automation without Playwright Chromium. */
export function findSystemBrowserExecutable({
  platform = process.platform,
  env = process.env,
  existsSyncFn = existsSync,
} = {}): string | null {
  if (platform === 'win32') {
    const pf = env.ProgramFiles || 'C:\\Program Files';
    const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = env.LOCALAPPDATA || '';
    const candidates = [
      win32.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      win32.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      win32.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      win32.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(local ? [win32.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
      win32.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      ...(local ? [win32.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')] : []),
    ];
    return candidates.find(p => existsSyncFn(p)) ?? null;
  }
  const bins = platform === 'darwin'
    ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
      ]
    : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'];
  const pathDirs = String(env.PATH ?? '/usr/bin:/bin').split(':').filter(Boolean);
  for (const name of bins) {
    if (name.startsWith('/')) {
      if (existsSyncFn(name)) return name;
      continue;
    }
    for (const dir of pathDirs) {
      const full = join(dir, name);
      if (existsSyncFn(full)) return full;
    }
  }
  return null;
}

function resolveBrowserExecutable(): string | undefined {
  const explicit = process.env.ECHOFLOW_BROWSER_EXECUTABLE?.trim();
  if (explicit) return explicit;
  try {
    const pwExec = chromium.executablePath();
    if (pwExec && existsSync(pwExec)) return undefined;
  } catch {
    // Fall back to system Chromium/Edge/Chrome when Playwright Chromium is absent.
  }
  return findSystemBrowserExecutable() ?? undefined;
}

const verifiedStepSchema = z.object({
  action: z.enum(['click', 'fill']),
  selector: z.string().min(1).max(200),
  text: z.string().max(2000).optional(),
  expect: z.object({
    selector: z.string().min(1).max(200),
    kind: z.enum(['text', 'value']),
    equals: z.string().max(2000),
  }),
}).superRefine((s, ctx) => {
  if (s.action === 'fill' && s.text === undefined) {
    ctx.addIssue({ code: 'custom', path: ['text'], message: 'fill step requires text' });
  }
});

async function readPageState(page: Page) {
  return page.evaluate(() => {
    const msg = document.querySelector('#message') as HTMLInputElement | HTMLTextAreaElement | null;
    const res = document.querySelector('#result') as HTMLElement | null;
    return {
      value: msg && typeof msg.value === 'string' ? msg.value : null,
      result: res ? res.textContent : null,
      success: res ? res.getAttribute('data-success') : null,
    };
  });
}

async function collectInteractiveElements(page: Page, limit = 100) {
  return page.evaluate((maxItems: number) => {
    const isVisible = (el: Element) => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const uniqueSelector = (el: Element): string | null => {
      const esc = (v: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : v.replace(/([^\w-])/g, '\\$1'));
      const candidates: string[] = [];
      const id = el.getAttribute('id');
      if (id) candidates.push(`#${esc(id)}`);
      const testId = el.getAttribute('data-testid');
      if (testId) candidates.push(`[data-testid="${testId.replace(/"/g, '\\"')}"]`);
      const name = el.getAttribute('name');
      if (name) candidates.push(`${el.tagName.toLowerCase()}[name="${name.replace(/"/g, '\\"')}"]`);
      const aria = el.getAttribute('aria-label');
      if (aria) candidates.push(`${el.tagName.toLowerCase()}[aria-label="${aria.replace(/"/g, '\\"')}"]`);
      for (const sel of candidates) {
        try {
          if (document.querySelectorAll(sel).length === 1) return sel;
        } catch {}
      }
      // Fallback CSS path using nth-of-type when unique attributes are absent.
      const parts: string[] = [];
      let cur: Element | null = el;
      while (cur && cur.nodeType === 1 && cur !== document.body) {
        let seg = cur.tagName.toLowerCase();
        const parent: Element | null = cur.parentElement;
        if (parent) {
          const sameTag = Array.from(parent.children).filter(c => c.tagName === cur!.tagName);
          if (sameTag.length > 1) seg += `:nth-of-type(${sameTag.indexOf(cur) + 1})`;
        }
        parts.unshift(seg);
        const full = parts.join(' > ');
        try {
          if (document.querySelectorAll(full).length === 1) return full;
        } catch {}
        cur = parent;
      }
      return null;
    };
    const nodes = Array.from(document.querySelectorAll('a, button, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [tabindex]'));
    const visible = nodes.filter(isVisible);
    const items = [];
    for (const el of visible) {
      if (items.length >= maxItems) break;
      const selector = uniqueSelector(el);
      if (!selector) continue;
      const inputEl = el as HTMLInputElement;
      const isPassword = el.tagName.toLowerCase() === 'input' && inputEl.type?.toLowerCase() === 'password';
      items.push({
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') ?? (el.tagName.toLowerCase() === 'a' ? 'link' : el.tagName.toLowerCase() === 'button' ? 'button' : null),
        type: el.tagName.toLowerCase() === 'input' ? (inputEl.type || 'text') : null,
        name: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 80),
        selector,
        disabled: Boolean((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true'),
        ...(isPassword ? {} : 'value' in inputEl && typeof inputEl.value === 'string' && inputEl.value.length > 0 ? { value: inputEl.value.slice(0, 120) } : {}),
      });
    }
    return { elements: items, totalVisible: visible.length, truncated: visible.length > items.length };
  }, limit);
}

export function registerBrowser(server: McpServer) {
  const origin = new URL(process.env.ECHOFLOW_FIXTURE_URL ?? 'http://127.0.0.1:4317').origin;
  if (new URL(origin).hostname !== '127.0.0.1') throw new Error('Fixture must use IPv4 loopback');
  let browser: Browser | undefined;
  let page: Page | undefined;
  let busy = false;
  let auditSequence = 0;
  const close = async () => { await browser?.close(); browser = undefined; page = undefined; };
  const browserInputSchema = z.object({
    action: z.enum(['open', 'fill', 'click', 'download', 'observe', 'elements', 'verified_steps', 'close']),
    selector: z.string().max(200).optional(),
    text: z.string().max(2000).optional(),
    url: z.string().max(500).optional(),
    steps: z.array(verifiedStepSchema).min(1).max(5).optional(),
    includeImage: z.boolean().optional(),
    format: z.enum(['png', 'jpeg']).optional(),
    quality: z.number().int().min(1).max(100).optional(),
  });
  const compactSchema = process.env.ECHOFLOW_COMPACT_SCHEMA === '1';
  server.registerTool('browser', {
    description: compactSchema
      ? 'Operate isolated local fixture browser. Actions: open, fill, click, download, observe, elements, verified_steps (1..5), close.'
      : 'Operate an isolated local fixture browser. Actions: open, fill, click, download, observe, elements, verified_steps, close. Use elements to list interactive DOM controls with unique selectors; use verified_steps for 1..5 click/fill steps with postconditions (preserves session and returns screenshot on mismatch). Browser automation only, not OS input.',
    inputSchema: (compactSchema ? z.object({ action: z.string() }).passthrough() : browserInputSchema) as typeof browserInputSchema,
  }, async rawInput => {
    let parsedInput: z.infer<typeof browserInputSchema>;
    try {
      parsedInput = browserInputSchema.parse(rawInput);
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] };
    }
    const { action, selector, text, url, steps, includeImage = true, format = 'png', quality = 75 } = parsedInput;
    if (busy) return { isError: true, content: [{ type: 'text', text: 'Browser is busy' }] };
    busy = true;
    const started = Date.now();
    try {
      if (action === 'close') { await close(); return { content: [{ type: 'text', text: 'closed' }] }; }
      if (action === 'open') {
        const targetUrl = url ? new URL(url, origin) : new URL(origin);
        if (targetUrl.origin !== origin) throw new Error('Target URL must stay within the configured loopback fixture origin');
        await close();
        const executablePath = resolveBrowserExecutable();
        browser = await chromium.launch({
          headless: process.env.ECHOFLOW_HEADED !== '1',
          ...(executablePath ? { executablePath } : {}),
        });
        const context = await browser.newContext({ acceptDownloads: true });
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        page = await context.newPage(); page.setDefaultTimeout(10000);
        await page.goto(targetUrl.href, { waitUntil: 'load' });
      }
      if (!page) throw new Error('Call open first');
      let downloadReport = {};
      let elementsReport: Record<string, unknown> = {};
      let batchReport: Record<string, unknown> = {};
      let forceDiagnosticImage = false;

      if (action === 'elements') {
        elementsReport = await collectInteractiveElements(page);
      } else if (action === 'verified_steps') {
        if (!steps || steps.length === 0) throw new Error('Provide 1..5 steps for verified_steps');
        let attempted = 0;
        let completed = 0;
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i];
          const target = page.locator(step.selector);
          const count = await target.count();
          if (count !== 1) throw new Error(`Step ${i + 1} selector matched ${count} elements; observe before retrying`);
          attempted++;
          if (step.action === 'fill') await target.fill(step.text!);
          else await target.click();

          const observed = page.locator(step.expect.selector);
          const deadline = Date.now() + 500;
          let actual: string | null = null;
          while (true) {
            actual = step.expect.kind === 'value' ? await observed.inputValue() : await observed.textContent();
            if (actual === step.expect.equals || Date.now() >= deadline) break;
            await new Promise(r => setTimeout(r, 40));
          }
          if (actual !== step.expect.equals) {
            forceDiagnosticImage = true;
            batchReport = {
              ok: true,
              status: 'expectation_failed',
              attempted,
              completed,
              abortedAt: i,
              error: `Step ${i + 1} acted but postcondition failed (expected=${JSON.stringify(step.expect.equals)}, actual=${JSON.stringify(actual)})`,
            };
            break;
          }
          completed++;
        }
        if (!batchReport.status) {
          batchReport = { ok: true, status: 'completed', attempted, completed };
        }
      } else if (action === 'fill') {
        if (!selector || text === undefined) throw new Error('fill requires selector and text');
        await page.locator(selector).fill(text);
      } else if (action === 'click') {
        if (!selector) throw new Error('click requires selector');
        await page.locator(selector).click();
      } else if (action === 'download') {
        if (!selector) throw new Error('download requires selector');
        const pending = page.waitForEvent('download');
        const [download] = await Promise.all([pending, page.locator(selector).click()]);
        const dir = resolve(process.env.ECHOFLOW_ARTIFACT_DIR ?? 'artifacts'); await mkdir(dir, { recursive: true });
        const path = resolve(dir, 'echoflow-sample.csv'); await download.saveAs(path);
        const bytes = await readFile(path);
        downloadReport = { download: { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } };
      }

      const domState = await readPageState(page);
      const emitImage = includeImage || forceDiagnosticImage;
      const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const screenshot = emitImage
        ? await page.screenshot(format === 'jpeg' ? { type: 'jpeg', quality } : { type: 'png' })
        : null;
      const state = {
        method: 'playwright-browser',
        desktopInput: false,
        url: page.url(),
        ...domState,
        ...downloadReport,
        ...elementsReport,
        ...batchReport,
        captured: Boolean(screenshot),
        ...(screenshot ? { format, mimeType, imageBytes: screenshot.length } : {}),
      };
      if (process.env.ECHOFLOW_AUDIT_DIR) {
        const dir = resolve(process.env.ECHOFLOW_AUDIT_DIR); await mkdir(dir, { recursive: true });
        let file: string | null = null;
        if (screenshot) {
          const ext = format === 'jpeg' ? 'jpg' : 'png';
          file = `${String(auditSequence++).padStart(3, '0')}-${action}.${ext}`;
          await writeFile(resolve(dir, file), screenshot);
        }
        await appendFile(resolve(dir, 'browser.jsonl'), JSON.stringify({
          timestamp: new Date().toISOString(),
          startedAt: new Date(started).toISOString(),
          endedAt: new Date().toISOString(),
          action: { action, selector, text, steps },
          state,
          durationMs: Date.now() - started,
          captured: Boolean(screenshot),
          screenshot: file,
        }) + '\n');
      }
      return {
        structuredContent: state,
        content: [
          { type: 'text', text: JSON.stringify(state) },
          ...(screenshot ? [{ type: 'image' as const, data: screenshot.toString('base64'), mimeType }] : []),
        ],
      };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] };
    } finally { busy = false; }
  });
  return close;
}
