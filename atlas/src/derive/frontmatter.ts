// Flat `key: value` front-matter parser. At least as strict as bin/model-sync.py:
// the same top-level key rule (line has a colon, does not start with space, dash or #).
// Unlike model-sync it reports what it ignored instead of dropping it silently.

export interface FrontMatterNote {
  code: "frontmatter-line-ignored" | "frontmatter-duplicate-key";
  message: string;
}

export interface ParsedFrontMatter {
  /** A closed `---` block was found. */
  present: boolean;
  /** Last value wins for duplicate keys (model-sync dict semantics). */
  fields: Record<string, string>;
  /** Keys in first-seen order. */
  keys: string[];
  notes: FrontMatterNote[];
}

/** Front-matter keys the derivation understands. Anything else is a warning. */
export const KNOWN_FRONTMATTER_KEYS: ReadonlySet<string> = new Set([
  "name",
  "description",
  "package",
  "model",
  "thinking",
  "tools",
  "skills",
  "inheritProjectContext",
  "inheritSkills",
  "defaultContext",
  "systemPromptMode",
  "timeoutMs",
  "completionGuard",
  "aliases",
  "acceptanceRole",
  "output",
  "defaultProgress",
  "async",
  "runner",
]);

const BLOCK = /^---\s*\n([\s\S]*?)\n---\s*\n/;

export function parseFrontMatter(text: string): ParsedFrontMatter {
  const match = BLOCK.exec(text);
  if (!match) return { present: false, fields: {}, keys: [], notes: [] };

  const fields: Record<string, string> = {};
  const keys: string[] = [];
  const notes: FrontMatterNote[] = [];
  const seen = new Set<string>();

  for (const line of match[1].split(/\r?\n/)) {
    if (line.trim() === "") continue;
    if (line.startsWith("#")) continue; // comment, legitimate and silent
    if (/^[ \t]/.test(line) || line.startsWith("-")) {
      notes.push({
        code: "frontmatter-line-ignored",
        message: `continuation or list line ignored by flat parser: ${line.trim().slice(0, 40)}`,
      });
      continue;
    }
    const colon = line.indexOf(":");
    if (colon < 0) {
      notes.push({ code: "frontmatter-line-ignored", message: "non-key line ignored by flat parser" });
      continue;
    }
    const key = line.slice(0, colon).trim();
    if (key === "") {
      notes.push({ code: "frontmatter-line-ignored", message: "line with empty key ignored" });
      continue;
    }
    if (seen.has(key)) {
      notes.push({ code: "frontmatter-duplicate-key", message: `duplicate key '${key}' (last value wins)` });
    } else {
      seen.add(key);
      keys.push(key);
    }
    fields[key] = line.slice(colon + 1).trim();
  }
  return { present: true, fields, keys, notes };
}

/** Split a comma- or whitespace-separated grant list into exact tokens. */
export function tokens(value: string | undefined | null): string[] {
  if (!value) return [];
  return value
    .split(/[,\s]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}
