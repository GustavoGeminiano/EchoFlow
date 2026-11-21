import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import {
  DEFAULT_ROW_COUNT,
  DEFAULT_SEED,
  PRODUTOS,
  REGIOES,
  formatVendasCsv,
  generateVendasRows,
  parseVendasCsv,
  summarizeByRegiao,
  summarizeOverall,
} from '../scripts/powerbi/make-data.mjs';
import { decodePowerBiText, getZipEntry, readZipEntries } from '../scripts/powerbi/zip.mjs';
import {
  checkPowerBiUia,
  parsePbix,
  parseVerifyArgs,
  verifyLevel1,
  verifyLevel2,
  verifyLevel3,
  verifyLevel4,
  verifyLevel5,
  verifyLevel6,
  verifyPbix,
} from '../scripts/powerbi/verify.mjs';
import { LEVEL_SPECS, buildLevelPrompt, parsePowerBiRunArgs } from '../scripts/powerbi/run.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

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
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const compress = entry.compress ?? true;
    const method = compress ? 8 : 0;
    const payload = compress ? deflateRawSync(raw) : raw;
    const crc = crc32(raw);
    const flags = 0x0800; // UTF-8 filenames

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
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
    centralHeader.writeUInt16LE(flags, 8);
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

function makeSyntheticLayout({
  pageName = 'Page 1',
  pageFilters = [],
  visuals = [],
  stringifyNested = true,
} = {}) {
  const layout = {
    id: 0,
    sections: [
      {
        id: 0,
        name: 'ReportSection1',
        displayName: pageName,
        ordinal: 0,
        filters: stringifyNested ? JSON.stringify(pageFilters) : pageFilters,
        visualContainers: visuals.map((v, idx) => ({
          id: idx + 1,
          x: 10,
          y: 10,
          width: 300,
          height: 200,
          config: stringifyNested ? JSON.stringify(v.config) : v.config,
          filters: stringifyNested ? JSON.stringify(v.filters ?? []) : (v.filters ?? []),
          ...(v.dataTransforms ? { dataTransforms: stringifyNested ? JSON.stringify(v.dataTransforms) : v.dataTransforms } : {}),
        })),
      },
    ],
  };
  return Buffer.from(JSON.stringify(layout), 'utf16le');
}

function makeColumnChartVisual({ categoryField = 'regiao', valueField = 'valor', descending = false } = {}) {
  return {
    config: {
      name: 'chart-1',
      singleVisual: {
        visualType: 'clusteredColumnChart',
        projections: {
          Category: [{ queryRef: `vendas.${categoryField}`, active: true }],
          Y: [{ queryRef: `Sum(vendas.${valueField})`, active: true }],
        },
        prototypeQuery: {
          Version: 2,
          From: [{ Name: 'v', Entity: 'vendas', Type: 0 }],
          Select: [
            { Column: { Expression: { SourceRef: { Source: 'v' } }, Property: categoryField }, Name: `vendas.${categoryField}` },
            { Aggregation: { Expression: { Column: { Expression: { SourceRef: { Source: 'v' } }, Property: valueField } }, Function: 0 }, Name: `Sum(vendas.${valueField})` },
          ],
          OrderBy: descending
            ? [{ Direction: 2, Expression: { Aggregation: { Expression: { Column: { Expression: { SourceRef: { Source: 'v' } }, Property: valueField } }, Function: 0 } } }]
            : [{ Direction: 1, Expression: { Column: { Expression: { SourceRef: { Source: 'v' } }, Property: categoryField } } }],
        },
      },
    },
  };
}

function makeSlicerVisual({ field = 'produto', selectedValue = 'Notebook' } = {}) {
  const general = selectedValue
    ? [{
        properties: {
          filter: {
            filter: {
              Version: 2,
              From: [{ Name: 'v', Entity: 'vendas', Type: 0 }],
              Where: [{
                Condition: {
                  In: {
                    Expressions: [{ Column: { Expression: { SourceRef: { Source: 'v' } }, Property: field } }],
                    Values: [[{ Literal: { Value: `'${selectedValue}'` } }]],
                  },
                },
              }],
            },
          },
        },
      }]
    : [];
  return {
    config: {
      name: 'slicer-1',
      singleVisual: {
        visualType: 'slicer',
        projections: { Values: [{ queryRef: `vendas.${field}`, active: true }] },
        prototypeQuery: {
          Version: 2,
          From: [{ Name: 'v', Entity: 'vendas', Type: 0 }],
          Select: [{ Column: { Expression: { SourceRef: { Source: 'v' } }, Property: field }, Name: `vendas.${field}` }],
        },
        objects: { general },
      },
    },
  };
}

