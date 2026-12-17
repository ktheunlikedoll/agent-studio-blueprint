// T1 orthogonal tier: arm routing for one view (station-level = expanded, lane-level = collapsed).
// Builds the obstacle grid, routes arms shortest-first, runs up to RIPUP_PASSES reroute passes (failed arms
// first), then hands the corners to the independent post-checks. Pure function of geometry + labels.

import { DEPARTURE_FAN, GRID, LANE_X0, TICK_HALF } from "./constants";
import type { Geometry, GBar, GStation } from "./geometry";
import { laneY } from "./geometry";
import { armSide, type Side, type LabelPlan, type BarLabelPlan } from "./labels";
import { RouteGrid } from "./grid";
import { DIR_N, DIR_S, markPath, pathCorners, routeArm, type RouteRequest, type StartCand } from "./router";
import { postCheck, type CheckArm, type CheckTick, type Crossing, type LaneHop, type ArmHopRec, type Pt } from "./postcheck";
import { BEND_CAP, RIPUP_PASSES } from "./constants";
import type { Box } from "./shapes";
import type { LayoutModel } from "./model";

export type ViewLevel = "station" | "lane";

export interface ArmRequest {
  id: string;
  routeId: string;
  station: string | null;
  bar: GBar;
  /** Preferred departure points (station: the side facing the bar; lane: every lane point with both sides). */
  prefStarts: { x: number; y: number; dir: number }[];
  /** Rip-up fallback departures (station only): the other side of the tick. */
  altStarts: { x: number; y: number; dir: number }[];
  /** Departure-fan variants (final tech slice, 2026-12-01): the same sides over the wider 8px lattice
   *  (DEPARTURE_FAN). Used ONLY by the fan retry pass, and only for arms that failed the earlier passes, so a
   *  previously routed arm never changes its accepted path (geometry byte-stability). Lane arms fan trivially. */
  prefFanStarts: { x: number; y: number; dir: number }[];
  altFanStarts: { x: number; y: number; dir: number }[];
  ownTick: { x: number; y: number } | null;
  /** Manhattan distance used for shortest-first ordering. */
  distance: number;
}

export interface RoutedArm {
  id: string;
  routeId: string;
  station: string | null;
  bar: GBar;
  corners: Pt[];
  angles: number[];
  bends: number;
  expansions: number;
}

export interface ViewResult {
  level: ViewLevel;
  arms: RoutedArm[];
  /** Arm ids that could not be routed after all passes, with the router's reason. */
  failed: { id: string; reason: string }[];
  timedOut: boolean;
  passes: number;
  crossings: Crossing[];
  crossingsByArm: Map<string, number>;
  hops: LaneHop[];
  /** Hop-break records (contract addendum #2), discovery order. */
  armHops: ArmHopRec[];
  violations: string[];
  expansionsMax: number;
  /** Maximum arms routed in one pass vs requested (for stats). */
  requested: number;
  /** Timing of routeArm calls over the returned pass (diagnostics only; never in the payload). */
  armMs: { avg: number; max: number };
  /** Largest expansion count over every attempt, routed or failed (diagnostics only). */
  expansionsAttemptMax: number;
  /** Trunk mode: identical-line overlaps and corner junctions accepted by the exemption (0 when off). */
  trunkOverlaps: number;
  junctions: number;
}

export interface ViewInput {
  level: ViewLevel;
  bendCap?: number;
  /** Diagnostic expansion-cap override (like bendCap; the tier uses the locked EXPANSION_CAP). */
  expansionCap?: number;
  /** Experimental trunk sharing (V2). Off by default: the plan's separation rule holds. */
  trunkSharing?: boolean;
  geo: Geometry;
  model: LayoutModel;
  stationLabels: LabelPlan;
  barLabels: BarLabelPlan;
  deadline: number;
}

