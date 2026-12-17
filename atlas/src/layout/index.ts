// Layout entry point. Pure over topology: no live input, no model/thinking input, no I/O.
// Tier ladder (V2): T0 (octilinear) if its checks pass; else T1 (orthogonal) if its checks pass; else T2 (list),
// with a deterministic reason code. Wall-clock is a safety net only (reason `watchdog`).
// `layoutTopology` is synchronous. `layoutTopologyAsync` adds the ELK column candidate (elkjs is promise-based).

import { hashStruct, type Topology } from "../shared/topology";
import type {
  PayloadArmSetSummary,
  PayloadArmHop,
  PayloadBarLabel,
  PayloadGeometry,
  PayloadHop,
  PayloadLayout,
  PayloadStationLabel,
} from "../shared/payload";
import { BEND_CAP, GRID, HEADER_H, HEADER_W, HUB_CAP, LINE2_RESERVE_W, PAGE_MARGIN, STATION_PITCH, TICK_HALF, WATCHDOG_MS } from "./constants";
import { baselineColumns, columnConflicts, fromAssignment, type ColumnPlan } from "./columns";
import { buildGeometry, type Geometry } from "./geometry";
import { boxesOverlap, segHitsBox, vSegHitsBox, type Box, type Seg } from "./shapes";
import { buildModel } from "./model";
import { TABLE_METRICS, type LabelMetrics } from "./metrics";
import { labelBox, LABEL_FAR_OFFSET, planBarLabels, planStationLabels, stationArmSides, type BarLabelPlan, type LabelPlan, type StationLabel } from "./labels";
import { routeView, type ViewInput, type ViewResult } from "./t1";
import { buildT0Context, routeViewT0, type T0Context } from "./t0";
import { elkCandidateFromModel, type ElkCandidate } from "./elk-order";

export { elkColumnCandidate, type ElkCandidate } from "./elk-order";
export { TABLE_METRICS, type LabelMetrics } from "./metrics";
export { baselineColumns } from "./columns";
export { buildModel } from "./model";
export { buildGeometry } from "./geometry";
export { postCheck } from "./postcheck";

export type LayoutTier = "T0" | "T1" | "T2";

/** Only these options exist. There is no live, model or thinking input by construction (stable-position law). */
export interface LayoutOptions {
  /** Test and diagnostic override. `T2` yields the list; `T0`/`T1` attempt that tier only and fall back to T2 if it fails. */
  forceTier?: LayoutTier;
  /** Wall-clock safety net only. Recorded as reason `watchdog`. Never a normal trigger. */
  watchdogMs?: number;
  metrics?: LabelMetrics;
  /** Pre-computed ELK candidate (from elkColumnCandidate). Absent means baseline only. */
  elk?: ElkCandidate | null;
  /** Diagnostics only (S0 sensitivity). The tier uses the locked BEND_CAP unless a test passes this. */
  bendCap?: number;
  /** Diagnostics only. The tier uses the locked EXPANSION_CAP unless a test passes this. */
  expansionCap?: number;
  /** E-1 measurement variant (a): reserve this fixed width for label line 2 in every placed station label box.
   *  Model-independent (§4.7). Undefined = variant (b): line 2 truncates first (shipped default). */
  line2ReserveW?: number;
  /**
   * Trunk sharing (V2, E1 approved 2026-12-01: DEFAULT ON). Arms bound for the same bar may share trunk segments
   * (identical line, same bar); separation is enforced on every other pair and on every final approach. Set false
   * for the plan-as-written separation rule (measurement mode). Applies to both T0 and T1 searches.
   */
  trunkSharing?: boolean;
}

