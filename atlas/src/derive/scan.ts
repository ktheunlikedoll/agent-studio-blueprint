// Scan orchestration: runs discovery, settings, builtins, skills and mcp in a fixed order and
// returns one ScanResult. Parse failures become unreadable entries; nothing here writes.

import { codeCompare, type UnreadableEntry, type ValidationIssue } from "../shared/topology";
import { discoverAgents, type CustomAgentRaw } from "./discover";
import { readBuiltins, type BuiltinRaw } from "./builtins";
import { readMcp, loadEvidence, type EvidenceInput, type EvidenceScan, type McpScan } from "./mcp";
import { readSettings, type SettingsScan } from "./settings";
import { readSkills, type SkillRaw } from "./skills";

export type { CustomAgentRaw } from "./discover";
export type { BuiltinRaw } from "./builtins";
export type { OverrideRaw, SettingsScan } from "./settings";
export type { SkillRaw } from "./skills";
export type { EvidenceInput, EvidenceScan, McpScan } from "./mcp";
export { dirDeptOf } from "./discover";
export { BUILTIN_DIR } from "./builtins";
export { MCP_FILE as MCP_REL } from "./mcp";
export { SETTINGS_FILE as SETTINGS_REL } from "./settings";
export { issue } from "./issue";

/** agents/MODEL-ROSTER.md: the generated roster table. Parity reads it as data only. */
export const ROSTER_REL = "agents/MODEL-ROSTER.md";

export interface ScanResult {
  agentsDirPresent: boolean;
  customAgents: CustomAgentRaw[];
  groupHints: { rel: string; group: string | null }[];
  unreadable: UnreadableEntry[];
  settings: SettingsScan;
  builtinDirPresent: boolean;
  builtins: BuiltinRaw[];
  skills: SkillRaw[];
  mcp: McpScan;
  evidence: EvidenceScan;
  issues: ValidationIssue[];
}

export function scanConfigHome(home: string, evidence: EvidenceInput = {}): ScanResult {
  const issues: ValidationIssue[] = [];
  const unreadable: UnreadableEntry[] = [];

  const agents = discoverAgents(home);
  issues.push(...agents.issues);
  unreadable.push(...agents.unreadable);

  const settings = readSettings(home, unreadable, issues);
  const builtins = readBuiltins(home, unreadable, issues);
  const skills = readSkills(home, issues);
  const mcp = readMcp(home, unreadable, issues);
  const evidenceScan = loadEvidence(evidence, issues);

  return {
    agentsDirPresent: agents.agentsDirPresent,
    customAgents: agents.customAgents,
    groupHints: agents.groupHints,
    unreadable: unreadable.sort((a, b) => codeCompare(a.provenance, b.provenance)),
    settings,
    builtinDirPresent: builtins.dirPresent,
    builtins: builtins.builtins,
    skills,
    mcp,
    evidence: evidenceScan,
    issues,
  };
}

