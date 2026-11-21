import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodePowerBiText, getZipEntry, readZipEntries } from './zip.mjs';

function maybeParseJson(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

export function normalizeLabel(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFieldInfoFromSelectItem(item) {
  if (!item || typeof item !== 'object') return null;
  const name = typeof item.Name === 'string' ? item.Name : null;
  if (item.Column) {
    const entity = item.Column.Expression?.SourceRef?.Entity ?? item.Column.Expression?.SourceRef?.Source ?? null;
    const property = item.Column.Property ?? null;
    return { kind: 'Column', entity, property, aggregation: null, queryRef: name };
  }
  if (item.Measure) {
    const entity = item.Measure.Expression?.SourceRef?.Entity ?? item.Measure.Expression?.SourceRef?.Source ?? null;
    const property = item.Measure.Property ?? null;
    return { kind: 'Measure', entity, property, aggregation: null, queryRef: name };
  }
  if (item.Aggregation) {
    const inner = item.Aggregation.Expression ?? {};
    const col = inner.Column ?? inner.Measure ?? {};
    const entity = col.Expression?.SourceRef?.Entity ?? col.Expression?.SourceRef?.Source ?? null;
    const property = col.Property ?? null;
    return {
      kind: 'Aggregation',
      entity,
      property,
      aggregation: item.Aggregation.Function ?? null,
      queryRef: name,
    };
  }
  return name ? { kind: 'Unknown', entity: null, property: null, aggregation: null, queryRef: name } : null;
}

function parseQueryRefString(queryRef) {
  if (typeof queryRef !== 'string' || !queryRef.trim()) return { entity: null, property: null, aggregation: null };
  const aggMatch = /^([A-Za-z]+)\(([^)]+)\)$/.exec(queryRef.trim());
  const aggregation = aggMatch ? aggMatch[1] : null;
  const inner = aggMatch ? aggMatch[2] : queryRef.trim();
  const dotIdx = inner.indexOf('.');
  if (dotIdx > 0) {
    return {
      entity: inner.slice(0, dotIdx).trim(),
      property: inner.slice(dotIdx + 1).trim(),
      aggregation,
    };
  }
  return { entity: null, property: inner, aggregation };
}

function buildSourceAliasMap(prototypeQuery) {
  const map = new Map();
  const fromList = Array.isArray(prototypeQuery?.From) ? prototypeQuery.From : [];
  for (const entry of fromList) {
    if (entry?.Name && entry?.Entity) {
      map.set(entry.Name, entry.Entity);
    }
  }
  return map;
}

function resolveEntity(rawEntity, aliasMap) {
  if (!rawEntity) return null;
  return aliasMap.get(rawEntity) ?? rawEntity;
}

function normalizeVisualContainer(vc) {
  const config = maybeParseJson(vc?.config) ?? {};
  const singleVisual = config?.singleVisual ?? {};
  const prototypeQuery = singleVisual?.prototypeQuery ?? {};
  const aliasMap = buildSourceAliasMap(prototypeQuery);

  const selectMap = new Map();
  if (Array.isArray(prototypeQuery?.Select)) {
    for (const item of prototypeQuery.Select) {
      const info = extractFieldInfoFromSelectItem(item);
      if (info?.queryRef) {
        info.entity = resolveEntity(info.entity, aliasMap);
        selectMap.set(info.queryRef, info);
      }
    }
  }

  const rawProjections = singleVisual?.projections && typeof singleVisual.projections === 'object'
    ? singleVisual.projections
    : {};
  const projections = {};
  for (const [role, list] of Object.entries(rawProjections)) {
    if (!Array.isArray(list)) continue;
    projections[role] = list.map(entry => {
      const queryRef = typeof entry === 'string' ? entry : (entry?.queryRef ?? '');
      const fromSelect = selectMap.get(queryRef);
      const fromString = parseQueryRefString(queryRef);
      return {
        queryRef,
        active: entry?.active ?? true,
        entity: fromSelect?.entity ?? resolveEntity(fromString.entity, aliasMap),
        property: fromSelect?.property ?? fromString.property,
        aggregation: fromSelect?.aggregation ?? fromString.aggregation,
        kind: fromSelect?.kind ?? null,
      };
    });
  }

  const filters = maybeParseJson(vc?.filters) ?? [];
  const dataTransforms = maybeParseJson(vc?.dataTransforms) ?? null;
  const orderBy = Array.isArray(prototypeQuery?.OrderBy) ? prototypeQuery.OrderBy : [];

  return {
    id: vc?.id ?? config?.name ?? null,
    visualType: singleVisual?.visualType ?? null,
    projections,
    prototypeQuery,
    aliasMap: Object.fromEntries(aliasMap),
    selectFields: [...selectMap.values()],
    orderBy,
    objects: singleVisual?.objects ?? {},
    vcObjects: singleVisual?.vcObjects ?? {},
    filters: Array.isArray(filters) ? filters : [],
    dataTransforms,
    rawConfig: config,
  };
}

export function extractEmbeddedDataMashupSection1(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 30) return null;
  const sig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const pkIdx = buffer.indexOf(sig);
  if (pkIdx < 0) return null;
  try {
    const entries = readZipEntries(buffer.subarray(pkIdx));
    const sec1 = getZipEntry(entries, 'Formulas/Section1.m');
    if (!sec1) return null;
    return decodePowerBiText(sec1.data);
  } catch {
    return null;
  }
}

