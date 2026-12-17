// Layout test helpers. Fixtures and temp copies only; never reads an owner config home.

import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deriveTopology, type DeriveResult } from "../../src/derive/index";
import type { Agent, Interchange, Resource, RouteDept, Topology, UsageEdge } from "../../src/shared/topology";
import { EVIDENCE, fixture, tmpCopyOf } from "../derive/helpers";

export const FIXTURE_CASES = [
  { name: "config-min", evidence: undefined },
  { name: "config-full", evidence: EVIDENCE.full },
  { name: "config-dense", evidence: EVIDENCE.dense },
] as const;

export function deriveFixture(name: string, evidence?: string): DeriveResult {
  return deriveTopology(fixture(name), evidence ? { mcpToolEvidencePath: evidence } : {});
}

export function deriveCopy(name: string, evidence?: string): { result: DeriveResult; home: string; root: string } {
  const { root, home } = tmpCopyOf(name);
  const ev = evidence ? join(root, "fixtures", "evidence", evidence.split("/").pop()!) : undefined;
  return { result: deriveTopology(home, ev ? { mcpToolEvidencePath: ev } : {}), home, root };
}

/** Replace the first matching line in a file of a temp copy. Returns the path. */
export function editAgentFile(home: string, rel: string, from: RegExp, to: string): void {
  const path = join(home, rel);
  writeFileSync(path, readFileSync(path, "utf8").replace(from, to));
}

export function copyFileTo(src: string, dst: string): void {
  copyFileSync(src, dst);
}

// ── Synthetic topologies (unit tests of the label solver and geometry) ──────────

export interface SynthDept {
  name: string;
  agents: { identity: string; express?: boolean; model?: string | null }[];
}

export interface SynthSpec {
  depts: SynthDept[];
  /** Each bar is a resource used by the listed `dept/identity` agents. */
  bars?: { name: string; users: string[] }[];
  /** Include a builtin route with no agents (not drawn). */
  emptyBuiltin?: boolean;
}

/**
 * A minimal Topology from a spec. Routes are R1..Rn by name order (as derive does); builtin route last.
 * Agents are sorted by identity inside a route, interchanges numbered by agent count desc, name asc.
 */
export function synthTopology(spec: SynthSpec): Topology {
  const sortedDepts = [...spec.depts].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const routes: RouteDept[] = [];
  const agents: Agent[] = [];
  sortedDepts.forEach((d, i) => {
    const routeId = `R${i + 1}`;
    const members = d.agents
      .map((a) => ({ ...a, id: `${d.name}.${a.identity}` }))
      .sort((a, b) => (a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0));
    for (const m of members) {
      agents.push({
        id: m.id,
        identity: m.identity,
        kind: "custom",
        routeId,
        dirDept: d.name,
        model: m.model === undefined ? "m-a" : m.model,
        thinking: "off",
        express: m.express ?? false,
        toolsRaw: null,
        skills: [],
        description: null,
        provenance: `agents/${d.name}/${m.identity}.md`,
        sourceFile: `agents/${d.name}/${m.identity}.md`,
        duplicateOf: null,
      });
    }
    routes.push({
      id: routeId,
      order: i + 1,
      kind: "package",
      name: d.name,
      empty: members.length === 0,
      agentIds: members.map((m) => m.id),
      stationCount: members.length,
      expressCount: members.filter((m) => m.express).length,
      modelMix: [],
      modelMixLine: "x",
    });
  });
  const builtinId = `R${sortedDepts.length + 1}`;
  routes.push({
    id: builtinId,
    order: sortedDepts.length + 1,
    kind: "builtin",
    name: "builtin",
    empty: spec.emptyBuiltin !== false,
    agentIds: [],
    stationCount: 0,
    expressCount: 0,
    modelMix: [],
    modelMixLine: "no agents",
  });

  const resources: Resource[] = [];
  const usage: UsageEdge[] = [];
  const interchangesRaw: { name: string; users: string[]; routeIds: string[] }[] = [];
  for (const bar of spec.bars ?? []) {
    const users = bar.users.map((u) => u);
    const routeIds = [...new Set(users.map((u) => routes.find((r) => r.agentIds.includes(u))!.id))].sort();
    const resourceId = `skill:${bar.name}`;
    resources.push({ id: resourceId, kind: "skill", name: bar.name, provenance: `skills/${bar.name}/SKILL.md`, external: false, users: [...users].sort(), routeIds });
    for (const u of users) usage.push({ agentId: u, resourceId, provenance: `agents/${u}.md:skills` });
    interchangesRaw.push({ name: bar.name, users, routeIds });
  }
  const sorted = interchangesRaw
    .filter((b) => b.routeIds.length >= 2)
    .sort((a, b) => b.users.length - a.users.length || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const interchanges: Interchange[] = sorted.map((b, i) => ({
    id: `I${i + 1}`,
    number: i + 1,
    resourceId: `skill:${b.name}`,
    kind: "skill",
    name: b.name,
    agentCount: b.users.length,
    routeIds: b.routeIds,
  }));

  return {
    schemaVersion: 1,
    routes,
    agents,
    resources,
    usage,
    interchanges,
    unreadable: [],
    builtinsWithoutOverride: [],
    mcpServers: [],
  };
}