function makeCardVisual({ measureName = 'Ticket Medio' } = {}) {
  return {
    config: {
      name: 'card-1',
      singleVisual: {
        visualType: 'card',
        projections: { Values: [{ queryRef: `vendas.${measureName}`, active: true }] },
        prototypeQuery: {
          Version: 2,
          From: [{ Name: 'v', Entity: 'vendas', Type: 0 }],
          Select: [{ Measure: { Expression: { SourceRef: { Source: 'v' } }, Property: measureName }, Name: `vendas.${measureName}` }],
        },
      },
    },
  };
}

function makePageFilter(field = 'regiao', value = 'Sudeste') {
  return {
    name: 'Filter1',
    expression: { Column: { Expression: { SourceRef: { Entity: 'vendas' } }, Property: field } },
    filter: {
      Version: 2,
      From: [{ Name: 'v', Entity: 'vendas', Type: 0 }],
      Where: [{
        Condition: {
          In: {
            Expressions: [{ Column: { Expression: { SourceRef: { Source: 'v' } }, Property: field } }],
            Values: [[{ Literal: { Value: `'${value}'` } }]],
          },
        },
      }],
    },
    type: 'Categorical',
  };
}

function makePbirPageFilter(field = 'regiao', value = 'Sudeste') {
  return {
    name: 'pbir-filter-1',
    field: { Column: { Expression: { SourceRef: { Entity: 'vendas' } }, Property: field } },
    type: 'Categorical',
    filter: {
      Version: 2,
      From: [{ Name: 'v', Entity: 'vendas', Type: 0 }],
      Where: [{
        Condition: {
          In: {
            Expressions: [{ Column: { Expression: { SourceRef: { Source: 'v' } }, Property: field } }],
            Values: [[{ Literal: { Value: `'${value}'` } }]],
          },
        },
      }],
    },
  };
}

function makePbirVisual(queryState, { visualType, objects = {}, filters = [], sort = null } = {}) {
  return {
    visual: {
      visualType,
      query: {
        queryState,
        ...(sort ? { sortDefinition: { sort } } : {}),
      },
      ...(Object.keys(objects).length > 0 ? { objects } : {}),
      ...(filters.length > 0 ? { filterConfig: { filters } } : {}),
    },
  };
}

function makePbirChart({ category = 'regiao', value = 'valor', descending = false } = {}) {
  const sortField = descending
    ? { Aggregation: { Expression: { Column: { Expression: { SourceRef: { Entity: 'vendas' } }, Property: value } }, Function: 0 } }
    : { Column: { Expression: { SourceRef: { Entity: 'vendas' } }, Property: category } };
  return makePbirVisual(
    {
      Category: {
        projections: [{
          field: { Column: { Expression: { SourceRef: { Entity: 'vendas' } }, Property: category } },
          queryRef: `vendas.${category}`,
          active: true,
        }],
      },
      Y: {
        projections: [{
          field: { Aggregation: { Expression: { Column: { Expression: { SourceRef: { Entity: 'vendas' } }, Property: value } }, Function: 0 } },
          queryRef: `Sum(vendas.${value})`,
          active: true,
        }],
      },
    },
    {
      visualType: 'clusteredColumnChart',
      sort: [{ field: sortField, direction: descending ? 'Descending' : 'Ascending' }],
    }
  );
}

function makePbirSlicer({ field = 'produto', selectedValue = 'Notebook' } = {}) {
  const objects = selectedValue
    ? {
        general: [{
          properties: {
            filter: {
              filter: {
                Version: 2,
                From: [{ Name: 'v', Entity: 'vendas', Type: 0 }],
                Where: [{
                  Condition: {
                    In: {
                      Expressions: [{ Column: { Expression: { SourceRef: { Source: 'v' } }, Property: field } }],
                      Values: [[{ Literal: { Value: `'${selectedValue}'` } }]],
                    },
                  },
                }],
              },
            },
          },
        }],
      }
    : {};
  return makePbirVisual(
    {
      Values: {
        projections: [{
          field: { Column: { Expression: { SourceRef: { Entity: 'vendas' } }, Property: field } },
          queryRef: `vendas.${field}`,
          active: true,
        }],
      },
    },
    { visualType: 'slicer', objects }
  );
}

