const VALID_RULES = new Set(['exact', 'subset', 'numeric', 'set', 'ordered']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function normalizeCompareRule(rule) {
  const type = typeof rule === 'string' ? rule : (rule?.type ?? rule?.rule ?? 'exact');
  if (!VALID_RULES.has(type)) {
    throw new Error(`Unknown compare rule: ${String(type)}`);
  }
  const tolerance = typeof rule === 'object' && rule !== null && typeof rule.tolerance === 'number'
    ? rule.tolerance
    : 1e-6;
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new Error(`Invalid numeric tolerance: ${String(tolerance)}`);
  }
  return { type, tolerance };
}

function compareArraysByIndex(exp, obs, path, diffs, itemCompare) {
  if (!Array.isArray(obs)) {
    diffs.push({ path, expected: exp, observed: obs });
    return;
  }
  const maxLen = Math.max(exp.length, obs.length);
  for (let i = 0; i < maxLen; i++) {
    if (i >= exp.length || i >= obs.length) {
      diffs.push({
        path: `${path}[${i}]`,
        expected: i < exp.length ? exp[i] : undefined,
        observed: i < obs.length ? obs[i] : undefined,
      });
    } else {
      itemCompare(exp[i], obs[i], `${path}[${i}]`);
    }
  }
}

function compareObjects(exp, obs, path, diffs, valueCompare, { subset = false } = {}) {
  if (!isPlainObject(obs)) {
    diffs.push({ path, expected: exp, observed: obs });
    return;
  }
  const keys = subset
    ? Object.keys(exp).sort()
    : [...new Set([...Object.keys(exp), ...Object.keys(obs)])].sort();
  for (const key of keys) {
    const hasExp = Object.hasOwn(exp, key);
    const hasObs = Object.hasOwn(obs, key);
    if (!hasExp || !hasObs) {
      diffs.push({
        path: `${path}.${key}`,
        expected: hasExp ? exp[key] : undefined,
        observed: hasObs ? obs[key] : undefined,
      });
    } else {
      valueCompare(exp[key], obs[key], `${path}.${key}`);
    }
  }
}

function compareSetArray(exp, obs, path, diffs) {
  if (!Array.isArray(obs)) {
    diffs.push({ path, expected: exp, observed: obs });
    return;
  }
  const countItems = items => {
    const counts = new Map();
    for (const item of items) {
      const key = canonical(item);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };
  const expCounts = countItems(exp);
  const obsCounts = countItems(obs);
  const allKeys = [...new Set([...expCounts.keys(), ...obsCounts.keys()])].sort();
  if (allKeys.some(k => expCounts.get(k) !== obsCounts.get(k))) {
    diffs.push({ path, expected: exp, observed: obs, reason: 'set mismatch' });
  }
}

function compareValue(exp, obs, path, { type, tolerance }, diffs) {
  if (type === 'numeric' && typeof exp === 'number') {
    if (typeof obs !== 'number' || !Number.isFinite(obs) || Math.abs(obs - exp) > tolerance) {
      diffs.push({ path, expected: exp, observed: obs, tolerance });
    }
    return;
  }
  if (Array.isArray(exp)) {
    if (type === 'set') {
      compareSetArray(exp, obs, path, diffs);
    } else {
      const itemRule = type === 'numeric' ? { type, tolerance } : { type: 'exact', tolerance };
      compareArraysByIndex(exp, obs, path, diffs, (a, b, p) => compareValue(a, b, p, itemRule, diffs));
    }
    return;
  }
  if (Object.is(exp, obs) || exp === obs) return;
  if (isPlainObject(exp)) {
    compareObjects(exp, obs, path, diffs, (a, b, p) => compareValue(a, b, p, { type, tolerance }, diffs), {
      subset: type === 'subset',
    });
    return;
  }
  diffs.push({ path, expected: exp, observed: obs });
}

/**
 * Compare observed benchmark state against expected gold state using the specified rule.
 * @param {unknown} expected
 * @param {unknown} observed
 * @param {string | { type?: string, rule?: string, tolerance?: number }} [rule='exact']
 * @returns {{ pass: boolean, diff: Array<{ path: string, expected: unknown, observed: unknown, tolerance?: number, reason?: string }> | null }}
 */
export function compare(expected, observed, rule = 'exact') {
  const normalized = normalizeCompareRule(rule);
  const diffs = [];
  if (observed === undefined) {
    diffs.push({ path: '$', expected, observed: undefined, reason: 'missing observed state' });
  } else {
    compareValue(expected, observed, '$', normalized, diffs);
  }
  return diffs.length === 0 ? { pass: true, diff: null } : { pass: false, diff: diffs };
}
