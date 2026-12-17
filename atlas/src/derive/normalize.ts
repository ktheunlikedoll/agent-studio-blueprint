// Assemble the Topology from the scan: routes (departments + builtin), agents, resources,
// usage edges, interchanges (resources used by agents in two or more routes).

import {
  codeCompare,
  type Agent,
  type Interchange,
  type ModelMixEntry,
  type Resource,
  type RouteDept,
  type Topology,
  type UsageEdge,
  TOPOLOGY_SCHEMA_VERSION,
} from "../shared/topology";
import { tokens } from "./frontmatter";
import { MCP_FILE as MCP_REL } from "./mcp";
import type { ScanResult } from "./scan";

export interface DanglingRef {
  agentId: string;
  identity: string;
  reference: string;
  provenance: string;
}

export interface Assembled {
  topology: Topology;
  dangling: DanglingRef[];
  /** Servers whose tool names were supplied as evidence (probed). */
  probedServers: string[];
  /** Servers defined in mcp.json with no tool evidence (usage unproven). */
  unprobedServers: string[];
}

interface Declared {
  name: string;
  provenance: string;
}

interface AgentBuild {
  agent: Agent;
  declared: Declared[];
  tools: string[];
  toolsProvenance: string | null;
}

/** Family label for the model-mix line: `opus`, `sonnet`, `haiku`, else the last model segment. */
export function familyLabel(model: string | null): string {
  if (!model) return "unset";
  const last = model.split("/").pop() ?? model;
  const family = /(opus|sonnet|haiku)/i.exec(last);
  return family ? family[1].toLowerCase() : last;
}

