/*
 * Canvas model: payload geometry -> React Flow nodes and edges. Pure (no React, no I/O).
 *
 * The client never lays out. Every coordinate here is read from the payload (STRATEGY §4.8). The one
 * arithmetic step is the hit-area and hop-gap geometry: a 24px focus box centred on each station tick,
 * and a 4px gap cut along a breaking mark's own direction at each hop (contract addendum #2;
 * EPISODE-FLEXIBLE, logged in _handoff-hop-style.md).
 *
 * Expansion selects WHICH precomputed arm set is drawn for a route (§4.7). It never changes another
 * route's geometry: the payload already carries both sets.
 */
import type { Edge, Node } from "@xyflow/react";
import type { Payload, PayloadArm, PayloadArmHop, PayloadBar, PayloadLane, PayloadRoute, PayloadStation } from "../chrome/types";
import { barNumber } from "../chrome/derive";

/**
 * EPISODE-FLEXIBLE (§6.2): total gap in a breaking mark at each hop, along the mark's own direction,
 * centred on the hop point. 6px: at the 1.5px stroke this leaves a 4.5px void (3× stroke) along the
 * breaking mark — measured against 4px on the real captures, where a 45° arm×arm break left the
 * breaker's end visually abutting the continuous mark at 1:1 (the exact misreading the amendment's
 * acceptance gate tests). 6px is the top of the sanctioned 4–6px band; the gap stays well inside the
 * 8px module (never reads as a lane-width channel). Logged in _handoff-hop-style.md.
 */
export const HOP_GAP = 6;
/** Every interactive element hit area is at least this square (--hit-min, §3.5). */
export const HIT_MIN = 24;
/**
 * Route header block: five discrete lines (numeral, terminus, stations, model mix, live), each on a 16px line box
 * (the scale's 11/12/13 line boxes). 5 × 16 = 80px, centred on the lane (payload header centre = lane y). Adjacent
 * lanes are 96px apart, so the blocks keep 16px clearance. EPISODE-FLEXIBLE (§6.2 spacing); see _facts.json.
 */
export const ROUTE_BLOCK_H = 80;


/* Node and edge data. Type aliases (not interfaces) so they satisfy React Flow's Record constraint. */
export type RouteNodeData = {
  route: PayloadRoute;
  expanded: boolean;
  /** Ids of the station focus targets, space-separated, when the route is expanded (aria-controls). */
  controls: string | undefined;
};
export type StationNodeData = {
  routeId: string;
  station: PayloadStation;
  /** Node origin in drawing coordinates; label boxes are positioned relative to it. */
  ox: number;
  oy: number;
  /** Tick x and lane y, for focus reveal. */
  cx: number;
  cy: number;
};
export type BarNodeData = {
  bar: PayloadBar;
  ox: number;
  oy: number;
  /** Segment endpoints in drawing coordinates, for the transfer line. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
  /** Transfer line path in node-local coordinates, with a hop gap at each lane crossing (addendum #2). */
  d: string;
};
/** The route rides on its lane so the lane's hover strip can read the route's own fields (spec §3, lane row). */
export type LaneEdgeData = { d: string; route: PayloadRoute };
/** The owning route's order (1..8) picks the arm's colour (P4 v2). Equal to arms[].from.route in every fixture. */
export type ArmEdgeData = { d: string; order: number };

export type RouteNode = Node<RouteNodeData, "route">;
export type StationNode = Node<StationNodeData, "station">;
export type BarNode = Node<BarNodeData, "bar">;
export type LaneEdge = Edge<LaneEdgeData, "lane">;
export type ArmEdge = Edge<ArmEdgeData, "arm">;
/** Invisible frame: the drawing's own bounds, so fitView frames the whole drawing (labels included), not just nodes. */
export type FrameNode = Node<{ width: number; height: number }, "frame">;
export type AtlasNode = FrameNode | RouteNode | StationNode | BarNode;
export type AtlasEdge = LaneEdge | ArmEdge;

export interface CanvasModel {
  nodes: AtlasNode[];
  edges: AtlasEdge[];
}

