// Octilinear post-checks (T0, STRATEGY §4.6 / §5.4). Every property is re-derived from the emitted corners with
// exact integer geometry. Nothing here reads the router's occupancy. Families: H (0°), V (90°), D1 (SE/NW, 45°),
// D2 (NE/SW, 45°). Angle = acute angle against the horizontal: 0 / 90 / 45.
//
// Checks: angle set (0/45/90 within 0.01), bends ≤ cap, first segment vertical (leaves its tick), final segment
// perpendicular to its 45° bar and meets it at a bar lattice point, zero arm–label / arm–tick intersections,
// lanes crossed only vertically (hop recorded), and the 8px separation of parallel segments. Cross-allowed
// (concept amendment 2026-12-01): every strictly interior crossing of two non-parallel segments is a recorded
// crossing (right-angle or 45°), and a D2 arm may cross a foreign 45° bar at a cell centre — both become hop
// breaks, not violations. Still banned: corner/endpoint touches, colinear overlap (outside approved trunks),
// parallel runs closer than 8px, the arm's own bar away from its entry point, and foreign-bar contact at
// corners or bar endpoints. The only other exemption: identical-line overlap of two arms of the same bar in
// trunk mode, and never on a final approach.

import { MIN_SEPARATION, TICK_HALF } from "./constants";
import { segHitsBox, type Box, type Seg } from "./shapes";
import type { ArmHopRec, Crossing, LaneHop, Pt } from "./postcheck";

export const FAM_H = 0;
export const FAM_V = 1;
export const FAM_D1 = 2;
export const FAM_D2 = 3;

export interface OctoBar {
  id: string;
  /** Index among bars drawn (interchange order). */
  index: number;
  /** Diagonal bar from points[0] (top-left) to points[3] (bottom-right); all four are lattice points. */
  points: Pt[];
  /** First and last lane index of the span. */
  a: number;
  z: number;
  x: number;
}

export interface OctoArm {
  id: string;
  routeId: string;
  station: string | null;
  bar: OctoBar;
  corners: Pt[];
  angles: number[];
  /** Expected first point: tick end (station) or lane anchor (lane). */
  start: Pt;
  ownTick: { x: number; y: number } | null;
}

export interface OctoTick {
  station: string;
  x: number;
  y: number;
}

export interface OctoInput {
  /** Lane rows (y) in numbering order. */
  laneYs: number[];
  laneIndexOfY: Map<number, number>;
  /** Route id of each lane, by lane index (for hop-break records). */
  laneRouteIds: string[];
  bars: OctoBar[];
  arms: OctoArm[];
  ticks: OctoTick[];
  labelBoxes: Box[];
  bendCap: number;
  /** Trunk sharing (experimental) is on: identical-line overlap of same-bar arms is exempt, nothing else. */
  trunk: boolean;
}

export interface OctoResult {
  violations: string[];
  crossings: Crossing[];
  crossingsByArm: Map<string, number>;
  hops: LaneHop[];
  /** Hop-break records (contract addendum #2), discovery order; the payload sorts per arm in path order. */
  armHops: ArmHopRec[];
  /** Trunk mode only: identical-line overlaps of same-bar arms that the exemption accepted. */
  trunkOverlaps: number;
  /** Trunk mode only: corner junctions where an arm joins a same-bar trunk, accepted by the exemption. */
  junctions: number;
}

const EXPECT_ANGLE = [0, 90, 45, 45];

interface S {
  owner: string;
  arm: OctoArm | null;
  bar: OctoBar | null;
  i: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fam: number;
  isFinal: boolean;
}

function famOf(dx: number, dy: number): number {
  if (dy === 0 && dx !== 0) return FAM_H;
  if (dx === 0 && dy !== 0) return FAM_V;
  if (dx === dy && dx !== 0) return FAM_D1;
  if (dx === -dy && dx !== 0) return FAM_D2;
  return -1;
}

