import { extname, posix } from 'node:path';

export const UIA_CONFIDENCE_THRESHOLD = 0.7;
export const UIA_AMBIGUITY_MARGIN = 0.12;

const INTERACTIVE_CONTROL_TYPES = new Set([
  'Button',
  'SplitButton',
  'Edit',
  'ComboBox',
  'Hyperlink',
  'CheckBox',
  'RadioButton',
  'MenuItem',
  'TabItem',
  'ListItem',
  'DataItem',
  'Slider',
  'Spinner',
]);

const CONTROL_TYPE_HINTS = [
  { pattern: /\b(caixa de selecao|checkbox)\b/i, types: ['CheckBox'] },
  { pattern: /\b(caixa de texto|campo de texto|campo|input|entrada)\b/i, types: ['Edit', 'ComboBox'] },
  { pattern: /\b(botao de opcao|radio)\b/i, types: ['RadioButton'] },
  { pattern: /\b(item de menu|opcao de menu|menu)\b/i, types: ['MenuItem', 'Menu'] },
  { pattern: /\b(hiperlink|link)\b/i, types: ['Hyperlink'] },
  { pattern: /\b(aba|guia|tab)\b/i, types: ['TabItem'] },
  { pattern: /\b(lista|dropdown|seletor|combo)\b/i, types: ['ComboBox', 'ListItem'] },
  { pattern: /\b(botao|btn)\b/i, types: ['Button', 'SplitButton'] },
  { pattern: /\b(marque|desmarque)\b/i, types: ['CheckBox'] },
  { pattern: /\b(digite|preencha)\b/i, types: ['Edit', 'ComboBox'] },
];

const UI_CONTEXT_PATTERN =
  /\b(clique|clicar|pressione|pressionar|aperte|apertar|selecione|selecionar|marque|marcar|desmarque|desmarcar|digite|digitar|preencha|preencher|arraste|arrastar|toque|botao|campo|caixa de texto|caixa de selecao|checkbox|hiperlink|link|aba|guia|menu|icone|dialogo|janela|navegador|browser|tela)\b/i;

const DOWNLOAD_VERB_PATTERN =
  /\b(baixe|baixar|download|faca download|salve|salvar|busque|buscar|fetch|descarregue|descarregar)\b/i;

const READ_VERB_PATTERN =
  /\b(leia|ler|carregue|carregar|abra o arquivo|abrir o arquivo|extraia do arquivo|read)\b/i;

const LEADING_ACTION_PREFIX =
  /^(?:clique|clicar|pressione|pressionar|aperte|apertar|selecione|selecionar|marque|marcar|desmarque|desmarcar|abra|abrir|foque|focar|ative|ativar|acesse|acessar|toque|tocar)\s+(?:(?:no|na|nos|nas|em|o|a|os|as)\s+)?(?:(?:caixa de selecao|caixa de texto|botao de opcao|item de menu|opcao de menu|botao|btn|campo|hiperlink|link|checkbox|menu|aba|guia|radio|icone)\s+)?(?:(?:no|na|nos|nas|do|da|dos|das|de|o|a|os|as)\s+)?/i;

const PT_STOPWORDS = new Set([
  'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas',
  'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas',
  'para', 'por', 'com', 'sem', 'e', 'ou', 'ao', 'aos',
]);

export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stripOuterQuotesAndPunctuation(text) {
  return String(text ?? '')
    .replace(/^[\s"'“”‘’«».,;:!?]+|[\s"'“”‘’«».,;:!?]+$/g, '')
    .trim();
}

function tokenize(normalized) {
  return normalized
    .replace(/[^\p{L}\p{N}-]+/gu, ' ')
    .split(/\s+/)
    .filter(t => t && !PT_STOPWORDS.has(t));
}

export function extractQuotedTexts(instruction) {
  const results = [];
  const regex = /"([^"]+)"|'([^']+)'|“([^”]+)”|«([^»]+)»/g;
  let match;
  while ((match = regex.exec(String(instruction ?? ''))) !== null) {
    const raw = match[1] ?? match[2] ?? match[3] ?? match[4] ?? '';
    const norm = normalizeText(raw);
    if (norm) results.push(norm);
  }
  return results;
}

export function detectControlTypeHints(instruction) {
  const norm = normalizeText(instruction);
  const hints = [];
  for (const rule of CONTROL_TYPE_HINTS) {
    if (rule.pattern.test(norm)) {
      for (const t of rule.types) {
        if (!hints.includes(t)) hints.push(t);
      }
    }
  }
  return hints;
}

function stripQuotesForContextCheck(instruction) {
  return String(instruction ?? '').replace(/"[^"]*"|'[^']*'|“[^”]*”|«[^»]*»/g, ' ');
}

function inferUrlFilename(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const seg = parsed.pathname.split('/').filter(Boolean).pop();
    return seg || 'download';
  } catch {
    return 'download';
  }
}

