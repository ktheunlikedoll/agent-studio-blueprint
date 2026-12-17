// Fixed drawing geometry for a topology: lane rows, station ticks, bar columns, grid bounds.
// Pure function of (LayoutModel, ColumnPlan). No live input, no model/thinking input.

import { GRID, GUTTER_OFFSETS, LANE_PITCH, LANE_X0, LANE_Y0, PAGE_MARGIN, HEADER_H, STATION_PITCH } from "./constants";
import type { ColumnPlan } from "./columns";
import type { LayoutModel } from "./model";

export interface GStation {
  id: string;
  identity: string;
  lane: number;
  slot: number;
  x: number;
  express: boolean;
}

export interface GLane {
  routeId: string;
  index: number;
  y: number;
  x0: number;
  x1: number;
  stations: GStation[];
}

export interface GBar {
  id: string;
  /** Index among bars drawn (interchange order). */
  index: number;
  col: number;
  x: number;
  /** Top and bottom lane y of the span. */
  yTop: number;
  yBot: number;
  /** First and last lane index of the span. */
  a: number;
  z: number;
  /** Distinct drawn lane indices of the users, ascending. */
  lanes: number[];
  users: string[];
  /** T0 only: the 45° bar as drawn (x1,y1 top-left → x2,y2 bottom-right). Absent in T1 (vertical line x, yTop..yBot). */
  seg?: { x1: number; y1: number; x2: number; y2: number };
}

export interface Geometry {
  lanes: GLane[];
  bars: GBar[];
  stationsById: Map<string, GStation>;
  laneIndexOfY: Map<number, number>;
  columns: number;
  gutters: number;
  /** Grid bounds (inclusive, multiples of GRID). */
  gx0: number;
  gy0: number;
  gx1: number;
  gy1: number;
  width: number;
  height: number;
}

/** x of the tick for alphabetical slot `slot`. Gutter k spans [gutterLeft(k), gutterLeft(k+1)]. */
export function tickX(slot: number): number {
  return LANE_X0 + STATION_PITCH * (slot + 1);
}

export function gutterLeft(k: number): number {
  return LANE_X0 + STATION_PITCH * k;
}

/**
 * Position -> x. Positions are spread round-robin across gutters first (offset 24, then 72, then 120 on the next
 * pass), so adjacent bars do not shadow each other's arm approaches. Structure-only.
 */
export function barX(col: number, gutters: number): number {
  const k = col % gutters;
  const j = Math.floor(col / gutters);
  if (j >= GUTTER_OFFSETS.length) throw new Error(`internal: column ${col} exceeds gutter capacity`);
  return gutterLeft(k) + GUTTER_OFFSETS[j];
}

function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function laneY(index: number): number {
  return LANE_Y0 + LANE_PITCH * index;
}

export function buildGeometry(model: LayoutModel, columns: ColumnPlan): Geometry {
  const columnCount = columns.columns.length;
  // Gutters must cover the stations (one per slot boundary) and give every column one of three offsets per pass.
  const gutters = Math.max(model.maxSlots + 1, Math.ceil(columnCount / GUTTER_OFFSETS.length), 1);
  const x1 = LANE_X0 + STATION_PITCH * gutters;

  const stationsSlot = new Map<string, number>();
  for (const lane of model.lanes) for (const s of lane.stations) stationsSlot.set(s.id, s.slot);

  const lanes: GLane[] = model.lanes.map((lane) => ({
    routeId: lane.routeId,
    index: lane.index,
    y: laneY(lane.index),
    x0: LANE_X0,
    x1,
    stations: lane.stations.map((s) => ({ id: s.id, identity: s.identity, lane: lane.index, slot: s.slot, x: tickX(s.slot), express: s.express })),
  }));
  const stationsById = new Map<string, GStation>();
  for (const lane of lanes) for (const s of lane.stations) stationsById.set(s.id, s);

  // Column position: columns are ordered by the mean alphabetical slot of their users, so a bar sits near the
  // stations that use it (slot order is structure, never geography). Ties fall back to the column index.
  const colSlot = new Map<number, number[]>();
  for (const bar of model.bars) {
    const col = columns.columnOf.get(bar.id)!;
    const list = colSlot.get(col) ?? [];
    for (const u of bar.users) list.push(stationsSlot.get(u)!);
    colSlot.set(col, list);
  }
  const colIds = [...colSlot.keys()].sort((a, b) => {
    const ma = mean(colSlot.get(a)!), mb = mean(colSlot.get(b)!);
    return ma - mb || a - b;
  });
  const position = new Map<number, number>(colIds.map((c, i) => [c, i]));

  const bars: GBar[] = model.bars.map((bar, index) => {
    const col = columns.columnOf.get(bar.id)!;
    const a = bar.lanes[0];
    const z = bar.lanes[bar.lanes.length - 1];
    return { id: bar.id, index, col, x: barX(position.get(col)!, gutters), yTop: laneY(a), yBot: laneY(z), a, z, lanes: bar.lanes, users: bar.users };
  });

  const laneIndexOfY = new Map(lanes.map((l) => [l.y, l.index]));
  const lastY = lanes.length > 0 ? lanes[lanes.length - 1].y : LANE_Y0;
  const gx0 = LANE_X0 - 3 * GRID;
  const gy0 = LANE_Y0 - HEADER_H;
  const gx1 = x1 + 3 * GRID;
  const gy1 = lastY + HEADER_H;
  return {
    lanes,
    bars,
    stationsById,
    laneIndexOfY,
    columns: columnCount,
    gutters,
    gx0,
    gy0,
    gx1,
    gy1,
    width: x1 + PAGE_MARGIN,
    height: lastY + HEADER_H / 2 + PAGE_MARGIN,
  };
}