/** Position along the line direction, for overlap tests. D1 is along x+y; D2 along x−y. */
function along(f: number, x: number, y: number): number {
  if (f === FAM_H) return x;
  if (f === FAM_V) return y;
  if (f === FAM_D1) return x + y;
  return x - y;
}

/** Line key: H→y, V→x, D1→x−y, D2→x+y. Two lines of one family are at distance |Δkey| (orthogonal) or |Δkey|/√2 (diagonal). */
function lineKey(f: number, x: number, y: number): number {
  if (f === FAM_H) return y;
  if (f === FAM_V) return x;
  if (f === FAM_D1) return x - y;
  return x + y;
}

/** True when the perpendicular distance between two parallel lines is below the separation rule. */
function tooClose(f: number, dk: number): boolean {
  if (f === FAM_H || f === FAM_V) return Math.abs(dk) < MIN_SEPARATION;
  return dk * dk < 2 * MIN_SEPARATION * MIN_SEPARATION; // distance = |dk| / √2 < 8
}

interface Hit {
  x: number;
  y: number;
  /** Strictly inside both segments. */
  interior: boolean;
}

/** Intersection of two non-parallel segments (integer exact). Null when disjoint. */
function hit(a: S, b: S): Hit | null {
  const rx = a.x1 - a.x0, ry = a.y1 - a.y0;
  const sx = b.x1 - b.x0, sy = b.y1 - b.y0;
  let den = rx * sy - ry * sx;
  if (den === 0) return null;
  const qpx = b.x0 - a.x0, qpy = b.y0 - a.y0;
  let tn = qpx * sy - qpy * sx;
  let un = qpx * ry - qpy * rx;
  if (den < 0) {
    den = -den;
    tn = -tn;
    un = -un;
  }
  if (tn < 0 || tn > den || un < 0 || un > den) return null;
  return {
    x: a.x0 + (rx * tn) / den,
    y: a.y0 + (ry * tn) / den,
    interior: tn > 0 && tn < den && un > 0 && un < den,
  };
}

function overlapLen(a: S, b: S): number {
  const a0 = along(a.fam, a.x0, a.y0), a1 = along(a.fam, a.x1, a.y1);
  const b0 = along(b.fam, b.x0, b.y0), b1 = along(b.fam, b.x1, b.y1);
  return Math.min(Math.max(a0, a1), Math.max(b0, b1)) - Math.max(Math.min(a0, a1), Math.min(b0, b1));
}

const fmt = (x: number, y: number) => `(${x},${y})`;

