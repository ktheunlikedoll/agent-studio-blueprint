// Agent discovery and parsing: agents/**/*.md (README.md and MODEL-ROSTER.md excluded).
// Parse failures become unreadable entries. Nothing is dropped silently.

import { readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { codeCompare, type UnreadableEntry, type ValidationIssue } from "../shared/topology";
import { KNOWN_FRONTMATTER_KEYS, parseFrontMatter, tokens, type ParsedFrontMatter } from "./frontmatter";
import { dedupe, errText, issue, statOrNull } from "./issue";

export const ROSTER_FILE_NAMES = new Set(["README.md", "MODEL-ROSTER.md"]);

export interface CustomAgentRaw {
  /** Config-relative path, e.g. `agents/studio/critic.md`. */
  rel: string;
  /** Directory department for roster parity (`engine` at agents/ root). */
  dirDept: string;
  bare: string;
  pkg: string | null;
  model: string;
  /** Raw `thinking:` or `default` when the key is absent (model-sync rule). */
  thinking: string;
  /** Raw `tools:` value, null when the key is absent. */
  toolsRaw: string | null;
  /** Raw `description:` value, null when the key is absent. */
  description: string | null;
  skills: string[];
  fields: Record<string, string>;
}

/** model-sync dept rule: `engine` for files directly under agents/, else the relative directory. */
export function dirDeptOf(rel: string): string {
  const parts = rel.split("/");
  return parts.length <= 2 ? "engine" : parts.slice(1, -1).join("/");
}

/** Recursively collect `.md` files under agents/. Symlinked directories are recorded, not entered. */
function walkMarkdown(absDir: string, relDir: string, files: string[], skippedDirs: string[]): void {
  const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) => codeCompare(a.name, b.name));
  for (const entry of entries) {
    const abs = join(absDir, entry.name);
    const rel = posix.join(relDir, entry.name);
    if (entry.isSymbolicLink()) {
      const st = statOrNull(abs);
      if (st?.isDirectory()) skippedDirs.push(rel);
      else if (st?.isFile() && entry.name.endsWith(".md")) files.push(rel);
    } else if (entry.isDirectory()) {
      walkMarkdown(abs, rel, files, skippedDirs);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      files.push(rel);
    }
  }
}

export interface AgentDiscovery {
  agentsDirPresent: boolean;
  customAgents: CustomAgentRaw[];
  /** One hint per agent file whose front matter parsed: null group = unpackaged. */
  groupHints: { rel: string; group: string | null }[];
  unreadable: UnreadableEntry[];
  issues: ValidationIssue[];
}

export function discoverAgents(home: string): AgentDiscovery {
  const issues: ValidationIssue[] = [];
  const unreadable: UnreadableEntry[] = [];
  const groupHints: { rel: string; group: string | null }[] = [];
  const customAgents: CustomAgentRaw[] = [];

  const agentsAbs = join(home, "agents");
  const agentsDirPresent = statOrNull(agentsAbs)?.isDirectory() === true;
  if (!agentsDirPresent) {
    issues.push(issue("no-agents-dir", "no agents/ directory in config home", { provenance: "agents" }));
    return { agentsDirPresent, customAgents, groupHints, unreadable, issues };
  }

  const files: string[] = [];
  const skippedDirs: string[] = [];
  walkMarkdown(agentsAbs, "agents", files, skippedDirs);
  for (const dir of skippedDirs) {
    issues.push(issue("symlink-dir-skipped", "symlinked directory under agents/ not entered", { provenance: dir }));
  }

  for (const rel of files.sort(codeCompare)) {
    if (ROSTER_FILE_NAMES.has(posix.basename(rel))) continue;
    const fail = (reason: string, packageHint: string | null) => {
      unreadable.push({ provenance: rel, reason, packageHint });
      issues.push(issue("unreadable-file", `${rel}: ${reason}`, { provenance: rel }));
    };

    let text: string;
    try {
      text = readFileSync(join(home, rel), "utf8");
    } catch (err) {
      fail(`read failed (${errText(err)})`, null);
      continue;
    }
    const fm = parseFrontMatter(text);
    if (!fm.present) {
      fail("no front-matter block", null);
      continue;
    }
    const group = packageGroup(fm, rel, issues);
    groupHints.push({ rel, group });

    const missing = !fm.fields.name ? "missing name front matter" : !fm.fields.model ? "missing model front matter" : null;
    if (missing) {
      fail(missing, group);
      continue;
    }
    pushFrontMatterWarnings(fm, rel, issues);
    if (fm.fields.tools === "") {
      issues.push(issue("empty-tools-value", `${rel}: tools: is empty; treated as inherit (no express)`, { provenance: `${rel}:tools` }));
    }
    customAgents.push({
      rel,
      dirDept: dirDeptOf(rel),
      bare: fm.fields.name,
      pkg: group,
      model: fm.fields.model,
      thinking: fm.fields.thinking !== undefined ? fm.fields.thinking : "default",
      toolsRaw: fm.fields.tools !== undefined ? fm.fields.tools : null,
      description: fm.fields.description !== undefined ? fm.fields.description : null,
      skills: dedupe(tokens(fm.fields.skills)),
      fields: fm.fields,
    });
  }
  customAgents.sort((a, b) => codeCompare(a.rel, b.rel));
  groupHints.sort((a, b) => codeCompare(a.rel, b.rel));
  unreadable.sort((a, b) => codeCompare(a.provenance, b.provenance));
  return { agentsDirPresent, customAgents, groupHints, unreadable, issues };
}

function packageGroup(fm: ParsedFrontMatter, rel: string, issues: ValidationIssue[]): string | null {
  if (fm.fields.package === undefined) return null;
  if (fm.fields.package === "") {
    issues.push(issue("empty-package-value", `${rel}: package: is empty; treated as unpackaged`, { provenance: `${rel}:package` }));
    return null;
  }
  return fm.fields.package;
}

function pushFrontMatterWarnings(fm: ParsedFrontMatter, rel: string, issues: ValidationIssue[]): void {
  for (const note of fm.notes) {
    issues.push(issue(note.code, `${rel}: ${note.message}`, { provenance: rel }));
  }
  for (const key of fm.keys) {
    if (!KNOWN_FRONTMATTER_KEYS.has(key)) {
      issues.push(issue("unknown-frontmatter-key", `${rel}: unknown front-matter key '${key}'`, { provenance: `${rel}:${key}` }));
    }
  }
}
