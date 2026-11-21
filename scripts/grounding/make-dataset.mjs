import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_FIXTURE = resolve(ROOT, 'fixtures/grounding/index.html');
const DEFAULT_OUT = resolve(ROOT, 'datasets/grounding');

const VIEWPORTS = [
  { width: 960, height: 640 },
  { width: 1024, height: 700 },
  { width: 1152, height: 720 },
  { width: 1280, height: 720 },
  { width: 1280, height: 800 },
];

export async function generateDataset({
  count = 50,
  outDir = DEFAULT_OUT,
  fixturePath = DEFAULT_FIXTURE,
  seedOffset = 1,
} = {}) {
  const resolvedOut = resolve(outDir);
  await mkdir(resolvedOut, { recursive: true });
  const html = await readFile(resolve(fixturePath), 'utf8');

  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const browser = await chromium.launch({ headless: true });
  const items = [];
  let totalPngBytes = 0;

  try {
    const padWidth = Math.max(2, String(count).length);
    for (let i = 0; i < count; i++) {
      const seed = seedOffset + i;
      const vp = VIEWPORTS[(seed - 1) % VIEWPORTS.length];
      const context = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
      const page = await context.newPage();
      try {
        await page.goto(`${baseUrl}/?seed=${seed}`, { waitUntil: 'load' });
        await page.waitForFunction(() => Boolean(window.__GROUNDING_META__));
        const meta = await page.evaluate(() => window.__GROUNDING_META__);
        if (!meta?.bbox || meta.bbox.width <= 0 || meta.bbox.height <= 0) {
          throw new Error(`Invalid bbox for seed ${seed}: ${JSON.stringify(meta)}`);
        }
        const { x, y, width: bw, height: bh } = meta.bbox;
        if (x < 0 || y < 0 || x + bw > meta.width || y + bh > meta.height) {
          throw new Error(`Out-of-bounds bbox for seed ${seed}: ${JSON.stringify(meta)}`);
        }
        const id = String(i + 1).padStart(padWidth, '0');
        const image = `${id}.png`;
        const imagePath = resolve(resolvedOut, image);
        await page.screenshot({ path: imagePath, type: 'png' });
        totalPngBytes += (await stat(imagePath)).size;
        items.push({
          id,
          image,
          width: meta.width,
          height: meta.height,
          instruction: meta.instruction,
          bbox: meta.bbox,
          seed: meta.seed,
          layout: meta.layout,
          targetType: meta.targetType,
        });
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }

  const labelsPath = resolve(resolvedOut, 'labels.jsonl');
  await writeFile(labelsPath, items.map(item => JSON.stringify(item)).join('\n') + '\n', 'utf8');
  return { count: items.length, outDir: resolvedOut, labelsPath, totalPngBytes, items };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--count' && argv[i + 1]) opts.count = Number.parseInt(argv[++i], 10);
    else if (arg === '--out' && argv[i + 1]) opts.outDir = argv[++i];
    else if (arg === '--seed-offset' && argv[i + 1]) opts.seedOffset = Number.parseInt(argv[++i], 10);
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await generateDataset(parseArgs(process.argv.slice(2)));
  console.log(JSON.stringify({
    count: result.count,
    outDir: result.outDir,
    labelsPath: result.labelsPath,
    totalPngBytes: result.totalPngBytes,
    totalPngMB: Number((result.totalPngBytes / (1024 * 1024)).toFixed(3)),
  }));
}
