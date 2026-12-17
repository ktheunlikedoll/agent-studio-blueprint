/*
 * AtlasCanvas: the React Flow host for the T0 (octilinear) and T1 (orthogonal) drawings.
 *
 * Contract: mounted ONLY when payload.geometry is non-null. At T2 the canvas is not mounted at all
 * (chrome T2List is the view), and this component returns null for a geometry-less payload as a guard.
 * Tier-agnostic: it draws whatever geometry the payload carries.
 *
 * Geometry comes 100% from the payload; the client never lays out. Expansion changes which precomputed
 * arm set is drawn for a route and never moves another route; the initial fit-to-content view is computed once on load; nothing animates.
 *
 * Chrome toggle (STRATEGY §8.6 item 3, 2026-12-17): the chrome shell is collapsed by default, so the header and
 * footer change height when it is expanded. <main> is flex-1, so the canvas host box resizes with it. The host is
 * deliberately NOT a fixed box (the map is meant to own the viewport when the chrome is collapsed); instead the
 * view is re-fitted by the same fitToContent() math the mount uses, once per chrome toggle, duration 0. Re-fit
 * (rather than leaving the old transform) keeps the drawing inside the smaller box: without it the expanded header
 * would push the bottom of a floor-anchored drawing off-screen. fitToContent is not re-run on polls — the geometry
 * ref is read at toggle time, so a payload refresh never moves the view.
 */
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { Controls, ReactFlow, type AriaLabelConfig, type EdgeTypes, type NodeTypes, type ReactFlowInstance } from "@xyflow/react";
import type { Payload, StationState } from "../chrome/types";
import { liveView } from "../chrome/derive";
import { buildCanvasModel, EMPTY_MODEL, type AtlasEdge, type AtlasNode } from "./model";
import { CanvasContext, LiveStore, type CanvasContextValue } from "./live";
import { BarNodeComponent, FrameNodeComponent, RouteHeaderNode, StationNodeComponent } from "./nodes";
import { ArmEdgeComponent, LaneEdgeComponent } from "./edges";

export interface AtlasCanvasProps {
  payload: Payload;
  /** Route ids currently expanded (view state, held by the shell; "Expand all" / "Collapse all" write it). */
  expandedRoutes: readonly string[];
  onToggleRoute: (routeId: string) => void;
  /** Infrastructure lens (chrome state). On: bar names and kinds are drawn beside the bar labels (D-C). */
  lensOn: boolean;
  /**
   * The chrome shell state (STRATEGY §8.2). Only used as a re-fit trigger: the canvas re-fits when it changes.
   * Optional so harness callers and any mount without a chrome shell keep today's fit-once behaviour.
   */
  chromeOpen?: boolean;
  /**
   * HARNESS-ONLY glyph QA. Undefined means the payload's own live states (D-A: empty in real payloads).
   * Never set by the shell.
   */
  statesOverride?: Readonly<Record<string, StationState>>;
}

/**
 * Truthful accessibility copy (spike F2). React Flow's defaults describe select, delete and arrow moves,
 * none of which exist here. The outline carries the accessible names, so these descriptions stay empty.
 */
const ARIA_LABELS: Partial<AriaLabelConfig> = {
  "node.a11yDescription.default": "",
  "node.a11yDescription.keyboardDisabled": "",
  "node.a11yDescription.ariaLiveMessage": () => "",
  "edge.a11yDescription.default": "",
};

/*
 * Initial view (live-feedback cycle 1, user amendment 2026-12-01): fit-to-content, computed here rather than by the
 * fitView prop so the floor case is handled. The zoom is the drawing's fit inside the viewport, clamped to the
 * 0.5..2 range. When the drawing fits at that zoom it is centred on both axes. When the 0.5 floor binds (the real
 * tree is wider than a typical viewport at the floor) fitView would centre it and push the left end off-screen,
 * taking the route headers (the only department names) with it. So the floor case is anchored top-left at the page
 * margin: the headers stay on screen and pan/zoom reaches the rest. A view change only: duration 0, nothing animates.
 */