function readEntryText(entries, name) {
  const entry = getZipEntry(entries, name);
  if (!entry) return null;
  return decodePowerBiText(entry.data).replace(/^\uFEFF/, '').replace(/\0+$/, '');
}

function readEntryJson(entries, name) {
  const text = readEntryText(entries, name);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const PBIR_PAGES_META = 'Report/definition/pages/pages.json';

function extractPbirField(field) {
  const empty = { entity: null, property: null, aggregation: null, kind: null };
  if (!field || typeof field !== 'object') return empty;
  if (field.Column) {
    return {
      kind: 'Column',
      entity: field.Column.Expression?.SourceRef?.Entity ?? field.Column.Expression?.SourceRef?.Source ?? null,
      property: field.Column.Property ?? null,
      aggregation: null,
    };
  }
  if (field.Measure) {
    return {
      kind: 'Measure',
      entity: field.Measure.Expression?.SourceRef?.Entity ?? field.Measure.Expression?.SourceRef?.Source ?? null,
      property: field.Measure.Property ?? null,
      aggregation: null,
    };
  }
  if (field.Aggregation) {
    const col = field.Aggregation.Expression?.Column ?? field.Aggregation.Expression?.Measure ?? {};
    const fn = field.Aggregation.Function;
    return {
      kind: 'Aggregation',
      entity: col.Expression?.SourceRef?.Entity ?? col.Expression?.SourceRef?.Source ?? null,
      property: col.Property ?? null,
      aggregation: fn == null ? null : String(fn),
    };
  }
  return empty;
}

function normalizePbirVisual(visualJson) {
  const visual = visualJson?.visual ?? {};
  const queryState = visual?.query?.queryState ?? {};
  const projections = {};
  const selectFields = [];
  for (const [role, state] of Object.entries(queryState)) {
    if (!Array.isArray(state?.projections)) continue;
    projections[role] = state.projections.map(entry => {
      const info = extractPbirField(entry?.field);
      return {
        queryRef: entry?.queryRef ?? '',
        active: entry?.active ?? true,
        ...info,
      };
    });
    selectFields.push(...projections[role]);
  }

  const sortEntries = Array.isArray(visual?.query?.sortDefinition?.sort)
    ? visual.query.sortDefinition.sort
    : [];
  const orderBy = sortEntries.map(sort => ({
    Direction: String(sort?.direction ?? '').toLowerCase() === 'descending' ? 2 : 1,
    Expression: sort?.field ?? null,
  }));

  const visualFilters = Array.isArray(visual?.filterConfig?.filters) ? visual.filterConfig.filters : [];

  return {
    id: visualJson?.name ?? null,
    visualType: visual?.visualType ?? null,
    projections,
    prototypeQuery: null,
    aliasMap: {},
    selectFields,
    orderBy,
    objects: visual?.objects ?? {},
    vcObjects: visual?.visualContainerObjects ?? {},
    filters: visualFilters,
    dataTransforms: null,
    rawConfig: visualJson,
  };
}

function parsePbirPages(entries) {
  const meta = readEntryJson(entries, PBIR_PAGES_META);
  const ordered = Array.isArray(meta?.pageOrder) && meta.pageOrder.length > 0 ? meta.pageOrder : [];
  const discovered = [...entries.keys()]
    .map(name => /^Report\/definition\/pages\/([^/]+)\/page\.json$/.exec(name)?.[1])
    .filter(Boolean);
  const pageNames = ordered.length > 0 ? ordered : [...new Set(discovered)];

  const pages = [];
  for (const [index, pageName] of pageNames.entries()) {
    const pageJson = readEntryJson(entries, `Report/definition/pages/${pageName}/page.json`);
    if (!pageJson) continue;
    const visualPrefix = `Report/definition/pages/${pageName}/visuals/`;
    const visualIds = [...new Set(
      [...entries.keys()]
        .filter(name => name.startsWith(visualPrefix))
        .map(name => name.slice(visualPrefix.length).split('/')[0])
        .filter(Boolean)
    )];
    const visuals = visualIds
      .map(id => readEntryJson(entries, `${visualPrefix}${id}/visual.json`))
      .filter(Boolean)
      .map(normalizePbirVisual);
    const pageFilters = Array.isArray(pageJson?.filterConfig?.filters) ? pageJson.filterConfig.filters : [];
    pages.push({
      index,
      name: pageJson?.name ?? pageName,
      displayName: pageJson?.displayName ?? pageJson?.name ?? pageName,
      ordinal: index,
      filters: pageFilters,
      config: pageJson && typeof pageJson === 'object' ? pageJson : {},
      visuals,
    });
  }
  return pages;
}

export async function parsePbix(input) {
  const buffer = Buffer.isBuffer(input) ? input : await readFile(input);
  const entries = readZipEntries(buffer);
  const entryNames = [...entries.keys()];

  const layoutEntry = getZipEntry(entries, 'Report/Layout');
  const hasPbirDefinition = entries.has(PBIR_PAGES_META) || [...entries.keys()].some(name => name.startsWith('Report/definition/pages/'));
  if (!layoutEntry && !hasPbirDefinition) {
    throw new Error('Invalid .pbix: missing report definition (Report/Layout or Report/definition/pages, PBIR)');
  }

  let pages;
  let reportFormat;
  let reportFilters = [];
  if (layoutEntry) {
    const layoutText = decodePowerBiText(layoutEntry.data).replace(/^\uFEFF/, '').replace(/\0+$/, '');
    const layout = JSON.parse(layoutText);
    reportFormat = 'legacy-layout';

    pages = (Array.isArray(layout?.sections) ? layout.sections : []).map((sec, index) => {
      const secFilters = maybeParseJson(sec?.filters);
      const secConfig = maybeParseJson(sec?.config);
      const visuals = (Array.isArray(sec?.visualContainers) ? sec.visualContainers : []).map(normalizeVisualContainer);
      return {
        index,
        name: sec?.name ?? null,
        displayName: sec?.displayName ?? sec?.name ?? null,
        ordinal: sec?.ordinal ?? index,
        filters: Array.isArray(secFilters) ? secFilters : [],
        config: secConfig && typeof secConfig === 'object' ? secConfig : {},
        visuals,
      };
    });

    reportFilters = maybeParseJson(layout?.filters);
  } else {
    reportFormat = 'pbir';
    pages = parsePbirPages(entries);
  }

  const reportDefinitionLabel = reportFormat === 'pbir' ? 'Report/definition' : 'Report/Layout';

  let dataModelSchema = null;
  const schemaEntry = getZipEntry(entries, 'DataModelSchema');
  if (schemaEntry) {
    try {
      const schemaText = decodePowerBiText(schemaEntry.data).replace(/^\uFEFF/, '').replace(/\0+$/, '');
      dataModelSchema = JSON.parse(schemaText);
    } catch {
      dataModelSchema = { parseError: true };
    }
  }

  const dataModelEntry = getZipEntry(entries, 'DataModel');
  const dataModel = dataModelEntry
    ? {
        present: true,
        readable: false,
        sizeBytes: dataModelEntry.data.length,
        reason: 'Binary DataModel (ABF/XPress9) cannot be parsed without a proprietary VertiPaq reader',
      }
    : { present: false, readable: false, sizeBytes: 0, reason: null };

  const mashupEntry = getZipEntry(entries, 'DataMashup');
  const dataMashupSection1 = mashupEntry ? extractEmbeddedDataMashupSection1(mashupEntry.data) : null;

  let metadata = null;
  const metadataEntry = getZipEntry(entries, 'Metadata');
  if (metadataEntry) {
    try {
      metadata = JSON.parse(decodePowerBiText(metadataEntry.data).replace(/^\uFEFF/, '').replace(/\0+$/, ''));
    } catch {
      metadata = null;
    }
  }

  let diagramLayout = null;
  const diagramEntry = getZipEntry(entries, 'DiagramLayout');
  if (diagramEntry) {
    try {
      diagramLayout = JSON.parse(decodePowerBiText(diagramEntry.data).replace(/^\uFEFF/, '').replace(/\0+$/, ''));
    } catch {
      diagramLayout = null;
    }
  }

  const versionEntry = getZipEntry(entries, 'Version');
  const version = versionEntry ? decodePowerBiText(versionEntry.data).replace(/\0+$/, '').trim() : null;

  return {
    entryNames,
    version,
    reportFormat,
    reportDefinitionLabel,
    pages,
    reportFilters: Array.isArray(reportFilters) ? reportFilters : [],
    dataModelSchema,
    dataModel,
    dataMashupSection1,
    metadata,
    diagramLayout,
  };
}

function fieldMatches(field, targetProperty, targetEntity = null) {
  if (!field) return false;
  const propMatch = normalizeLabel(field.property) === normalizeLabel(targetProperty);
  if (!propMatch) return false;
  if (targetEntity && field.entity) {
    return normalizeLabel(field.entity) === normalizeLabel(targetEntity);
  }
  return true;
}

function collectFilterStrings(obj, acc = []) {
  if (obj == null) return acc;
  if (typeof obj === 'string') {
    acc.push(obj);
    return acc;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectFilterStrings(item, acc);
    return acc;
  }
  if (typeof obj === 'object') {
    for (const val of Object.values(obj)) collectFilterStrings(val, acc);
  }
  return acc;
}

function extractInLiteralValues(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) extractInLiteralValues(item, out);
    return out;
  }
  if (node.In && Array.isArray(node.In.Values)) {
    for (const tuple of node.In.Values) {
      if (!Array.isArray(tuple)) continue;
      for (const cell of tuple) {
        const val = cell?.Literal?.Value;
        if (typeof val === 'string') {
          out.push(val.replace(/^'(.*)'$/, '$1'));
        } else if (val !== undefined && val !== null) {
          out.push(String(val));
        }
      }
    }
  }
  if (node.Comparison?.Right?.Literal?.Value !== undefined) {
    const val = node.Comparison.Right.Literal.Value;
    out.push(typeof val === 'string' ? val.replace(/^'(.*)'$/, '$1') : String(val));
  }
  for (const val of Object.values(node)) {
    if (val && typeof val === 'object') extractInLiteralValues(val, out);
  }
  return out;
}