export const EMPTY_MODEL: CanvasModel = { nodes: [], edges: [] };

export const FRAME_ID = "frame";
export const routeNodeId = (routeId: string) => `route:${routeId}`;
export const stationNodeId = (stationId: string) => `station:${stationId}`;
export const barNodeId = (barId: string) => `bar:${barId}`;
export const stationFocusId = (stationId: string) => `canvas-station-${stationId}`;

/**
 * Lane path: horizontal at lane.y from x0 to x1, CONTINUOUS. Addendum #2: the lane outranks every other
 * mark (precedence lanes → bars → arms), so it never breaks — the crossing arm or bar carries the hop.
 * The payload's hops_station/hops_lane stay a per-lane crossing registry (measurement/provenance), not a
 * lane-gap instruction; the old lane-gap styling is superseded. Output is one M/L pair.
 */
export function laneD(lane: PayloadLane): string {
  return `M ${lane.x0} ${lane.y} L ${lane.x1} ${lane.y}`;
}

/**
 * Merged gap intervals [a,b] (distance from p0) for hop points lying on the segment p0→p1: a point
 * qualifies when its perpendicular distance is < 0.5px and it is strictly interior (the post-check bans
 * crossings at corners and endpoints; the strict test keeps a defensive clamp unnecessary).
 */