export interface ArmSetStats {
  requested: number;
  routed: number;
  failed: { id: string; reason: string }[];
  crossingsAvg: number;
  crossingsMax: number;
  bendsMax: number;
  expansionsMax: number;
  /** Largest expansion count over every attempt, routed or failed (diagnostics). */
  expansionsAttemptMax: number;
  hops: number;
  passes: number;
  violations: string[];
  /** Per-arm routeArm wall time over the returned pass (diagnostics only; never in the payload). */
  armMsAvg: number;
  armMsMax: number;
  /** Trunk mode: identical-line overlaps and corner junctions accepted by the exemption. */
  trunkOverlaps: number;
  junctions: number;
}

/** One rung of the ladder: what was tried and what it produced. */
export interface TierAttempt {
  tier: "T0" | "T1";
  /** Null when the tier passed. Otherwise the first failing check in precedence order. */
  reason: string | null;
  station: ArmSetStats;
  lane: ArmSetStats;
  routeMs: number;
}

export interface LayoutStats {
  columnOrder: "baseline" | "elk";
  elk: string;
  /** Bars drawn (after the HUB_CAP). */
  bars: number;
  /** Bars beyond HUB_CAP: not drawn, counted in the omission line (§2.6). */
  barsCapped: number;
  barColumns: number;
  stationLabelsListed: number;
  barLabelsUnplaced: number;
  labelMetrics: string;
  /** Station and lane arm-set stats of the tier that decided the layout (or of the last tier attempted). */
  station: ArmSetStats | null;
  lane: ArmSetStats | null;
  /** Every attempted rung, in ladder order. `null` = not attempted (forced away, or an earlier tier passed). */
  ladder: { t0: TierAttempt | null; t1: TierAttempt | null };
  trunkSharing: boolean;
  totalMs: number;
  routeMs: number;
}

export interface LayoutResult {
  tier: LayoutTier;
  reason: string | null;
  forced: LayoutTier | null;
  /** When forced: whether the forced tier was the tier produced. */
  forcedHonoured: boolean | null;
  payload: PayloadLayout;
  stats: LayoutStats;
}

const memo = new Map<string, LayoutResult>();

/** Everything shared by the tiers: columns, the drawn geometry and the T1 label plans. */
interface Prepared {
  model: ReturnType<typeof buildModel>;
  columns: ColumnPlan;
  columnOrder: "baseline" | "elk";
  geo: Geometry;
  metrics: LabelMetrics;
  stationLabels: LabelPlan;
  barLabels: BarLabelPlan;
  bars: number;
  elkNote: string;
  deadline: number;
  bendCap: number | undefined;
  expansionCap: number | undefined;
  line2ReserveW: number | undefined;
  trunkSharing: boolean;
}

interface Attempt {
  tier: "T0" | "T1";
  reason: string | null;
  geo: Geometry;
  stationLabels: LabelPlan;
  barLabels: BarLabelPlan;
  station: ViewResult;
  lane: ViewResult;
  routeMs: number;
  /** Set when the tier passed. */
  finalLabels: LabelPlan | null;
}

/** Geometry and T1 label plans for a model and column plan. Shared by the ladder and the diagnostic view. */
function prepare(
  model: ReturnType<typeof buildModel>,
  columns: ColumnPlan,
  columnOrder: "baseline" | "elk",
  opts: LayoutOptions,
  elkNote: string,
  bars: number,
  deadline: number,
  trunkSharing: boolean,
): Prepared {
  const geo = buildGeometry(model, columns);
  const metrics = opts.metrics ?? TABLE_METRICS;
  const sides = stationArmSides(geo, geo.bars);
  const stationLabels = planStationLabels(geo, metrics, sides, undefined, opts.line2ReserveW ?? LINE2_RESERVE_W);
  const stationBoxes: Box[] = [...stationLabels.labels.values()].flatMap((l) => (l.box ? [l.box] : []));
  const barLabels = planBarLabels(geo, metrics, stationBoxes);
  return { model, columns, columnOrder, geo, metrics, stationLabels, barLabels, bars, elkNote, deadline, bendCap: opts.bendCap, expansionCap: opts.expansionCap, line2ReserveW: opts.line2ReserveW ?? LINE2_RESERVE_W, trunkSharing };
}

