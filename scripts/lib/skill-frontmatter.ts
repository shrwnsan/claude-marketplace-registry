/**
 * Fail-closed SKILL.md front-matter parser.
 *
 * Replaces the old line-scanning extractSkillDescription in
 * scan-marketplaces.ts, which skipped only the `---` delimiter lines and
 * published the first YAML key inside front matter ("name: <slug>") as the
 * plugin description — 16,042 of 23,263 public shard records as of
 * 2026-12-24.
 *
 * Design constraints (from the wave-1 adversarial review):
 * - Hand-rolled, no YAML dependency (none exists in package.json).
 * - Top-level scalar keys ONLY. Block scalars (| and >), nested/multiline
 *   values, and any other structural surprise are anomalies: front matter is
 *   attacker-controlled input, and a line scanner that guesses at structure
 *   can be desynced (e.g. a block scalar body containing a column-0 `---`)
 *   into seeing attacker-chosen content.
 * - Fail-closed: on ANY anomaly the caller must publish no description.
 *   Never fall back to the old first-line heuristic — that fallback IS the
 *   bug this module replaces.
 */

export interface FrontmatterResult {
  /** true when the front-matter block parsed without anomalies. */
  ok: boolean;
  /** Top-level scalar keys when ok, empty otherwise. */
  fields: Record<string, string>;
  /** First non-empty paragraph of the body (after front matter), if any. */
  firstBodyParagraph: string | null;
}

const KEY_LINE = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/;
const DELIMITER = /^(-{3,}|\.{3})\s*$/;

/** Strip one layer of matching quotes and inline ` #` comments. */
function cleanScalarValue(raw: string): string {
  let value = raw.trim();
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      value = value.slice(1, -1).trim();
      return value;
    }
  }
  // Inline comment: " # ..." outside quotes (quotes were handled above).
  const hashIndex = value.indexOf(' #');
  if (hashIndex !== -1) {
    value = value.slice(0, hashIndex).trim();
  }
  return value;
}

export function parseSkillFrontmatter(content: string): FrontmatterResult {
  const result: FrontmatterResult = { ok: false, fields: {}, firstBodyParagraph: null };
  const lines = content.split('\n');

  // Skip a UTF-8 BOM; everything else must start with the opening delimiter.
  let start = 0;
  if (lines[0] !== undefined && lines[0].charCodeAt(0) === 0xfeff) {
    lines[0] = lines[0].slice(1);
  }
  while (start < lines.length && lines[start].trim() === '') start++;
  if (
    start >= lines.length ||
    !DELIMITER.test(lines[start].trim()) ||
    lines[start].trim() !== '---'
  ) {
    return result;
  }

  let i = start + 1;
  let closed = false;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '---') {
      closed = true;
      i++;
      break;
    }
    if (line.trim() === '') continue;
    if (/^[ \t]/.test(line)) {
      // Continuation of a multiline value, or junk under a key we read as
      // scalar — both mean the structure is not the flat shape we support.
      return result;
    }
    if (DELIMITER.test(line.trim())) {
      // `...` or a second `---` before the closing delimiter: anomaly.
      return result;
    }
    const match = KEY_LINE.exec(line);
    if (!match) {
      return result;
    }
    const value = cleanScalarValue(match[2]);
    if (value === '|' || value === '>' || value.startsWith('|') || value.startsWith('>')) {
      // Block scalar indicator: multi-line value we refuse to guess at.
      return result;
    }
    const key = match[1];
    if (key in result.fields) {
      // Duplicate top-level key: ambiguous under any YAML interpretation.
      return result;
    }
    result.fields[key] = value;
  }
  if (!closed) {
    return result; // Unterminated front matter.
  }

  // First non-empty, non-header body paragraph.
  for (; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    result.firstBodyParagraph = trimmed.slice(0, 300);
    break;
  }

  result.ok = true;
  return result;
}

/**
 * The published description for a SKILL.md: the `description` front-matter
 * field when present and non-empty, else the first body paragraph. Returns
 * null when the front matter failed to parse (fail-closed: no description is
 * published) or when neither source yields text.
 */
export function extractSkillDescription(content: string): string | null {
  const parsed = parseSkillFrontmatter(content);
  if (!parsed.ok) {
    return null;
  }
  const description = parsed.fields['description'];
  if (typeof description === 'string' && description !== '') {
    return description;
  }
  return parsed.firstBodyParagraph;
}