function makePbirCard({ measureName = 'Ticket Medio' } = {}) {
  return makePbirVisual(
    {
      Values: {
        projections: [{
          field: { Measure: { Expression: { SourceRef: { Entity: 'vendas' } }, Property: measureName } },
          queryRef: `vendas.${measureName}`,
          active: true,
        }],
      },
    },
    { visualType: 'card' }
  );
}

function makePbirPbix({ pageName = 'Pagina 1', pageFilters = [], visuals = [], binaryModel = true } = {}) {
  const pageId = 'p1';
  const entries = [
    { name: 'Version', data: Buffer.from('1.32', 'utf16le') },
    { name: 'Report/definition/pages/pages.json', data: JSON.stringify({ pageOrder: [pageId], activePageName: pageId }) },
    {
      name: `Report/definition/pages/${pageId}/page.json`,
      data: JSON.stringify({
        name: pageId,
        displayName: pageName,
        ...(pageFilters.length > 0 ? { filterConfig: { filters: pageFilters } } : {}),
      }),
    },
  ];
  if (binaryModel) entries.push({ name: 'DataModel', data: Buffer.from('BINARY-ABF-XPRESS9') });
  visuals.forEach((visual, idx) => {
    entries.push({
      name: `Report/definition/pages/${pageId}/visuals/v${idx}/visual.json`,
      data: JSON.stringify({ name: `v${idx}`, ...visual }),
    });
  });
  return buildZip(entries);
}

test('make-data generator is deterministic and matches committed fixtures/powerbi/vendas.csv', async () => {
  const rowsA = generateVendasRows({ seed: DEFAULT_SEED, rowCount: DEFAULT_ROW_COUNT });
  const rowsB = generateVendasRows({ seed: DEFAULT_SEED, rowCount: DEFAULT_ROW_COUNT });
  const csvA = formatVendasCsv(rowsA);
  const csvB = formatVendasCsv(rowsB);
  assert.equal(csvA, csvB);
  assert.equal(rowsA.length, 200);

  const committed = await readFile(resolve(root, 'fixtures/powerbi/vendas.csv'), 'utf8');
  assert.equal(committed, csvA);
  const multiappCommitted = await readFile(resolve(root, 'fixtures/multiapp/vendas.csv'), 'utf8');
  assert.equal(multiappCommitted, csvA);

  const parsed = parseVendasCsv(committed);
  assert.equal(parsed.length, 200);
  const byRegiao = summarizeByRegiao(parsed);
  for (const reg of REGIOES) assert.ok(byRegiao[reg] > 0, `missing region ${reg}`);
  const prodSet = new Set(parsed.map(r => r.produto));
  for (const p of PRODUTOS) assert.ok(prodSet.has(p.name), `missing product ${p.name}`);
  const overall = summarizeOverall(parsed);
  assert.ok(overall.totalValor > 0 && overall.totalQuantidade > 0 && overall.ticketMedio > 0);
});

test('minimal zip reader handles STORE, DEFLATE, and UTF-16LE with/without BOM', () => {
  const noBom = Buffer.from('{"ok":true}', 'utf16le');
  const withBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('2.159', 'utf16le')]);
  const zipBuf = buildZip([
    { name: 'Report/Layout', data: noBom, compress: true },
    { name: 'Version', data: withBom, compress: false },
  ]);

  const entries = readZipEntries(zipBuf);
  assert.equal(entries.size, 2);
  assert.equal(decodePowerBiText(getZipEntry(entries, 'report/layout').data), '{"ok":true}');
  assert.equal(decodePowerBiText(getZipEntry(entries, 'Version').data), '2.159');
  assert.throws(() => readZipEntries(Buffer.from('not-a-zip')), /buffer too small/);
  assert.throws(() => readZipEntries(Buffer.alloc(32, 0x41)), /End of Central Directory/);
});

