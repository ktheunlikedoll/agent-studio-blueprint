// ELK in-column ordering candidate (STRATEGY §4.5, S0 §3). elkjs runs ONLY here, server-side, and only as a
// candidate for bar columns. The candidate is accepted only if it has zero same-column lane-span conflicts AND
// holds lane order (lanes in numbering order top to bottom). S0 measured both: default ELK does not hold lane
// order; the station graph with forced model order does; ELK gives one column with 188 conflicts on the dense
// fixture, so the deterministic baseline holds in practice. Async because elkjs is promise-based.

import ELK from "elkjs/lib/elk.bundled.js";
import type { Topology } from "../shared/topology";
import { buildModel, type LayoutModel } from "./model";
import { columnConflicts, fromAssignment, type ColumnPlan } from "./columns";

export interface ElkCandidate {
  attempted: boolean;
  accepted: boolean;
  /** Deterministic reason: accepted | elk-conflicts | elk-lane-order | elk-error | no-bars. */
  reason: string;
  columnOf: Map<string, number>;
  columns: number;
  conflicts: number;
  laneOrderHeld: boolean;
  ms: number;
}

const ELK_OPTIONS: Record<string, string> = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.layered.crossingMinimization.forceNodeModelOrder": "true",
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "elk.separateConnectedComponents": "false",
};

export async function elkColumnCandidate(topology: Topology): Promise<ElkCandidate> {
  return elkCandidateFromModel(buildModel(topology));
}

export async function elkCandidateFromModel(model: LayoutModel): Promise<ElkCandidate> {
  const t0 = Date.now();
  const empty = (reason: string, attempted = false): ElkCandidate => ({
    attempted,
    accepted: false,
    reason,
    columnOf: new Map(),
    columns: 0,
    conflicts: 0,
    laneOrderHeld: false,
    ms: Date.now() - t0,
  });
  if (model.bars.length === 0) return empty("no-bars");

  const children: unknown[] = [];
  for (const lane of model.lanes) children.push({ id: `lane:${lane.routeId}`, width: 60, height: 24 });
  for (const lane of model.lanes) for (const s of lane.stations) children.push({ id: `st:${s.id}`, width: 12, height: 8 });
  for (const bar of model.bars) children.push({ id: `bar:${bar.id}`, width: 24, height: 12 });
  const edges: unknown[] = [];
  let e = 0;
  for (const lane of model.lanes) {
    for (const s of lane.stations) edges.push({ id: `e${e++}`, sources: [`lane:${lane.routeId}`], targets: [`st:${s.id}`] });
  }
  for (const bar of model.bars) {
    for (const u of bar.users) edges.push({ id: `e${e++}`, sources: [`st:${u}`], targets: [`bar:${bar.id}`] });
  }

  let res: { children?: { id: string; x?: number; y?: number }[] };
  try {
    const elk = new ELK();
    res = (await elk.layout({ id: "root", layoutOptions: ELK_OPTIONS, children, edges } as never)) as typeof res;
  } catch {
    return empty("elk-error", true);
  }
  const byId = new Map((res.children ?? []).map((c) => [c.id, c]));

  // Lane order: y must increase in numbering order.
  const ys = model.lanes.map((l) => byId.get(`lane:${l.routeId}`)?.y ?? NaN);
  let laneOrderHeld = ys.every((y) => Number.isFinite(y));
  for (let i = 1; i < ys.length && laneOrderHeld; i++) if (!(ys[i] > ys[i - 1])) laneOrderHeld = false;

  // Candidate columns: distinct bar x values, ranked left to right.
  const xs = model.bars.map((b) => byId.get(`bar:${b.id}`)?.x ?? NaN);
  const distinct = [...new Set(xs)].sort((a, b) => a - b);
  const assigned = new Map<string, number>();
  model.bars.forEach((b, i) => assigned.set(b.id, distinct.indexOf(xs[i])));
  const plan: ColumnPlan = fromAssignment(model, assigned, "elk");
  const conflicts = columnConflicts(model, plan);

  let reason = "accepted";
  if (!laneOrderHeld) reason = "elk-lane-order";
  else if (conflicts > 0) reason = "elk-conflicts";
  return {
    attempted: true,
    accepted: reason === "accepted",
    reason,
    columnOf: plan.columnOf,
    columns: plan.columns.length,
    conflicts,
    laneOrderHeld,
    ms: Date.now() - t0,
  };
}