export function normalize(scan: ScanResult): Assembled {
  // ---- routes ----
  const packageNames = new Set<string>();
  let hasUnpackaged = false;
  for (const hint of scan.groupHints) {
    if (hint.group === null) hasUnpackaged = true;
    else packageNames.add(hint.group);
  }
  const specs: { kind: RouteDept["kind"]; name: string }[] = [...packageNames]
    .sort(codeCompare)
    .map((name) => ({ kind: "package" as const, name }));
  if (hasUnpackaged) specs.push({ kind: "unpackaged", name: "unpackaged" });
  specs.push({ kind: "builtin", name: "builtin" });

  const routes: RouteDept[] = specs.map((spec, index) => ({
    id: `R${index + 1}`,
    order: index + 1,
    kind: spec.kind,
    name: spec.name,
    empty: true,
    agentIds: [],
    stationCount: 0,
    expressCount: 0,
    modelMix: [],
    modelMixLine: "no agents",
  }));
  const routeForPackage = new Map<string, string>();
  let unpackagedRouteId: string | null = null;
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    if (spec.kind === "package") routeForPackage.set(spec.name, routes[i].id);
    if (spec.kind === "unpackaged") unpackagedRouteId = routes[i].id;
  }
  const builtinRouteId = routes[routes.length - 1].id;

  // ---- agents ----
  const used = new Set<string>();
  const allocateId = (base: string): { id: string; duplicateOf: string | null } => {
    if (!used.has(base)) {
      used.add(base);
      return { id: base, duplicateOf: null };
    }
    let n = 2;
    while (used.has(`${base}#${n}`)) n++;
    const id = `${base}#${n}`;
    used.add(id);
    return { id, duplicateOf: base };
  };

  const builds: AgentBuild[] = [];
  for (const c of scan.customAgents) {
    const routeId = c.pkg !== null ? routeForPackage.get(c.pkg) : unpackagedRouteId;
    if (!routeId) throw new Error(`internal: no route for ${c.rel}`);
    const base = c.pkg !== null ? `${c.pkg}.${c.bare}` : c.bare;
    const { id, duplicateOf } = allocateId(base);
    const toolTokens = tokens(c.toolsRaw);
    builds.push({
      agent: {
        id,
        identity: c.bare,
        kind: "custom",
        routeId,
        dirDept: c.dirDept,
        model: c.model,
        thinking: c.thinking,
        express: toolTokens.includes("subagent"),
        toolsRaw: c.toolsRaw,
        description: c.description,
        skills: c.skills,
        provenance: `${c.rel}:name`,
        sourceFile: c.rel,
        duplicateOf,
      },
      declared: c.skills.map((name) => ({ name, provenance: `${c.rel}:skills` })),
      tools: toolTokens,
      toolsProvenance: c.toolsRaw !== null ? `${c.rel}:tools` : null,
    });
  }

  // Builtins: file ∩ override row, override not disabled. Add-only, never invented.
  const builtinByKey = new Map(scan.builtins.map((b) => [b.key, b]));
  const enabledOverrides = scan.settings.overrides.filter(
    (o) => !o.malformed && !o.disabled && builtinByKey.has(o.key),
  );
  const builtinsWithoutOverride = scan.builtins
    .filter((b) => !scan.settings.overrides.some((o) => o.key === b.key))
    .map((b) => b.key)
    .sort(codeCompare);
  for (const o of enabledOverrides) {
    const b = builtinByKey.get(o.key)!;
    const { id, duplicateOf } = allocateId(o.key);
    const model = o.model ?? (b.fields.model ? b.fields.model : null);
    const thinking = o.thinking ?? (b.fields.thinking !== undefined ? b.fields.thinking : "default");
    const toolTokens = tokens(b.toolsRaw);
    const declared: Declared[] = [
      ...b.skills.map((name) => ({ name, provenance: `${b.rel}:skills` })),
      ...o.skills.map((name) => ({ name, provenance: `${o.provenance}.skills` })),
    ];
    const skillNames = [...new Set(declared.map((d) => d.name))];
    builds.push({
      agent: {
        id,
        identity: o.key,
        kind: "builtin",
        routeId: builtinRouteId,
        dirDept: "builtin",
        model,
        thinking,
        express: toolTokens.includes("subagent"),
        toolsRaw: b.toolsRaw,
        description: b.description,
        skills: skillNames,
        provenance: b.fields.name !== undefined ? `${b.rel}:name` : o.provenance,
        sourceFile: b.rel,
        duplicateOf,
      },
      declared,
      tools: toolTokens,
      toolsProvenance: b.toolsRaw !== null ? `${b.rel}:tools` : null,
    });
  }

  const agents = builds.map((b) => b.agent).sort((a, b) => codeCompare(a.id, b.id));
  const agentRoute = new Map(agents.map((a) => [a.id, a.routeId]));

  // ---- resources ----
  const resources = new Map<string, Resource>();
  for (const s of scan.skills) {
    const id = `skill:${s.name}`;
    resources.set(id, {
      id,
      kind: "skill",
      name: s.name,
      provenance: s.rel,
      external: s.external,
      users: [],
      routeIds: [],
    });
  }
  for (const server of scan.mcp.servers) {
    const id = `mcp:${server}`;
    resources.set(id, {
      id,
      kind: "mcp",
      name: server,
      provenance: `${MCP_REL}:mcpServers.${server}`,
      external: false,
      users: [],
      routeIds: [],
    });
  }

  // ---- usage edges (proven only) ----
  const edges = new Map<string, UsageEdge>();
  const addEdge = (agentId: string, resourceId: string, provenance: string) => {
    const key = `${agentId}\u0000${resourceId}`;
    if (!edges.has(key)) edges.set(key, { agentId, resourceId, provenance });
  };
  const dangling: DanglingRef[] = [];
  const probedServers = scan.mcp.servers.filter((s) => Object.prototype.hasOwnProperty.call(scan.evidence.tools, s));
  const unprobedServers = scan.mcp.servers.filter((s) => !probedServers.includes(s));
  for (const build of builds) {
    for (const d of build.declared) {
      const resource = resources.get(`skill:${d.name}`);
      if (!resource) {
        dangling.push({ agentId: build.agent.id, identity: build.agent.identity, reference: d.name, provenance: d.provenance });
        continue;
      }
      addEdge(build.agent.id, resource.id, d.provenance);
    }
    if (build.toolsProvenance !== null && build.tools.length > 0) {
      for (const server of probedServers) {
        const names = scan.evidence.tools[server] ?? [];
        if (build.tools.some((t) => names.includes(t))) {
          addEdge(build.agent.id, `mcp:${server}`, build.toolsProvenance);
        }
      }
    }
  }
  const usage = [...edges.values()].sort((a, b) =>
    codeCompare(`${a.agentId}\u0000${a.resourceId}`, `${b.agentId}\u0000${b.resourceId}`),
  );

  const routeOrder = new Map(routes.map((r) => [r.id, r.order]));
  for (const edge of usage) {
    const resource = resources.get(edge.resourceId)!;
    resource.users.push(edge.agentId);
    resource.routeIds.push(agentRoute.get(edge.agentId)!);
  }
  for (const resource of resources.values()) {
    resource.users = [...new Set(resource.users)].sort(codeCompare);
    resource.routeIds = [...new Set(resource.routeIds)].sort((a, b) => routeOrder.get(a)! - routeOrder.get(b)!);
  }
  const resourceList = [...resources.values()].sort((a, b) => codeCompare(a.id, b.id));

  // ---- interchanges: resources used by two or more routes ----
  const shared = resourceList
    .filter((r) => r.routeIds.length >= 2)
    .sort((a, b) => b.users.length - a.users.length || codeCompare(a.name, b.name) || codeCompare(a.kind, b.kind));
  const interchanges: Interchange[] = shared.map((r, index) => ({
    id: `I${index + 1}`,
    number: index + 1,
    resourceId: r.id,
    kind: r.kind,
    name: r.name,
    agentCount: r.users.length,
    routeIds: r.routeIds,
  }));

  // ---- route aggregates (station order: identity, then id) ----
  for (const route of routes) {
    const members = agents
      .filter((a) => a.routeId === route.id)
      .sort((a, b) => codeCompare(a.identity, b.identity) || codeCompare(a.id, b.id));
    route.agentIds = members.map((a) => a.id);
    route.stationCount = members.length;
    route.expressCount = members.filter((a) => a.express).length;
    route.empty = members.length === 0;
    route.modelMix = modelMixOf(members.map((a) => a.model));
    route.modelMixLine = route.empty
      ? "no agents"
      : route.modelMix.map((e) => `${e.label} ${e.count}`).join(" · ");
  }

  const topology: Topology = {
    schemaVersion: TOPOLOGY_SCHEMA_VERSION,
    routes,
    agents,
    resources: resourceList,
    usage,
    interchanges,
    unreadable: scan.unreadable,
    builtinsWithoutOverride,
    mcpServers: scan.mcp.servers,
  };
  return { topology, dangling, probedServers, unprobedServers };
}

function modelMixOf(models: (string | null)[]): ModelMixEntry[] {
  const byLabel = new Map<string, { count: number; models: Set<string> }>();
  for (const model of models) {
    const label = familyLabel(model);
    const entry = byLabel.get(label) ?? { count: 0, models: new Set<string>() };
    entry.count++;
    if (model) entry.models.add(model);
    byLabel.set(label, entry);
  }
  return [...byLabel.entries()]
    .map(([label, e]) => ({ label, count: e.count, models: [...e.models].sort(codeCompare) }))
    .sort((a, b) => b.count - a.count || codeCompare(a.label, b.label));
}
