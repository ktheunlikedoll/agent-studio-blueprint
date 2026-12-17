/*
 * Live state, held OUTSIDE the geometry (STRATEGY §4.8, P3). A status change touches only the labels
 * whose state changed: each station subscribes to its own id, and route headers subscribe to the set.
 * Geometry lives in React Flow nodes; state never reaches them.
 */
import { createContext, useCallback, useContext, useSyncExternalStore } from "react";
import type { LiveView } from "../chrome/derive";
import { routeLiveIn, stateIn } from "../chrome/derive";
import type { PayloadRoute, StationState } from "../chrome/types";

type Listener = () => void;

export class LiveStore {
  private view: LiveView = { readable: false, states: {} };
  private byId = new Map<string, Set<Listener>>();
  private all = new Set<Listener>();

  /** Replaces the view and notifies only the ids whose resolved state changed. */
  update(next: LiveView): void {
    const prev = this.view;
    this.view = next;
    const changedIds =
      prev.readable !== next.readable
        ? [...this.byId.keys()]
        : [...new Set([...Object.keys(prev.states), ...Object.keys(next.states)])].filter(
            (id) => (prev.states[id] ?? "unknown") !== (next.states[id] ?? "unknown"),
          );
    if (prev.readable === next.readable && changedIds.length === 0) return;
    for (const id of changedIds) this.byId.get(id)?.forEach((cb) => cb());
    this.all.forEach((cb) => cb());
  }

  snapshot(): LiveView {
    return this.view;
  }

  stateOf(stationId: string): StationState {
    return stateIn(this.view, stationId);
  }

  routeLive(route: PayloadRoute): string {
    return routeLiveIn(this.view, route);
  }

  subscribe(stationId: string, cb: Listener): () => void {
    let set = this.byId.get(stationId);
    if (!set) {
      set = new Set();
      this.byId.set(stationId, set);
    }
    set.add(cb);
    return () => {
      set?.delete(cb);
    };
  }

  subscribeAll(cb: Listener): () => void {
    this.all.add(cb);
    return () => {
      this.all.delete(cb);
    };
  }
}

export function useStationState(store: LiveStore, stationId: string): StationState {
  const subscribe = useCallback((cb: Listener) => store.subscribe(stationId, cb), [store, stationId]);
  const get = useCallback(() => store.stateOf(stationId), [store, stationId]);
  return useSyncExternalStore(subscribe, get, get);
}

export function useRouteLive(store: LiveStore, route: PayloadRoute): string {
  const subscribe = useCallback((cb: Listener) => store.subscribeAll(cb), [store]);
  const get = useCallback(() => store.routeLive(route), [store, route]);
  return useSyncExternalStore(subscribe, get, get);
}

/* ── Canvas context: the things nodes need that are not geometry ──────────── */

export interface CanvasContextValue {
  store: LiveStore;
  lensOn: boolean;
  /** Stable: reads the latest prop through a ref. */
  onToggleRoute: (routeId: string) => void;
}

export const CanvasContext = createContext<CanvasContextValue | null>(null);

export function useCanvasContext(): CanvasContextValue {
  const v = useContext(CanvasContext);
  if (!v) throw new Error("Canvas nodes must render inside AtlasCanvas.");
  return v;
}
