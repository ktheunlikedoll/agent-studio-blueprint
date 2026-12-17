// Topology contract shared by derivation, layout, server and export.
// Pure data types plus deterministic canonical serialization and the two hashes.
// Structure is not state: model, thinking and live state never enter H_struct.

import { createHash } from "node:crypto";

export const TOPOLOGY_SCHEMA_VERSION = 1;

export type RouteKind = "package" | "unpackaged" | "builtin";
export type ResourceKind = "skill" | "mcp";
export type AgentKind = "custom" | "builtin";
/** Error = config-broken class. Warning = informational by default. Info = a documented
 * mechanism reported for the record (never blocks a run, never counts as broken). */
export type Severity = "error" | "warning" | "info";

/** Codes that can be config-broken errors. Severity is decided per occurrence: some occurrences
 * of `agent-in-multiple-packages` and `override-targets-custom-agent` are informational (see
 * validate.ts — namespaced dups and disabled-only overrides are documented mechanisms). */
export const CONFIG_BROKEN_CODES = [
  "unreadable-file",
  "duplicate-runtime-name",
  "agent-in-multiple-packages",
  "dangling-skill",
  "override-targets-custom-agent",
] as const;

export const WARNING_CODES = [
  "unknown-frontmatter-key",
  "frontmatter-line-ignored",
  "frontmatter-duplicate-key",
  "empty-tools-value",
  "empty-package-value",
  "empty-package",
  "skill-without-skill-md",
  "broken-symlink",
  "symlink-outside-home",
  "mcp-unprobed",
  "mcp-evidence-unreadable",
  "override-without-builtin-file",
  "override-malformed",
  "builtin-model-unset",
  "no-agents-dir",
  "symlink-dir-skipped",
] as const;

export type ConfigBrokenCode = (typeof CONFIG_BROKEN_CODES)[number];
export type WarningCode = (typeof WARNING_CODES)[number];
export type IssueCode = ConfigBrokenCode | WarningCode;

export interface ValidationIssue {
  severity: Severity;
  code: IssueCode;
  message: string;
  /** Config-relative path plus optional `:key`, e.g. `agents/x/y.md:skills`. */
  provenance?: string;
  /** Agent identity or route name the issue is about. */
  identity?: string;
  /** Referenced resource name for dangling references. */
  reference?: string;
}

export interface ModelMixEntry {
  /** Family label (e.g. `opus`, `haiku`) or the last model path segment. */
  label: string;
  count: number;
  models: string[];
}

export interface RouteDept {
  /** `R1`..`R8`, derived from `order`. */
  id: string;
  order: number;
  kind: RouteKind;
  /** Package name, `unpackaged`, or `builtin`. */
  name: string;
  empty: boolean;
  /** Agent ids, sorted by identity then id (station order). */
  agentIds: string[];
  stationCount: number;
  expressCount: number;
  modelMix: ModelMixEntry[];
  /** e.g. `opus 3 · haiku 4`; `no agents` when empty. */
  modelMixLine: string;
}

export interface Agent {
  /** Runtime name: `package.name` when packaged, else bare name; builtins use their key. */
  id: string;
  /** Bare front-matter name (custom) or override/file key (builtin). */
  identity: string;
  kind: AgentKind;
  routeId: string;
  /** Directory department used only for roster parity (`engine` at agents/ root). */
  dirDept: string;
  model: string | null;
  thinking: string;
  /** Exact `subagent` token present in `tools:`. Spawn capability, not command authority. */
  express: boolean;
  /** Raw `tools:` value; null when the key is absent (inherit). */
  toolsRaw: string | null;
  /** Declared skill names (resolved or dangling). */
  skills: string[];
  /** Raw front-matter `description:` value; null when the key is absent. A present-but-empty
   * `description:` line is "" (mirrors `toolsRaw`). Derive always sets it. */
  description: string | null;
  provenance: string;
  sourceFile: string;
  /** Set when this id collided and was suffixed `#n`; holds the unsuffixed id. */
  duplicateOf: string | null;
}