export function postCheckOcto(input: OctoInput): OctoResult {
  const violations: string[] = [];
  const crossings: Crossing[] = [];
  const crossingsByArm = new Map<string, number>();
  const hops: LaneHop[] = [];
  const armHops: ArmHopRec[] = [];
  let trunkOverlaps = 0;
  let junctions = 0;
  const laneSet = new Set(input.laneYs);
  for (const arm of input.arms) crossingsByArm.set(arm.id, 0);

  // Lane order equals numbering: rows strictly increasing, as drawn.
  for (let i = 1; i < input.laneYs.length; i++) {
    if (!(input.laneYs[i] > input.laneYs[i - 1])) violations.push(`lane-order: row ${i} is not below row ${i - 1}`);
  }

  // Build segments and check per-arm structure.
  const segs: S[] = [];
  for (const arm of input.arms) {
    const c = arm.corners;
    if (c.length < 2) {
      violations.push(`${arm.id}: fewer than two corners`);
      continue;
    }
    const bends = c.length - 2;
    if (bends > input.bendCap) violations.push(`${arm.id}: ${bends} bends over cap ${input.bendCap}`);
    if (arm.angles.length !== c.length - 1) violations.push(`${arm.id}: ${arm.angles.length} angles for ${c.length - 1} segments`);
    if (c[0][0] !== arm.start[0] || c[0][1] !== arm.start[1]) violations.push(`${arm.id}: does not start at its anchor`);
    const local: S[] = [];
    for (let i = 0; i < c.length - 1; i++) {
      const [x0, y0] = c[i], [x1, y1] = c[i + 1];
      const fam = famOf(x1 - x0, y1 - y0);
      if (fam < 0) {
        violations.push(`${arm.id}: segment ${i} is not 0°, 45° or 90° (or has zero length)`);
        continue;
      }
      const expect = EXPECT_ANGLE[fam];
      if (arm.angles[i] === undefined || Math.abs(arm.angles[i] - expect) > 0.01) {
        violations.push(`${arm.id}: segment ${i} angle ${arm.angles[i]} is not ${expect}`);
      }
      if (i > 0 && local[i - 1] && local[i - 1].fam === fam) {
        violations.push(`${arm.id}: consecutive collinear corners at ${i}`);
      }
      local.push({ owner: arm.id, arm, bar: null, i, x0, y0, x1, y1, fam, isFinal: i === c.length - 2 });
    }
    segs.push(...local);
    if (local.length === 0) continue;
    // Leaves its station/lane vertically (first segment), and runs away from its own tick.
    if (local[0].fam !== FAM_V) violations.push(`${arm.id}: first segment is not vertical`);
    if (arm.ownTick && c.length > 1) {
      const second = c[1];
      const away = second[1] < arm.ownTick.y - TICK_HALF || second[1] > arm.ownTick.y + TICK_HALF;
      if (!away) violations.push(`${arm.id}: first segment runs into its own tick`);
    }
    // Final segment: perpendicular to the 45° bar, meeting it at one of its lattice points.
    const last = c[c.length - 1];
    const onBar = arm.bar.points.some(([px, py]) => px === last[0] && py === last[1]);
    if (!onBar) violations.push(`${arm.id}: does not end on a lattice point of its bar ${arm.bar.id}`);
    if (local[local.length - 1].fam !== FAM_D2) violations.push(`${arm.id}: final segment is not perpendicular to bar ${arm.bar.id}`);
    if (laneSet.has(last[1])) violations.push(`${arm.id}: meets bar ${arm.bar.id} on a lane row`);
  }

  // Bars as segments (for separation and obstacle checks).
  const barSegs: S[] = [];
  for (const bar of input.bars) {
    const [p0, , , p3] = bar.points;
    barSegs.push({ owner: `bar:${bar.id}`, arm: null, bar, i: 0, x0: p0[0], y0: p0[1], x1: p3[0], y1: p3[1], fam: FAM_D1, isFinal: false });
    for (const y of input.laneYs) {
      if (y > Math.min(p0[1], p3[1]) && y < Math.max(p0[1], p3[1])) violations.push(`bar ${bar.id} crosses lane row ${y}`);
    }
  }

  // Per-segment obstacles, lanes and bars.
  for (const s of segs) {
    const arm = s.arm!;
    const seg: Seg = { x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1 };
    for (const box of input.labelBoxes) {
      if (segHitsBox(seg, box)) violations.push(`${s.owner}: segment ${s.i} crosses a label box`);
    }
    for (const t of input.ticks) {
      const tickBox: Box = { x0: t.x, y0: t.y - TICK_HALF, x1: t.x, y1: t.y + TICK_HALF };
      if (!segHitsBox(seg, tickBox)) continue;
      const own = arm.ownTick !== null && t.x === arm.ownTick.x && t.y === arm.ownTick.y;
      if (own) {
        if (s.i !== 0) violations.push(`${s.owner}: segment ${s.i} re-enters its own tick`);
        continue;
      }
      violations.push(`${s.owner}: segment ${s.i} crosses the tick of ${t.station}`);
    }
    for (const b of barSegs) {
      const bar = b.bar!;
      const own = bar.id === arm.bar.id;
      const h = hit(s, b);
      if (s.fam === b.fam) {
        // Parallel to a bar: overlap or closeness is a separation failure (no trunk exemption for bars).
        const ov = overlapLen(s, b);
        const dk = lineKey(s.fam, s.x0, s.y0) - lineKey(b.fam, b.x0, b.y0);
        if (ov > 0 && (dk === 0 || tooClose(s.fam, dk))) violations.push(`${s.owner}: segment ${s.i} runs parallel to bar ${bar.id} within ${MIN_SEPARATION}px`);
        continue;
      }
      if (!h) continue;
      if (own && s.isFinal && h.x === arm.corners[arm.corners.length - 1][0] && h.y === arm.corners[arm.corners.length - 1][1]) continue;
      // Cross-allowed (concept amendment 2026-12-01): a D2 arm crosses a FOREIGN 45° bar at right angles, at a
      // cell centre, strictly inside both — a hop (this arm breaks; the bar is continuous). Everything else —
      // the arm's own bar, touches at corners or bar endpoints, parallel passages — stays a violation.
      if (!own && s.fam === FAM_D2 && h.interior) {
        armHops.push({ arm: s.owner, x: h.x, y: h.y, with: bar.id, kind: "bar", seg: s.i, along: Math.abs(h.x - s.x0) + Math.abs(h.y - s.y0) });
        continue;
      }
      violations.push(`${s.owner}: segment ${s.i} ${own ? "touches its own" : "crosses foreign"} bar ${bar.id} at ${fmt(h.x, h.y)}`);
    }
    // Lanes: never along a lane, never touching one diagonally, vertical crossings are hops.
    if (s.fam === FAM_H && laneSet.has(s.y0)) violations.push(`${s.owner}: horizontal segment ${s.i} runs along a lane`);
    if (s.fam === FAM_D1 || s.fam === FAM_D2) {
      if (laneSet.has(s.y0) || laneSet.has(s.y1)) violations.push(`${s.owner}: diagonal segment ${s.i} touches a lane row`);
    }
    if (s.fam === FAM_V) {
      const lo = Math.min(s.y0, s.y1), hi = Math.max(s.y0, s.y1);
      for (const ly of input.laneYs) {
        if (ly === lo || ly === hi) violations.push(`${s.owner}: vertical segment ${s.i} ends on a lane row`);
        else if (ly > lo && ly < hi) {
          const laneIdx = input.laneIndexOfY.get(ly)!;
          hops.push({ lane: laneIdx, x: s.x0, by: "arm", ref: s.owner });
          // Hop-break record (addendum #2): the arm yields to the lane it crosses (lanes outrank arms).
          armHops.push({ arm: s.owner, x: s.x0, y: ly, with: input.laneRouteIds[laneIdx], kind: "lane", seg: s.i, along: Math.abs(ly - s.y0) });
        }
      }
    }
  }

  // Pairwise: arm against arm (same arm: non-adjacent segments must not meet).
  const armSegs = new Map<string, S[]>();
  for (const sg of segs) {
    const list = armSegs.get(sg.owner) ?? [];
    list.push(sg);
    armSegs.set(sg.owner, list);
  }
  for (let a = 0; a < segs.length; a++) {
    for (let b = a + 1; b < segs.length; b++) {
      const s = segs[a], t = segs[b];
      if (s.owner === t.owner) {
        if (Math.abs(s.i - t.i) <= 1) continue; // adjacent: they share the corner by construction
        if (s.fam === t.fam) {
          const dk = lineKey(s.fam, s.x0, s.y0) - lineKey(t.fam, t.x0, t.y0);
          const ov = overlapLen(s, t);
          if (ov > 0 && (dk === 0 || tooClose(s.fam, dk))) violations.push(`${s.owner}: segments ${s.i} and ${t.i} run parallel within ${MIN_SEPARATION}px`);
          else if (ov === 0 && dk === 0 && touchesParallel(s, t)) violations.push(`${s.owner}: segments ${s.i} and ${t.i} meet`);
        } else if (hit(s, t)) {
          violations.push(`${s.owner}: segments ${s.i} and ${t.i} meet`);
        }
        continue;
      }
      if (s.fam === t.fam) {
        const ov = overlapLen(s, t);
        const dk = lineKey(s.fam, s.x0, s.y0) - lineKey(t.fam, t.x0, t.y0);
        if (ov > 0 && dk === 0) {
          const exempt = input.trunk && s.arm!.bar.id === t.arm!.bar.id && !s.isFinal && !t.isFinal;
          if (!exempt) violations.push(`separation: ${s.owner} and ${t.owner} overlap on one line`);
          else trunkOverlaps++;
        } else if (ov > 0 && tooClose(s.fam, dk)) {
          violations.push(`separation: ${s.owner} and ${t.owner} parallel within ${MIN_SEPARATION}px`);
        } else if (ov === 0 && dk === 0 && touchesParallel(s, t)) {
          violations.push(`separation: ${s.owner} and ${t.owner} touch end to end`);
        }
        continue;
      }
      const h = hit(s, t);
      if (!h) continue;
      if (h.interior) {
        // Cross-allowed (concept amendment 2026-12-01): every strictly interior crossing of two non-parallel
        // segments is a recorded crossing — perpendicular (H×V, D1×D2) or 45° (D×H/D×V, at a lattice point).
        crossings.push({ x: h.x, y: h.y, arms: [s.owner, t.owner].sort() as [string, string] });
        crossingsByArm.set(s.owner, (crossingsByArm.get(s.owner) ?? 0) + 1);
        crossingsByArm.set(t.owner, (crossingsByArm.get(t.owner) ?? 0) + 1);
        // Hop-break assignment (contract addendum #2): the later-drawn arm (greater id, payload order) breaks.
        const breaker = t.owner < s.owner ? s : t;
        const other = breaker === s ? t.owner : s.owner;
        armHops.push({
          arm: breaker.owner, x: h.x, y: h.y, with: other, kind: "arm", seg: breaker.i,
          along: Math.abs(h.x - breaker.x0) + Math.abs(h.y - breaker.y0),
        });
      } else if (input.trunk && junctionExempt(s, t, h, armSegs)) {
        junctions++;
      } else {
        violations.push(`separation: ${s.owner} and ${t.owner} meet at ${fmt(h.x, h.y)} without a right-angle crossing`);
      }
    }
  }

  crossings.sort((p, q) => p.y - q.y || p.x - q.x || (p.arms[0] < q.arms[0] ? -1 : p.arms[0] > q.arms[0] ? 1 : 0));
  return { violations, crossings, crossingsByArm, hops, armHops, trunkOverlaps, junctions };
}

