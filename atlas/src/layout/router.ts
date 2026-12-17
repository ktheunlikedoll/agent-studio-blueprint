// Grid A* for arm routing. One search, two direction sets:
//  - orthogonal (T1): 4 directions, bar = vertical line, goal = horizontal entry (V1 behaviour, unchanged).
//  - octilinear (T0): 8 directions, bar = 45° segment, goal = perpendicular (D2) entry. Diagonal moves cost 14,
//    orthogonal 10, a bundling bonus (−2) for following a same-bar arm at the minimum track or sharing its trunk.
// Diagonal separation: two parallel diagonal moves whose along-projections overlap are closer than 8px when their
// lines are adjacent lattice diagonals (distance 8/√2). The search forbids those (canonical move keys, see
// diagTrackFree). Crossings are allowed (concept amendment 2026-12-01): perpendicular straight passages at a lattice
// point, 45° crossings between diagonal and orthogonal passages, D1×D2 cell-centre crossings, and perpendicular
// crossings of foreign bars — each at COST_CROSS, recorded as hop breaks (see payload.ts addendum #2).
// Deterministic: binary heap ordered by (f, state index); no randomness, no wall-clock except the watchdog.
// Costs: step, bend, lane crossing (hop), perpendicular crossing. Bend cap and expansion cap are hard.

import { BEND_CAP, COST_BEND, COST_BUNDLE, COST_CROSS, COST_DIAG, COST_HOP, COST_STEP, EXPANSION_CAP, GRID } from "./constants";
import { CELL_D1, CELL_D2, FAM_BIT, FAM_D1, FAM_D2, FAM_H, FAM_PERP, FAM_V, OCC_D1, OCC_D2, OCC_H, OCC_T, OCC_V, RouteGrid } from "./grid";

export const DIR_E = 0;
export const DIR_W = 1;
export const DIR_N = 2;
export const DIR_S = 3;
export const DIR_NE = 4;
export const DIR_SE = 5;
export const DIR_SW = 6;
export const DIR_NW = 7;

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, -1, 1, -1, 1, 1, -1];
/** Opposite direction (never reversed). */
const OPP = [1, 0, 3, 2, 6, 7, 4, 5];
/** Family of each direction: E/W horizontal, N/S vertical, SE/NW along x−y, NE/SW along x+y. */
const FAM = [FAM_H, FAM_H, FAM_V, FAM_V, FAM_D2, FAM_D1, FAM_D2, FAM_D1];
/** Minimum cost of an orthogonal step in octilinear mode (the bundling bonus may apply). */
const ORTH_MIN = COST_STEP - COST_BUNDLE;

export interface StartCand {
  p: number;
  dir: number;
}

export interface RouteRequest {
  starts: StartCand[];
  /** Hard bend cap for this search (default BEND_CAP). Diagnostics may raise it; the tier uses the locked cap. */
  bendCap?: number;
  /** Bar index (grid barAt value − 1). */
  barIndex: number;
  /** Orthogonal heuristic band (T1): bar line x, and the top and bottom lane y. */
  barX: number;
  barTop: number;
  barBot: number;
  /** Octilinear search (T0): 8 directions, diagonal families, bundling bonus. */
  octilinear?: boolean;
  /** Octilinear heuristic targets: the bar's lattice points (grid indices). */
  goalPoints?: number[];
  /** Family that enters the bar (T1: horizontal; T0: D2, perpendicular to the D1 bar). */
  goalFamily?: number;
  /** Experimental trunk sharing: arms of the same bar may overlap on identical passages. */
  trunk?: boolean;
  /** Weighted A* factor on the heuristic (1 = plain A*). T0 tuning value; T1 always 1. */
  heuristicWeight?: number;
}

export type RouteOutcome =
  | { ok: true; points: number[]; moves: number[]; expansions: number }
  | { ok: false; reason: "unroutable" | "expansion-cap" | "watchdog" | "no-start"; expansions: number };

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size(): number {
    return this.k.length;
  }
  push(key: number, val: number): void {
    const k = this.k, v = this.v;
    k.push(key);
    v.push(val);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(key, val, k[p], v[p])) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): [number, number] {
    const k = this.k, v = this.v;
    const topK = k[0], topV = v[0];
    const lastK = k.pop()!, lastV = v.pop()!;
    if (k.length > 0) {
      let i = 0;
      const n = k.length;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        let mk = lastK, mv = lastV;
        if (l < n && less(k[l], v[l], mk, mv)) { m = l; mk = k[l]; mv = v[l]; }
        if (r < n && less(k[r], v[r], mk, mv)) { m = r; mk = k[r]; mv = v[r]; }
        if (m === i) break;
        k[i] = k[m];
        v[i] = v[m];
        i = m;
      }
      k[i] = lastK;
      v[i] = lastV;
    }
    return [topK, topV];
  }
}