export interface Resource {
  id: string;
  kind: ResourceKind;
  name: string;
  provenance: string;
  /** Symlink target resolves outside the config home. */
  external: boolean;
  /** Agent ids using this resource, sorted. */
  users: string[];
  /** Route ids using this resource, sorted by route order. */
  routeIds: string[];
}

export interface UsageEdge {
  agentId: string;
  resourceId: string;
  provenance: string;
}

export interface Interchange {
  /** `I1`, `I2`, ... sorted by agent count desc then name asc. */
  id: string;
  number: number;
  resourceId: string;
  kind: ResourceKind;
  name: string;
  agentCount: number;
  routeIds: string[];
}

export interface UnreadableEntry {
  provenance: string;
  reason: string;
  /** Package value parsed before the failure, if any (null = unpackaged or unknown). */
  packageHint: string | null;
}

export interface Topology {
  schemaVersion: number;
  routes: RouteDept[];
  agents: Agent[];
  resources: Resource[];
  usage: UsageEdge[];
  interchanges: Interchange[];
  unreadable: UnreadableEntry[];
  /** Builtin files with no override row at all (not drawn; listed in outline). */
  builtinsWithoutOverride: string[];
  /** MCP server names defined in mcp.json. */
  mcpServers: string[];
}

export interface ParityMismatch {
  key: string;
  kind: "missing-in-roster" | "missing-in-derived" | "field" | "duplicate-key";
  fields?: ("model" | "thinking")[];
  derived?: { model: string | null; thinking: string } | null;
  roster?: { model: string | null; thinking: string } | null;
}

export interface ParityResult {
  status: "matches" | "mismatch" | "not_run";
  matched: number;
  mismatches: ParityMismatch[];
  reason?: string;
  rosterRows: number;
  derivedRows: number;
}

export interface Verification {
  parity: ParityResult;
  mcp: {
    evidence: "supplied" | "absent" | "unreadable";
    probedServers: string[];
    unprobedServers: string[];
  };
  issues: ValidationIssue[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
}

export interface OmissionCounts {
  /** Always true; locked wording (§2.6). */
  whoCommandsWhom: true;
  singleDeptSkills: number;
  singleDeptMcp: number;
  definedUnusedSkills: number;
  definedUnusedMcp: number;
  /** definedUnusedSkills + definedUnusedMcp. */
  definedUnused: number;
  unreadableFiles: number;
}

export interface Hashes {
  /** H_struct: stable-position law. Excludes model, thinking, live state, counts. */
  hStruct: string;
  /** H_full: everything, for ETag. */
  hFull: string;
}

/** Canonical JSON: keys sorted recursively, undefined dropped, arrays keep order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort(codeCompare)) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortKeys(v);
    }
    return out;
  }
  return value;
}

/** Locale-free, code-point ordering. Used everywhere so output is deterministic. */
export function codeCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The structural projection: what H_struct covers. */
export function structuralProjection(topology: Topology) {
  return {
    routes: [...topology.routes]
      .sort((a, b) => a.order - b.order)
      .map((r) => ({ id: r.id, order: r.order, kind: r.kind, name: r.name })),
    agents: [...topology.agents]
      .sort((a, b) => codeCompare(a.id, b.id))
      .map((a) => ({
        id: a.id,
        identity: a.identity,
        kind: a.kind,
        routeId: a.routeId,
        express: a.express,
      })),
    resources: [...topology.resources]
      .sort((a, b) => codeCompare(a.id, b.id))
      .map((r) => ({ id: r.id, kind: r.kind, name: r.name })),
    usage: [...topology.usage]
      .sort((a, b) => codeCompare(`${a.agentId}\u0000${a.resourceId}`, `${b.agentId}\u0000${b.resourceId}`))
      .map((e) => ({ agentId: e.agentId, resourceId: e.resourceId })),
  };
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function hashStruct(topology: Topology): string {
  return sha256(canonicalJson(structuralProjection(topology)));
}

/** H_full covers the topology, verification and omissions. Callers pass the whole result. */
export function hashFull(payload: { topology: Topology; verification: Verification; omissions: OmissionCounts }): string {
  return sha256(canonicalJson(payload));
}