function getSchemaTables(dataModelSchema) {
  const tables = dataModelSchema?.model?.tables ?? dataModelSchema?.tables ?? [];
  return Array.isArray(tables) ? tables : [];
}

export function verifyLevel1(parsed) {
  const schemaTables = getSchemaTables(parsed.dataModelSchema);
  const schemaTable = schemaTables.find(t => normalizeLabel(t?.name).includes('vendas'));
  const mashupHasVendas = typeof parsed.dataMashupSection1 === 'string'
    && /vendas(\.csv)?/i.test(parsed.dataMashupSection1);
  const metadataJson = parsed.metadata ? JSON.stringify(parsed.metadata) : '';
  const metadataHasVendas = /\bvendas\b/i.test(metadataJson);
  const diagramJson = parsed.diagramLayout ? JSON.stringify(parsed.diagramLayout) : '';
  const diagramHasVendas = /\bvendas\b/i.test(diagramJson);

  const layoutReferencesVendas = parsed.pages.some(page =>
    page.visuals.some(v =>
      Object.values(v.aliasMap).some(ent => normalizeLabel(ent) === 'vendas')
      || Object.values(v.projections).flat().some(p => normalizeLabel(p.entity) === 'vendas')
    )
  );

  const reportDefinitionLabel = parsed.reportDefinitionLabel ?? 'Report/Layout';
  const sources = [];
  if (schemaTable) sources.push(`DataModelSchema.table:${schemaTable.name}`);
  if (mashupHasVendas) sources.push('DataMashup:Section1.m');
  if (metadataHasVendas) sources.push('Metadata');
  if (diagramHasVendas) sources.push('DiagramLayout');
  if (layoutReferencesVendas) sources.push(reportDefinitionLabel);

  const pass = sources.length > 0;
  return {
    level: 1,
    name: 'L1: Get Data (vendas.csv) and Load',
    pass,
    details: pass
      ? `Found vendas dataset references in: ${sources.join(', ')}`
      : `No vendas table/query found in DataModelSchema, DataMashup, Metadata, DiagramLayout, or ${reportDefinitionLabel}`,
    evidence: {
      sources,
      dataModelPresent: parsed.dataModel.present,
      dataModelReadable: parsed.dataModel.readable,
    },
  };
}