function gapCuts(p0: readonly [number, number], p1: readonly [number, number], pts: readonly { x: number; y: number }[]): [number, number][] {
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const len = Math.hypot(dx, dy);
  if (len === 0 || pts.length === 0) return [];
  const ux = dx / len;
  const uy = dy / len;
  const ss: number[] = [];
  for (const h of pts) {
    const s = (h.x - p0[0]) * ux + (h.y - p0[1]) * uy;
    const perp = Math.abs((h.x - p0[0]) * uy - (h.y - p0[1]) * ux);
    if (perp < 0.5 && s > 0 && s < len) ss.push(s);
  }
  ss.sort((a, b) => a - b);
  const cuts: [number, number][] = [];
  for (const s of ss) {
    const a = Math.max(0, s - HOP_GAP / 2);
    const b = Math.min(len, s + HOP_GAP / 2);
    const last = cuts[cuts.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else cuts.push([a, b]);
  }
  return cuts;
}

/** 3-decimal formatting, trailing zeros stripped: gap edges on 45° segments are irrational. */
const fmt = (n: number): string => String(Number(n.toFixed(3)));

/**
 * Arm path: the payload's corner list as M/L, with an HOP_GAP gap cut along the arm's own direction at
 * every hop point (addendum #2: the arm yields at every crossing it makes — lanes, foreign bars and
 * smaller-id arms run continuous through it). A hop lies strictly inside exactly one segment; gaps are
 * merged when they overlap. Undirected; no markers.
 */
export function armD(path: readonly (readonly [number, number])[], hops: readonly PayloadArmHop[] = []): string {
  let d = `M ${path[0][0]} ${path[0][1]}`;
  for (let i = 0; i + 1 < path.length; i++) {
    const [x0, y0] = path[i];
    const [x1, y1] = path[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const ux = len === 0 ? 0 : (x1 - x0) / len;
    const uy = len === 0 ? 0 : (y1 - y0) / len;
    let cur = 0;
    for (const [a, b] of gapCuts(path[i], path[i + 1], hops)) {
      if (a > cur) d += ` L ${fmt(x0 + ux * a)} ${fmt(y0 + uy * a)}`;
      d += ` M ${fmt(x0 + ux * b)} ${fmt(y0 + uy * b)}`;
      cur = b;
    }
    if (len > cur) d += ` L ${x1} ${y1}`;
    else if (len === 0) d += ` L ${x1} ${y1}`;
  }
  return d;
}

/**
 * Bar path in node-local coordinates (origin ox,oy): the transfer segment with an HOP_GAP gap cut along
 * the bar's own direction at every lane-crossing point (addendum #2: the bar yields to lanes; registry
 * entries with `by: "bar"`). Arms yield to bars, so a bar is never gapped by an arm here.
 */
export function barD(seg: { x1: number; y1: number; x2: number; y2: number }, pts: readonly { x: number; y: number }[], ox: number, oy: number): string {
  const p0: [number, number] = [seg.x1 - ox, seg.y1 - oy];
  const p1: [number, number] = [seg.x2 - ox, seg.y2 - oy];
  const local = pts.map((h) => ({ x: h.x - ox, y: h.y - oy }));
  const cuts = gapCuts(p0, p1, local);
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const len = Math.hypot(dx, dy);
  const ux = len === 0 ? 0 : dx / len;
  const uy = len === 0 ? 0 : dy / len;
  let d = `M ${fmt(p0[0])} ${fmt(p0[1])}`;
  let cur = 0;
  for (const [a, b] of cuts) {
    if (a > cur) d += ` L ${fmt(p0[0] + ux * a)} ${fmt(p0[1] + uy * a)}`;
    d += ` M ${fmt(p0[0] + ux * b)} ${fmt(p0[1] + uy * b)}`;
    cur = b;
  }
  d += ` L ${fmt(p1[0])} ${fmt(p1[1])}`;
  return d;
}

/** Hit-box centre and top-left for a station tick (tick is vertical, straddling lane.y). */
function stationBox(station: PayloadStation): { x: number; y: number; cx: number; cy: number } | null {
  const t = station.tick;
  if (!t) return null;
  const cx = t.x;
  const cy = (t.y0 + t.y1) / 2;
  return { x: cx - HIT_MIN / 2, y: cy - HIT_MIN / 2, cx, cy };
}

/** Bar box: the bounding box of the 45° (or vertical) segment, never smaller than HIT_MIN square. */
function barBox(seg: { x1: number; y1: number; x2: number; y2: number }): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
  const cx = (seg.x1 + seg.x2) / 2;
  const cy = (seg.y1 + seg.y2) / 2;
  const w = Math.max(Math.abs(seg.x2 - seg.x1), HIT_MIN);
  const h = Math.max(Math.abs(seg.y2 - seg.y1), HIT_MIN);
  return { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy };
}

/**
 * Builds the React Flow model for the expanded set. Order matters for keyboard focus (§3.6): route headers
 * R1..Rn, each followed by its stations when open, then bars in number order.
 *
 * Empty routes (no lane, no header) are not drawn; they appear in the outline only.
 * Route headers are always drawn for non-empty routes, expanded or not, so the header and lane never move.
 */
export function buildCanvasModel(payload: Payload, expanded: ReadonlySet<string>): CanvasModel {
  if (!payload.geometry) return EMPTY_MODEL;
  const routes = [...payload.routes].sort((a, b) => a.order - b.order);
  const drawable = routes.filter((r) => !r.empty && r.lane !== null && r.header !== null);
  const nodes: AtlasNode[] = [];
  // Frame first, so it is never in the tab order and never above anything. Node wrappers are not focusable.
  nodes.push({
    id: FRAME_ID,
    type: "frame",
    position: { x: 0, y: 0 },
    width: payload.geometry.width,
    height: payload.geometry.height,
    data: { width: payload.geometry.width, height: payload.geometry.height },
    ...INERT,
    focusable: false,
  } as FrameNode);

  for (const r of drawable) {
    const h = r.header!;
    const open = expanded.has(r.id);
    const liveStations = r.stations.filter((s) => s.tick !== null);
    // Centre the five-line block on the header's centre (= the lane's y); the payload box is 48px, the block 80px.
    const centreY = h.y + h.h / 2;
    nodes.push({
      id: routeNodeId(r.id),
      type: "route",
      position: { x: h.x, y: centreY - ROUTE_BLOCK_H / 2 },
      width: h.w,
      height: ROUTE_BLOCK_H,
      data: {
        route: r,
        expanded: open,
        controls: open && liveStations.length > 0 ? liveStations.map((s) => stationFocusId(s.id)).join(" ") : undefined,
      },
      ...INERT,
      focusable: false,
    } as RouteNode);
  }

  const stationIds = new Set<string>();
  for (const r of drawable) {
    if (!expanded.has(r.id)) continue;
    for (const s of r.stations) {
      const box = stationBox(s);
      if (!box) continue;
      stationIds.add(s.id);
      nodes.push({
        id: stationNodeId(s.id),
        type: "station",
        position: { x: box.x, y: box.y },
        width: HIT_MIN,
        height: HIT_MIN,
        data: { routeId: r.id, station: s, ox: box.x, oy: box.y, cx: box.cx, cy: box.cy },
        ...INERT,
        focusable: false,
      } as StationNode);
    }
  }

  const barIds = new Set<string>();
  const bars = [...payload.bars].filter((b) => b.segment !== null).sort((a, b) => barNumber(a.id) - barNumber(b.id));
  // Bar×lane crossings (addendum #2): the bar yields to the lane, so the BAR carries the gap. The registry
  // is per view (hops_lane collapsed / hops_station expanded); the crossing point is (hop.x, lane.y).
  const barCrossings = new Map<string, { x: number; y: number }[]>();
  for (const r of drawable) {
    const hops = expanded.has(r.id) ? r.hops_station : r.hops_lane;
    for (const h of hops) {
      if (h.by !== "bar") continue;
      const list = barCrossings.get(h.ref) ?? [];
      list.push({ x: h.x, y: r.lane!.y });
      barCrossings.set(h.ref, list);
    }
  }
  for (const b of bars) {
    const seg = b.segment!;
    const box = barBox(seg);
    barIds.add(b.id);
    nodes.push({
      id: barNodeId(b.id),
      type: "bar",
      position: { x: box.x, y: box.y },
      width: box.w,
      height: box.h,
      data: {
        bar: b,
        ox: box.x,
        oy: box.y,
        x1: seg.x1,
        y1: seg.y1,
        x2: seg.x2,
        y2: seg.y2,
        cx: box.cx,
        cy: box.cy,
        d: barD(seg, barCrossings.get(b.id) ?? [], box.x, box.y),
      },
      ...INERT,
      focusable: false,
    } as BarNode);
  }

  const edges: AtlasEdge[] = [];
  for (const r of drawable) {
    edges.push({
      id: `lane:${r.id}`,
      type: "lane",
      source: routeNodeId(r.id),
      target: routeNodeId(r.id),
      data: { d: laneD(r.lane!), route: r },
      ...EDGE_INERT,
    } as unknown as LaneEdge);
  }

  const armById = new Map<string, PayloadArm>(payload.arms.map((a) => [a.id, a]));
  for (const r of drawable) {
    const open = expanded.has(r.id);
    const ids = open ? r.stations.flatMap((s) => s.arms_station) : r.arms_lane;
    for (const id of ids) {
      const arm = armById.get(id);
      if (!arm) continue;
      const target = barNodeId(arm.to);
      if (!barIds.has(arm.to)) continue;
      const fromStation = arm.from.station;
      let source: string;
      if (fromStation !== null) {
        if (!open || !stationIds.has(fromStation)) continue;
        source = stationNodeId(fromStation);
      } else {
        source = routeNodeId(r.id);
      }
      edges.push({
        id: `arm:${arm.id}`,
        type: "arm",
        source,
        target,
        data: { d: armD(arm.path, arm.hops), order: r.order },
        ...EDGE_INERT,
      } as unknown as ArmEdge);
    }
  }

  return { nodes, edges };
}

/** Node flags: nothing is selectable, draggable, connectable or deletable. Focus targets are the inner elements. */
const INERT = {
  selectable: false,
  draggable: false,
  connectable: false,
  deletable: false,
  domAttributes: { "aria-roledescription": undefined },
} as const;

/**
 * Edge flags: decorative. Hidden from AT (the outline carries every name); never focusable.
 * `ariaLabel: null` is a runtime sentinel, not a string: React Flow checks `=== null` to drop its default
 * "Edge from <id> to <id>" label (which would leak internal ids). The type does not model it, hence the casts.
 */
const EDGE_INERT = {
  selectable: false,
  deletable: false,
  focusable: false,
  reconnectable: false,
  ariaLabel: null,
  domAttributes: { "aria-hidden": "true" },
} as const;