test('L1 verifier detects vendas via DataMashup Section1.m or DataModelSchema and fails when absent', async () => {
  const mScript = 'section Section1;\nshared vendas = let Source = Csv.Document(File.Contents("C:\\\\data\\\\vendas.csv")) in Source;';
  const embeddedZip = buildZip([{ name: 'Formulas/Section1.m', data: Buffer.from(mScript, 'utf8') }]);
  const dataMashup = Buffer.concat([Buffer.alloc(8), embeddedZip]);

  const pbixMashup = buildZip([
    { name: 'Report/Layout', data: makeSyntheticLayout() },
    { name: 'DataMashup', data: dataMashup },
    { name: 'DataModel', data: Buffer.from('XPRESS9-BINARY') },
  ]);
  const res1 = await verifyPbix(pbixMashup, { levels: [1] });
  assert.equal(res1.levels.L1.pass, true);
  assert.ok(res1.levels.L1.evidence.sources.includes('DataMashup:Section1.m'));

  const emptyPbix = buildZip([
    { name: 'Report/Layout', data: makeSyntheticLayout() },
  ]);
  const resFail = await verifyPbix(emptyPbix, { levels: [1] });
  assert.equal(resFail.levels.L1.pass, false);
});

test('L2 (PDF-47) verifies drag-drop field roles and rejects swapped Axis/Values', async () => {
  const goodPbix = buildZip([
    {
      name: 'Report/Layout',
      data: makeSyntheticLayout({
        visuals: [makeColumnChartVisual({ categoryField: 'regiao', valueField: 'valor' })],
      }),
    },
  ]);
  const good = await verifyPbix(goodPbix, { levels: [2] });
  assert.equal(good.levels.L2.pass, true);
  assert.match(good.levels.L2.details, /Category=.*regiao/);

  const swappedPbix = buildZip([
    {
      name: 'Report/Layout',
      data: makeSyntheticLayout({
        visuals: [makeColumnChartVisual({ categoryField: 'valor', valueField: 'regiao' })],
      }),
    },
  ]);
  const swapped = await verifyPbix(swappedPbix, { levels: [2] });
  assert.equal(swapped.levels.L2.pass, false);
  assert.match(swapped.levels.L2.details, /wrong\/swapped roles/);
});

test('L3 verifies slicer on produto with active selection and fails without selection', async () => {
  const goodPbix = buildZip([
    {
      name: 'Report/Layout',
      data: makeSyntheticLayout({
        visuals: [makeSlicerVisual({ field: 'produto', selectedValue: 'Notebook' })],
      }),
    },
  ]);
  const passRes = await verifyPbix(goodPbix, { levels: [3], slicerValue: 'Notebook' });
  assert.equal(passRes.levels.L3.pass, true);

  const wrongVal = await verifyPbix(goodPbix, { levels: [3], slicerValue: 'Monitor' });
  assert.equal(wrongVal.levels.L3.pass, false);

  const unselectedPbix = buildZip([
    {
      name: 'Report/Layout',
      data: makeSyntheticLayout({
        visuals: [makeSlicerVisual({ field: 'produto', selectedValue: null })],
      }),
    },
  ]);
  const noSel = await verifyPbix(unselectedPbix, { levels: [3] });
  assert.equal(noSel.levels.L3.pass, false);
  assert.match(noSel.levels.L3.details, /no product value is selected/);
});

