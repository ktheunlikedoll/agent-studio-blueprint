// Topology -> layout model. Reads STRUCTURE only (ids, order, identities, usage, express flag).
// Never reads model, thinking, modelMixLine, verification or live state (stable-position law, §4.7).

import { codeCompare, type Topology } from "../shared/topology";

export interface ModelStation {
  id: string;
  identity: string;
  express: boolean;
  provenance: string;
  /** Lane index among drawn lanes (0-based, top to bottom). */
  lane: number;
  /** Alphabetical slot on its lane (0-based). */
  slot: number;
}

export interface ModelLane {
  routeId: string;
  order: number;
  kind: "package" | "unpackaged" | "builtin";
  /** Drawn lane index (0-based). Only routes with agents are drawn (§4.6 empty routes are listed, not drawn). */
  index: number;
  stations: ModelStation[];
}

export interface ModelBar {
  /** `I1`, `I2`, ... from derive (agent count desc, name asc). */
  id: string;
  resourceId: string;
  kind: "skill" | "mcp";
  agentCount: number;
  /** Station ids using the bar, sorted. */
  users: string[];
  /** Distinct drawn lane indices of the users, ascending. */
  lanes: number[];
}

export interface LayoutModel {
  lanes: ModelLane[];
  stationsById: Map<string, ModelStation>;
  bars: ModelBar[];
  maxSlots: number;
}

export function buildModel(topology: Topology): LayoutModel {
  const drawnRoutes = [...topology.routes].sort((a, b) => a.order - b.order).filter((r) => r.agentIds.length > 0);
  const laneByRoute = new Map<string, number>();
  const agentById = new Map(topology.agents.map((a) => [a.id, a]));

  const lanes: ModelLane[] = drawnRoutes.map((route, index) => {
    laneByRoute.set(route.id, index);
    const stations: ModelStation[] = route.agentIds.map((id, slot) => {
      const agent = agentById.get(id);
      if (!agent) throw new Error(`internal: route ${route.id} references unknown agent ${id}`);
      return { id: agent.id, identity: agent.identity, express: agent.express, provenance: agent.provenance, lane: index, slot };
    });
    return { routeId: route.id, order: route.order, kind: route.kind, index, stations };
  });

  const stationsById = new Map<string, ModelStation>();
  for (const lane of lanes) for (const s of lane.stations) stationsById.set(s.id, s);

  const usersByResource = new Map<string, string[]>();
  for (const edge of topology.usage) {
    if (!stationsById.has(edge.agentId)) continue; // only drawn stations can be users
    const list = usersByResource.get(edge.resourceId) ?? [];
    list.push(edge.agentId);
    usersByResource.set(edge.resourceId, list);
  }

  const bars: ModelBar[] = [...topology.interchanges]
    .sort((a, b) => a.number - b.number)
    .map((i) => {
      const users = [...new Set(usersByResource.get(i.resourceId) ?? [])].sort(codeCompare);
      const laneSet = new Set(users.map((u) => stationsById.get(u)!.lane));
      return {
        id: i.id,
        resourceId: i.resourceId,
        kind: i.kind,
        agentCount: i.agentCount,
        users,
        lanes: [...laneSet].sort((a, b) => a - b),
      };
    })
    .filter((b) => b.lanes.length >= 2); // derive guarantees >= 2 departments; anything less is not a transfer

  const maxSlots = lanes.reduce((n, l) => Math.max(n, l.stations.length), 0);
  return { lanes, stationsById, bars, maxSlots };
}