/** Arm requests for a view. Order is decided later by the router passes. */
export function armRequests(input: ViewInput): ArmRequest[] {
  const { geo, level } = input;
  const out: ArmRequest[] = [];
  for (const bar of geo.bars) {
    if (level === "station") {
      for (const uid of bar.users) {
        const st: GStation = geo.stationsById.get(uid)!;
        const lane = geo.lanes[st.lane];
        const side: Side = armSide(st.lane, bar.a, bar.z);
        const other: Side = side === "up" ? "down" : "up";
        const pref = [st.x, st.x + GRID, st.x - GRID].map((x) => ({ x, y: laneY(st.lane) + sideOffset(side), dir: sideDir(side) }));
        const alt = [st.x, st.x + GRID, st.x - GRID].map((x) => ({ x, y: laneY(st.lane) + sideOffset(other), dir: sideDir(other) }));
        const prefFan = DEPARTURE_FAN.map((k) => ({ x: st.x + k * GRID, y: laneY(st.lane) + sideOffset(side), dir: sideDir(side) }));
        const altFan = DEPARTURE_FAN.map((k) => ({ x: st.x + k * GRID, y: laneY(st.lane) + sideOffset(other), dir: sideDir(other) }));
        out.push({
          id: armId(lane.routeId, st.id, bar.id),
          routeId: lane.routeId,
          station: st.id,
          bar,
          prefStarts: pref,
          altStarts: alt,
          prefFanStarts: prefFan,
          altFanStarts: altFan,
          ownTick: { x: st.x, y: laneY(st.lane) },
          distance: Math.abs(st.x - bar.x) + vDist(laneY(st.lane), bar),
        });
      }
    } else {
      for (const idx of bar.lanes) {
        const lane = geo.lanes[idx];
        const starts: { x: number; y: number; dir: number }[] = [];
        for (let x = lane.x0; x <= lane.x1; x += GRID) {
          starts.push({ x, y: lane.y - TICK_HALF, dir: DIR_N }, { x, y: lane.y + TICK_HALF, dir: DIR_S });
        }
        out.push({
          id: armId(lane.routeId, null, bar.id),
          routeId: lane.routeId,
          station: null,
          bar,
          prefStarts: starts,
          altStarts: [],
          prefFanStarts: starts,
          altFanStarts: [],
          ownTick: null,
          distance: Math.abs(LANE_X0 - bar.x) + vDist(lane.y, bar),
        });
      }
    }
  }
  return out;
}

function sideOffset(side: Side): number {
  return side === "up" ? -TICK_HALF : TICK_HALF;
}

function sideDir(side: Side): number {
  return side === "up" ? DIR_N : DIR_S;
}

export function armId(routeId: string, station: string | null, barId: string): string {
  return `${routeId}|${station ?? "lane"}|${barId}`;
}

function vDist(y: number, bar: GBar): number {
  return y < bar.yTop ? bar.yTop - y : y > bar.yBot ? y - bar.yBot : 0;
}

/** Build the obstacle grid for a view. Lanes, bars, bar labels are shared; ticks and station labels are view-specific. */
export function buildGrid(input: ViewInput): RouteGrid {
  const { geo, level } = input;
  const grid = new RouteGrid(geo.gx0, geo.gy0, geo.gx1, geo.gy1);
  // The header column is not drawable space for arms.
  for (let y = geo.gy0; y <= geo.gy1; y += GRID) {
    for (let x = geo.gx0; x < LANE_X0; x += GRID) if (grid.inside(x, y)) grid.blocked[grid.index(x, y)] = 1;
  }
  // Lane rows are obstacles for bends/diagonals/horizontals across the FULL grid width, matching postcheck8's
  // global laneYs rule (a lane-row bend beyond a lane's drawn extent is still a lane-row bend). Vertical
  // crossings remain hops wherever they cross. Previously routed paths never used the extended cells (they
  // would have failed the post-check), so accepted geometry is unchanged.
  for (const lane of geo.lanes) grid.markLaneRow(lane.y, geo.gx0, geo.gx1);
  for (const bar of geo.bars) {
    grid.markVerticalLine(bar.x, bar.yTop, bar.yBot, grid.blocked);
    for (let y = bar.yTop; y <= bar.yBot; y += GRID) if (grid.inside(bar.x, y)) grid.barAt[grid.index(bar.x, y)] = bar.index + 1;
  }
  if (level === "station") {
    for (const lane of geo.lanes) {
      for (const st of lane.stations) grid.markVerticalLine(st.x, lane.y - TICK_HALF, lane.y + TICK_HALF, grid.blocked);
    }
    for (const lbl of input.stationLabels.labels.values()) if (lbl.box) grid.markBox(lbl.box, grid.blocked);
  }
  for (const lbl of input.barLabels.labels.values()) if (lbl) grid.markBox(lbl.box, grid.blocked);
  return grid;
}