function resolveDownloadPath(rawDest, rawUrl) {
  const fallbackName = inferUrlFilename(rawUrl);
  if (!rawDest) return fallbackName;
  const cleaned = stripOuterQuotesAndPunctuation(rawDest);
  if (!cleaned) return fallbackName;

  if (cleaned.endsWith('/') || cleaned.endsWith('\\') || cleaned === '.' || cleaned === '..') {
    const base = cleaned.replace(/[\\/]+$/, '');
    return base ? `${base}/${fallbackName}` : fallbackName;
  }

  const destExt = extname(cleaned);
  const urlExt = extname(fallbackName);
  if (!destExt && urlExt) {
    return posix.join(cleaned.replace(/\\/g, '/'), fallbackName);
  }
  return cleaned;
}

export function extractCodeOp(instruction) {
  const raw = String(instruction ?? '').trim();
  if (!raw) return null;

  const contextNorm = normalizeText(stripQuotesForContextCheck(raw));
  if (UI_CONTEXT_PATTERN.test(contextNorm)) {
    return null;
  }

  // 1. Download op: verb + URL
  const urlMatch = /\b([a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+)/i.exec(raw);
  if (urlMatch && DOWNLOAD_VERB_PATTERN.test(contextNorm)) {
    const url = urlMatch[1].replace(/[.,;!?]+$/, '');
    const afterUrl = raw.slice(urlMatch.index + urlMatch[0].length);
    const destMatch =
      /(?:\bpara|\bem|\bcomo|\bno arquivo|\bna pasta|\bto|\binto)\s+(?:"([^"]+)"|'([^']+)'|([^\s,;!?]+))/i.exec(
        afterUrl
      ) ??
      /(?:\bpara|\bem|\bcomo|\bno arquivo|\bna pasta)\s+(?:"([^"]+)"|'([^']+)'|([^\s,;!?]+))/i.exec(
        raw.replace(urlMatch[0], ' ')
      );
    const rawDest = destMatch ? (destMatch[1] ?? destMatch[2] ?? destMatch[3]) : null;
    return {
      op: 'download',
      url,
      path: resolveDownloadPath(rawDest, url),
    };
  }

  // 2. Read file op: read verb + file reference
  if (READ_VERB_PATTERN.test(contextNorm)) {
    const quotedMatch = /"([^"]+)"|'([^']+)'/.exec(raw);
    const pathAfterKeyword =
      /(?:\b(?:arquivo|csv|json|txt|tsv|yaml|yml|xml|log|md|file|path)\b)\s+(?:de\s+|do\s+|da\s+)?([^\s"'<>]+)/i.exec(
        raw
      );
    const fileTokenMatch = /\b((?:[a-zA-Z]:)?(?:\.\.?[\\/])?[\w.\-\\/]+\.[a-zA-Z0-9]{1,8})\b/.exec(raw);

    const candidatePath =
      quotedMatch?.[1] ??
      quotedMatch?.[2] ??
      fileTokenMatch?.[1] ??
      pathAfterKeyword?.[1] ??
      null;

    if (candidatePath) {
      return {
        op: 'readFile',
        path: stripOuterQuotesAndPunctuation(candidatePath),
      };
    }
  }

  return null;
}

function extractTargetPhrase(instruction) {
  let text = normalizeText(instruction);
  text = text.replace(LEADING_ACTION_PREFIX, '');
  text = stripOuterQuotesAndPunctuation(text);
  return text;
}

function scoreStringMatch(needle, haystack) {
  if (!needle || !haystack) return 0;
  if (haystack === needle) return 0.85;

  const paddedHaystack = ` ${haystack} `;
  const paddedNeedle = ` ${needle} `;
  if (paddedHaystack.includes(paddedNeedle)) {
    const ratio = Math.min(1, needle.length / haystack.length);
    return 0.62 + 0.14 * ratio;
  }

  if (needle.length >= 4 && paddedNeedle.includes(paddedHaystack) && haystack.length >= 3) {
    const ratio = Math.min(1, haystack.length / needle.length);
    return 0.56 + 0.12 * ratio;
  }

  const needleTokens = tokenize(needle);
  const haystackTokens = tokenize(haystack);
  if (needleTokens.length === 0 || haystackTokens.length === 0) return 0;

  const haystackSet = new Set(haystackTokens);
  let matched = 0;
  for (const t of needleTokens) {
    if (haystackSet.has(t)) matched += 1;
  }
  if (matched === 0) return 0;

  const recall = matched / needleTokens.length;
  const precision = matched / haystackTokens.length;
  const f1 = (2 * recall * precision) / (recall + precision);
  return 0.52 * f1 + 0.15 * recall;
}

