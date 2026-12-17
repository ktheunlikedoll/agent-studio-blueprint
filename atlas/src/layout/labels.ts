// Label solver (STRATEGY §4.6, as amended 2026-12-01 — label-space amendment, user authority: every agent
// visible with its label). Station labels sit beside the tick, above or below the lane band, preferring the
// side OPPOSITE the station's arms. Per lane, left to right, greedy, with a fixed fallback-candidate order:
//  - arms on both sides            -> far candidates beyond the departure fan only; if all blocked -> list
//  - arms on one side               -> opposite side (near-right, near-left, far-right, far-left), then the
//                                    arm side's far candidates; if all blocked -> list (counted)
//  - no arms                        -> below, then above; near-right/left, then far-right/left; else list
// Bar labels (`I1 · 4`) are placed after station labels, at the first free candidate, else unplaced (stat only).

import { BAR_LABEL_H, BAR_LABEL_PX, LABEL_GAP, LABEL_H, GRID, STATION_PITCH, IDENTITY_MAX_TEXT_W } from "./constants";
import { fitIdentity, gridCeil, type LabelMetrics } from "./metrics";
import type { Geometry, GBar } from "./geometry";
import { boxesOverlap, segHitsBox, vSegHitsBox, type Box, type Seg } from "./shapes";

export type Side = "up" | "down";

/**
 * Departure side of a station arm toward a bar spanning lanes a..z (a < z). The arm leaves the tick on the side
 * facing the bar's span. Deterministic; never reads geometry or live data.
 */
export function armSide(lane: number, a: number, z: number): Side {
  if (lane <= a) return "down";
  if (lane >= z) return "up";
  return lane - a <= z - lane ? "up" : "down";
}

export interface StationLabel {
  station: string;
  side: "above" | "below" | null;
  box: Box | null;
  text: string;
  truncated: boolean;
  /** Why it went to the list (null when placed). */
  listReason: "arms-both-sides" | "forced-side-blocked" | "no-free-side" | null;
  armSides: Side[];
  /** Placement variant when placed (2026-12-01 label-space amendment): near-right is the §2.3 default
   *  (beside the tick, side opposite the arms); near-left mirrors it across the tick; far-right/far-left
   *  sit beyond the departure fan (LABEL_FAR_OFFSET) and are the last resort that lets a label exist on a
   *  station whose arms occupy both sides or whose opposite side is blocked by a bar column. */
  variant: "near-right" | "near-left" | "far-right" | "far-left" | null;
}

export interface LabelPlan {
  labels: Map<string, StationLabel>;
  listCount: number;
}

/** Station arm sides from the bars the station uses. */
export function stationArmSides(geo: Geometry, bars: GBar[]): Map<string, Set<Side>> {
  const out = new Map<string, Set<Side>>();
  for (const bar of bars) {
    for (const u of bar.users) {
      const st = geo.stationsById.get(u)!;
      const set = out.get(u) ?? new Set<Side>();
      set.add(armSide(st.lane, bar.a, bar.z));
      out.set(u, set);
    }
  }
  return out;
}

/**
 * Station labels. `bodies` are the bar bodies a label must avoid. Default: the vertical bar lines of `geo` (T1).
 * T0 passes its 45° bar segments instead. The solver itself is the same in both tiers.
 *
 * `line2ReserveW` (E-1 measurement variant, 2026-12-01): when set, every placed label box is at least this wide so
 * label line 2 (model id · state word, 11/400) renders without truncating the model to a fragment (§2.3). The value
 * is a model-independent constant, so a model change still never moves geometry (§4.7). Undefined = variant (b),
 * the shipped truncation behaviour: the box is measured from line 1 (identity, 13/600) only and the model truncates
 * first, as §2.3 allows.
 */