/** Labels that are obstacles for arms in this view. */
export function viewLabelBoxes(input: ViewInput): Box[] {
  const boxes: Box[] = [];
  if (input.level === "station") for (const l of input.stationLabels.labels.values()) if (l.box) boxes.push(l.box);
  for (const l of input.barLabels.labels.values()) if (l) boxes.push(l.box);
  return boxes;
}

export function viewTicks(input: ViewInput): CheckTick[] {
  if (input.level !== "station") return [];
  const out: CheckTick[] = [];
  for (const lane of input.geo.lanes) for (const st of lane.stations) out.push({ station: st.id, x: st.x, y: lane.y });
  return out;
}

export function routeView(input: ViewInput): ViewResult {
  const { geo } = input;
  const reqs = armRequests(input);
  const grid = buildGrid(input);
  const sorted = [...reqs].sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const reqById = new Map(reqs.map((r) => [r.id, r]));
  const startsFor = (r: ArmRequest, withAlt: boolean): StartCand[] => {
    const pts = withAlt ? [...r.prefStarts, ...r.altStarts] : r.prefStarts;
    const out: StartCand[] = [];
    for (const pt of pts) {
      if (!grid.inside(pt.x, pt.y)) continue;
      out.push({ p: grid.index(pt.x, pt.y), dir: pt.dir });
    }
    return out;
  };
  /** Departure-fan variant of startsFor: the wider 8px lattice beside the tick (DEPARTURE_FAN). */
  const fanStartsFor = (r: ArmRequest, withAlt: boolean): StartCand[] => {
    const pts = withAlt ? [...r.prefFanStarts, ...r.altFanStarts] : r.prefFanStarts;
    const out: StartCand[] = [];
    for (const pt of pts) {
      if (!grid.inside(pt.x, pt.y)) continue;
      out.push({ p: grid.index(pt.x, pt.y), dir: pt.dir });
    }
    return out;
  };
  const requestFor = (r: ArmRequest, withAlt: boolean, fan = false): RouteRequest => ({
    starts: fan ? fanStartsFor(r, withAlt) : startsFor(r, withAlt),
    bendCap: input.bendCap,
    barIndex: r.bar.index,
    barX: r.bar.x,
    barTop: r.bar.yTop,
    barBot: r.bar.yBot,
    trunk: input.trunkSharing === true,
  });
  const cap = input.expansionCap;

  let order = sorted.map((r) => r.id);
  let widen = new Set<string>(); // rip-up: arms allowed the other side of the tick
  /** Arms routed with the departure fan in this pass. Empty on the plan passes: the V1 start set is used there so a
   *  previously routed arm keeps its exact accepted path. The final retry pass (below) fans the arms that failed. */
  let fanSet: Set<string> = new Set();
  /** Every arm that failed in any pass so far: the fan retry gives each of them a cleared-grid second chance. */
  const everFailed = new Set<string>();
  let best: { routed: Map<string, RoutedArm>; failed: Map<string, string>; passes: number; timedOut: boolean; expMax: number } | null = null;
  let timedOut = false;
  let bestTiming = { avg: 0, max: 0 };
  let bestAttemptMax = 0;

  // Plan passes (§4.6): shortest-first, then the rip-up reroutes. The extra iteration is the departure-fan retry:
  // it runs only when failures remain, and routes ONLY the failed arms with the wider fan (failed first, as in a
  // rip-up pass). Successful arms re-route with their original starts, so any pass that does not improve the
  // failure count is discarded by the best-pass selection and no accepted path changes.
  for (let pass = 0; pass <= RIPUP_PASSES + 1; pass++) {
    if (pass === RIPUP_PASSES + 1) {
      if (!best || best.failed.size === 0 || best.timedOut) break;
      fanSet = everFailed;
    }
    grid.resetDynamic();
    const routed = new Map<string, RoutedArm>();
    const failed = new Map<string, string>();
    let expMax = 0;
    let attemptMax = 0;
    const times: number[] = [];
    for (const id of order) {
      const req = reqById.get(id)!;
      const t0 = performance.now();
      const outcome = routeArm(grid, requestFor(req, widen.has(id), fanSet.has(id)), input.deadline, cap);
      times.push(performance.now() - t0);
      attemptMax = Math.max(attemptMax, outcome.expansions);
      if (!outcome.ok) {
        failed.set(id, outcome.reason);
        everFailed.add(id);
        if (outcome.reason === "watchdog") {
          timedOut = true;
          break;
        }
        continue;
      }
      expMax = Math.max(expMax, outcome.expansions);
      const corners = pathCorners(grid, outcome.points, outcome.moves);
      routed.set(id, {
        id,
        routeId: req.routeId,
        station: req.station,
        bar: req.bar,
        corners: corners.pts,
        angles: corners.angles,
        bends: corners.pts.length - 2,
        expansions: outcome.expansions,
      });
      markPath(grid, outcome.points, outcome.moves, req.bar.index + 1);
    }
    if (!best || failed.size < best.failed.size) {
      best = { routed, failed, passes: pass, timedOut, expMax };
      bestTiming = { avg: times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0, max: times.length ? Math.max(...times) : 0 };
      bestAttemptMax = attemptMax;
    }
    if (timedOut || failed.size === 0) break;
    // Rip-up-and-reroute: failed arms are routed first on the next pass (station arms may use the other side
    // of the tick), then the rest in the same order on their preferred side.
    const failedIds = order.filter((id) => failed.has(id));
    const okIds = order.filter((id) => !failed.has(id));
    for (const id of failedIds) if (reqById.get(id)!.station !== null) widen.add(id);
    order = [...failedIds, ...okIds];
  }

  const b = best!;
  const timing = bestTiming;
  const armsOut = sorted.filter((r) => b.routed.has(r.id)).map((r) => b.routed.get(r.id)!);
  const checkArms: CheckArm[] = armsOut.map((a) => {
    const req = reqById.get(a.id)!;
    return {
      id: a.id,
      routeId: a.routeId,
      station: a.station,
      bar: a.bar,
      corners: a.corners,
      angles: a.angles,
      start: a.corners[0],
      ownTick: req.ownTick,
    };
  });
  const post = b.timedOut
    ? { violations: [] as string[], crossings: [] as Crossing[], crossingsByArm: new Map<string, number>(), hops: [] as LaneHop[], armHops: [] as ArmHopRec[], trunkOverlaps: 0, junctions: 0 }
    : postCheck({ geo, arms: checkArms, ticks: viewTicks(input), labelBoxes: viewLabelBoxes(input), bendCap: input.bendCap ?? BEND_CAP, trunk: input.trunkSharing === true });
  return {
    level: input.level,
    arms: armsOut,
    failed: [...b.failed.entries()].map(([id, reason]) => ({ id, reason })).sort((x, y) => (x.id < y.id ? -1 : 1)),
    timedOut: b.timedOut,
    passes: b.passes,
    crossings: post.crossings,
    crossingsByArm: post.crossingsByArm,
    hops: post.hops,
    armHops: post.armHops,
    violations: post.violations,
    expansionsMax: b.expMax,
    requested: reqs.length,
    armMs: timing,
    expansionsAttemptMax: bestAttemptMax,
    trunkOverlaps: post.trunkOverlaps,
    junctions: post.junctions,
  };
}
