// skills/<name>/SKILL.md. Symlinks are followed. A target that resolves outside the config home
// is a warning and is marked external. Non-directory entries are not skills and are ignored.

import { existsSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import { codeCompare, type ValidationIssue } from "../shared/topology";
import { issue, statOrNull } from "./issue";

export interface SkillRaw {
  name: string;
  /** `skills/<name>/SKILL.md`. */
  rel: string;
  external: boolean;
}

export function readSkills(home: string, issues: ValidationIssue[]): SkillRaw[] {
  const dir = join(home, "skills");
  if (!existsSync(dir) || statOrNull(dir)?.isDirectory() !== true) return [];
  const realHome = realpathSync(home);
  const out: SkillRaw[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => codeCompare(a.name, b.name))) {
    const abs = join(dir, entry.name);
    const isLink = entry.isSymbolicLink();
    const st = statOrNull(abs);
    if (!st) {
      if (isLink) {
        issues.push(issue("broken-symlink", `skills/${entry.name}: symlink target does not exist`, { provenance: `skills/${entry.name}` }));
      }
      continue;
    }
    if (!st.isDirectory()) continue;
    if (!existsSync(join(abs, "SKILL.md"))) {
      issues.push(issue("skill-without-skill-md", `skills/${entry.name}: directory has no SKILL.md`, { provenance: `skills/${entry.name}` }));
      continue;
    }
    let external = false;
    if (isLink) {
      try {
        const real = realpathSync(abs);
        external = !(real === realHome || real.startsWith(realHome + sep));
      } catch {
        external = false;
      }
    }
    if (external) {
      let linkText = "";
      try {
        linkText = readlinkSync(abs);
      } catch {
        linkText = "";
      }
      const shown = linkText && !isAbsolute(linkText) ? linkText : "<absolute target not shown>";
      issues.push(
        issue("symlink-outside-home", `skills/${entry.name}: symlink resolves outside the config home (target: ${shown})`, {
          provenance: `skills/${entry.name}`,
        }),
      );
    }
    out.push({ name: entry.name, rel: `skills/${entry.name}/SKILL.md`, external });
  }
  return out;
}