export function verifyLevel2(parsed) {
  const charts = parsed.pages.flatMap(p =>
    p.visuals
      .filter(v => v.visualType === 'clusteredColumnChart')
      .map(v => ({ page: p.displayName, visual: v }))
  );

  if (charts.length === 0) {
    return {
      level: 2,
      name: 'L2: Clustered Column Chart (valor by regiao — PDF-47)',
      pass: false,
      details: `No clusteredColumnChart visual found in ${parsed.reportDefinitionLabel ?? 'Report/Layout'}`,
      evidence: { visualTypes: parsed.pages.flatMap(p => p.visuals.map(v => v.visualType)) },
    };
  }

  const evaluations = charts.map(({ page, visual }) => {
    const categoryFields = [
      ...(visual.projections.Category ?? []),
      ...(visual.projections.Axis ?? []),
      ...(visual.projections.X ?? []),
    ];
    const valueFields = [
      ...(visual.projections.Y ?? []),
      ...(visual.projections.Values ?? []),
    ];
    const hasRegiaoInCategory = categoryFields.some(f => fieldMatches(f, 'regiao'));
    const hasValorInValues = valueFields.some(f => fieldMatches(f, 'valor'));
    const swapped = categoryFields.some(f => fieldMatches(f, 'valor'))
      || valueFields.some(f => fieldMatches(f, 'regiao'));

    return {
      page,
      visualId: visual.id,
      pass: hasRegiaoInCategory && hasValorInValues,
      swapped,
      roleAssignments: Object.fromEntries(
        Object.entries(visual.projections).map(([role, items]) => [role, items.map(i => i.queryRef)])
      ),
    };
  });

  const winner = evaluations.find(e => e.pass) ?? evaluations[0];
  let details;
  if (winner.pass) {
    details = `Verified drag-drop roles on page "${winner.page}": Category=${JSON.stringify(winner.roleAssignments.Category ?? winner.roleAssignments.Axis ?? [])}, Y=${JSON.stringify(winner.roleAssignments.Y ?? winner.roleAssignments.Values ?? [])}`;
  } else if (winner.swapped) {
    details = `Fields are in wrong/swapped roles: ${JSON.stringify(winner.roleAssignments)} (expected regiao in Category/Axis and valor in Y/Values)`;
  } else {
    details = `clusteredColumnChart missing regiao in Category or valor in Y: ${JSON.stringify(winner.roleAssignments)}`;
  }

  return {
    level: 2,
    name: 'L2: Clustered Column Chart (valor by regiao — PDF-47)',
    pass: Boolean(winner.pass),
    details,
    evidence: { evaluations },
  };
}

