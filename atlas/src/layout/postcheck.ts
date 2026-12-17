// Independent post-checks on routed geometry (STRATEGY §5.4, plan §4.6 "Post-checks"). These re-derive every
// property from the emitted corners, not from the router's bookkeeping. Any violation fails the tier.

import { BEND_CAP, MIN_SEPARATION, TICK_HALF } from "./constants";
import type { Geometry, GBar } from "./geometry";
import { hSegHitsBox, vSegHitsBox, type Box } from "./shapes";

export type Pt = [number, number];

export interface CheckArm {
  id: string;
  routeId: string;
  station: string | null;
  bar: GBar;
  corners: Pt[];
  angles: number[];
  /** Expected first point: tick end (station) or lane anchor (lane). */
  start: Pt;
  ownTick: { x: number; y: number } | null;
}

export interface CheckTick {
  station: string;
  x: number;
  y: number;
}

export interface Crossing {
  x: number;
  y: number;
  arms: [string, string];
}

export interface LaneHop {
  lane: number;
  x: number;
  by: "arm" | "bar";
  ref: string;
}

export interface PostInput {
  geo: Geometry;
  bendCap?: number;
  /** Trunk sharing (V2 default): identical-line overlaps of same-bar arms and their corner junctions are accepted. */
  trunk?: boolean;
  arms: CheckArm[];
  /** Ticks of every station drawn in this view (empty in the lane view). */
  ticks: CheckTick[];
  /** Label boxes in this view (station labels: station view only; bar labels: both views). */
  labelBoxes: Box[];
}

export interface PostResult {
  violations: string[];
  crossings: Crossing[];
  /** Crossing count per arm id. */
  crossingsByArm: Map<string, number>;
  hops: LaneHop[];
  /** Hop-break records (contract addendum #2): every crossing this arm makes, with the mark it yields to.
   *  Order here is discovery order; the payload sorts per arm in path order (see layout/index.ts toPayload). */
  armHops: ArmHopRec[];
  /** Trunk mode: identical-line overlaps accepted by the exemption. */
  trunkOverlaps: number;
  /** Trunk mode: corner junctions accepted by the exemption. */
  junctions: number;
}

/**
 * One hop-break record, pre-payload: which arm breaks, where, against what (payload.ts PayloadArmHop,
 * contract addendum #2). `seg`/`along` order the hops along the breaking arm's path: segment index, then
 * distance from the segment start. All coordinates are integers (multiples of 4 on 45° crossings).
 */
export interface ArmHopRec {
  arm: string;
  x: number;
  y: number;
  with: string;
  kind: "lane" | "bar" | "arm";
  seg: number;
  along: number;
}

interface Seg {
  arm: string;
  i: number; // segment index within arm
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  horizontal: boolean;
}

