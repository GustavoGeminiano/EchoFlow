import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_SEED = 20261120;
export const DEFAULT_ROW_COUNT = 200;

export const REGIOES = ['Norte', 'Nordeste', 'Centro-Oeste', 'Sudeste', 'Sul'];
export const PRODUTOS = [
  { name: 'Notebook', basePrice: 3450.0 },
  { name: 'Monitor', basePrice: 1280.0 },
  { name: 'Teclado', basePrice: 240.0 },
  { name: 'Mouse', basePrice: 135.0 },
  { name: 'Headset', basePrice: 390.0 },
  { name: 'Webcam', basePrice: 310.0 },
];

const REGIAO_MULTIPLIER = {
  Norte: 0.96,
  Nordeste: 0.98,
  'Centro-Oeste': 1.0,
  Sudeste: 1.04,
  Sul: 1.02,
};

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function formatIsoDate(dayOffset) {
  const baseMs = Date.UTC(2026, 0, 1);
  const date = new Date(baseMs + dayOffset * 86400000);
  return date.toISOString().slice(0, 10);
}

export function generateVendasRows({ seed = DEFAULT_SEED, rowCount = DEFAULT_ROW_COUNT } = {}) {
  const rand = mulberry32(seed);
  const rows = [];
  for (let i = 0; i < rowCount; i++) {
    // Guarantee deterministic coverage of every region and product across the first rows,
    // then sample uniformly so every slice is well populated.
    const regiao = i < REGIOES.length ? REGIOES[i] : REGIOES[Math.floor(rand() * REGIOES.length)];
    const prod = i < PRODUTOS.length ? PRODUTOS[i] : PRODUTOS[Math.floor(rand() * PRODUTOS.length)];
    const dayOffset = Math.floor(rand() * 300); // 2026-01-01 .. 2026-10-27
    const quantidade = 1 + Math.floor(rand() * 8);
    const priceJitter = 0.9 + rand() * 0.2;
    const regMult = REGIAO_MULTIPLIER[regiao] ?? 1.0;
    const rawValor = quantidade * prod.basePrice * priceJitter * regMult;
    const valor = Math.round(rawValor * 100) / 100;
    rows.push({
      data: formatIsoDate(dayOffset),
      regiao,
      produto: prod.name,
      quantidade,
      valor,
    });
  }
  return rows;
}

export function formatVendasCsv(rows) {
  const lines = ['data,regiao,produto,quantidade,valor'];
  for (const row of rows) {
    lines.push(`${row.data},${row.regiao},${row.produto},${row.quantidade},${row.valor.toFixed(2)}`);
  }
  return lines.join('\n') + '\n';
}

export function parseVendasCsv(csvText) {
  const lines = csvText.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error('CSV must include header and at least one data row');
  const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
  const expected = ['data', 'regiao', 'produto', 'quantidade', 'valor'];
  for (const col of expected) {
    if (!headers.includes(col)) throw new Error(`Missing CSV column: ${col}`);
  }
  const idx = Object.fromEntries(expected.map(col => [col, headers.indexOf(col)]));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',').map(s => s.trim());
    if (parts.length < 5) throw new Error(`Malformed CSV row at line ${i + 1}`);
    const quantidade = Number(parts[idx.quantidade]);
    const valor = Number(parts[idx.valor]);
    if (!Number.isFinite(quantidade) || !Number.isFinite(valor)) {
      throw new Error(`Invalid numeric value at line ${i + 1}`);
    }
    rows.push({
      data: parts[idx.data],
      regiao: parts[idx.regiao],
      produto: parts[idx.produto],
      quantidade,
      valor,
    });
  }
  return rows;
}

export function summarizeByRegiao(rows) {
  const totals = new Map();
  for (const row of rows) {
    const prev = totals.get(row.regiao) ?? 0;
    totals.set(row.regiao, Math.round((prev + row.valor) * 100) / 100);
  }
  return Object.fromEntries([...totals.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')));
}

export function summarizeOverall(rows) {
  let totalValor = 0;
  let totalQuantidade = 0;
  for (const row of rows) {
    totalValor += row.valor;
    totalQuantidade += row.quantidade;
  }
  totalValor = Math.round(totalValor * 100) / 100;
  const ticketMedio = totalQuantidade > 0 ? Math.round((totalValor / totalQuantidade) * 100) / 100 : 0;
  return {
    rows: rows.length,
    totalValor,
    totalQuantidade,
    ticketMedio,
    byRegiao: summarizeByRegiao(rows),
  };
}

async function main() {
  const args = process.argv.slice(2);
  let seed = DEFAULT_SEED;
  let rowCount = DEFAULT_ROW_COUNT;
  let outPath = null;
  let syncMultiapp = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--seed') seed = Number(args[++i]);
    else if (arg === '--rows') rowCount = Number(args[++i]);
    else if (arg === '--out') { outPath = resolve(args[++i]); syncMultiapp = false; }
    else if (arg === '--no-multiapp') syncMultiapp = false;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(seed) || !Number.isInteger(rowCount) || rowCount < 1) {
    throw new Error('Invalid --seed or --rows');
  }
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const powerbiCsvPath = outPath ?? resolve(root, 'fixtures/powerbi/vendas.csv');
  const rows = generateVendasRows({ seed, rowCount });
  const csv = formatVendasCsv(rows);
  await mkdir(dirname(powerbiCsvPath), { recursive: true });
  await writeFile(powerbiCsvPath, csv, 'utf8');
  if (syncMultiapp) {
    const multiappCsvPath = resolve(root, 'fixtures/multiapp/vendas.csv');
    await mkdir(dirname(multiappCsvPath), { recursive: true });
    await writeFile(multiappCsvPath, csv, 'utf8');
  }
  console.log(JSON.stringify({
    ok: true,
    seed,
    outPath: powerbiCsvPath,
    syncedMultiapp: syncMultiapp,
    summary: summarizeOverall(rows),
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