export function verifyLevel3(parsed, { slicerValue = null } = {}) {
  const slicers = parsed.pages.flatMap(p =>
    p.visuals
      .filter(v => v.visualType === 'slicer')
      .map(v => ({ page: p.displayName, visual: v }))
  );

  if (slicers.length === 0) {
    return {
      level: 3,
      name: 'L3: Slicer by produto with active selection',
      pass: false,
      details: `No slicer visual found in ${parsed.reportDefinitionLabel ?? 'Report/Layout'}`,
      evidence: {},
    };
  }

  const evaluations = slicers.map(({ page, visual }) => {
    const allFields = Object.values(visual.projections).flat();
    const hasProduto = allFields.some(f => fieldMatches(f, 'produto'));

    const filterSources = [
      visual.objects?.general,
      visual.filters,
      visual.prototypeQuery?.Where,
      visual.dataTransforms?.queryMetadata?.Filters,
    ];
    const selectedValues = [...new Set(extractInLiteralValues(filterSources))];
    const hasSelection = selectedValues.length > 0;
    const matchesTarget = !slicerValue
      || selectedValues.some(v => normalizeLabel(v) === normalizeLabel(slicerValue));

    return {
      page,
      visualId: visual.id,
      hasProduto,
      selectedValues,
      hasSelection,
      matchesTarget,
      pass: hasProduto && hasSelection && matchesTarget,
    };
  });

  const winner = evaluations.find(e => e.pass) ?? evaluations[0];
  let details;
  if (winner.pass) {
    details = `Slicer on produto with selected value(s): ${JSON.stringify(winner.selectedValues)}`;
  } else if (!winner.hasProduto) {
    details = 'Slicer found, but it does not project the "produto" field';
  } else if (!winner.hasSelection) {
    details = 'Slicer on produto found, but no product value is selected';
  } else {
    details = `Slicer selected ${JSON.stringify(winner.selectedValues)}, expected "${slicerValue}"`;
  }

  return {
    level: 3,
    name: 'L3: Slicer by produto with active selection',
    pass: Boolean(winner.pass),
    details,
    evidence: { evaluations },
  };
}