test('L4 verifies Ticket Medio DAX measure via DataModelSchema and handles binary DataModel fallback note', async () => {
  const schema = {
    model: {
      tables: [{
        name: 'vendas',
        measures: [{
          name: 'Ticket Medio',
          expression: 'DIVIDE(SUM(vendas[valor]), SUM(vendas[quantidade]))',
        }],
      }],
    },
  };
  const pbixWithSchema = buildZip([
    { name: 'Report/Layout', data: makeSyntheticLayout({ visuals: [makeCardVisual()] }) },
    { name: 'DataModelSchema', data: Buffer.from(JSON.stringify(schema), 'utf16le') },
  ]);
  const resSchema = await verifyPbix(pbixWithSchema, { levels: [4] });
  assert.equal(resSchema.levels.L4.pass, true);
  assert.equal(resSchema.levels.L4.evidence.daxVerifiedInSchema, true);

  const pbixBinaryModel = buildZip([
    { name: 'Report/Layout', data: makeSyntheticLayout({ visuals: [makeCardVisual()] }) },
    { name: 'DataModel', data: Buffer.from('BINARY-ABF-XPRESS9') },
  ]);
  const resBinary = await verifyPbix(pbixBinaryModel, { levels: [4] });
  assert.equal(resBinary.levels.L4.pass, true);
  assert.equal(resBinary.levels.L4.evidence.dataModelReadable, false);
  assert.match(resBinary.levels.L4.details, /Binary DataModel/);

  const pbixMissingCard = buildZip([
    { name: 'Report/Layout', data: makeSyntheticLayout({ visuals: [] }) },
    { name: 'DataModelSchema', data: Buffer.from(JSON.stringify(schema), 'utf16le') },
  ]);
  const resFail = await verifyPbix(pbixMissingCard, { levels: [4] });
  assert.equal(resFail.levels.L4.pass, false);
});

test('L5 and L6 verify page filter, descending sort, page rename, and full L1..L6 pass on synthetic .pbix', async () => {
  const fullPbix = buildZip([
    { name: 'Version', data: Buffer.from('2.159.0', 'utf16le') },
    { name: 'DataModel', data: Buffer.from('BINARY-MODEL') },
    {
      name: 'Report/Layout',
      data: makeSyntheticLayout({
        pageName: 'Resumo Vendas',
        pageFilters: [makePageFilter('regiao', 'Sudeste')],
        visuals: [
          makeColumnChartVisual({ categoryField: 'regiao', valueField: 'valor', descending: true }),
          makeSlicerVisual({ field: 'produto', selectedValue: 'Notebook' }),
          makeCardVisual({ measureName: 'Ticket Medio' }),
        ],
        stringifyNested: true,
      }),
    },
  ]);

  const res = await verifyPbix(fullPbix, {
    levels: [1, 2, 3, 4, 5, 6],
    slicerValue: 'Notebook',
    pageName: 'Resumo Vendas',
  });
  assert.equal(res.pass, true);
  assert.equal(res.version, '2.159.0');
  for (let i = 1; i <= 6; i++) {
    assert.equal(res.levels[`L${i}`].pass, true, `L${i} failed: ${res.levels[`L${i}`].details}`);
  }

  // Verify L5 fails if sort is ascending and L6 fails if page not renamed
  const badSortAndPage = buildZip([
    {
      name: 'Report/Layout',
      data: makeSyntheticLayout({
        pageName: 'Page 1',
        pageFilters: [makePageFilter('regiao', 'Sudeste')],
        visuals: [makeColumnChartVisual({ descending: false })],
      }),
    },
  ]);
  const parsedBad = await parsePbix(badSortAndPage);
  assert.equal(verifyLevel5(parsedBad).pass, false);
  assert.equal(verifyLevel6(parsedBad, { pageName: 'Resumo Vendas' }).pass, false);
  assert.equal(verifyLevel1(parsedBad).pass, true);
  assert.equal(verifyLevel2(parsedBad).pass, true);
  assert.equal(verifyLevel3(parsedBad).pass, false);
  assert.equal(verifyLevel4(parsedBad).pass, false);
});

test('PBIR .pbix (Report/definition, Power BI 2.159) verifies L1..L6 and reports the format', async () => {
  const pbix = makePbirPbix({
    pageName: 'Resumo Vendas',
    pageFilters: [makePbirPageFilter('regiao', 'Sudeste')],
    visuals: [
      makePbirChart({ category: 'regiao', value: 'valor', descending: true }),
      makePbirSlicer({ field: 'produto', selectedValue: 'Notebook' }),
      makePbirCard({ measureName: 'Ticket Medio' }),
    ],
  });

  const res = await verifyPbix(pbix, {
    levels: [1, 2, 3, 4, 5, 6],
    slicerValue: 'Notebook',
    pageName: 'Resumo Vendas',
  });
  assert.equal(res.reportFormat, 'pbir');
  assert.equal(res.pass, true);
  for (let i = 1; i <= 6; i++) {
    assert.equal(res.levels[`L${i}`].pass, true, `L${i} failed: ${res.levels[`L${i}`].details}`);
  }
  assert.match(res.levels.L1.details, /Report\/definition/);
  assert.match(res.levels.L2.details, /Category=\["vendas\.regiao"\]/);
  assert.deepEqual(res.levels.L3.evidence.evaluations[0].selectedValues, ['Notebook']);
  assert.equal(res.levels.L4.evidence.dataModelReadable, false);

  const parsed = await parsePbix(pbix);
  assert.equal(parsed.reportFormat, 'pbir');
  assert.equal(parsed.pages[0].displayName, 'Resumo Vendas');
  assert.equal(parsed.pages[0].visuals.length, 3);
});