/**
 * Trunk junction: a touch at a corner of arm X where X's segment adjacent to that corner runs along the other arm's
 * segment (identical line, overlapping, same bar, neither a final approach). That is where the trunk begins or ends.
 */
function junctionExempt(s: S, t: S, h: Hit, armSegs: Map<string, S[]>): boolean {
  if (!s.arm || !t.arm || s.arm.bar.id !== t.arm.bar.id) return false;
  const pairs: [S, S][] = [
    [s, t],
    [t, s],
  ];
  for (const [x, other] of pairs) {
    if (x.isFinal || other.isFinal) continue;
    const list = armSegs.get(x.owner) ?? [];
    const idx = list.findIndex((q) => q === x);
    // The corner where the touch happens: the endpoint of x shared with its neighbour segments.
    const atCorner = (q: S) => (q.x0 === h.x && q.y0 === h.y) || (q.x1 === h.x && q.y1 === h.y);
    if (!atCorner(x) && !(list[idx - 1] && atCorner(list[idx - 1]))) continue;
    const neighbours = [list[idx - 1], list[idx + 1]].filter((q): q is S => q !== undefined && atCorner(q));
    for (const nb of neighbours) {
      if (nb.isFinal) continue;
      if (nb.fam !== other.fam) continue;
      if (lineKey(nb.fam, nb.x0, nb.y0) !== lineKey(other.fam, other.x0, other.y0)) continue;
      if (overlapLen(nb, other) > 0) return true;
    }
  }
  return false;
}

/** Two collinear parallel segments with no overlapping projection that still share an endpoint. */
function touchesParallel(s: S, t: S): boolean {
  const ends = [[s.x0, s.y0], [s.x1, s.y1]];
  return ends.some(([x, y]) => (t.x0 === x && t.y0 === y) || (t.x1 === x && t.y1 === y));
}