/**
 * Diagnostic: one tier's routed views and geometry, whether or not the tier passes. Tests and the E1 measurement use
 * it. Never used by the payload path. Pure function of topology and options (no live input).
 */
export interface TierViews {
  tier: "T0" | "T1";
  reason: string | null;
  geo: Geometry;
  station: ViewResult;
  lane: ViewResult;
  /** Station label boxes (obstacles in the station view only) and bar label boxes (both views). */
  stationLabelBoxes: Box[];
  barLabelBoxes: Box[];
  /** Station ticks (station view). */
  ticks: { station: string; x: number; y: number }[];
  /** Drawn bars: T0 bars carry their 45° segment; T1 bars their vertical line. */
  bars: { id: string; a: number; z: number; x: number; seg: { x1: number; y1: number; x2: number; y2: number } | null; yTop: number; yBot: number }[];
}

export function tierViews(topology: Topology, tier: "T0" | "T1", opts: LayoutOptions = {}): TierViews {
  const model = buildModel(topology);
  model.bars = model.bars.slice(0, HUB_CAP);
  const columns = baselineColumns(model);
  const trunkSharing = opts.trunkSharing !== false;
  const prep = prepare(model, columns, "baseline", opts, "not-run", model.bars.length, Date.now() + (opts.watchdogMs ?? 600_000), trunkSharing);
  const ctx = tier === "T0" ? buildT0Context(prep.geo, prep.metrics, prep.line2ReserveW) : null;
  const attempt = ctx ? attemptT0(prep, ctx) : attemptT1(prep);
  const geo = ctx ? ctx.geo : prep.geo;
  const labels = ctx ? ctx.stationLabels : prep.stationLabels;
  const barLabels = ctx ? ctx.barLabels : prep.barLabels;
  const stationLabelBoxes: Box[] = [];
  const barLabelBoxes: Box[] = [];
  for (const l of labels.labels.values()) if (l.box) stationLabelBoxes.push(l.box);
  for (const b of barLabels.labels.values()) if (b) barLabelBoxes.push(b.box);
  return {
    tier,
    reason: attempt.reason,
    geo,
    station: attempt.station,
    lane: attempt.lane,
    stationLabelBoxes,
    barLabelBoxes,
    ticks: geo.lanes.flatMap((l) => l.stations.map((st) => ({ station: st.id, x: st.x, y: l.y }))),
    bars: geo.bars.map((b) => ({ id: b.id, a: b.a, z: b.z, x: b.x, seg: b.seg ?? null, yTop: b.yTop, yBot: b.yBot })),
  };
}

