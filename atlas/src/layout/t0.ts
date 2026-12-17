// T0 octilinear tier (V2, STRATEGY §4.6). The top of the tier ladder: T0 → T1 → T2.
//  - Lanes are 0°. Each bar is a 45° segment of 24px (four lattice points) in the channel between two lanes,
//    inside its span, at the bar's gutter x. Arms are built from 0°, 45° and 90° segments. An arm's final segment
//    is perpendicular to its bar (D2 entry) and ends on one of the bar's lattice points.
//  - Station arms depart toward their bar's channel (above the channel: down; below: up).
//  - The router is the same A* as T1, in its 8-direction mode. Routing is shortest-first, then one rip-up pass
//    (two passes total). Post-checks are re-derived from the corners (postcheck8.ts).
//  - Label solver: the V1 solver with the bar bodies replaced by the 45° segments.
// Pure function of topology structure: no clock (except the watchdog), no live input, no model input.

import { BAR_LABEL_H, BAR_LABEL_PX, BEND_CAP, DEPARTURE_FAN, GRID, LANE_PITCH, LANE_X0, T0_BAR_LEN, T0_HEURISTIC_WEIGHT, T0_PASSES, TICK_HALF } from "./constants";
import type { Geometry, GBar, GStation } from "./geometry";
import { laneY } from "./geometry";
import { gridCeil, type LabelMetrics } from "./metrics";
import { planStationLabels, type BarLabel, type BarLabelPlan, type LabelPlan, type Side } from "./labels";
import { RouteGrid, FAM_D2 } from "./grid";
import { DIR_N, DIR_S, markPath, pathCorners, routeArm, type RouteRequest, type StartCand } from "./router";
import { postCheckOcto, type OctoArm, type OctoInput } from "./postcheck8";
import { armId, viewLabelBoxes, viewTicks, type ArmRequest, type RoutedArm, type ViewInput, type ViewResult } from "./t1";
import { boxesOverlap, segHitsBox, type Box, type Seg } from "./shapes";
import type { Pt } from "./postcheck";

export interface T0Bar extends GBar {
  /** Channel index: the bar sits between lane `channel` and lane `channel + 1`. */
  channel: number;
  /** Four lattice points, top-left to bottom-right. */
  points: Pt[];
}

/** Distance between consecutive bar lattice points: one grid step on the diagonal (24px bar = 3 steps). */
const STEP = T0_BAR_LEN / 3;

/** Channel for a bar: the lane pair nearest the middle of its span, always inside the span. */
export function barChannel(a: number, z: number): number {
  return Math.min(z - 1, a + Math.floor((z - a) / 2));
}

/** Side a station's arm departs on, toward a bar in channel `channel`. Structure only. */
export function t0Side(lane: number, channel: number): Side {
  return lane <= channel ? "down" : "up";
}

/** The T0 bars of a geometry: same columns and gutter x as T1, 45° segments in their channels. */
export function t0Bars(geo: Geometry): T0Bar[] {
  return geo.bars.map((bar) => {
    const channel = barChannel(bar.a, bar.z);
    const y0 = laneY(channel) + LANE_PITCH / 2 - GRID; // channel centre, bar top end
    const x0 = bar.x;
    const points: Pt[] = [0, 1, 2, 3].map((k) => [x0 + k * STEP, y0 + k * STEP] as Pt);
    return {
      ...bar,
      yTop: y0,
      yBot: y0 + T0_BAR_LEN,
      channel,
      points,
      seg: { x1: x0, y1: y0, x2: x0 + T0_BAR_LEN, y2: y0 + T0_BAR_LEN },
    };
  });
}

/** The T0 geometry context shared by the two views: bars, bodies, station sides, label plans. */
export interface T0Context {
  geo: Geometry;
  bars: T0Bar[];
  /** Bar bodies (45° segments) for the label solver and the bar-label planner. */
  bodies: Seg[];
  sides: Map<string, Set<Side>>;
  stationLabels: LabelPlan;
  barLabels: BarLabelPlan;
}

export function buildT0Context(geo: Geometry, metrics: LabelMetrics, line2ReserveW?: number): T0Context {
  const bars = t0Bars(geo);
  const bodies: Seg[] = bars.map((b) => ({ x0: b.seg!.x1, y0: b.seg!.y1, x1: b.seg!.x2, y1: b.seg!.y2 }));
  const sides = new Map<string, Set<Side>>();
  for (const bar of bars) {
    for (const u of bar.users) {
      const st = geo.stationsById.get(u)!;
      const set = sides.get(u) ?? new Set<Side>();
      set.add(t0Side(st.lane, bar.channel));
      sides.set(u, set);
    }
  }
  const t0geo: Geometry = { ...geo, bars };
  const stationLabels = planStationLabels(t0geo, metrics, sides, bodies, line2ReserveW);
  const stationBoxes: Box[] = [...stationLabels.labels.values()].flatMap((l) => (l.box ? [l.box] : []));
  const barLabels = planBarLabelsT0(bars, metrics, stationBoxes, bodies);
  return { geo: t0geo, bars, bodies, sides, stationLabels, barLabels };
}

