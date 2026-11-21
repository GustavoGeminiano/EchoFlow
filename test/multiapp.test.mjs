import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { parseVendasCsv, summarizeByRegiao } from '../scripts/powerbi/make-data.mjs';
import { createMultiappServer } from '../scripts/multiapp/server.mjs';
import {
  parseSpreadsheetNumber,
  parseXml,
  verifySpreadsheet,
} from '../scripts/multiapp/verify.mjs';
import {
  WINDOWS_LIBREOFFICE_PATHS,
  buildMultiappPrompt,
  detectLibreOffice,
  parseMultiappArgs,
} from '../scripts/multiapp/run.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const csvPath = resolve(root, 'fixtures/multiapp/vendas.csv');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const method = entry.compress === false ? 0 : 8;
    const payload = method === 8 ? deflateRawSync(raw) : raw;
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSyntheticOds(totalsByRegiao, { sheetName = 'Resumo', formatTextOnlyPtBr = false } = {}) {
  const rowsXml = [
    `<table:table-row><table:table-cell office:value-type="string"><text:p>Região</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Total Valor</text:p></table:table-cell></table:table-row>`,
  ];
  for (const [regiao, total] of Object.entries(totalsByRegiao)) {
    if (formatTextOnlyPtBr) {
      const brStr = total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      rowsXml.push(
        `<table:table-row><table:table-cell office:value-type="string"><text:p>${escapeXml(regiao)}</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>R$ ${escapeXml(brStr)}</text:p></table:table-cell></table:table-row>`,
      );
    } else {
      rowsXml.push(
        `<table:table-row><table:table-cell office:value-type="string"><text:p>${escapeXml(regiao)}</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="${total}"><text:p>${total.toFixed(2)}</text:p></table:table-cell></table:table-row>`,
      );
    }
  }
  // Trailing 1,048,500 repeated empty rows like real LibreOffice Calc emits
  rowsXml.push(`<table:table-row table:number-rows-repeated="1048500"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>`);

  const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body>
    <office:spreadsheet>
      <table:table table:name="vendas">
        <table:table-row><table:table-cell office:value-type="string"><text:p>raw</text:p></table:table-cell></table:table-row>
      </table:table>
      <table:table table:name="${escapeXml(sheetName)}">
        ${rowsXml.join('\n        ')}
      </table:table>
    </office:spreadsheet>
  </office:body>
</office:document-content>`;

  return buildZip([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.spreadsheet', compress: false },
    { name: 'content.xml', data: contentXml },
  ]);
}

function buildSyntheticXlsx(totalsByRegiao, { sheetName = 'Resumo', useSharedStrings = true } = {}) {
  const strings = ['Região', 'Total Valor', ...Object.keys(totalsByRegiao)];
  const strIndex = new Map(strings.map((s, i) => [s, i]));

  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="vendas" sheetId="1" r:id="rId1"/>
    <sheet name="${escapeXml(sheetName)}" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/>
</Relationships>`;

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">
  ${strings.map(s => `<si><t>${escapeXml(s)}</t></si>`).join('')}
</sst>`;

  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>data</t></is></c></row></sheetData></worksheet>`;

  const rows = [
    `<row r="1"><c r="A1" t="s"><v>${strIndex.get('Região')}</v></c><c r="B1" t="s"><v>${strIndex.get('Total Valor')}</v></c></row>`,
  ];
  let rNum = 2;
  for (const [regiao, total] of Object.entries(totalsByRegiao)) {
    const labelCell = useSharedStrings
      ? `<c r="A${rNum}" t="s"><v>${strIndex.get(regiao)}</v></c>`
      : `<c r="A${rNum}" t="inlineStr"><is><t>${escapeXml(regiao)}</t></is></c>`;
    rows.push(`<row r="${rNum}">${labelCell}<c r="B${rNum}"><f>SUMIF(vendas!B:B,A${rNum},vendas!E:E)</f><v>${total}</v></c></row>`);
    rNum++;
  }
  const sheet2Xml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join('')}</sheetData></worksheet>`;

  const entries = [
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: relsXml },
    { name: 'xl/worksheets/sheet1.xml', data: sheet1Xml },
    { name: 'xl/worksheets/sheet2.xml', data: sheet2Xml },
  ];
  if (useSharedStrings) entries.push({ name: 'xl/sharedStrings.xml', data: sharedStringsXml });
  return buildZip(entries);
}

test('multiapp fixture server serves index.html and vendas.csv with attachment header', async () => {
  const server = createMultiappServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /id="download-csv"/);
    assert.match(html, /href="\/vendas\.csv"/);

    const csvRes = await fetch(`${base}/vendas.csv`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-disposition'), /attachment; filename="vendas\.csv"/);
    const expectedCsv = await readFile(csvPath, 'utf8');
    assert.equal(await csvRes.text(), expectedCsv);

    assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/unknown`)).status, 404);
  } finally {
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('XML parser and spreadsheet number parser handle entities and pt-BR/US numbers', () => {
  const doc = parseXml('<?xml version="1.0"?><root><item name="A &amp; B">hello &lt;world&gt;</item><empty/></root>');
  assert.equal(doc.children[0].tag, 'root');
  assert.equal(doc.children[0].children[0].attrs.name, 'A & B');
  assert.equal(doc.children[0].children[0].children[0], 'hello <world>');

  assert.equal(parseSpreadsheetNumber(1234.56), 1234.56);
  assert.equal(parseSpreadsheetNumber('155715.22'), 155715.22);
  assert.equal(parseSpreadsheetNumber('155,715.22'), 155715.22);
  assert.equal(parseSpreadsheetNumber('R$ 155.715,22'), 155715.22);
  assert.equal(parseSpreadsheetNumber('155715,22'), 155715.22);
  assert.equal(parseSpreadsheetNumber(''), null);
});

test('multiapp verifier passes on synthetic .ods and .xlsx files and catches errors', async () => {
  const csvText = await readFile(csvPath, 'utf8');
  const expectedTotals = summarizeByRegiao(parseVendasCsv(csvText));

  // 1. Valid .ods with numeric office:value + huge repeated trailing empty rows
  const validOds = buildSyntheticOds(expectedTotals);
  const odsRes = await verifySpreadsheet(validOds, { csvText, format: 'ods' });
  assert.equal(odsRes.pass, true, odsRes.details);
  assert.equal(odsRes.sheetName, 'Resumo');
  assert.deepEqual(odsRes.observedTotals, expectedTotals);

  // 2. Valid .ods with pt-BR formatted text values (e.g. R$ 155.715,22)
  const ptBrOds = buildSyntheticOds(expectedTotals, { formatTextOnlyPtBr: true });
  const ptBrRes = await verifySpreadsheet(ptBrOds, { csvText, format: 'ods' });
  assert.equal(ptBrRes.pass, true, ptBrRes.details);

  // 3. Valid .xlsx with sharedStrings + cached formula values + leading slash in rels Target
  const validXlsx = buildSyntheticXlsx(expectedTotals, { useSharedStrings: true });
  const xlsxRes = await verifySpreadsheet(validXlsx, { csvText, format: 'xlsx' });
  assert.equal(xlsxRes.pass, true, xlsxRes.details);

  // 4. Valid .xlsx with inlineStr
  const inlineXlsx = buildSyntheticXlsx(expectedTotals, { useSharedStrings: false });
  const inlineRes = await verifySpreadsheet(inlineXlsx, { csvText, format: 'xlsx' });
  assert.equal(inlineRes.pass, true, inlineRes.details);

  // 5. Missing "Resumo" sheet
  const wrongSheetOds = buildSyntheticOds(expectedTotals, { sheetName: 'Planilha2' });
  const wrongSheetRes = await verifySpreadsheet(wrongSheetOds, { csvText, format: 'ods' });
  assert.equal(wrongSheetRes.pass, false);
  assert.equal(wrongSheetRes.sheetFound, false);

  // 6. Missing region
  const partial = { ...expectedTotals };
  delete partial.Sul;
  const missingRegionXlsx = buildSyntheticXlsx(partial);
  const missingRes = await verifySpreadsheet(missingRegionXlsx, { csvText, format: 'xlsx' });
  assert.equal(missingRes.pass, false);
  assert.deepEqual(missingRes.missingRegions, ['Sul']);

  // 7. Mismatched total beyond tolerance
  const tampered = { ...expectedTotals, Norte: expectedTotals.Norte + 10.5 };
  const tamperedOds = buildSyntheticOds(tampered);
  const tamperedRes = await verifySpreadsheet(tamperedOds, { csvText, format: 'ods' });
  assert.equal(tamperedRes.pass, false);
  assert.equal(tamperedRes.mismatchedRegions.length, 1);
  assert.equal(tamperedRes.mismatchedRegions[0].regiao, 'Norte');
});

test('detectLibreOffice, parseMultiappArgs, and buildMultiappPrompt behave cleanly without launching apps', () => {
  const winFound = detectLibreOffice({
    platform: 'win32',
    envBin: '',
    fileExists: p => p === WINDOWS_LIBREOFFICE_PATHS[0],
  });
  assert.equal(winFound.installed, true);
  assert.equal(winFound.bin, WINDOWS_LIBREOFFICE_PATHS[0]);

  const winMissing = detectLibreOffice({
    platform: 'win32',
    envBin: '',
    fileExists: () => false,
  });
  assert.equal(winMissing.installed, false);
  assert.match(winMissing.hint, /soffice\.exe/);

  const linuxFound = detectLibreOffice({
    platform: 'linux',
    envBin: '',
    whichFn: cmd => (cmd === 'soffice' ? '/usr/bin/soffice' : null),
  });
  assert.equal(linuxFound.installed, true);
  assert.equal(linuxFound.bin, '/usr/bin/soffice');

  const parsedArgs = parseMultiappArgs(['--harness', 'agy', '--format', 'xlsx']);
  assert.equal(parsedArgs.harness, 'agy');
  assert.equal(parsedArgs.format, 'xlsx');
  assert.throws(() => parseMultiappArgs(['--harness', 'claude', '--format', 'csv']), /Usage/);

  const prompt = buildMultiappPrompt({
    harness: 'claude',
    format: 'ods',
    savePath: 'C:\\EchoFlow\\artifacts\\vendas-resumo.ods',
    libreOfficeBin: WINDOWS_LIBREOFFICE_PATHS[0],
    downloadsDir: 'C:\\EchoFlow\\artifacts\\downloads',
    platform: 'win32',
  });
  assert.match(prompt, /vendas\.csv/);
  assert.match(prompt, /Resumo/);
  assert.match(prompt, /LibreOffice Calc/);
  assert.doesNotMatch(prompt, /\b\d{3,4}\s*,\s*\d{3,4}\b/);
});