export function postCheck(input: PostInput): PostResult {
  const { geo } = input;
  const violations: string[] = [];
  const laneYs = geo.lanes.map((l) => l.y);
  const laneYSet = new Set(laneYs);
  const crossings: Crossing[] = [];
  const crossingsByArm = new Map<string, number>();
  const hops: LaneHop[] = [];
  const armHops: ArmHopRec[] = [];
  let trunkOverlaps = 0;
  let junctions = 0;
  const armById = new Map(input.arms.map((a) => [a.id, a]));
  for (const arm of input.arms) crossingsByArm.set(arm.id, 0);

  // Lane order equals numbering (checked once for the whole layout).
  for (let i = 1; i < geo.lanes.length; i++) {
    if (!(geo.lanes[i].y > geo.lanes[i - 1].y) || geo.lanes[i].routeId <= geo.lanes[i - 1].routeId) {
      violations.push(`lane-order: ${geo.lanes[i - 1].routeId} above ${geo.lanes[i].routeId} is not numbering order`);
    }
  }

  const segs: Seg[] = [];
  for (const arm of input.arms) {
    const c = arm.corners;
    if (c.length < 2) {
      violations.push(`${arm.id}: fewer than two corners`);
      continue;
    }
    const bends = c.length - 2;
    const cap = input.bendCap ?? BEND_CAP;
    if (bends > cap) violations.push(`${arm.id}: ${bends} bends over cap ${cap}`);
    if (c[0][0] !== arm.start[0] || c[0][1] !== arm.start[1]) violations.push(`${arm.id}: does not start at its anchor`);
    for (let i = 0; i < c.length - 1; i++) {
      const [x0, y0] = c[i], [x1, y1] = c[i + 1];
      const horizontal = y0 === y1;
      const vertical = x0 === x1;
      if (horizontal === vertical) {
        violations.push(`${arm.id}: segment ${i} is not axis-aligned or has zero length`);
        continue;
      }
      const angle = horizontal ? 0 : 90;
      if (Math.abs(arm.angles[i] - angle) > 0.01) violations.push(`${arm.id}: segment ${i} angle ${arm.angles[i]} is not ${angle}`);
      if (i > 0) {
        const pHoriz = c[i - 1][1] === c[i][1];
        if (pHoriz === horizontal) violations.push(`${arm.id}: consecutive collinear corners at ${i}`);
      }
      segs.push({ arm: arm.id, i, x0, y0, x1, y1, horizontal });
    }
    // Leaves the station/lane vertically, meets the bar horizontally at a channel point.
    const first = c[0], second = c[1];
    if (first[0] !== second[0]) violations.push(`${arm.id}: first segment is not vertical`);
    const last = c[c.length - 1], prev = c[c.length - 2];
    if (last[0] !== arm.bar.x || prev[1] !== last[1]) violations.push(`${arm.id}: does not meet bar ${arm.bar.id} at a right angle`);
    if (!(last[1] > arm.bar.yTop && last[1] < arm.bar.yBot) || laneYSet.has(last[1])) {
      violations.push(`${arm.id}: meets bar ${arm.bar.id} on a lane row or outside its span`);
    }
    if (arm.ownTick) {
      // The first segment must run away from its own tick.
      const away = second[1] < arm.ownTick.y - TICK_HALF || second[1] > arm.ownTick.y + TICK_HALF;
      if (!away) violations.push(`${arm.id}: first segment runs into its own tick`);
    }
  }

  // Per-arm obstacle clearance.
  const bySeg = segs;
  for (const s of bySeg) {
    const arm = input.arms.find((a) => a.id === s.arm)!;
    const isLast = s.i === arm.corners.length - 2;
    const lo = Math.min(s.x0, s.x1), hi = Math.max(s.x0, s.x1);
    const ylo = Math.min(s.y0, s.y1), yhi = Math.max(s.y0, s.y1);
    // label boxes
    for (const box of input.labelBoxes) {
      const hit = s.horizontal ? hSegHitsBox(s.y0, lo, hi, box) : vSegHitsBox(s.x0, ylo, yhi, box);
      if (hit) violations.push(`${s.arm}: segment ${s.i} crosses a label box`);
    }
    // ticks
    for (const t of input.ticks) {
      const box: Box = { x0: t.x, y0: t.y - TICK_HALF, x1: t.x, y1: t.y + TICK_HALF };
      const hit = s.horizontal ? hSegHitsBox(s.y0, lo, hi, box) : vSegHitsBox(s.x0, ylo, yhi, box);
      if (!hit) continue;
      if (arm.ownTick && t.x === arm.ownTick.x && t.y === arm.ownTick.y) continue; // handled by ownTick rule
      violations.push(`${s.arm}: segment ${s.i} crosses the tick of ${t.station}`);
    }
    if (arm.ownTick && !(s.i === 0)) {
      const box: Box = { x0: arm.ownTick.x, y0: arm.ownTick.y - TICK_HALF, x1: arm.ownTick.x, y1: arm.ownTick.y + TICK_HALF };
      const hit = s.horizontal ? hSegHitsBox(s.y0, lo, hi, box) : vSegHitsBox(s.x0, ylo, yhi, box);
      if (hit) violations.push(`${s.arm}: segment ${s.i} re-enters its own tick`);
    }
    // foreign and own bars
    for (const bar of geo.bars) {
      const own = bar.id === arm.bar.id;
      if (own && isLast && s.horizontal) {
        // Final segment: may touch the bar only at its endpoint (x = bar.x).
        const endsAtBar = (hi === bar.x && lo < bar.x) || (lo === bar.x && hi > bar.x);
        if (!endsAtBar || s.y0 < bar.yTop || s.y0 > bar.yBot) violations.push(`${s.arm}: final segment does not meet its bar at its endpoint`);
        continue;
      }
      const hit = s.horizontal
        ? s.y0 >= bar.yTop && s.y0 <= bar.yBot && lo <= bar.x && bar.x <= hi
        : s.x0 === bar.x && Math.max(ylo, bar.yTop) <= Math.min(yhi, bar.yBot);
      if (!hit) continue;
      if (own || !s.horizontal) {
        // The arm's own bar is entered, never crossed; a colinear passage along a bar is merging, not crossing.
        violations.push(`${s.arm}: segment ${s.i} crosses ${own ? "its own" : "foreign"} bar ${bar.id}`);
        continue;
      }
      // Cross-allowed (concept amendment 2026-12-01): a strictly interior perpendicular crossing of a foreign
      // bar is a hop (this arm breaks; the bar is continuous). Touches at corners, endpoints or bar ends are
      // still violations — a corner touch reads as a junction, and no arm may be crossed at its entry point.
      const px = bar.x;
      const interior = px > lo && px < hi && s.y0 > bar.yTop && s.y0 < bar.yBot && !armHasCorner(input.arms, px, s.y0);
      if (interior) {
        armHops.push({ arm: s.arm, x: px, y: s.y0, with: bar.id, kind: "bar", seg: s.i, along: Math.abs(px - s.x0) });
      } else {
        violations.push(`${s.arm}: segment ${s.i} crosses foreign bar ${bar.id}`);
      }
    }
    // lanes: never along a lane; vertical crossings are hops.
    if (s.horizontal && laneYSet.has(s.y0)) violations.push(`${s.arm}: horizontal segment ${s.i} runs along a lane`);
    if (!s.horizontal) {
      for (const ly of laneYs) {
        if (ly === ylo || ly === yhi) {
          violations.push(`${s.arm}: vertical segment ${s.i} ends on a lane row`);
        } else if (ly > ylo && ly < yhi) {
          hops.push({ lane: geo.laneIndexOfY.get(ly)!, x: s.x0, by: "arm", ref: s.arm });
          // Hop-break record (addendum #2): the arm yields to the lane it crosses (lanes outrank arms).
          armHops.push({ arm: s.arm, x: s.x0, y: ly, with: geo.lanes[geo.laneIndexOfY.get(ly)!].routeId, kind: "lane", seg: s.i, along: Math.abs(ly - s.y0) });
        }
      }
    }
  }

  // Bars cross intermediate lanes: those crossings are hops too.
  for (const bar of geo.bars) {
    for (let idx = bar.a + 1; idx < bar.z; idx++) {
      const ly = geo.lanes[idx].y;
      if (laneYSet.has(ly)) hops.push({ lane: idx, x: bar.x, by: "bar", ref: bar.id });
    }
  }

  // Separation and crossings between arms.
  const isFinalSeg = (sg: Seg) => sg.i === armById.get(sg.arm)!.corners.length - 2;
  const sameBarTrunk = (s: Seg, t: Seg) =>
    input.trunk === true && armById.get(s.arm)!.bar.id === armById.get(t.arm)!.bar.id && !isFinalSeg(s) && !isFinalSeg(t);
  for (let a = 0; a < bySeg.length; a++) {
    for (let b = a + 1; b < bySeg.length; b++) {
      const s = bySeg[a], t = bySeg[b];
      if (s.arm === t.arm) {
        if (segmentsTouch(s, t)) violations.push(`${s.arm}: self-intersection between segments ${s.i} and ${t.i}`);
        continue;
      }
      if (s.horizontal === t.horizontal) {
        const dist = s.horizontal ? Math.abs(s.y0 - t.y0) : Math.abs(s.x0 - t.x0);
        const ov = s.horizontal ? overlap1d(s.x0, s.x1, t.x0, t.x1) : overlap1d(s.y0, s.y1, t.y0, t.y1);
        if (dist < MIN_SEPARATION && ov) {
          if (dist === 0 && sameBarTrunk(s, t)) trunkOverlaps++;
          else violations.push(`separation: ${s.arm} and ${t.arm} parallel within ${MIN_SEPARATION}px`);
        }
        continue;
      }
      const h = s.horizontal ? s : t;
      const v = s.horizontal ? t : s;
      const px = v.x0, py = h.y0;
      const onH = px >= Math.min(h.x0, h.x1) && px <= Math.max(h.x0, h.x1);
      const onV = py >= Math.min(v.y0, v.y1) && py <= Math.max(v.y0, v.y1);
      if (!(onH && onV)) continue;
      const cornerA = isCornerOrEnd(input.arms, h.arm, px, py) || isCornerOrEnd(input.arms, v.arm, px, py);
      if (cornerA) {
        if (sameBarTrunk(h, v) && junctionAt(armById, h, v, px, py)) {
          junctions++;
          continue;
        }
        violations.push(`separation: ${h.arm} and ${v.arm} touch at a corner or endpoint (${px},${py})`);
        continue;
      }
      crossings.push({ x: px, y: py, arms: [h.arm, v.arm].sort() as [string, string] });
      crossingsByArm.set(h.arm, (crossingsByArm.get(h.arm) ?? 0) + 1);
      crossingsByArm.set(v.arm, (crossingsByArm.get(v.arm) ?? 0) + 1);
      // Hop-break assignment (contract addendum #2): the later-drawn arm (greater id, payload order) breaks.
      const breakerIsH = v.arm < h.arm; // greater id yields
      const br = breakerIsH ? h : v;
      const other = breakerIsH ? v.arm : h.arm;
      armHops.push({
        arm: br.arm, x: px, y: py, with: other, kind: "arm", seg: br.i,
        along: br.horizontal ? Math.abs(px - br.x0) : Math.abs(py - br.y0),
      });
    }
  }

  crossings.sort((p, q) => p.y - q.y || p.x - q.x || (p.arms[0] < q.arms[0] ? -1 : p.arms[0] > q.arms[0] ? 1 : 0));
  return { violations, crossings, crossingsByArm, hops, armHops, trunkOverlaps, junctions };
}

