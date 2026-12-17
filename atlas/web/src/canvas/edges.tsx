/*
 * Edge components. Both draw a precomputed path from the payload: no markers, no animation, undirected.
 * Edges are decorative (aria-hidden, never focusable); the outline carries every name.
 * Stroke is currentColor (.canvas-line in theme.css), so forced colours keep the structure. Hue carries identity
 * (P4 amendment v2): a lane and its arms set their owning route's colour as an inline `color`. Bars are nodes
 * (nodes.tsx) and get no colour here, so they stay ink.
 */
import { useRef } from "react";
import type { EdgeProps } from "@xyflow/react";
import type { ArmEdge, LaneEdge } from "./model";
import type { PayloadRoute } from "../chrome/types";
import { laneRollRows, routeColorVar } from "../chrome/derive";
import { useCanvasContext, useRouteLive } from "./live";
import { useTooltip } from "./Tooltip";

/**
 * A route lane: horizontal, continuous (addendum #2), with a pointer-only hover strip. The strip is a 24px
 * wide path painted in the substrate colour, drawn BEFORE the lane so it sits underneath: it is invisible, it
 * never covers an arm (arms are drawn after every lane), and it is never a tab stop (edges are aria-hidden,
 * edgesFocusable=false). Its tooltip repeats drawn content only (spec §3, lane row).
 */
function LaneWithStrip({ d, route }: { d: string; route: PayloadRoute }) {
  const { store } = useCanvasContext();
  const ref = useRef<SVGPathElement>(null);
  const live = useRouteLive(store, route);
  const { triggerProps, tooltip } = useTooltip(ref, laneRollRows(route, live));
  return (
    <>
      <path
        ref={ref}
        d={d}
        aria-hidden="true"
        className="canvas-hit canvas-strip"
        onPointerEnter={triggerProps.onPointerEnter}
        onPointerLeave={triggerProps.onPointerLeave}
      />
      <path d={d} className="canvas-line" style={{ color: routeColorVar(route) }} />
      {tooltip}
    </>
  );
}

/** A route lane: horizontal, with a gap at every hop. */
export function LaneEdgeComponent({ data }: EdgeProps<LaneEdge>) {
  if (!data) return null;
  return <LaneWithStrip d={data.d} route={data.route} />;
}

/** A usage arm: the payload's octilinear corner list, verbatim, in its owning route's colour. */
export function ArmEdgeComponent({ data }: EdgeProps<ArmEdge>) {
  return <path d={data?.d ?? ""} className="canvas-line" style={{ color: routeColorVar({ order: data?.order ?? 0 }) }} />;
}