export function verifyLevel4(parsed) {
  const cardTypes = new Set(['card', 'cardVisual', 'multiRowCard']);
  const cards = parsed.pages.flatMap(p =>
    p.visuals
      .filter(v => cardTypes.has(v.visualType))
      .map(v => ({ page: p.displayName, visual: v }))
  );

  const matchingCard = cards.find(({ visual }) => {
    const allProj = Object.values(visual.projections).flat();
    const projMatch = allProj.some(f => normalizeLabel(f.property) === 'ticket medio' || normalizeLabel(f.queryRef).includes('ticket medio'));
    const selectMatch = visual.selectFields.some(f => normalizeLabel(f.property) === 'ticket medio' || normalizeLabel(f.queryRef).includes('ticket medio'));
    return projMatch || selectMatch;
  });

  const schemaTables = getSchemaTables(parsed.dataModelSchema);
  let schemaMeasure = null;
  for (const table of schemaTables) {
    const measures = Array.isArray(table?.measures) ? table.measures : [];
    const found = measures.find(m => normalizeLabel(m?.name) === 'ticket medio');
    if (found) {
      schemaMeasure = { table: table.name, name: found.name, expression: String(found.expression ?? '') };
      break;
    }
  }

  let daxValidInSchema = null;
  if (schemaMeasure) {
    const exprNorm = normalizeLabel(schemaMeasure.expression);
    daxValidInSchema = exprNorm.includes('divide')
      && exprNorm.includes('sum')
      && exprNorm.includes('valor')
      && exprNorm.includes('quantidade');
  }

  let pass = false;
  let details = '';
  const reportDefinitionLabel = parsed.reportDefinitionLabel ?? 'Report/Layout';
  if (!matchingCard) {
    details = cards.length === 0
      ? `No Card visual found in ${reportDefinitionLabel}`
      : 'Card visual found, but none projects the "Ticket Medio" measure';
  } else if (schemaMeasure) {
    pass = Boolean(daxValidInSchema);
    details = daxValidInSchema
      ? `Verified Card projecting "${schemaMeasure.name}" and DataModelSchema DAX expression: ${schemaMeasure.expression}`
      : `Card projects Ticket Medio, but DataModelSchema DAX expression did not match DIVIDE(SUM(valor), SUM(quantidade)): ${schemaMeasure.expression}`;
  } else if (parsed.dataModel.present && !parsed.dataModel.readable) {
    pass = true;
    details = `Verified Card projecting "Ticket Medio" in ${reportDefinitionLabel}. Note: ${parsed.dataModel.reason}; DAX formula text could not be read directly from binary DataModel.`;
  } else {
    pass = true;
    details = `Verified Card projecting "Ticket Medio" in ${reportDefinitionLabel} (no DataModelSchema present to inspect DAX text).`;
  }

  return {
    level: 4,
    name: 'L4: DAX Measure Ticket Medio in Card',
    pass,
    details,
    evidence: {
      cardFound: Boolean(matchingCard),
      cardVisualType: matchingCard?.visual.visualType ?? null,
      daxVerifiedInSchema: daxValidInSchema,
      schemaMeasure,
      dataModelReadable: parsed.dataModel.readable,
      dataModelNote: parsed.dataModel.present && !parsed.dataModel.readable ? parsed.dataModel.reason : null,
    },
  };
}

function hasFilterCondition(filterObj) {
  if (!filterObj || typeof filterObj !== 'object') return false;
  if (Array.isArray(filterObj.filter?.Where) && filterObj.filter.Where.length > 0) return true;
  if (Array.isArray(filterObj.Where) && filterObj.Where.length > 0) return true;
  if (filterObj.howCreated !== undefined && filterObj.expression && filterObj.filter) return true;
  // PBIR stores the applied filter condition inside filterConfig.filters[].filter (From/Where).
  if (filterObj.filter && typeof filterObj.filter === 'object') {
    if (Array.isArray(filterObj.filter.From) && filterObj.filter.From.length > 0) return true;
  }
  if (Array.isArray(filterObj.filter?.values) && filterObj.filter.values.length > 0) return true;
  if (Array.isArray(filterObj.values) && filterObj.values.length > 0) return true;
  return false;
}

