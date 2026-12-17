// Deterministic bar-column baseline (STRATEGY §4.5). Interval partitioning of bar lane-spans:
// overlapping spans never share a column. Within a column, bars are ordered by mean lane index.
// Port of spike/baseline-columns.ts, hardened: ties broken by bar id, no Map-order dependence.

import type { LayoutModel, ModelBar } from "./model";

export interface ColumnPlan {
  /** Column index per bar id (0-based). */
  columnOf: Map<string, number>;
  /** Bar ids per column, in-column order (mean lane, then id). */
  columns: string[][];
  source: "baseline" | "elk";
}

export function baselineColumns(model: LayoutModel): ColumnPlan {
  const order = [...model.bars].sort(
    (a, b) => a.lanes[0] - b.lanes[0] || a.lanes[a.lanes.length - 1] - b.lanes[b.lanes.length - 1] || cmpId(a.id, b.id),
  );
  const occupied: Set<number>[] = [];
  const assigned = new Map<string, number>();
  for (const bar of order) {
    const span = spanOf(bar);
    let c = occupied.findIndex((lanes) => span.every((x) => !lanes.has(x)));
    if (c < 0) {
      occupied.push(new Set());
      c = occupied.length - 1;
    }
    span.forEach((x) => occupied[c].add(x));
    assigned.set(bar.id, c);
  }
  return fromAssignment(model, assigned, "baseline");
}

/** Build the column plan from any bar -> column assignment, ordering each column by mean lane then id. */
export function fromAssignment(model: LayoutModel, assigned: Map<string, number>, source: "baseline" | "elk"): ColumnPlan {
  const count = Math.max(-1, ...assigned.values()) + 1;
  const buckets: ModelBar[][] = Array.from({ length: count }, () => []);
  for (const bar of model.bars) buckets[assigned.get(bar.id)!].push(bar);
  const columns = buckets.map((bars) =>
    [...bars].sort((a, b) => meanLane(a) - meanLane(b) || cmpId(a.id, b.id)).map((b) => b.id),
  );
  // Renumber so that empty buckets (possible only with ELK ranks) do not leave gaps.
  const columnOf = new Map<string, number>();
  let next = 0;
  const compact: string[][] = [];
  columns.forEach((ids) => {
    if (ids.length === 0) return;
    compact.push(ids);
    ids.forEach((id) => columnOf.set(id, next));
    next += 1;
  });
  return { columnOf, columns: compact, source };
}

/** True when no two bars in the same column have overlapping lane spans. */
export function columnConflicts(model: LayoutModel, plan: ColumnPlan): number {
  const byId = new Map(model.bars.map((b) => [b.id, b]));
  let conflicts = 0;
  for (const ids of plan.columns) {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = byId.get(ids[i])!, b = byId.get(ids[j])!;
        if (spanOf(a).some((x) => spanOf(b).includes(x))) conflicts++;
      }
    }
  }
  return conflicts;
}

function spanOf(bar: ModelBar): number[] {
  const out: number[] = [];
  for (let x = bar.lanes[0]; x <= bar.lanes[bar.lanes.length - 1]; x++) out.push(x);
  return out;
}

function meanLane(bar: ModelBar): number {
  return bar.lanes.reduce((a, b) => a + b, 0) / bar.lanes.length;
}

function cmpId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