/** Synchronous layout (no ELK candidate unless supplied). */
export function layoutTopology(topology: Topology, opts: LayoutOptions = {}): LayoutResult {
  const started = Date.now();
  const deadline = started + (opts.watchdogMs ?? WATCHDOG_MS);
  const model = buildModel(topology);
  // HUB_CAP: the drawn set is the first HUB_CAP bars in interchange order (agent count desc, name asc).
  const barsCapped = Math.max(0, model.bars.length - HUB_CAP);
  model.bars = model.bars.slice(0, HUB_CAP);
  const forced = opts.forceTier ?? null;
  const elkNote = opts.elk ? opts.elk.reason : "not-run";
  const bars = model.bars.length;
  const trunkSharing = opts.trunkSharing !== false;
  const metricsOf = (): LabelMetrics => opts.metrics ?? TABLE_METRICS;

  const emptyStats = (columnOrder: "baseline" | "elk", extra: Partial<LayoutStats> = {}): LayoutStats => ({
    columnOrder,
    elk: elkNote,
    bars,
    barsCapped,
    barColumns: 0,
    stationLabelsListed: 0,
    barLabelsUnplaced: 0,
    labelMetrics: metricsOf().name,
    station: null,
    lane: null,
    ladder: { t0: null, t1: null },
    trunkSharing,
    totalMs: Date.now() - started,
    routeMs: 0,
    ...extra,
  });

  const toT2 = (reason: string, columnOrder: "baseline" | "elk", forcedHonoured: boolean | null, extra: Partial<LayoutStats> = {}): LayoutResult => ({
    tier: "T2",
    reason,
    forced,
    forcedHonoured,
    payload: { tier: "T2", tier_reason: reason, geometry: null, labels_in_list: 0, routes: {}, stations: {}, bars: {}, arms: [] },
    stats: { ...emptyStats(columnOrder, extra), totalMs: Date.now() - started },
  });

  if (forced === "T2") return toT2("forced-t2", "baseline", true);
  if (Date.now() > deadline) return toT2("watchdog", "baseline", forced ? false : null);

  let columns: ColumnPlan = baselineColumns(model);
  let columnOrder: "baseline" | "elk" = "baseline";
  if (opts.elk && opts.elk.accepted) {
    const candidate = fromAssignment(model, opts.elk.columnOf, "elk");
    if (columnConflicts(model, candidate) === 0) {
      columns = candidate;
      columnOrder = "elk";
    }
  }

  const prep = prepare(model, columns, columnOrder, opts, elkNote, bars, deadline, trunkSharing);
  const { geo, metrics } = prep;

  // The ladder: T0, then T1 (default). A forced tier attempts that tier alone.
  const tiers: ("T0" | "T1")[] = forced === null ? ["T0", "T1"] : forced === "T0" ? ["T0"] : forced === "T1" ? ["T1"] : [];
  const ladder: LayoutStats["ladder"] = { t0: null, t1: null };
  let last: Attempt | null = null;
  for (const tier of tiers) {
    let attempt: Attempt;
    if (tier === "T0") {
      attempt = attemptT0(prep, buildT0Context(geo, metrics, prep.line2ReserveW));
    } else {
      attempt = attemptT1(prep);
    }
    const record: TierAttempt = {
      tier,
      reason: attempt.reason,
      station: summarise(attempt.station),
      lane: summarise(attempt.lane),
      routeMs: attempt.routeMs,
    };
    if (tier === "T0") ladder.t0 = record;
    else ladder.t1 = record;
    last = attempt;
    if (attempt.reason === null) {
      const payload = toPayload(attempt.geo, columns, columnOrder, attempt.station, attempt.lane, attempt.finalLabels!, attempt.barLabels, tier);
      const stats: LayoutStats = {
        columnOrder,
        elk: elkNote,
        bars,
        barsCapped,
        barColumns: columns.columns.length,
        stationLabelsListed: attempt.finalLabels!.listCount,
        barLabelsUnplaced: attempt.barLabels.unplaced,
        labelMetrics: metrics.name,
        station: summarise(attempt.station),
        lane: summarise(attempt.lane),
        ladder,
        trunkSharing,
        totalMs: Date.now() - started,
        routeMs: attempt.routeMs,
      };
      return { tier, reason: null, forced, forcedHonoured: forced ? forced === tier : null, payload, stats };
    }
    if (attempt.reason === "watchdog") break; // the safety net ends the ladder; never silent
  }

  if (last === null) return toT2("forced-t2", columnOrder, true, { ladder });
  return toT2(last.reason!, columnOrder, forced ? false : null, {
    station: summarise(last.station),
    lane: summarise(last.lane),
    barColumns: columns.columns.length,
    routeMs: last.routeMs,
    labelMetrics: metrics.name,
    ladder,
    trunkSharing,
  });
}

/** Async entry point: runs the ELK candidate, then the synchronous layout. Memoised by H_struct (default options only). */
export async function layoutTopologyAsync(topology: Topology, opts: LayoutOptions = {}): Promise<LayoutResult> {
  const cacheable =
    opts.forceTier === undefined && opts.watchdogMs === undefined && opts.metrics === undefined && opts.elk === undefined && opts.bendCap === undefined && opts.expansionCap === undefined && opts.line2ReserveW === undefined && opts.trunkSharing === undefined;
  const key = cacheable ? hashStruct(topology) : null;
  if (key && memo.has(key)) return memo.get(key)!;
  const elk = opts.elk !== undefined ? opts.elk : await elkCandidateFromModel(buildModel(topology));
  const result = layoutTopology(topology, { ...opts, elk });
  if (key) {
    if (memo.size >= 8) memo.delete(memo.keys().next().value as string);
    memo.set(key, result);
  }
  return result;
}