function expressionReferencesProperty(expr, targetProp) {
  const strings = collectFilterStrings(expr);
  return strings.some(s => normalizeLabel(s) === normalizeLabel(targetProp) || normalizeLabel(s).includes(normalizeLabel(targetProp)));
}

export function verifyLevel5(parsed, { pageFilterField = null } = {}) {
  const pageWithFilters = parsed.pages.find(page => {
    if (!Array.isArray(page.filters) || page.filters.length === 0) return false;
    return page.filters.some(f => {
      if (!hasFilterCondition(f)) return false;
      if (!pageFilterField) return true;
      return expressionReferencesProperty(f.expression ?? f, pageFilterField);
    });
  });

  const charts = parsed.pages.flatMap(p =>
    p.visuals
      .filter(v => v.visualType === 'clusteredColumnChart')
      .map(v => ({ page: p.displayName, visual: v }))
  );

  const sortedChart = charts.find(({ visual }) => {
    const orderByDesc = visual.orderBy.some(o => {
      if (o?.Direction !== 2) return false;
      const exprText = collectFilterStrings(o.Expression).map(normalizeLabel);
      return exprText.some(t => t === 'valor' || t.includes('valor'));
    });
    const dtSortDesc = Array.isArray(visual.dataTransforms?.sort)
      && visual.dataTransforms.sort.some(s => s?.direction === 2 || normalizeLabel(s?.direction) === 'descending');
    return orderByDesc || dtSortDesc;
  });

  const hasPageFilter = Boolean(pageWithFilters);
  const hasDescSort = Boolean(sortedChart);
  const pass = hasPageFilter && hasDescSort;

  const missing = [];
  if (!hasPageFilter) {
    missing.push(pageFilterField ? `page-level filter on "${pageFilterField}"` : 'page-level filter');
  }
  if (!hasDescSort) {
    missing.push('descending sort (OrderBy Direction: 2) on valor in clusteredColumnChart');
  }

  return {
    level: 5,
    name: 'L5: Page-level filter and descending sort by valor',
    pass,
    details: pass
      ? `Verified page-level filter on "${pageWithFilters.displayName}" and descending sort by valor`
      : `Missing ${missing.join(' and ')}`,
    evidence: {
      hasPageFilter,
      pageFilterCount: pageWithFilters?.filters.length ?? 0,
      hasDescSort,
      chartOrderBy: charts.map(c => ({ page: c.page, orderBy: c.visual.orderBy })),
    },
  };
}

export function verifyLevel6(parsed, { pageName = 'Resumo Vendas', fileSizeBytes = null } = {}) {
  const targetNorm = normalizeLabel(pageName);
  const matchingPage = parsed.pages.find(p => normalizeLabel(p.displayName) === targetNorm);
  const pageNames = parsed.pages.map(p => p.displayName);
  const pass = Boolean(matchingPage);
  return {
    level: 6,
    name: `L6: Rename page to "${pageName}" and save .pbix`,
    pass,
    details: pass
      ? `Verified saved .pbix with page "${matchingPage.displayName}"${fileSizeBytes != null ? ` (${fileSizeBytes} bytes)` : ''}`
      : `Expected page named "${pageName}", found: ${JSON.stringify(pageNames)}`,
    evidence: {
      expectedPageName: pageName,
      foundPageNames: pageNames,
      fileSizeBytes,
    },
  };
}

export async function verifyPbix(pbixInput, options = {}) {
  const levelsRequested = options.levels ?? [1, 2, 3, 4, 5, 6];
  let fileSizeBytes = Buffer.isBuffer(pbixInput) ? pbixInput.length : null;
  let parsed;
  if (!Buffer.isBuffer(pbixInput)) {
    const abs = resolve(pbixInput);
    await access(abs);
    const buf = await readFile(abs);
    fileSizeBytes = buf.length;
    parsed = await parsePbix(buf);
  } else {
    parsed = await parsePbix(pbixInput);
  }

  const verifiers = {
    1: () => verifyLevel1(parsed),
    2: () => verifyLevel2(parsed),
    3: () => verifyLevel3(parsed, { slicerValue: options.slicerValue ?? null }),
    4: () => verifyLevel4(parsed),
    5: () => verifyLevel5(parsed, { pageFilterField: options.pageFilterField ?? null }),
    6: () => verifyLevel6(parsed, { pageName: options.pageName ?? 'Resumo Vendas', fileSizeBytes }),
  };

  const results = {};
  for (const lvl of levelsRequested) {
    if (!verifiers[lvl]) throw new Error(`Invalid Power BI level: ${lvl}`);
    results[`L${lvl}`] = verifiers[lvl]();
  }

  const allPass = Object.values(results).every(r => r.pass);
  return {
    pass: allPass,
    fileSizeBytes,
    version: parsed.version,
    reportFormat: parsed.reportFormat,
    dataModel: parsed.dataModel,
    pagesCount: parsed.pages.length,
    levels: results,
  };
}