export function planStationLabels(geo: Geometry, metrics: LabelMetrics, sides: Map<string, Set<Side>>, bodies?: Seg[], line2ReserveW?: number): LabelPlan {
  const labels = new Map<string, StationLabel>();
  const placed: Box[] = [];
  let listCount = 0;

  for (const lane of geo.lanes) {
    const stations = [...lane.stations].sort((a, b) => a.slot - b.slot);
    for (const st of stations) {
      // The box reserves what the renderer actually draws (2026-12-01 label-space amendment): line 1 renders
      // state glyph (12px) + gap (8px) + identity text, so the identity needs LABEL_GLYPH_ALLOW on top; and
      // line 2 always renders the indent + the state word, whose longest locked wording ("no live data")
      // measures ≈65px in the bundled font — LABEL_MIN_W is the grid-ceiled floor (20 + 65 → 88). Both are
      // model-independent and state-independent constants (§4.7: a model or state change never moves geometry).
      //
      // Adaptive truncation (same amendment): a station whose label cannot be placed at the full identity
      // budget retries at shrinking budgets (the §2.3 "truncates by rule" machinery) before its label is
      // given up — a truncated label on the map beats no label (the user's every-agent-visible acceptance).
      // The ladder is a fixed constant, so the plan stays deterministic and identity-driven only.
      const budgets = [IDENTITY_MAX_TEXT_W, 88, 72, 56];
      let chosen: { side: "below" | "above"; box: Box; variant: Cand["variant"] } | null = null;
      let fit = fitIdentity(st.identity, metrics);
      let armSides = [...(sides.get(st.id) ?? [])].sort() as Side[];
      let w = 0;
      let farLegal = false;
      let order: Cand[] = [];
      for (const budget of budgets) {
        fit = fitIdentity(st.identity, metrics, budget);
        w = Math.max(gridCeil(metrics.width(fit.text, 13, 600) + LABEL_GLYPH_ALLOW), LABEL_MIN_W, line2ReserveW ?? 0);
        // FAR placements must keep the whole box inside the station's own inter-tick span: a far box wider
        // than the span would cross a NEIGHBOUR's tick column, and that neighbour's departure verticals run
        // through the band on their arm side — the post-checks rightly reject that.
        farLegal = w + LABEL_FAR_OFFSET <= STATION_PITCH - GRID;
        order = candidateOrder(armSides, farLegal);
        for (const cand of order) {
          const box = labelBox(st.x, lane.y, cand.side, w, cand.variant);
          if (collides(box, geo, placed, bodies)) continue;
          chosen = { side: cand.side, box, variant: cand.variant };
          break;
        }
        if (chosen) break;
      }
      const base = { station: st.id, text: fit.text, truncated: fit.truncated, armSides };
      if (chosen) {
        placed.push(chosen.box);
        labels.set(st.id, { ...base, side: chosen.side, box: chosen.box, listReason: null, variant: chosen.variant });
      } else {
        labels.set(st.id, {
          ...base,
          side: null,
          box: null,
          listReason: armSides.length === 1 ? "forced-side-blocked" : armSides.length === 2 ? "arms-both-sides" : "no-free-side",
          variant: null,
        });
        listCount++;
      }
    }
  }
  return { labels, listCount };
}

/** One grid step beyond the widest departure-fan offset (±4·GRID): an arm-side far box never intersects a
 *  departure vertical. Grid-aligned so every box edge stays on the 8px lattice. */
export const LABEL_FAR_OFFSET = 5 * GRID;

/** Rendering allowance for line 1's leading furniture: state glyph (12px) + gap (8px). The solver's box must
 *  reserve what the canvas draws (2026-12-01 label-space amendment) or the rendered label overflows into arms. */
export const LABEL_GLYPH_ALLOW = 20;

/** Floor for every placed label box, GLYPH-ONLY arithmetic (the operator 2026-12-01 — the state word is off the
 *  label): line 2 renders the model family form, whose readable floor is 8 chars + … ≈ 52px, plus the
 *  20px indent → 72.2, grid-ceiled to 80. Model-independent (§4.7). Inert while the shipped
 *  LINE2_RESERVE_W (128) dominates — kept truthful for measurement variants that pass a smaller reserve. */
export const LABEL_MIN_W = 80;

/** Candidate placement order for one station (2026-12-01 label-space amendment). Deterministic; §2.3
 *  fidelity first: the side opposite the arms, near-right beside the tick. Near-left mirrors it across the
 *  tick. Far variants sit beyond the departure fan (LABEL_FAR_OFFSET) — legal for the station's own arms by
 *  construction, and only offered when the box fits its own inter-tick span (`farLegal`). */