/** Test-only: clear the H_struct memo. */
export function clearLayoutMemo(): void {
  memo.clear();
}

/** T1 attempt: the V1 orthogonal tier, unchanged in behaviour. */
function attemptT1(prep: Prepared): Attempt {
  const viewBase = { geo: prep.geo, model: prep.model, stationLabels: prep.stationLabels, barLabels: prep.barLabels, deadline: prep.deadline, bendCap: prep.bendCap, expansionCap: prep.expansionCap, trunkSharing: prep.trunkSharing };
  const started = Date.now();
  const station = routeView({ ...viewBase, level: "station" } as ViewInput);
  const lane = routeView({ ...viewBase, level: "lane" } as ViewInput);
  const routeMs = Date.now() - started;
  const reason = verdictOf([station, lane], prep.bendCap ?? BEND_CAP);
  return {
    tier: "T1",
    reason,
    geo: prep.geo,
    stationLabels: prep.stationLabels,
    barLabels: prep.barLabels,
    station,
    lane,
    routeMs,
    finalLabels: reason === null ? settleStationLabels(prep.stationLabels, station, lane, prep.geo) : null,
  };
}

/** T0 attempt: octilinear geometry on the T0 context (45° bars, channel sides, bar-body label solver). */
function attemptT0(prep: Prepared, ctx: T0Context): Attempt {
  const viewBase = { geo: ctx.geo, model: prep.model, stationLabels: ctx.stationLabels, barLabels: ctx.barLabels, deadline: prep.deadline, bendCap: prep.bendCap, expansionCap: prep.expansionCap, trunkSharing: prep.trunkSharing };
  const started = Date.now();
  const station = routeViewT0({ ...viewBase, level: "station" } as ViewInput, ctx);
  const lane = routeViewT0({ ...viewBase, level: "lane" } as ViewInput, ctx);
  const routeMs = Date.now() - started;
  const reason = verdictOf([station, lane], prep.bendCap ?? BEND_CAP);
  return {
    tier: "T0",
    reason,
    geo: ctx.geo,
    stationLabels: ctx.stationLabels,
    barLabels: ctx.barLabels,
    station,
    lane,
    routeMs,
    finalLabels: reason === null ? settleStationLabels(ctx.stationLabels, station, lane, ctx.geo, ctx.bodies) : null,
  };
}

/**
 * Station labels after routing. The plan placed each label opposite its preferred arm side. A rip-up arm may
 * depart the other side: a station whose arms use both sides moves to the list (§4.6), and so does a station
 * whose arm departs on its label's side. Only removes labels; never adds or moves one.
 */