/**
 * Bar labels `I1 · 4` for T0: beside the bar's end points, at the bar's lattice y. Candidate order is fixed; the
 * first candidate that clears the bar bodies, station labels and earlier bar labels wins, else the bar is unplaced.
 */
export function planBarLabelsT0(bars: T0Bar[], metrics: LabelMetrics, stationBoxes: Box[], bodies: Seg[]): BarLabelPlan {
  const labels = new Map<string, BarLabel | null>();
  const placed: Box[] = [];
  let unplaced = 0;
  for (const bar of bars) {
    const text = `${bar.id} · ${bar.users.length}`;
    const w = gridCeil(metrics.width(text, BAR_LABEL_PX, 400));
    const [p0, , , p3] = bar.points;
    const at = (x0: number, py: number): Box => ({ x0, y0: py - BAR_LABEL_H / 2, x1: x0 + w, y1: py + BAR_LABEL_H / 2 });
    const candidates: Box[] = [
      at(p3[0] + 2 * GRID, p3[1]),
      at(p0[0] - 2 * GRID - w, p0[1]),
      at(p0[0] + 2 * GRID, p0[1]),
      at(p3[0] - 2 * GRID - w, p3[1]),
    ];
    let found: Box | null = null;
    for (const box of candidates) {
      if (bodies.some((b) => segHitsBox(b, box))) continue;
      if (stationBoxes.some((b) => boxesOverlap(b, box))) continue;
      if (placed.some((b) => boxesOverlap(b, box))) continue;
      found = box;
      break;
    }
    if (found) {
      placed.push(found);
      labels.set(bar.id, { bar: bar.id, text, box: found });
    } else {
      labels.set(bar.id, null);
      unplaced++;
    }
  }
  return { labels, unplaced };
}

function sideOffset(side: Side): number {
  return side === "up" ? -TICK_HALF : TICK_HALF;
}

function sideDir(side: Side): number {
  return side === "up" ? DIR_N : DIR_S;
}

/** Octile-ish distance (for ordering only) from a point to the nearest bar lattice point. */
function distanceTo(x: number, y: number, bar: T0Bar): number {
  let best = Infinity;
  for (const [px, py] of bar.points) best = Math.min(best, Math.abs(px - x) + Math.abs(py - y));
  return best;
}

export function armRequestsT0(level: "station" | "lane", ctx: T0Context): ArmRequest[] {
  const { geo } = ctx;
  const out: ArmRequest[] = [];
  for (const bar of ctx.bars) {
    if (level === "station") {
      for (const uid of bar.users) {
        const st: GStation = geo.stationsById.get(uid)!;
        const lane = geo.lanes[st.lane];
        const side = t0Side(st.lane, bar.channel);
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
          distance: distanceTo(st.x, laneY(st.lane), bar),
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
          distance: distanceTo(LANE_X0, lane.y, bar),
        });
      }
    }
  }
  return out;
}

/** Obstacle grid for one T0 view. Static: header, lanes, ticks, label boxes, bar lattice points and cells. */
export function buildGridT0(input: ViewInput, ctx: T0Context): RouteGrid {
  const { geo } = ctx;
  const grid = new RouteGrid(geo.gx0, geo.gy0, geo.gx1, geo.gy1);
  for (let y = geo.gy0; y <= geo.gy1; y += GRID) {
    for (let x = geo.gx0; x < LANE_X0; x += GRID) if (grid.inside(x, y)) grid.blocked[grid.index(x, y)] = 1;
  }
  // Lane rows are obstacles for bends/diagonals/horizontals across the FULL grid width, matching postcheck8's
  // global laneYs rule (a lane-row bend beyond a lane's drawn extent is still a lane-row bend). Vertical
  // crossings remain hops wherever they cross. Previously routed paths never used the extended cells (they
  // would have failed the post-check), so accepted geometry is unchanged.
  for (const lane of geo.lanes) grid.markLaneRow(lane.y, geo.gx0, geo.gx1);
  for (const bar of ctx.bars) {
    const marker = bar.index + 1;
    for (let k = 0; k < bar.points.length; k++) {
      const [x, y] = bar.points[k];
      const p = grid.index(x, y);
      grid.blocked[p] = 1; // entered only as a goal, never passed
      grid.barAt[p] = marker;
      if (k < bar.points.length - 1) {
        grid.barCell[p] = 1; // a diagonal bar lies in this cell
        grid.barCellBar[p] = marker; // owner bar of the cell (foreign bars are crossable at cell centres)
      }
    }
  }
  if (input.level === "station") {
    for (const lane of geo.lanes) {
      for (const st of lane.stations) grid.markVerticalLine(st.x, lane.y - TICK_HALF, lane.y + TICK_HALF, grid.blocked);
    }
    for (const lbl of input.stationLabels.labels.values()) if (lbl.box) grid.markBox(lbl.box, grid.blocked);
  }
  for (const lbl of input.barLabels.labels.values()) if (lbl) grid.markBox(lbl.box, grid.blocked);
  return grid;
}