type Cand = { side: "below" | "above"; variant: "near-right" | "near-left" | "far-right" | "far-left" };

function candidateOrder(armSides: Side[], farLegal: boolean): Cand[] {
  if (armSides.length === 2) {
    // Both sides carry arms: near placements would intersect a departure vertical, so only the far band is
    // legal — and only when the box fits its own inter-tick span. If no far window is free, the label goes
    // to the list.
    return farLegal
      ? [
          { side: "below", variant: "far-right" }, { side: "below", variant: "far-left" },
          { side: "above", variant: "far-right" }, { side: "above", variant: "far-left" },
        ]
      : [];
  }
  if (armSides.length === 1) {
    const opposite: "below" | "above" = armSides[0] === "up" ? "below" : "above";
    const armSide: "below" | "above" = armSides[0] === "up" ? "above" : "below";
    const order: Cand[] = [
      { side: opposite, variant: "near-right" },
      { side: opposite, variant: "near-left" },
    ];
    if (farLegal) {
      order.push(
        { side: opposite, variant: "far-right" },
        { side: opposite, variant: "far-left" },
        { side: armSide, variant: "far-right" },
        { side: armSide, variant: "far-left" },
      );
    }
    return order;
  }
  const order: Cand[] = [];
  for (const side of ["below", "above"] as const) {
    order.push({ side, variant: "near-right" }, { side, variant: "near-left" }, { side, variant: "far-right" }, { side, variant: "far-left" });
  }
  return order;
}

export function labelBox(tickX: number, laneY: number, side: "below" | "above", w: number, variant: "near-right" | "near-left" | "far-right" | "far-left" = "near-right"): Box {
  const y0 = side === "below" ? laneY + LABEL_GAP : laneY - LABEL_GAP - LABEL_H;
  let x0: number;
  switch (variant) {
    case "near-right": x0 = tickX + LABEL_GAP; break;
    case "far-right": x0 = tickX + LABEL_FAR_OFFSET; break;
    case "near-left": x0 = tickX - LABEL_GAP - w; break;
    case "far-left": x0 = tickX - LABEL_FAR_OFFSET - w; break;
  }
  return { x0, y0, x1: x0 + w, y1: y0 + LABEL_H };
}

function collides(box: Box, geo: Geometry, placed: Box[], bodies?: Seg[]): boolean {
  if (bodies) {
    for (const seg of bodies) if (segHitsBox(seg, box)) return true;
  } else {
    for (const bar of geo.bars) if (vSegHitsBox(bar.x, bar.yTop, bar.yBot, box)) return true;
  }
  for (const p of placed) if (boxesOverlap(p, box)) return true;
  return false;
}

export interface BarLabel {
  bar: string;
  text: string;
  box: Box;
}

export interface BarLabelPlan {
  labels: Map<string, BarLabel | null>;
  unplaced: number;
}

export function planBarLabels(geo: Geometry, metrics: LabelMetrics, stationBoxes: Box[]): BarLabelPlan {
  const labels = new Map<string, BarLabel | null>();
  const placed: Box[] = [];
  let unplaced = 0;
  for (const bar of geo.bars) {
    const text = `${bar.id} · ${bar.users.length}`;
    const w = gridCeil(metrics.width(text, BAR_LABEL_PX, 400));
    const candidates: Box[] = [];
    for (const c of [bar.yTop + 48, bar.yBot - 48]) {
      candidates.push({ x0: bar.x + GRID, y0: c - BAR_LABEL_H / 2, x1: bar.x + GRID + w, y1: c + BAR_LABEL_H / 2 });
      candidates.push({ x0: bar.x - GRID - w, y0: c - BAR_LABEL_H / 2, x1: bar.x - GRID, y1: c + BAR_LABEL_H / 2 });
    }
    let found: Box | null = null;
    for (const box of candidates) {
      if (geo.bars.some((other) => vSegHitsBox(other.x, other.yTop, other.yBot, box))) continue;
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