const FIT_PAD = 24;
export function fitToContent(instance: AtlasInstance, drawingW: number, drawingH: number, host: HTMLElement | null): void {
  if (!host) return;
  const availW = host.clientWidth - 2 * FIT_PAD;
  const availH = host.clientHeight - 2 * FIT_PAD;
  const zoom = Math.min(2, Math.max(0.5, Math.min(availW / drawingW, availH / drawingH)));
  const x = drawingW * zoom <= availW ? (host.clientWidth - drawingW * zoom) / 2 : FIT_PAD;
  const y = drawingH * zoom <= availH ? (host.clientHeight - drawingH * zoom) / 2 : FIT_PAD;
  instance.setViewport({ x, y, zoom }, { duration: 0 });
}
type AtlasInstance = ReactFlowInstance<AtlasNode, AtlasEdge>;

/** Module-scope so React Flow's type maps are stable (memoised by identity). */
const NODE_TYPES: NodeTypes = {
  frame: FrameNodeComponent,
  route: RouteHeaderNode,
  station: StationNodeComponent,
  bar: BarNodeComponent,
};

const EDGE_TYPES: EdgeTypes = {
  lane: LaneEdgeComponent,
  arm: ArmEdgeComponent,
};

export function AtlasCanvas({ payload, expandedRoutes, onToggleRoute, lensOn, chromeOpen, statesOverride }: AtlasCanvasProps) {
  const geometry = payload.geometry;
  const expandedKey = expandedRoutes.join(" ");
  const expandedSet = useMemo(() => new Set(expandedKey ? expandedKey.split(" ") : []), [expandedKey]);

  const model = useMemo(() => (geometry ? buildCanvasModel(payload, expandedSet) : EMPTY_MODEL), [geometry, payload, expandedSet]);

  // Live state: its own store, updated without touching geometry.
  const store = useMemo(() => new LiveStore(), []);
  useLayoutEffect(() => {
    store.update(liveView(payload, statesOverride));
  }, [store, payload, statesOverride]);

  // Stable toggle: the latest prop is read through a ref, so nodes never re-render for a new callback identity.
  const containerRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef(onToggleRoute);
  useLayoutEffect(() => {
    toggleRef.current = onToggleRoute;
  }, [onToggleRoute]);
  const onToggle = useCallback((routeId: string) => toggleRef.current(routeId), []);

  // React Flow hands us its instance through onInit; hold it so the chrome toggle can re-fit the same view math.
  // The latest geometry is read through a ref, so the effect below depends on chromeOpen alone: a poll that brings
  // a new payload object must never move the view.
  const instanceRef = useRef<AtlasInstance | null>(null);
  const geometryRef = useRef({ w: geometry?.width ?? 0, h: geometry?.height ?? 0 });
  useLayoutEffect(() => {
    geometryRef.current = { w: geometry?.width ?? 0, h: geometry?.height ?? 0 };
  }, [geometry]);
  const chromeFitMounted = useRef(false);
  useLayoutEffect(() => {
    // First run is the mount itself: onInit already fitted, so there is nothing to redo.
    if (!chromeFitMounted.current) {
      chromeFitMounted.current = true;
      return;
    }
    const instance = instanceRef.current;
    const { w, h } = geometryRef.current;
    if (!instance || w <= 0 || h <= 0) return;
    fitToContent(instance, w, h, containerRef.current);
  }, [chromeOpen]);

  const context = useMemo<CanvasContextValue>(() => ({ store, lensOn, onToggleRoute: onToggle }), [store, lensOn, onToggle]);

  if (!geometry) return null;

  return (
    <CanvasContext.Provider value={context}>
      <div
        ref={containerRef}
        className="absolute inset-0"
        data-geometry-w={geometry.width}
        data-geometry-h={geometry.height}
      >
        <ReactFlow
          onInit={(instance) => {
            instanceRef.current = instance;
            fitToContent(instance, geometry.width, geometry.height, containerRef.current);
          }}
          className="text-ink"
          aria-label="Network map"
          nodes={model.nodes}
          edges={model.edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          nodesFocusable={true}
          edgesFocusable={false}
          edgesReconnectable={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          disableKeyboardA11y={true}
          onlyRenderVisibleElements={false}
          minZoom={0.5}
          maxZoom={2}
          ariaLabelConfig={ARIA_LABELS}
        >
          <Controls showZoom showFitView showInteractive={false} position="bottom-right" />
        </ReactFlow>
      </div>
    </CanvasContext.Provider>
  );
}
