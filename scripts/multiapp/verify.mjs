import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseVendasCsv, summarizeByRegiao } from '../powerbi/make-data.mjs';
import { getZipEntry, readZipEntries } from '../powerbi/zip.mjs';

const defaultCsvPath = fileURLToPath(new URL('../../fixtures/multiapp/vendas.csv', import.meta.url));

function decodeXmlEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, entity) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    if (entity.startsWith('#x')) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(parseInt(entity.slice(1), 10));
    return _;
  });
}

function parseAttributes(attrString) {
  const attrs = {};
  const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrString)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

export function parseXml(xmlText) {
  const cleaned = xmlText.replace(/^\uFEFF/, '');
  const root = { tag: '#document', attrs: {}, children: [] };
  const stack = [root];
  let i = 0;

  while (i < cleaned.length) {
    const lt = cleaned.indexOf('<', i);
    if (lt < 0) {
      const tail = cleaned.slice(i);
      if (tail) stack[stack.length - 1].children.push(decodeXmlEntities(tail));
      break;
    }
    if (lt > i) {
      stack[stack.length - 1].children.push(decodeXmlEntities(cleaned.slice(i, lt)));
    }
    if (cleaned.startsWith('<!--', lt)) {
      const end = cleaned.indexOf('-->', lt + 4);
      i = end < 0 ? cleaned.length : end + 3;
      continue;
    }
    if (cleaned.startsWith('<![CDATA[', lt)) {
      const end = cleaned.indexOf(']]>', lt + 9);
      const text = end < 0 ? cleaned.slice(lt + 9) : cleaned.slice(lt + 9, end);
      stack[stack.length - 1].children.push(text);
      i = end < 0 ? cleaned.length : end + 3;
      continue;
    }
    if (cleaned.startsWith('<?', lt)) {
      const end = cleaned.indexOf('?>', lt + 2);
      i = end < 0 ? cleaned.length : end + 2;
      continue;
    }
    if (cleaned.startsWith('<!', lt)) {
      const end = cleaned.indexOf('>', lt + 2);
      i = end < 0 ? cleaned.length : end + 1;
      continue;
    }

    const gt = cleaned.indexOf('>', lt + 1);
    if (gt < 0) break;
    const tagContent = cleaned.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (tagContent.startsWith('/')) {
      const closeTag = tagContent.slice(1).trim();
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeTag) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const selfClosing = tagContent.endsWith('/');
    const body = selfClosing ? tagContent.slice(0, -1).trim() : tagContent;
    const spaceIdx = body.search(/\s/);
    const tagName = spaceIdx < 0 ? body : body.slice(0, spaceIdx);
    const attrStr = spaceIdx < 0 ? '' : body.slice(spaceIdx + 1);
    const node = { tag: tagName, attrs: parseAttributes(attrStr), children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

function localTagName(tag) {
  const idx = tag.indexOf(':');
  return idx < 0 ? tag : tag.slice(idx + 1);
}

function getAttr(node, localName) {
  if (!node?.attrs) return undefined;
  if (Object.hasOwn(node.attrs, localName)) return node.attrs[localName];
  for (const [k, v] of Object.entries(node.attrs)) {
    if (localTagName(k) === localName) return v;
  }
  return undefined;
}

function findAll(node, targetLocalTag, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.tag !== '#document' && localTagName(node.tag) === targetLocalTag) {
    out.push(node);
  }
  for (const child of node.children ?? []) {
    if (typeof child === 'object') findAll(child, targetLocalTag, out);
  }
  return out;
}

function collectText(node) {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  return (node.children ?? []).map(collectText).join('');
}

function normalizeLabel(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSpreadsheetNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim().replace(/R\$|\$/gi, '').replace(/\s+/g, '');
  if (!cleaned || !/\d/.test(cleaned)) return null;
  // Detect Brazilian decimal comma vs thousands comma
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else if (parts.length === 2 && parts[1].length === 3 && /^\d{1,3}$/.test(parts[0].replace(/^-/, ''))) {
      // Ambiguous 3-digit comma (e.g. 1,234): treat as decimal only if not strict thousands? Wait: in pt-BR CSV/Calc decimal comma can be 3 digits too, or thousands. Try decimal if <=2 or fallback.
      cleaned = cleaned.replace(',', '');
    } else {
      cleaned = cleaned.replace(/,/g, '.');
    }
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function parseOdsSheets(entries) {
  const contentEntry = getZipEntry(entries, 'content.xml');
  if (!contentEntry) throw new Error('Invalid .ods: missing content.xml');
  const doc = parseXml(contentEntry.data.toString('utf8'));
  const tables = findAll(doc, 'table');
  const sheets = [];

  for (const table of tables) {
    const name = getAttr(table, 'name') ?? '';
    const rows = [];
    for (const child of table.children) {
      if (typeof child !== 'object' || localTagName(child.tag) !== 'table-row') continue;
      const rowRepeat = Math.max(1, Number(getAttr(child, 'number-rows-repeated') ?? 1) || 1);
      const rowCells = [];
      let col = 0;
      let hasNonEmpty = false;

      for (const cellNode of child.children) {
        if (typeof cellNode !== 'object') continue;
        const ltag = localTagName(cellNode.tag);
        if (ltag !== 'table-cell' && ltag !== 'covered-table-cell') continue;
        const colRepeat = Math.max(1, Number(getAttr(cellNode, 'number-columns-repeated') ?? 1) || 1);

        let value = null;
        if (ltag === 'table-cell') {
          const valType = getAttr(cellNode, 'value-type');
          const officeVal = getAttr(cellNode, 'value');
          const stringVal = getAttr(cellNode, 'string-value');
          const pTexts = findAll(cellNode, 'p').map(collectText).join('\n').trim();
          if (['float', 'currency', 'percentage'].includes(valType) && officeVal !== undefined) {
            const num = Number(officeVal);
            value = Number.isFinite(num) ? num : (pTexts || null);
          } else if (pTexts) {
            value = pTexts;
          } else if (stringVal !== undefined) {
            value = stringVal;
          }
        }

        if (value !== null && value !== '') {
          hasNonEmpty = true;
          const expand = Math.min(colRepeat, 64);
          for (let k = 0; k < expand; k++) {
            rowCells[col + k] = value;
          }
        }
        col += colRepeat;
      }

      if (hasNonEmpty) {
        const expandRows = Math.min(rowRepeat, 64);
        for (let r = 0; r < expandRows; r++) {
          rows.push(rowCells);
        }
      }
    }
    sheets.push({ name, rows });
  }
  return sheets;
}

function colLettersToIndex(letters) {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseCellRefCol(ref) {
  const m = /^([A-Z]+)\d+$/i.exec(String(ref ?? '').trim());
  return m ? colLettersToIndex(m[1].toUpperCase()) : null;
}

export function parseXlsxSheets(entries) {
  const wbEntry = getZipEntry(entries, 'xl/workbook.xml');
  if (!wbEntry) throw new Error('Invalid .xlsx: missing xl/workbook.xml');
  const wbDoc = parseXml(wbEntry.data.toString('utf8'));
  const relsEntry = getZipEntry(entries, 'xl/_rels/workbook.xml.rels');
  const relMap = new Map();
  if (relsEntry) {
    const relsDoc = parseXml(relsEntry.data.toString('utf8'));
    for (const rel of findAll(relsDoc, 'Relationship')) {
      const id = getAttr(rel, 'Id');
      const target = getAttr(rel, 'Target');
      if (id && target) {
        const clean = target.replace(/^\/+/, '');
        relMap.set(id, clean.startsWith('xl/') ? clean : `xl/${clean}`);
      }
    }
  }

  const sharedStrings = [];
  const ssEntry = getZipEntry(entries, 'xl/sharedStrings.xml');
  if (ssEntry) {
    const ssDoc = parseXml(ssEntry.data.toString('utf8'));
    for (const si of findAll(ssDoc, 'si')) {
      const tNodes = findAll(si, 't');
      sharedStrings.push(tNodes.map(collectText).join(''));
    }
  }

  const sheetNodes = findAll(wbDoc, 'sheet');
  const sheets = [];
  for (let idx = 0; idx < sheetNodes.length; idx++) {
    const sNode = sheetNodes[idx];
    const name = getAttr(sNode, 'name') ?? `Sheet${idx + 1}`;
    const rid = getAttr(sNode, 'id');
    const targetPath = (rid && relMap.get(rid)) ?? `xl/worksheets/sheet${idx + 1}.xml`;
    const wsEntry = getZipEntry(entries, targetPath);
    if (!wsEntry) {
      sheets.push({ name, rows: [] });
      continue;
    }
    const wsDoc = parseXml(wsEntry.data.toString('utf8'));
    const rows = [];
    for (const rowNode of findAll(wsDoc, 'row')) {
      const rowCells = [];
      let nextCol = 0;
      let hasNonEmpty = false;
      for (const cNode of findAll(rowNode, 'c')) {
        const refCol = parseCellRefCol(getAttr(cNode, 'r'));
        const colIdx = refCol !== null ? refCol : nextCol;
        nextCol = colIdx + 1;

        const cellType = getAttr(cNode, 't') ?? 'n';
        const vNode = findAll(cNode, 'v')[0];
        const isNode = findAll(cNode, 'is')[0];
        let value = null;

        if (cellType === 's' && vNode) {
          const strIdx = Number(collectText(vNode).trim());
          value = Number.isInteger(strIdx) && sharedStrings[strIdx] !== undefined ? sharedStrings[strIdx] : null;
        } else if (cellType === 'inlineStr' && isNode) {
          value = findAll(isNode, 't').map(collectText).join('');
        } else if (cellType === 'str' && vNode) {
          value = collectText(vNode);
        } else if (vNode) {
          const raw = collectText(vNode).trim();
          const num = Number(raw);
          value = raw !== '' && Number.isFinite(num) ? num : (raw || null);
        }

        if (value !== null && value !== '') {
          hasNonEmpty = true;
          rowCells[colIdx] = value;
        }
      }
      if (hasNonEmpty) rows.push(rowCells);
    }
    sheets.push({ name, rows });
  }
  return sheets;
}

export function extractTotalsFromRows(rows, expectedRegions) {
  const expectedNormMap = new Map(expectedRegions.map(r => [normalizeLabel(r), r]));
  const observed = {};

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const cell = row[c];
      if (typeof cell !== 'string') continue;
      const canonical = expectedNormMap.get(normalizeLabel(cell));
      if (!canonical) continue;

      // Prefer numeric value to the right in the same row
      let matchedNum = null;
      for (let right = c + 1; right < row.length; right++) {
        const parsed = parseSpreadsheetNumber(row[right]);
        if (parsed !== null) {
          matchedNum = parsed;
          break;
        }
      }
      // Fallback: numeric value to the left in the same row
      if (matchedNum === null) {
        for (let left = c - 1; left >= 0; left--) {
          const parsed = parseSpreadsheetNumber(row[left]);
          if (parsed !== null) {
            matchedNum = parsed;
            break;
          }
        }
      }
      // Fallback: transposed table (numeric value directly below in the same column)
      if (matchedNum === null) {
        for (let below = r + 1; below < rows.length; below++) {
          const parsed = parseSpreadsheetNumber(rows[below]?.[c]);
          if (parsed !== null) {
            matchedNum = parsed;
            break;
          }
        }
      }
      if (matchedNum !== null && observed[canonical] === undefined) {
        observed[canonical] = Math.round(matchedNum * 100) / 100;
      }
    }
  }
  return observed;
}

export async function verifySpreadsheet(fileInput, options = {}) {
  const csvPath = options.csvPath ?? defaultCsvPath;
  const targetSheet = options.sheetName ?? 'Resumo';
  const tolerance = options.tolerance ?? 0.02;

  const csvText = options.csvText ?? await readFile(resolve(csvPath), 'utf8');
  const csvRows = parseVendasCsv(csvText);
  const expectedTotals = summarizeByRegiao(csvRows);
  const expectedRegions = Object.keys(expectedTotals);

  const buffer = Buffer.isBuffer(fileInput) ? fileInput : await readFile(resolve(fileInput));
  const entries = readZipEntries(buffer);

  let format = options.format ?? null;
  if (!format && typeof fileInput === 'string') {
    const ext = extname(fileInput).toLowerCase();
    if (ext === '.ods') format = 'ods';
    else if (ext === '.xlsx') format = 'xlsx';
  }
  if (!format) {
    if (getZipEntry(entries, 'content.xml')) format = 'ods';
    else if (getZipEntry(entries, 'xl/workbook.xml')) format = 'xlsx';
    else throw new Error('Unable to detect spreadsheet format (.ods or .xlsx)');
  }

  const sheets = format === 'ods' ? parseOdsSheets(entries) : parseXlsxSheets(entries);
  const sheetsFound = sheets.map(s => s.name);
  const targetNorm = normalizeLabel(targetSheet);
  const resumoSheet = sheets.find(s => normalizeLabel(s.name) === targetNorm);

  if (!resumoSheet) {
    return {
      pass: false,
      format,
      sheetFound: false,
      targetSheet,
      sheetsFound,
      expectedTotals,
      observedTotals: {},
      missingRegions: expectedRegions,
      mismatchedRegions: [],
      details: `Sheet "${targetSheet}" not found. Available sheets: ${JSON.stringify(sheetsFound)}`,
    };
  }

  const observedTotals = extractTotalsFromRows(resumoSheet.rows, expectedRegions);
  const missingRegions = [];
  const mismatchedRegions = [];

  for (const regiao of expectedRegions) {
    const expected = expectedTotals[regiao];
    const observed = observedTotals[regiao];
    if (observed === undefined) {
      missingRegions.push(regiao);
    } else if (Math.abs(observed - expected) > tolerance) {
      mismatchedRegions.push({ regiao, expected, observed, diff: Math.round((observed - expected) * 100) / 100 });
    }
  }

  const pass = missingRegions.length === 0 && mismatchedRegions.length === 0;
  let details;
  if (pass) {
    details = `Verified "${resumoSheet.name}" (${format}): all ${expectedRegions.length} region totals match vendas.csv within tolerance ${tolerance}`;
  } else {
    const parts = [];
    if (missingRegions.length) parts.push(`missing regions: ${missingRegions.join(', ')}`);
    if (mismatchedRegions.length) parts.push(`mismatched totals: ${JSON.stringify(mismatchedRegions)}`);
    details = `Verification failed in "${resumoSheet.name}" (${format}): ${parts.join('; ')}`;
  }

  return {
    pass,
    format,
    sheetFound: true,
    sheetName: resumoSheet.name,
    sheetsFound,
    expectedTotals,
    observedTotals,
    missingRegions,
    mismatchedRegions,
    details,
  };
}

export function parseVerifyArgs(argv) {
  let file = null;
  let csvPath = defaultCsvPath;
  let sheetName = 'Resumo';
  let tolerance = 0.02;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--file') file = argv[++i];
    else if (arg === '--csv') csvPath = resolve(argv[++i]);
    else if (arg === '--sheet') sheetName = argv[++i];
    else if (arg === '--tolerance') tolerance = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!file) {
    throw new Error('Usage: verify.mjs --file <path.ods|path.xlsx> [--csv vendas.csv] [--sheet Resumo] [--tolerance 0.02]');
  }
  return { file, csvPath, sheetName, tolerance };
}

async function main() {
  const opts = parseVerifyArgs(process.argv.slice(2));
  const result = await verifySpreadsheet(opts.file, opts);
  console.log(JSON.stringify(result, null, 2));
  if (!result.pass) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