export function settleStationLabels(
  plan: LabelPlan,
  station: ViewResult,
  lane?: ViewResult,
  geo?: Geometry,
  bodies?: Seg[],
): LabelPlan {
  // Routed departure sides per station (the truth the plan's armSide prediction is checked against).
  const sidesByStation = new Map<string, Set<"up" | "down">>();
  for (const a of station.arms) {
    if (!a.station) continue;
    const dir: "up" | "down" = a.corners[1][1] < a.corners[0][1] ? "up" : "down";
    const set = sidesByStation.get(a.station) ?? new Set<"up" | "down">();
    set.add(dir);
    sidesByStation.set(a.station, set);
  }
  // Every routed arm segment of both views: a repaired box may not intersect any of them (this is exactly
  // the post-check's zero-arm-label predicate, applied at repair time so the locked gate stays truthful).
  const segs: Seg[] = [];
  if (geo) {
    for (const view of lane ? [station, lane] : [station]) {
      for (const a of view.arms) {
        for (let i = 0; i < a.corners.length - 1; i++) {
          segs.push({ x0: a.corners[i][0], y0: a.corners[i][1], x1: a.corners[i + 1][0], y1: a.corners[i + 1][1] });
        }
      }
    }
  }
  const labels: LabelPlan["labels"] = new Map();
  let listCount = 0;
  const kept: Box[] = [];
  // Pass 1 — keep or drop by the routed-side rule. Kept boxes collect so the repair pass collides against
  // the surviving set only.
  const dropped: StationLabel[] = [];
  for (const [id, label] of plan.labels) {
    const used = label.box ? sidesByStation.get(id) : undefined;
    if (label.box && used && label.variant !== "far-right" && label.variant !== "far-left") {
      // A near label must sit opposite every routed departure. A FAR label (beyond the departure fan,
      // LABEL_FAR_OFFSET) is exempt: its box cannot intersect its own station's departure verticals by
      // construction, the router already avoided the box (labels are routing obstacles), and the post-checks
      // still police the final pair set — so a both-sides station keeps its far-placed label.
      const required = label.side === "below" ? "up" : "down"; // arms depart opposite the label
      if (used.size === 2 || !used.has(required)) dropped.push(label);
      else {
        kept.push(label.box);
        labels.set(id, label);
      }
    } else {
      if (label.box) kept.push(label.box);
      else if (label.listReason) listCount++;
      labels.set(id, label);
    }
  }
  // Pass 2 (2026-12-01 label-space amendment): a dropped label repairs when a placement exists that
  // intersects no routed arm segment, no bar body and no kept box — near on a departure-free side first,
  // then the far band. A repaired label beats a listed one (the every-agent-visible acceptance); the
  // segment test keeps the repair inside the locked post-check set. Deterministic: fixed candidate order.
  for (const label of dropped) {
    const st = geo?.stationsById.get(label.station);
    const laneY = st ? geo!.lanes[st.lane].y : null;
    const used = sidesByStation.get(label.station) ?? new Set<"up" | "down">();
    const w = label.box ? label.box.x1 - label.box.x0 : 0;
    let repaired: { side: "below" | "above"; box: Box; variant: NonNullable<StationLabel["variant"]> } | null = null;
    if (geo && st && laneY !== null && w > 0) {
      const freeSide = (side: "below" | "above") => (side === "below" ? !used.has("down") : !used.has("up"));
      const cands: { side: "below" | "above"; variant: NonNullable<StationLabel["variant"]> }[] = [];
      for (const side of ["below", "above"] as const) {
        if (freeSide(side)) cands.push({ side, variant: "near-right" }, { side, variant: "near-left" });
      }
      if (w + LABEL_FAR_OFFSET <= STATION_PITCH - GRID) {
        for (const side of ["below", "above"] as const) {
          cands.push({ side, variant: "far-right" }, { side, variant: "far-left" });
        }
      }
      for (const cand of cands) {
        const box = labelBox(st.x, laneY, cand.side, w, cand.variant);
        if (bodies ? bodies.some((seg) => segHitsBox(seg, box)) : geo.bars.some((b) => vSegHitsBox(b.x, b.yTop, b.yBot, box))) continue;
        if (kept.some((b) => boxesOverlap(b, box))) continue;
        if (segs.some((seg) => segHitsBox(seg, box))) continue;
        repaired = { side: cand.side, box, variant: cand.variant };
        break;
      }
    }
    if (repaired) {
      kept.push(repaired.box);
      labels.set(label.station, { ...label, side: repaired.side, box: repaired.box, listReason: null, variant: repaired.variant });
    } else {
      const usedNow = sidesByStation.get(label.station);
      const reason: NonNullable<StationLabel["listReason"]> =
        usedNow && usedNow.size === 2 ? "arms-both-sides" : label.listReason ?? "no-free-side";
      labels.set(label.station, toList(label, reason));
      listCount++;
    }
  }
  return { labels, listCount };
}

