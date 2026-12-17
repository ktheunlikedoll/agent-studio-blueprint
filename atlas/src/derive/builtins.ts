// Builtin agent files (pi-subagents). A builtin is drawn only when a non-disabled override row
// exists for its file key (normalize.ts). A builtin with no override and no file is never invented.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { codeCompare, type UnreadableEntry, type ValidationIssue } from "../shared/topology";
import { parseFrontMatter, tokens } from "./frontmatter";
import { dedupe, errText, issue, statOrNull } from "./issue";

export const BUILTIN_DIR = "npm/node_modules/pi-subagents/agents";

export interface BuiltinRaw {
  key: string;
  rel: string;
  fields: Record<string, string>;
  toolsRaw: string | null;
  /** Raw `description:` value, null when the key is absent. */
  description: string | null;
  skills: string[];
}

export interface BuiltinScan {
  dirPresent: boolean;
  builtins: BuiltinRaw[];
}

export function readBuiltins(home: string, unreadable: UnreadableEntry[], issues: ValidationIssue[]): BuiltinScan {
  const abs = join(home, BUILTIN_DIR);
  const dirPresent = existsSync(abs) && statOrNull(abs)?.isDirectory() === true;
  const builtins: BuiltinRaw[] = [];
  if (!dirPresent) return { dirPresent, builtins };

  for (const file of readdirSync(abs).sort(codeCompare)) {
    if (!file.endsWith(".md")) continue;
    if (statOrNull(join(abs, file))?.isFile() !== true) continue;
    const rel = `${BUILTIN_DIR}/${file}`;
    let text: string;
    try {
      text = readFileSync(join(home, rel), "utf8");
    } catch (err) {
      const reason = `read failed (${errText(err)})`;
      unreadable.push({ provenance: rel, reason, packageHint: null });
      issues.push(issue("unreadable-file", `${rel}: ${reason}`, { provenance: rel }));
      continue;
    }
    const fm = parseFrontMatter(text);
    if (!fm.present) {
      unreadable.push({ provenance: rel, reason: "no front-matter block", packageHint: null });
      issues.push(issue("unreadable-file", `${rel}: no front-matter block`, { provenance: rel }));
      continue;
    }
    // Builtin files legitimately carry runner blocks etc.; their front matter is not warned on.
    builtins.push({
      key: file.slice(0, -3),
      rel,
      fields: fm.fields,
      toolsRaw: fm.fields.tools !== undefined ? fm.fields.tools : null,
      description: fm.fields.description !== undefined ? fm.fields.description : null,
      skills: dedupe(tokens(fm.fields.skills)),
    });
  }
  return { dirPresent, builtins };
}