/** Bar diagonals are registered per pass (the per-pass reset clears dynamic state). Keys drive the 8px rule. */
function markBarsDynamic(grid: RouteGrid, bars: T0Bar[]): void {
  for (const bar of bars) {
    for (const [x, y] of bar.points) grid.moveOwner[grid.index(x, y) * 2 + 0] = bar.index + 1;
  }
}

export function routeViewT0(input: ViewInput, ctx: T0Context): ViewResult {
  const { geo } = ctx;
  const reqs = armRequestsT0(input.level, ctx);
  const grid = buildGridT0(input, ctx);
  const trunk = input.trunkSharing === true;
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
  const requestFor = (r: ArmRequest, withAlt: boolean, fan = false): RouteRequest => {
    const bar = r.bar as T0Bar;
    return {
      starts: fan ? fanStartsFor(r, withAlt) : startsFor(r, withAlt),
      bendCap: input.bendCap,
      barIndex: bar.index,
      barX: bar.x,
      barTop: bar.yTop,
      barBot: bar.yBot,
      octilinear: true,
      goalPoints: bar.points.map(([x, y]) => grid.index(x, y)),
      goalFamily: FAM_D2,
      trunk,
      heuristicWeight: T0_HEURISTIC_WEIGHT,
    };
  };

  let order = sorted.map((r) => r.id);
  const cap = input.expansionCap;
  const widen = new Set<string>();
  let fanSet: Set<string> = new Set();
  /** Every arm that failed in any pass so far: the fan retry gives each of them a cleared-grid second chance
   *  (union, not just the best pass's failures — an arm that failed early but recovered later still needs the
   *  retry, since the later passes fill the tracks around it again). */
  const everFailed = new Set<string>();
  let best: { routed: Map<string, RoutedArm>; failed: Map<string, string>; passes: number; timedOut: boolean; expMax: number } | null = null;
  let bestTiming = { avg: 0, max: 0 };
  let bestAttemptMax = 0;

  // Plan passes (§4.6): shortest-first, then ONE rip-up pass. The extra iteration is the departure-fan retry:
  // it runs only when failures remain and routes ONLY the failed arms with the wider fan. Successful arms
  // re-route with their original starts; a non-improving pass is discarded by best-pass selection, so accepted
  // paths never change (geometry byte-stability for every topology that already routed).
  for (let pass = 0; pass < T0_PASSES + 1; pass++) {
    if (pass === T0_PASSES) {
      if (!best || best.failed.size === 0 || best.timedOut) break;
      fanSet = everFailed;
    }
    grid.resetDynamic();
    markBarsDynamic(grid, ctx.bars);
    const routed = new Map<string, RoutedArm>();
    const failed = new Map<string, string>();
    let expMax = 0;
    let attemptMax = 0;
    let timedOut = false;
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
      markPath(grid, outcome.points, outcome.moves, (req.bar as T0Bar).index + 1);
    }
    if (!best || failed.size < best.failed.size || (timedOut && !best.timedOut)) {
      best = { routed, failed, passes: pass, timedOut, expMax };
      bestTiming = { avg: times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0, max: times.length ? Math.max(...times) : 0 };
      bestAttemptMax = attemptMax;
    }
    if (timedOut || failed.size === 0) break;
    // Rip-up-and-reroute (the only pass after the first): failed arms first, station arms may leave the other side.
    const failedIds = order.filter((id) => failed.has(id));
    const okIds = order.filter((id) => !failed.has(id));
    for (const id of failedIds) if (reqById.get(id)!.station !== null) widen.add(id);
    order = [...failedIds, ...okIds];
  }

  const b = best!;
  const armsOut = sorted.filter((r) => b.routed.has(r.id)).map((r) => b.routed.get(r.id)!);
  const octoArms: OctoArm[] = armsOut.map((a) => {
    const req = reqById.get(a.id)!;
    return {
      id: a.id,
      routeId: a.routeId,
      station: a.station,
      bar: a.bar as T0Bar,
      corners: a.corners,
      angles: a.angles,
      start: a.corners[0],
      ownTick: req.ownTick,
    };
  });
  const octoInput: OctoInput = {
    laneYs: geo.lanes.map((l) => l.y),
    laneIndexOfY: geo.laneIndexOfY,
    laneRouteIds: geo.lanes.map((l) => l.routeId),
    bars: ctx.bars,
    arms: octoArms,
    ticks: viewTicks(input),
    labelBoxes: viewLabelBoxes(input),
    bendCap: input.bendCap ?? BEND_CAP,
    trunk,
  };
  const post = b.timedOut
    ? { violations: [] as string[], crossings: [], crossingsByArm: new Map<string, number>(), hops: [], armHops: [], trunkOverlaps: 0, junctions: 0 }
    : postCheckOcto(octoInput);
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
    armMs: bestTiming,
    expansionsAttemptMax: bestAttemptMax,
    trunkOverlaps: post.trunkOverlaps,
    junctions: post.junctions,
  };
}