function toList(label: StationLabel, reason: NonNullable<StationLabel["listReason"]>): StationLabel {
  return { ...label, side: null, box: null, listReason: reason };
}

/** First failing check in precedence order, or null when the tier holds. E2's crossing ceilings are SUPERSEDED
 *  by the concept amendment (the operator 2026-12-01): crossings are styled, not avoided, and no longer gate the tier.
 *  What still gates: the watchdog, unroutable arms, the bend cap, and every post-check (§5.4 as amended). */
function verdictOf(views: ViewResult[], bendCap: number): string | null {
  if (views.some((v) => v.timedOut)) return "watchdog";
  if (views.some((v) => v.failed.length > 0)) return "arm-unroutable";
  if (views.some((v) => v.arms.some((a) => a.bends > bendCap))) return "bends-over-threshold";
  if (views.some((v) => v.violations.length > 0)) return "post-check-failed";
  return null;
}

function summarise(v: ViewResult): ArmSetStats {
  const counts = v.arms.map((a) => v.crossingsByArm.get(a.id) ?? 0);
  return {
    requested: v.requested,
    routed: v.arms.length,
    failed: v.failed,
    crossingsAvg: counts.length ? round2(counts.reduce((a, b) => a + b, 0) / counts.length) : 0,
    crossingsMax: counts.length ? Math.max(...counts) : 0,
    bendsMax: v.arms.reduce((m, a) => Math.max(m, a.bends), 0),
    expansionsMax: v.expansionsMax,
    expansionsAttemptMax: v.expansionsAttemptMax,
    hops: v.hops.length,
    passes: v.passes,
    violations: v.violations,
    armMsAvg: round2(v.armMs.avg),
    armMsMax: round2(v.armMs.max),
    trunkOverlaps: v.trunkOverlaps,
    junctions: v.junctions,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toPayload(
  geo: Geometry,
  columns: ColumnPlan,
  columnOrder: "baseline" | "elk",
  station: ViewResult,
  lane: ViewResult,
  labels: LabelPlan,
  barLabels: BarLabelPlan,
  tier: "T0" | "T1",
): PayloadLayout {
  const hopOf = (h: { x: number; by: "arm" | "bar"; ref: string }): PayloadHop => ({ x: h.x, by: h.by, ref: h.ref });
  const byHop = (a: PayloadHop, b: PayloadHop) =>
    a.x - b.x || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0) || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
  const hopsFor = (v: ViewResult, laneIdx: number): PayloadHop[] =>
    v.hops.filter((h) => h.lane === laneIdx).map(hopOf).sort(byHop);

  const routes: PayloadLayout["routes"] = {};
  for (const gl of geo.lanes) {
    routes[gl.routeId] = {
      lane: { y: gl.y, x0: gl.x0, x1: gl.x1 },
      header: { x: PAGE_MARGIN, y: gl.y - HEADER_H / 2, w: HEADER_W, h: HEADER_H },
      hops_station: hopsFor(station, gl.index),
      hops_lane: hopsFor(lane, gl.index),
      arms_lane: lane.arms.filter((a) => a.routeId === gl.routeId).map((a) => a.id).sort(),
    };
  }

  const stations: PayloadLayout["stations"] = {};
  const stationArms = new Map<string, string[]>();
  for (const a of station.arms) {
    if (!a.station) continue;
    const list = stationArms.get(a.station) ?? [];
    list.push(a.id);
    stationArms.set(a.station, list);
  }
  for (const gl of geo.lanes) {
    for (const st of gl.stations) {
      const l = labels.labels.get(st.id);
      const box = l?.box ?? null;
      const label: PayloadStationLabel | null =
        box && l && l.side
          ? { side: l.side, x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0, text: l.text }
          : null;
      stations[st.id] = {
        tick: { x: st.x, y0: gl.y - TICK_HALF, y1: gl.y + TICK_HALF },
        label,
        list_only: l ? l.listReason !== null : false,
        arms_station: (stationArms.get(st.id) ?? []).sort(),
      };
    }
  }

  const armsOut = [...station.arms, ...lane.arms]
    .map((a) => ({ id: a.id, from: { route: a.routeId, station: a.station }, to: a.bar.id, path: a.corners, angles: a.angles }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // Hop-break records (contract addendum #2): per arm, sorted in path order (segment index, then along the
  // segment). If two crossings land on the same point of one arm (a multi-mark crossing), one break serves
  // them all: deduped by point, keeping the first in path order (deterministic).
  const hopRecs = [...station.armHops, ...lane.armHops];
  const hopsByArm = new Map<string, { x: number; y: number; with: string; kind: PayloadArmHop["kind"]; seg: number; along: number }[]>();
  for (const rec of hopRecs) {
    const list = hopsByArm.get(rec.arm) ?? [];
    list.push(rec);
    hopsByArm.set(rec.arm, list);
  }
  const armHopsOf = (id: string): PayloadArmHop[] => {
    const list = (hopsByArm.get(id) ?? []).sort((p, q) => p.seg - q.seg || p.along - q.along || (p.with < q.with ? -1 : p.with > q.with ? 1 : 0) || (p.kind < q.kind ? -1 : 1));
    const out: PayloadArmHop[] = [];
    for (const h of list) {
      const last = out[out.length - 1];
      if (last && last.x === h.x && last.y === h.y) continue; // one break serves every mark crossed at this point
      out.push({ x: h.x, y: h.y, with: h.with, kind: h.kind });
    }
    return out;
  };
  const armsPayload = armsOut.map((a) => ({ ...a, hops: armHopsOf(a.id) }));

  const barsOut: PayloadLayout["bars"] = {};
  for (const bar of geo.bars) {
    const bl = barLabels.labels.get(bar.id) ?? null;
    const label: PayloadBarLabel | null = bl
      ? { x: bl.box.x0, y: bl.box.y0, w: bl.box.x1 - bl.box.x0, h: bl.box.y1 - bl.box.y0, text: bl.text }
      : null;
    // T1: the vertical bar line. T0: the 45° segment (the same payload shape: two endpoints).
    const segment = bar.seg
      ? { x1: bar.seg.x1, y1: bar.seg.y1, x2: bar.seg.x2, y2: bar.seg.y2 }
      : { x1: bar.x, y1: bar.yTop, x2: bar.x, y2: bar.yBot };
    barsOut[bar.id] = {
      segment,
      label,
      arms: armsPayload.filter((a) => a.to === bar.id).map((a) => a.id),
    };
  }

  const summary = (v: ViewResult): PayloadArmSetSummary => {
    const s = summarise(v);
    return {
      arms: s.requested,
      routed: s.routed,
      crossings_avg: s.crossingsAvg,
      crossings_max: s.crossingsMax,
      bends_max: s.bendsMax,
      expansions_max: s.expansionsMax,
      hops: s.hops,
    };
  };
  const cross = (v: ViewResult) => v.crossings.map((c) => ({ x: c.x, y: c.y, arms: c.arms }));
  const geometry: PayloadGeometry = {
    units: "px",
    grid_px: GRID,
    width: geo.width,
    height: geo.height,
    column_order: columnOrder,
    bar_columns: columns.columns.length,
    labels_in_list: labels.listCount,
    arm_sets: { station: summary(station), lane: summary(lane) },
    crossings: { station: cross(station), lane: cross(lane) },
  };
  // payload.ts types PayloadLayout.tier as "T1" | "T2" (G2 freeze). The T0 value is a PayloadTier and is accepted by
  // PayloadMeta; widening PayloadLayout.tier to PayloadTier is a payload.ts edit outside this worker's scope (V2 flag).
  return { tier: tier as PayloadLayout["tier"], tier_reason: null, geometry, labels_in_list: labels.listCount, routes, stations, bars: barsOut, arms: armsPayload };
}
