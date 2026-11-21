/**
 * Parses a JSONL string into an array of records.
 * Tolerates a truncated trailing line (e.g. process killed mid-write),
 * while still throwing on mid-file JSON syntax errors.
 */
export function parseJsonlSafe(text) {
  if (!text || !text.trim()) return [];
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const records = [];
  for (let i = 0; i < lines.length; i++) {
    try {
      records.push(JSON.parse(lines[i]));
    } catch (error) {
      if (i === lines.length - 1 && error instanceof SyntaxError) {
        break;
      }
      throw error;
    }
  }
  return records;
}