function less(ak: number, av: number, bk: number, bv: number): boolean {
  return ak < bk || (ak === bk && av < bv);
}

/** Orientation bit for a move direction (orthogonal directions only). */
export function orientBit(dir: number): number {
  return dir <= DIR_W ? OCC_H : OCC_V;
}

export function isHorizontal(dir: number): boolean {
  return dir <= DIR_W;
}

/** Family of a direction: FAM_H, FAM_V, FAM_D1 or FAM_D2. */
export function familyOf(dir: number): number {
  return FAM[dir];
}

/**
 * Octile lower bound (cost units) from grid point p to the nearest goal point (grid indices, parallel arrays of
 * grid columns and rows). Admissible for ORTH_MIN / COST_DIAG.
 */
function octileToGoals(nx: number, p: number, gcol: Int32Array, grow: Int32Array): number {
  const col = p % nx, row = (p - col) / nx;
  let best = Infinity;
  for (let k = 0; k < gcol.length; k++) {
    const dx = Math.abs(col - gcol[k]), dy = Math.abs(row - grow[k]);
    const mn = dx < dy ? dx : dy, mx = dx < dy ? dy : dx;
    const h = ORTH_MIN * (mx - mn) + COST_DIAG * mn;
    if (h < best) best = h;
  }
  return best === Infinity ? 0 : best;
}

/**
 * A diagonal move is keyed by its canonical start (the endpoint with the smaller x). It is free when no other arm
 * (or trunk-sharing arm of the same bar) owns the key, and no adjacent parallel track (keys ±8 in x or y) is owned:
 * those lines are 8/√2 px apart and their along-projections overlap, which breaks the 8px separation rule.
 */
function diagTrackFree(grid: RouteGrid, u: number, fam: number, marker: number, trunk: boolean): boolean {
  const fi = fam - FAM_D1;
  const mo = grid.moveOwner[u * 2 + fi];
  if (mo !== 0 && !(trunk && mo === marker)) return false;
  const nx = grid.nx;
  const col = u % nx, row = (u - col) / nx;
  const ny = grid.ny;
  if (col + 1 < nx && grid.moveOwner[(u + 1) * 2 + fi] !== 0) return false;
  if (col - 1 >= 0 && grid.moveOwner[(u - 1) * 2 + fi] !== 0) return false;
  if (row + 1 < ny && grid.moveOwner[(u + nx) * 2 + fi] !== 0) return false;
  if (row - 1 >= 0 && grid.moveOwner[(u - nx) * 2 + fi] !== 0) return false;
  return true;
}

/**
 * Trunk junction (experimental): an arm may turn at point p when p is a straight passage of exactly one family owned
 * by the same bar, and one of its two moves runs along that passage. The arm then shares the trunk from p onward.
 * A terminal or bend point is never a junction.
 */
function junctionAllowed(grid: RouteGrid, p: number, famIn: number, famOut: number, marker: number): boolean {
  const op = grid.occ[p];
  if (op & OCC_T) return false;
  let fam = -1;
  let count = 0;
  for (let f = 0; f < 4; f++) {
    if (op & FAM_BIT[f]) {
      fam = f;
      count++;
    }
  }
  if (count !== 1) return false;
  if (grid.owner[p * 4 + fam] !== marker) return false;
  return famIn === fam || famOut === fam;
}

/** True when an adjacent track (8px away, same orientation) of the same bar already runs beside point q. */
function trackFollowed(grid: RouteGrid, q: number, fam: number, marker: number): boolean {
  const nx = grid.nx;
  const col = q % nx, row = (q - col) / nx;
  const bit = FAM_BIT[fam];
  const near = (n: number) => (grid.occ[n] & bit) !== 0 && grid.owner[n * 4 + fam] === marker;
  if (fam === FAM_H) {
    return (row + 1 < grid.ny && near(q + nx)) || (row - 1 >= 0 && near(q - nx));
  }
  return (col + 1 < nx && near(q + 1)) || (col - 1 >= 0 && near(q - 1));
}

