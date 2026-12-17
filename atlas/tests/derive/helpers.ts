// Test helpers. Everything runs on synthetic fixtures or on temp copies of them.
// Nothing here reads the owner's config home.

import { existsSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, lstatSync, symlinkSync, mkdirSync, copyFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FIXTURES = join(REPO, "fixtures");
export const fixture = (name: string) => join(FIXTURES, name);
export const EVIDENCE = {
  full: join(FIXTURES, "evidence", "config-full.mcp-tools.json"),
  dense: join(FIXTURES, "evidence", "config-dense.mcp-tools.json"),
};

/** Recursive copy that keeps symlinks as symlinks (link text unchanged). */
export function copyTree(src: string, dst: string): void {
  mkdirSync(dst, { recursive: true });
  for (const name of readdirSync(src)) {
    const from = join(src, name);
    const to = join(dst, name);
    const st = lstatSync(from);
    if (st.isSymbolicLink()) {
      symlinkSync(readlinkSync(from), to);
    } else if (st.isDirectory()) {
      copyTree(from, to);
    } else {
      copyFileSync(from, to);
    }
  }
}

/**
 * Copy the whole fixtures tree to a temp dir. Relative skill symlinks point at ../../external-skills,
 * so the external targets must travel with the config home. Returns the copied config home path.
 */
export function tmpCopyOf(name: string): { root: string; home: string } {
  const root = mkdtempSync(join(tmpdir(), "pi-atlas-fx-"));
  copyTree(FIXTURES, join(root, "fixtures"));
  return { root, home: join(root, "fixtures", name) };
}

export function readText(path: string): string {
  return readFileSync(path, "utf8");
}

export function exists(path: string): boolean {
  return existsSync(path);
}

/** Build a small config home in a temp dir from `{ relativePath: content }`. */
export function makeHome(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "pi-atlas-home-"));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

export interface AgentSpec {
  name: string;
  pkg?: string;
  model?: string;
  thinking?: string;
  tools?: string;
  skills?: string;
  extra?: string[];
  body?: string;
}

/** Front-matter text for a synthetic agent. Omitted optional fields produce no line. */
export function agentMd(spec: AgentSpec): string {
  const lines = [`name: ${spec.name}`];
  if (spec.pkg !== undefined) lines.push(`package: ${spec.pkg}`);
  lines.push(`description: Synthetic test agent ${spec.name}.`);
  if (spec.model !== undefined) lines.push(`model: ${spec.model}`);
  if (spec.thinking !== undefined) lines.push(`thinking: ${spec.thinking}`);
  if (spec.tools !== undefined) lines.push(`tools: ${spec.tools}`);
  if (spec.skills !== undefined) lines.push(`skills: ${spec.skills}`);
  for (const extra of spec.extra ?? []) lines.push(extra);
  return `---\n${lines.join("\n")}\n---\n\n${spec.body ?? "Synthetic body."}\n`;
}
