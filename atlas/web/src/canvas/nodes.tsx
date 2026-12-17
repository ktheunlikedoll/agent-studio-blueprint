/*
 * Node components. Geometry comes from node data (payload-derived); state comes from the live store;
 * lens and toggle come from context. Focus targets are the INNER elements (a real <button> for route
 * headers, a focusable group for stations and bars), so each element is exactly one tab stop; React Flow's
 * own node wrapper is not focusable (see model.ts INERT).
 */
import { useCallback, useRef, type RefObject } from "react";
import { Handle, Position, useReactFlow, type NodeProps } from "@xyflow/react";
import { StateGlyph, StationMark } from "../chrome/Glyphs";
import {
  barAriaLabel,
  barKindLabel,
  barRollRows,
  line2ModelBudget,
  modelShortForm,
  pluralStations,
  routeAriaLabel,
  stationAriaLabel,
  stationModelText,
  stationRollRows,
} from "../chrome/derive";
import { stationFocusId, type BarNode, type RouteNode, type StationNode } from "./model";
import { useCanvasContext, useRouteLive, useStationState } from "./live";
import { useTooltip } from "./Tooltip";

/**
 * Brings an off-screen focus target into view (the pane is a viewport, so keyboard focus must never land
 * outside it). A view change only: duration 0, no animation, no structural movement.
 */
function useRevealOnFocus(ref: RefObject<HTMLElement | null>, cx: number, cy: number): () => void {
  const { setCenter, getZoom } = useReactFlow();
  return useCallback(() => {
    const el = ref.current;
    const host = el?.closest(".react-flow")?.getBoundingClientRect();
    if (!el || !host) return;
    const r = el.getBoundingClientRect();
    const inside = r.left >= host.left && r.right <= host.right && r.top >= host.top && r.bottom <= host.bottom;
    if (!inside) setCenter(cx, cy, { zoom: getZoom(), duration: 0 });
  }, [ref, cx, cy, setCenter, getZoom]);
}

/*
 * Anchors. React Flow only places an edge when both of its nodes have handle bounds (it reports error 008 and
 * draws nothing otherwise). Our edges draw precomputed paths and ignore the anchor positions, so each node
 * carries one hidden, non-connectable handle of each kind. Hidden from view and from AT; never interactive.
 */
const ANCHOR_STYLE = { display: "none" } as const;
function Anchors() {
  return (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} style={ANCHOR_STYLE} />
      <Handle type="source" position={Position.Right} isConnectable={false} style={ANCHOR_STYLE} />
    </>
  );
}

/* ── Frame: renders nothing. It exists so fitView frames the drawing's own bounds (see model.ts). ── */

export function FrameNodeComponent() {
  return null;
}

/* ── Route header: a real button, aria-expanded, aria-controls ────────────── */

export function RouteHeaderNode({ data }: NodeProps<RouteNode>) {
  const { route, expanded, controls } = data;
  const { store, onToggleRoute } = useCanvasContext();
  const live = useRouteLive(store, route);
  // Payload v1 field: station_count.
  const n = route.station_count;
  // Five discrete lines (§2.3, D-B), each its own element on a 16px line box. The accessible name is composed
  // separately (routeAriaLabel), so the visual split does not change what assistive tech reads.
  // Right padding (16px) keeps the text clear of the lane's left end at x0 (the clearance the probe measures).
  return (
    <>
      <Anchors />
      <button
        type="button"
        id={`canvas-route-${route.id}`}
        aria-expanded={expanded}
        aria-controls={controls}
        aria-label={routeAriaLabel(route, live)}
        onClick={() => onToggleRoute(route.id)}
        className="canvas-hit group absolute inset-0 flex flex-col items-start pr-[16px] text-left text-ink"
      >
        <span className="block w-full min-w-0 truncate text-13 font-semibold leading-[16px] text-ink">{route.id}</span>
        <span className="block w-full min-w-0 truncate text-13 font-regular leading-[16px] text-ink group-hover:font-semibold group-focus-visible:font-semibold">
          {route.terminus}
        </span>
        <span className="block w-full min-w-0 truncate text-11 font-regular leading-[16px] text-ink-2">{pluralStations(n)}</span>
        <span className="block w-full min-w-0 truncate text-11 font-regular leading-[16px] text-ink-2">{route.model_mix_line}</span>
        <span className="block w-full min-w-0 truncate text-11 font-regular leading-[16px] text-ink-2">{live}</span>
      </button>
    </>
  );
}

/* ── Station: one mark, an optional label, a rollover ─────────────────────── */