export function analyzeUiaElements(reply) {
  const windowTitle = reply?.windowTitle ?? '';
  const elements = Array.isArray(reply?.elements) ? reply.elements : [];
  const names = elements.map(e => String(e?.name ?? '').trim()).filter(Boolean);
  const joined = names.join(' | ').toLowerCase();
  const hints = {
    hasPowerBiTitle: /power bi/i.test(windowTitle),
    hasVisualHints: /(valor|regiao|região|produto|ticket|resumo|slicer|segmenta|card|cartão|gráfico|chart)/i.test(joined),
    sampleNames: names.slice(0, 25),
  };
  return {
    available: true,
    windowTitle,
    elementsCount: elements.length,
    hints,
  };
}

export async function checkPowerBiUia({ windowFilter = 'Power BI', runner = null } = {}) {
  if (runner) {
    const reply = await runner({ windowFilter });
    return analyzeUiaElements(reply);
  }
  if (process.platform !== 'win32') {
    return { available: false, reason: 'Windows UI Automation check is only supported on win32' };
  }
  const ps1Path = fileURLToPath(new URL('../desktop/windows.ps1', import.meta.url));
  const psBin = process.env.ECHOFLOW_POWERSHELL ?? 'powershell.exe';
  const child = spawn(psBin, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1Path], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rl = createInterface({ input: child.stdout });
  const pending = [];
  rl.on('line', line => {
    const next = pending.shift();
    if (!next) return;
    try { next.resolve(JSON.parse(line)); } catch (err) { next.reject(err); }
  });
  const send = payload => new Promise((resolveReq, rejectReq) => {
    const timer = setTimeout(() => rejectReq(new Error(`UIA request timed out: ${payload.action}`)), 15000);
    pending.push({
      resolve: v => { clearTimeout(timer); resolveReq(v); },
      reject: e => { clearTimeout(timer); rejectReq(e); },
    });
    child.stdin.write(JSON.stringify(payload) + '\n');
  });

  try {
    await send({ action: 'open' });
    const elemReply = await send({ action: 'elements', window: windowFilter });
    await send({ action: 'stop' }).catch(() => {});
    if (!elemReply?.ok) {
      return { available: false, reason: elemReply?.error ?? 'UIA elements failed' };
    }
    return analyzeUiaElements(elemReply);
  } catch (error) {
    return { available: false, reason: String(error) };
  } finally {
    rl.close();
    child.kill();
  }
}

export function parseVerifyArgs(argv) {
  let pbix = null;
  let level = 'all';
  let pageName = 'Resumo Vendas';
  let slicerValue = null;
  let pageFilterField = null;
  let uia = false;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--pbix') pbix = argv[++i];
    else if (arg === '--level') level = argv[++i];
    else if (arg === '--page-name') pageName = argv[++i];
    else if (arg === '--slicer-value') slicerValue = argv[++i];
    else if (arg === '--page-filter-field') pageFilterField = argv[++i];
    else if (arg === '--uia') uia = true;
    else if (arg === '--json') json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!pbix) {
    throw new Error('Usage: verify.mjs --pbix <path> [--level 1..6|all] [--page-name "Resumo Vendas"] [--slicer-value "Notebook"] [--uia] [--json]');
  }
  const levels = level === 'all'
    ? [1, 2, 3, 4, 5, 6]
    : level.split(',').map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n >= 1 && n <= 6);
  if (levels.length === 0) throw new Error(`Invalid --level: ${level}`);
  return { pbix, levels, pageName, slicerValue, pageFilterField, uia, json };
}

async function main() {
  const opts = parseVerifyArgs(process.argv.slice(2));
  const result = await verifyPbix(opts.pbix, opts);
  if (opts.uia) {
    result.uiaFallback = await checkPowerBiUia();
  }
  if (opts.json || true) {
    console.log(JSON.stringify(result, null, 2));
  }
  if (!result.pass) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