/**
 * Trunk junction (V1 orthogonal): the touch point is a corner of one arm whose adjacent segment runs along the other
 * arm's segment (identical line, overlapping), i.e. the shared trunk begins or ends there.
 */
function junctionAt(armById: Map<string, CheckArm>, h: Seg, v: Seg, px: number, py: number): boolean {
  for (const [x, other] of [[h, v], [v, h]] as [Seg, Seg][]) {
    const arm = armById.get(x.arm)!;
    const c = arm.corners;
    for (let k = 1; k < c.length - 1; k++) {
      if (c[k][0] !== px || c[k][1] !== py) continue;
      if (x.i !== k - 1 && x.i !== k) continue; // x is one of the two segments meeting at corner k
      const seg = neighbourSeg(arm, x.i === k - 1 ? k : k - 1);
      if (!seg || seg.horizontal !== other.horizontal) continue;
      const lineSame = seg.horizontal ? seg.y0 === other.y0 : seg.x0 === other.x0;
      const ov = seg.horizontal ? overlap1d(seg.x0, seg.x1, other.x0, other.x1) : overlap1d(seg.y0, seg.y1, other.y0, other.y1);
      if (lineSame && ov) return true;
    }
  }
  return false;
}

function neighbourSeg(arm: CheckArm, i: number): { horizontal: boolean; x0: number; y0: number; x1: number; y1: number } | null {
  if (i < 0 || i >= arm.corners.length - 1) return null;
  const [x0, y0] = arm.corners[i], [x1, y1] = arm.corners[i + 1];
  return { horizontal: y0 === y1, x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

function overlap1d(a0: number, a1: number, b0: number, b1: number): boolean {
  return Math.max(Math.min(a0, a1), Math.min(b0, b1)) <= Math.min(Math.max(a0, a1), Math.max(b0, b1));
}

function isCornerOrEnd(arms: CheckArm[], id: string, x: number, y: number): boolean {
  const arm = arms.find((a) => a.id === id)!;
  return arm.corners.some(([cx, cy]) => cx === x && cy === y);
}

/** True when ANY routed arm has a corner or endpoint at (x,y): a touch there reads as a junction, never a hop. */
function armHasCorner(arms: CheckArm[], x: number, y: number): boolean {
  return arms.some((a) => a.corners.some(([cx, cy]) => cx === x && cy === y));
}

/** Non-adjacent segments of one arm must not touch (adjacent ones share a corner by construction). */
function segmentsTouch(s: Seg, t: Seg): boolean {
  if (Math.abs(s.i - t.i) <= 1) return false;
  if (s.horizontal === t.horizontal) {
    if (s.horizontal) return s.y0 === t.y0 && overlap1d(s.x0, s.x1, t.x0, t.x1);
    return s.x0 === t.x0 && overlap1d(s.y0, s.y1, t.y0, t.y1);
  }
  const h = s.horizontal ? s : t, v = s.horizontal ? t : s;
  return v.x0 >= Math.min(h.x0, h.x1) && v.x0 <= Math.max(h.x0, h.x1) && h.y0 >= Math.min(v.y0, v.y1) && h.y0 <= Math.max(v.y0, v.y1);
}