/**
 * Search workspace, reused across the arms of one grid. A state is valid for this search only when its stamp equals
 * the current generation, so nothing is zero-filled per arm. Results are identical to a fresh allocation.
 */
interface Workspace {
  g: Float64Array;
  parent: Int32Array;
  isRoot: Uint8Array;
  stamp: Uint32Array;
  gen: number;
}
const workspaces = new WeakMap<RouteGrid, Workspace>();

function workspaceFor(grid: RouteGrid, count: number): Workspace {
  let ws = workspaces.get(grid);
  if (!ws || ws.g.length < count) {
    ws = { g: new Float64Array(count), parent: new Int32Array(count), isRoot: new Uint8Array(count), stamp: new Uint32Array(count), gen: 0 };
    workspaces.set(grid, ws);
  }
  ws.gen += 1;
  if (ws.gen === 0xffffffff) {
    ws.stamp.fill(0);
    ws.gen = 1;
  }
  return ws;
}

export function routeArm(grid: RouteGrid, req: RouteRequest, deadline: number, cap = EXPANSION_CAP): RouteOutcome {
  const octi = req.octilinear === true;
  const trunk = req.trunk === true;
  const NDIR = octi ? 8 : 4;
  const BENDS = req.bendCap ?? BEND_CAP;
  const NB = BENDS + 1;
  const stateCount = grid.size * NDIR * NB;
  const ws = workspaceFor(grid, stateCount);
  const { stamp, gen } = ws;
  const g = ws.g, parent = ws.parent, isRoot = ws.isRoot;
  /** Make a state valid for this search before writing it. */
  const touch = (s: number): void => {
    if (stamp[s] !== gen) {
      stamp[s] = gen;
      g[s] = Infinity;
      parent[s] = -1;
      isRoot[s] = 0;
    }
  };
  const open = new MinHeap();
  const { nx } = grid;
  const marker = req.barIndex + 1;
  const goalFam = req.goalFamily ?? (octi ? FAM_D2 : FAM_H);
  const goals = req.goalPoints ?? [];

  const weight = req.heuristicWeight ?? 1;
  const gcol = new Int32Array(goals.length), grow = new Int32Array(goals.length);
  goals.forEach((gp, k) => {
    gcol[k] = gp % nx;
    grow[k] = (gp - (gp % nx)) / nx;
  });
  const heur = (p: number): number => {
    if (octi) return weight * octileToGoals(nx, p, gcol, grow);
    const x = grid.xOf(p), y = grid.yOf(p);
    const dx = Math.abs(x - req.barX);
    const lo = req.barTop + GRID, hi = req.barBot - GRID;
    const dy = y < lo ? lo - y : y > hi ? y - hi : 0;
    return (COST_STEP * (dx + dy)) / GRID;
  };

  let roots = 0;
  for (const st of req.starts) {
    if (grid.occ[st.p] !== 0 || grid.barAt[st.p] !== 0 || grid.lane[st.p] !== 0) continue;
    const s = (st.p * NDIR + st.dir) * NB + 0;
    touch(s);
    if (g[s] === 0) continue;
    g[s] = 0;
    isRoot[s] = 1;
    roots++;
    open.push(heur(st.p), s);
  }
  if (roots === 0) return { ok: false, reason: "no-start", expansions: 0 };

  let expansions = 0;
  let goal = -1;
  while (open.size > 0) {
    const [f, s] = open.pop();
    const b = s % NB;
    const t = (s - b) / NB;
    const d = t % NDIR;
    const p = (t - d) / NDIR;
    const gs = g[s];
    if (f > gs + heur(p) + 1e-9) continue; // stale entry
    if (grid.barAt[p] === marker && !isRoot[s]) {
      goal = s;
      break;
    }
    expansions++;
    if (expansions > cap) return { ok: false, reason: "expansion-cap", expansions };
    if ((expansions & 511) === 0 && Date.now() > deadline) return { ok: false, reason: "watchdog", expansions };

    const root = isRoot[s] === 1;
    const ix = p % nx, iy = (p - ix) / nx;
    for (let nd = 0; nd < NDIR; nd++) {
      if (!root && nd === OPP[d]) continue;
      const turned = nd !== d;
      if (root && turned) continue; // the first move leaves the station along the start direction
      if (turned && grid.lane[p] !== 0) continue; // bends never sit on a lane
      if (turned && grid.occ[p] !== 0 && !(trunk && junctionAllowed(grid, p, FAM[d], FAM[nd], marker))) continue; // bends never sit on an arm, except a trunk junction
      const nb = b + (turned ? 1 : 0);
      if (nb > BENDS) continue;
      const qx = ix + DX[nd], qy = iy + DY[nd];
      if (qx < 0 || qy < 0 || qx >= nx || qy >= grid.ny) continue;
      const q = qy * nx + qx;
      const fq = FAM[nd];
      const diag = fq >= FAM_D1;
      const step = diag ? COST_DIAG : COST_STEP;
      if (grid.barAt[q] === marker) {
        // Only a free, non-lane point of this bar, entered with the goal family, is a goal. With trunk sharing the
        // final approach must not overlap any passage (the separation rule holds on every final approach). A
        // diagonal final step is also subject to the adjacent-track rule (diagTrackFree): two 45° final approaches
        // on neighbouring lattice diagonals are 8/√2 px apart — a separation violation, trunk or not.
        if (fq === goalFam && grid.lane[q] === 0 && grid.occ[q] === 0 && !(trunk && finalRunShared(grid, s, fq, nd, NB, NDIR, ws)) && !(diag && !diagTrackFree(grid, DX[nd] > 0 ? p : q, fq, marker, trunk))) {
          const cost = gs + step + (turned ? COST_BEND : 0);
          const ns = (q * NDIR + nd) * NB + nb;
          touch(ns);
          if (cost < g[ns]) {
            g[ns] = cost;
            parent[ns] = s;
            open.push(cost + heur(q), ns);
          }
        }
        continue;
      }
      // Cross-allowed routing (concept amendment, the operator 2026-12-01): an arm may cross any other line/arm.
      // Crossings are recorded and later styled as hops; colinear overlap stays banned (crossing ≠ merging).
      // Bends and endpoints of other arms (incl. bar entries) are never crossed: a touch there reads as a
      // junction, and the angle rules hold at corners. Labels, ticks and the header stay hard obstacles.
      const oc = grid.occ[q];
      if (oc & OCC_T) continue;
      // A foreign bar is crossed, never entered: only a straight passage perpendicular to it may pass (T1:
      // horizontal over a vertical bar; T0 bars are 45° segments whose lattice points stay closed — their
      // crossings happen between the points, cell-level below). Colinear passage along a bar stays banned.
      let barCross = false;
      if (grid.barAt[q] !== 0) {
        if (octi || fq !== FAM_H) continue;
        barCross = true;
      }
      if (grid.blocked[q] !== 0 && !barCross) continue;
      if (grid.lane[q] !== 0 && fq !== FAM_V) continue; // arms never run along a lane, nor cross it diagonally
      let cross = barCross;
      if (fq <= FAM_V) {
        if (oc & (OCC_D1 | OCC_D2)) cross = true; // 45° crossing of a diagonal passage (amendment; was a ban)
      } else if (oc & (OCC_H | OCC_V)) cross = true; // 45° crossing of an orthogonal passage (amendment; was a ban)
      let share = false;
      if (oc & FAM_BIT[fq]) {
        // same-orientation overlap is forbidden, except a shared trunk of the same bar (experimental)
        if (trunk && grid.owner[q * 4 + fq] === marker) share = true;
        else continue;
      }
      let cost = gs + step;
      if (turned) cost += COST_BEND;
      if (grid.lane[q] !== 0) cost += COST_HOP;
      if (oc & FAM_PERP[fq]) cross = true; // perpendicular straight crossing
      if (diag) {
        const u = DX[nd] > 0 ? p : q; // canonical start of the diagonal move
        if (!diagTrackFree(grid, u, fq, marker, trunk)) continue;
        const cell = fq === FAM_D1 ? u : u - nx;
        if (fq === FAM_D2 && grid.barCell[cell] !== 0) {
          // A D2 move crosses the D1 bar of that cell at the cell centre — allowed for a FOREIGN bar
          // (cross-allowed amendment); the arm's own bar is never crossed, only entered at a lattice point.
          if (grid.barCellBar[cell] === marker) continue;
          cross = true;
        }
        const other = fq === FAM_D1 ? CELL_D2 : CELL_D1;
        if (grid.cellOcc[cell] & other) cross = true; // centre crossing of two diagonals
      } else if (octi) {
        if (share || trackFollowed(grid, q, fq, marker)) cost -= COST_BUNDLE;
      }
      if (cross) cost += COST_CROSS;
      const ns = (q * NDIR + nd) * NB + nb;
      touch(ns);
      if (cost < g[ns]) {
        g[ns] = cost;
        parent[ns] = s;
        open.push(cost + heur(q), ns);
      }
    }
  }
  if (goal < 0) return { ok: false, reason: "unroutable", expansions };

  // Rebuild the unit path (root -> goal).
  const states: number[] = [];
  for (let c = goal; c !== -1; c = parent[c]) states.push(c);
  states.reverse();
  const points: number[] = [];
  const moves: number[] = [];
  for (let k = 0; k < states.length; k++) {
    const s = states[k];
    const t = (s - (s % NB)) / NB;
    points.push(Math.floor(t / NDIR));
    if (k > 0) moves.push(t % NDIR);
  }
  return { ok: true, points, moves, expansions };
}

