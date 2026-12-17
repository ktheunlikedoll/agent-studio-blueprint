// MCP. Server inventory comes from mcp.json (mcpServers keys). Tool usage is proven only by
// precomputed tool-name evidence (JSON: { "<server>": ["tool", ...] }). Nothing is spawned here.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { codeCompare, type UnreadableEntry, type ValidationIssue } from "../shared/topology";
import { errText, isPlainObject, issue } from "./issue";

export const MCP_FILE = "mcp.json";

export interface McpScan {
  present: boolean;
  ok: boolean;
  servers: string[];
}

export interface EvidenceInput {
  /** Precomputed MCP tool names: `{ "<server>": ["tool", ...] }`. */
  mcpToolEvidence?: Record<string, string[]>;
  /** Path to a JSON file of the same shape. Read once; never spawns servers. */
  mcpToolEvidencePath?: string;
}

export interface EvidenceScan {
  status: "absent" | "supplied" | "unreadable";
  tools: Record<string, string[]>;
}

export function readMcp(home: string, unreadable: UnreadableEntry[], issues: ValidationIssue[]): McpScan {
  const abs = join(home, MCP_FILE);
  const result: McpScan = { present: existsSync(abs), ok: true, servers: [] };
  if (!result.present) return result;
  try {
    const parsed = JSON.parse(readFileSync(abs, "utf8"));
    const table = isPlainObject(parsed) ? parsed.mcpServers : undefined;
    if (table === undefined) {
      result.servers = [];
    } else if (!isPlainObject(table)) {
      throw new Error("mcpServers is not an object");
    } else {
      result.servers = Object.keys(table).sort(codeCompare);
    }
  } catch (err) {
    result.ok = false;
    result.servers = [];
    const reason =
      err instanceof SyntaxError
        ? "invalid JSON"
        : err instanceof Error && err.message === "mcpServers is not an object"
          ? err.message
          : `read failed (${errText(err)})`;
    unreadable.push({ provenance: MCP_FILE, reason, packageHint: null });
    issues.push(issue("unreadable-file", `${MCP_FILE}: ${reason}`, { provenance: MCP_FILE }));
  }
  return result;
}

export function loadEvidence(input: EvidenceInput, issues: ValidationIssue[]): EvidenceScan {
  const normalise = (value: unknown): Record<string, string[]> | null => {
    if (!isPlainObject(value)) return null;
    const out: Record<string, string[]> = {};
    for (const server of Object.keys(value).sort(codeCompare)) {
      const names = value[server];
      out[server] = Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [];
    }
    return out;
  };
  if (input.mcpToolEvidence !== undefined) {
    const table = normalise(input.mcpToolEvidence);
    if (table) return { status: "supplied", tools: table };
    issues.push(issue("mcp-evidence-unreadable", "mcp tool evidence is not an object (ignored)"));
    return { status: "unreadable", tools: {} };
  }
  if (input.mcpToolEvidencePath !== undefined) {
    try {
      const table = normalise(JSON.parse(readFileSync(input.mcpToolEvidencePath, "utf8")));
      if (table) return { status: "supplied", tools: table };
      issues.push(issue("mcp-evidence-unreadable", "mcp tool evidence file is not a JSON object (ignored)"));
    } catch (err) {
      issues.push(issue("mcp-evidence-unreadable", `mcp tool evidence file unreadable (${errText(err)}); MCP usage unproven`));
    }
    return { status: "unreadable", tools: {} };
  }
  return { status: "absent", tools: {} };
}