test('PBIR .pbix still fails when the page filter, descending sort, or slicer selection is missing', async () => {
  const noFilterAscending = makePbirPbix({
    pageName: 'Resumo Vendas',
    visuals: [
      makePbirChart({ descending: false }),
      makePbirSlicer({ selectedValue: null }),
    ],
  });
  const parsed = await parsePbix(noFilterAscending);
  assert.equal(verifyLevel5(parsed).pass, false);
  assert.equal(verifyLevel3(parsed, { slicerValue: 'Notebook' }).pass, false);
  assert.equal(verifyLevel1(parsed).pass, true);
  assert.equal(verifyLevel2(parsed).pass, true);
  assert.equal(verifyLevel4(parsed).pass, false);

  const wrongSlicer = makePbirPbix({ visuals: [makePbirSlicer({ selectedValue: 'Notebook' })] });
  const parsedWrong = await parsePbix(wrongSlicer);
  assert.equal(verifyLevel3(parsedWrong, { slicerValue: 'Monitor' }).pass, false);
});

test('a .pbix without Report/Layout or Report/definition is rejected with a clear error', async () => {
  const emptyPbix = buildZip([{ name: 'Version', data: Buffer.from('1.32', 'utf16le') }]);
  await assert.rejects(() => parsePbix(emptyPbix), /missing report definition \(Report\/Layout or Report\/definition\/pages, PBIR\)/);
});

test('UIA fallback analyzer processes mock elements reply without launching PowerShell', async () => {
  const uia = await checkPowerBiUia({
    runner: async () => ({
      ok: true,
      windowTitle: 'vendas-l6.pbix - Power BI Desktop',
      elements: [
        { id: 1, name: 'Resumo Vendas', controlType: 'TabItem' },
        { id: 2, name: 'valor por regiao', controlType: 'Pane' },
        { id: 3, name: 'Ticket Medio', controlType: 'Text' },
      ],
    }),
  });
  assert.equal(uia.available, true);
  assert.equal(uia.elementsCount, 3);
  assert.equal(uia.hints.hasPowerBiTitle, true);
  assert.equal(uia.hints.hasVisualHints, true);
});

test('powerbi CLI parsers and level prompt builder reject coordinates and invalid args', () => {
  const verifyOpts = parseVerifyArgs(['--pbix', 'out.pbix', '--level', '1,2,3', '--slicer-value', 'Monitor', '--uia']);
  assert.deepEqual(verifyOpts.levels, [1, 2, 3]);
  assert.equal(verifyOpts.slicerValue, 'Monitor');
  assert.equal(verifyOpts.uia, true);

  const runOpts = parsePowerBiRunArgs(['--harness', 'claude', '--level', 'all']);
  assert.equal(runOpts.harness, 'claude');
  assert.deepEqual(runOpts.levels, [1, 2, 3, 4, 5, 6]);
  assert.throws(() => parsePowerBiRunArgs(['--harness', 'codex']), /Usage/);

  assert.equal(LEVEL_SPECS.length, 6);
  for (const spec of LEVEL_SPECS) {
    const prompt = buildLevelPrompt(spec, {
      harness: 'agy',
      csvPath: 'C:\\EchoFlow\\fixtures\\powerbi\\vendas.csv',
      savePath: `C:\\EchoFlow\\artifacts\\l${spec.level}.pbix`,
      pageName: 'Resumo Vendas',
      slicerValue: 'Notebook',
    });
    assert.match(prompt, /vendas\.csv|Resumo Vendas|Ticket Medio|produto|regiao/);
    assert.doesNotMatch(prompt, /\b\d{3,4}\s*,\s*\d{3,4}\b/);
  }
});