/**
 * True when the final straight run that would end with move `nd` (family `fq`) passes a point already used by an
 * arm in that family. Walks back along the run from state s; the first point whose turn breaks the run is checked too.
 */
function finalRunShared(grid: RouteGrid, s: number, fq: number, nd: number, NB: number, NDIR: number, ws: Workspace): boolean {
  let cur = s;
  for (;;) {
    const b = cur % NB;
    const t = (cur - b) / NB;
    const d = t % NDIR;
    const p = (t - d) / NDIR;
    if ((grid.occ[p] & FAM_BIT[fq]) !== 0) return true;
    if (ws.isRoot[cur] === 1 || d !== nd) return false;
    cur = ws.parent[cur];
    if (cur < 0) return false;
  }
}

/**
 * Records a routed path in the grid: endpoints and bends are terminal, straight passages are per-family, diagonal
 * moves register their canonical key and cell. `marker` is the bar index + 1 of the arm.
 */
export function markPath(grid: RouteGrid, points: number[], moves: number[], marker: number): void {
  const n = points.length - 1;
  // The final straight run (from the last bend to the bar) is never shareable: its owner is -marker.
  let lastBend = 0;
  for (let k = 1; k < n; k++) if (moves[k - 1] !== moves[k]) lastBend = k;
  grid.occ[points[0]] |= OCC_T;
  grid.occ[points[n]] |= OCC_T;
  for (let k = 1; k < n; k++) {
    const p = points[k];
    if (moves[k - 1] === moves[k]) {
      const fam = FAM[moves[k]];
      const tag = k > lastBend ? -marker : marker;
      grid.occ[p] |= FAM_BIT[fam];
      if (grid.owner[p * 4 + fam] === 0) grid.owner[p * 4 + fam] = tag;
    } else {
      grid.occ[p] |= OCC_T;
    }
  }
  for (let k = 0; k < n; k++) {
    const m = moves[k];
    const fam = FAM[m];
    if (fam < FAM_D1) continue;
    const u = DX[m] > 0 ? points[k] : points[k + 1];
    const fi = fam - FAM_D1;
    const tag = k >= lastBend ? -marker : marker;
    if (grid.moveOwner[u * 2 + fi] === 0) grid.moveOwner[u * 2 + fi] = tag;
    const cell = fam === FAM_D1 ? u : u - grid.nx;
    grid.cellOcc[cell] |= fam === FAM_D1 ? CELL_D1 : CELL_D2;
  }
}

/**
 * Corners and per-segment angles of a path. Corners are the points where the direction changes. The angle is the
 * acute angle of the segment against the horizontal: 0, 90 (orthogonal) or 45 (diagonal).
 */
export function pathCorners(grid: RouteGrid, points: number[], moves: number[]): { pts: [number, number][]; angles: number[]; dirs: number[] } {
  const n = points.length - 1;
  const idx: number[] = [0];
  for (let k = 1; k < n; k++) if (moves[k - 1] !== moves[k]) idx.push(k);
  idx.push(n);
  const pts = idx.map((k) => [grid.xOf(points[k]), grid.yOf(points[k])] as [number, number]);
  const angles: number[] = [];
  const dirs: number[] = [];
  for (let i = 0; i < idx.length - 1; i++) {
    const dir = moves[idx[i]];
    dirs.push(dir);
    angles.push(FAM[dir] === FAM_H ? 0 : FAM[dir] === FAM_V ? 90 : 45);
  }
  return { pts, angles, dirs };
}