export function scoreElement(element, parsed) {
  if (!element || !Number.isInteger(element.id) || element.id < 1) {
    return { score: 0, reason: 'invalid element id' };
  }

  const elName = normalizeText(element.name);
  const elAid = normalizeText(element.automationId);
  const elType = String(element.controlType ?? '');

  if (!elName && !elAid) {
    return { score: 0, reason: 'empty name and automationId' };
  }

  let textScore = 0;
  let matchedVia = 'none';

  // Quoted text weighs most
  if (parsed.quotedTexts.length > 0) {
    for (const q of parsed.quotedTexts) {
      if (elName) {
        const s = scoreStringMatch(q, elName);
        const boosted = s > 0 ? Math.min(0.92, s + 0.06) : 0;
        if (boosted > textScore) {
          textScore = boosted;
          matchedVia = 'quoted-name';
        }
      }
      if (textScore === 0 && elAid) {
        const s = scoreStringMatch(q, elAid);
        if (s >= 0.7) {
          textScore = Math.min(0.75, s * 0.85);
          matchedVia = 'quoted-automationId';
        }
      }
    }
  }

  // Unquoted target phrase fallback when no quoted match succeeded
  if (parsed.quotedTexts.length === 0 && parsed.targetPhrase) {
    const targetTokens = tokenize(parsed.targetPhrase);
    if (targetTokens.length > 0) {
      if (elName) {
        const s = scoreStringMatch(parsed.targetPhrase, elName);
        if (s > textScore) {
          textScore = s;
          matchedVia = 'name';
        }
      }
      if (textScore === 0 && elAid) {
        const s = scoreStringMatch(parsed.targetPhrase, elAid);
        if (s >= 0.7) {
          textScore = Math.min(0.72, s * 0.82);
          matchedVia = 'automationId';
        }
      }
    }
  }

  if (textScore <= 0) {
    return { score: 0, reason: 'no text match' };
  }

  let score = textScore;
  if (parsed.expectedTypes.length > 0) {
    if (parsed.expectedTypes.includes(elType)) {
      score += 0.1;
    } else if (INTERACTIVE_CONTROL_TYPES.has(elType)) {
      score -= 0.15;
    } else {
      score -= 0.25;
    }
  } else if (INTERACTIVE_CONTROL_TYPES.has(elType)) {
    score += 0.03;
  }

  return {
    score: Math.max(0, Math.min(1, Number(score.toFixed(4)))),
    matchedVia,
  };
}

export function chooseMethod({ instruction, elements = [], capabilities = {} } = {}) {
  const instr = String(instruction ?? '').trim();
  if (!instr) {
    return {
      method: 'vision',
      reason: 'Instrução vazia; usando fallback visual.',
      target: null,
      confidence: 0,
    };
  }

  // 1. Code path: pure data/file/URL operations needing no UI
  if (capabilities.code !== false) {
    const codeOp = extractCodeOp(instr);
    if (codeOp) {
      return {
        method: 'code',
        reason: `Operação pura de ${codeOp.op} sem necessidade de UI.`,
        target: codeOp,
        confidence: 1,
      };
    }
  }

  // 2. Windows UI Automation path
  const uiaAllowed = capabilities.uia !== false;
  const hasElements = Array.isArray(elements) && elements.length > 0;

  if (uiaAllowed && hasElements) {
    const parsed = {
      quotedTexts: extractQuotedTexts(instr),
      expectedTypes: detectControlTypeHints(instr),
      targetPhrase: extractTargetPhrase(instr),
    };

    const scored = elements
      .map(el => ({ element: el, ...scoreElement(el, parsed) }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || a.element.id - b.element.id);

    if (scored.length > 0) {
      const best = scored[0];
      const second = scored[1];
      let confidence = best.score;
      let ambiguous = false;

      if (
        second &&
        best.score >= 0.5 &&
        best.score - second.score < UIA_AMBIGUITY_MARGIN &&
        second.score >= best.score * 0.85
      ) {
        ambiguous = true;
        confidence = Number(Math.max(0, Math.min(0.5, best.score - 0.3)).toFixed(4));
      }

      if (confidence >= UIA_CONFIDENCE_THRESHOLD) {
        return {
          method: 'uia',
          reason: `Correspondência UIA confiável para mark ${best.element.id} (${best.element.controlType} "${best.element.name}", confiança=${confidence}).`,
          target: best.element.id,
          confidence,
        };
      }

      const detail = ambiguous
        ? `ambiguidade entre marks ${best.element.id} e ${second.element.id} (scores ${best.score} vs ${second.score})`
        : `baixa confiança UIA (${confidence} < ${UIA_CONFIDENCE_THRESHOLD})`;
      return {
        method: 'vision',
        reason: `Fallback para visão: ${detail}.`,
        target: null,
        confidence,
      };
    }

    return {
      method: 'vision',
      reason: 'Fallback para visão: nenhum elemento UIA correspondente encontrado.',
      target: null,
      confidence: 0,
    };
  }

  // 3. Vision fallback
  const noUiaReason = !uiaAllowed
    ? 'UIA indisponível ou desabilitado nas capabilities.'
    : 'lista de elementos UIA vazia ou ausente.';
  return {
    method: 'vision',
    reason: `Fallback para visão: ${noUiaReason}`,
    target: null,
    confidence: 0,
  };
}