export function StationNodeComponent({ data }: NodeProps<StationNode>) {
  const { station, ox, oy, cx, cy } = data;
  const { store } = useCanvasContext();
  const state = useStationState(store, station.id);
  const ref = useRef<HTMLDivElement>(null);
  const reveal = useRevealOnFocus(ref, cx, cy);
  const model = stationModelText(station.model);
  // Label line 2 shows the model id's family form (S8 ruling 2026-12-01): short form, never a fragment. The full
  // id stays in the accessible name, the provenance tooltip and the route model-mix line.
  // Rollover rows (spec §3): identity, model, thinking, spawn capability, [skills/tools/description if present], provenance, live word.
  const { triggerProps, tooltip } = useTooltip(ref, stationRollRows(station, state));
  const label = station.label;

  return (
    <>
      <Anchors />
      <div
        ref={ref}
        id={stationFocusId(station.id)}
        role="group"
        aria-roledescription="station"
        tabIndex={0}
        aria-label={stationAriaLabel(station, state)}
        aria-describedby={triggerProps["aria-describedby"]}
        onPointerEnter={triggerProps.onPointerEnter}
        onPointerLeave={triggerProps.onPointerLeave}
        onFocus={() => {
          triggerProps.onFocus();
          reveal();
        }}
        onBlur={triggerProps.onBlur}
        className="canvas-hit absolute inset-0"
      >
        <span className="absolute left-[2px] top-[2px]">
          <StationMark express={station.express} />
        </span>
      </div>

      {label && (
        <div
          aria-hidden="true"
          data-label={station.id}
          data-side={label.side}
          className="pointer-events-none absolute flex flex-col justify-start overflow-visible"
          style={{ left: label.x - ox, top: label.y - oy, width: label.w, height: label.h }}
        >
          {/* Line 1 never truncates: layout's identity is already truncated (IDENTITY_MAX_TEXT_W). The glyph and */}
          {/* gap sit beyond the measured identity box, so line 1 may run past it; the box is a reservation only.  */}
          <span className="flex h-[16px] shrink-0 items-center gap-2 whitespace-nowrap text-12 font-semibold text-ink">
            <StateGlyph state={state} />
            <span>{station.identity}</span>
          </span>
          {/* Line 2 (GLYPH-ONLY ruling, the operator 2026-12-01): the state WORD is off the label — the state renders
              as the glyph on line 1 only (words live in the tooltip and legend). Line 2 is the model id's
              FAMILY FORM, rendered verbatim inside the payload-frozen box: LINE2_RESERVE_W (128, S8 Option A)
              reserves indent + the full family form, so 54/55 real-tree stations render whole and
              legal-drafter's 20-char id renders its readable hyphen-boundary form (15 chars). The truncate is
              defensive only. The full id stays in the accessible name, the provenance tooltip (model · state)
              and the route model-mix line. */}
          <span className="flex h-[16px] items-baseline whitespace-nowrap pl-[20px] text-11 text-ink-2">
            <span className="min-w-0 truncate">{modelShortForm(model, line2ModelBudget(label.w, state))}</span>
          </span>
        </div>
      )}
      {tooltip}
    </>
  );
}

/* ── Bar: the transfer line, its number-and-count label, the lens name, a rollover ── */

export function BarNodeComponent({ data }: NodeProps<BarNode>) {
  const { bar, ox, oy, cx, cy, d } = data;
  const { lensOn } = useCanvasContext();
  const ref = useRef<HTMLDivElement>(null);
  const reveal = useRevealOnFocus(ref, cx, cy);
  // Rollover rows (spec §3): I<n> · count, used-by line, provenance; name · kind only with the lens on (D-C).
  const { triggerProps, tooltip } = useTooltip(ref, barRollRows(bar, lensOn));
  const label = bar.label;

  return (
    <>
      <Anchors />
      <svg aria-hidden="true" focusable="false" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {/* Path, not <line>: the bar breaks with a hop gap at each lane crossing (addendum #2). 4px weight: .canvas-bar. */}
        <path d={d} className="canvas-line canvas-bar" />
      </svg>

      <div
        ref={ref}
        role="group"
        aria-roledescription="interchange"
        tabIndex={0}
        aria-label={barAriaLabel(bar)}
        aria-describedby={triggerProps["aria-describedby"]}
        onPointerEnter={triggerProps.onPointerEnter}
        onPointerLeave={triggerProps.onPointerLeave}
        onFocus={() => {
          triggerProps.onFocus();
          reveal();
        }}
        onBlur={triggerProps.onBlur}
        className="canvas-hit absolute inset-0"
      />

      {label && (
        <div
          aria-hidden="true"
          data-label={bar.id}
          className="pointer-events-none absolute flex flex-col items-start whitespace-nowrap"
          style={{ left: label.x - ox, top: label.y - oy, width: label.w, minHeight: label.h }}
        >
          <span className="h-[16px] text-11 font-regular text-ink">{label.text}</span>
          {lensOn && (
            <span className="h-[16px] text-11 font-regular text-ink-2" data-lens-name={bar.id}>
              {bar.name} · {barKindLabel(bar)}
            </span>
          )}
        </div>
      )}
      {tooltip}
    </>
  );
}
