// Hash state (STRATEGY §3.2): `#open=R3,R5&lens=names&chrome=open`. Client-side only. Parsed on mount and on
// `hashchange`; written with history.replaceState, which never navigates, never fires hashchange and never
// reaches the server. No `open` key means every drawn route is expanded (the default, live-feedback cycle 1 —
// user amendment 2026-12-01, STATE.md); `open=none` is an explicit collapse-all and persists across polls.
// No `chrome` key means the chrome is COLLAPSED (the default — STRATEGY §8.2, amendment 2026-12-17);
// `chrome=open` is the only other accepted value, and it is the only form ever serialised. Unknown or malformed
// chrome values parse as false (closed). Pure helpers, plus one writer.
// COPY/CONTRACT OWNER for the open default: web/src/chrome (art lane, cycle 1). Disclosed in the art handoff.

import type { Payload, PayloadRoute } from "../../../src/shared/payload";

export interface HashState {
  /**
   * Route ids requested open, as written and de-duplicated; filtered against the drawn routes at render time.
   * `null` = no `open` key in the hash: the default, every drawn route open.
   */
  open: string[] | null;
  /** Infrastructure lens on when `lens=names`. */
  lens: boolean;
  /**
   * Chrome shell expanded (header + footer). Default `false` = collapsed: the map owns the viewport
   * (STRATEGY §8.2). Serialised as `chrome=open` only when true; `chrome=closed`, `chrome=`, `chrome=ON` and
   * any unknown value all parse as false, so the collapsed state is never written into the URL.
   */
  chrome: boolean;
}

/** Natural order for route ids (R1 < R2 < R10), so the written hash is canonical. */
export function byRouteId(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

/** Routes that have a drawing (the same test the canvas uses). Empty routes are never drawn, so never open. */
export function drawnRoutes(payload: Payload): PayloadRoute[] {
  return payload.routes.filter((r) => !r.empty && r.lane !== null && r.header !== null);
}

/** Drawn route ids, sorted by id. Used for Expand all and for filtering the hash. */
export function drawnRouteIds(payload: Payload): string[] {
  return drawnRoutes(payload)
    .map((r) => r.id)
    .sort(byRouteId);
}

/** Unknown, empty and duplicate ids are ignored. Unknown keys are ignored. Anything malformed is simply closed. */
export function parseHash(hash: string): HashState {
  const body = hash.startsWith("#") ? hash.slice(1) : hash;
  let open: string[] | null = null;
  let lens = false;
  let chrome = false;
  for (const part of body.split("&")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (key === "open") {
      const ids = value
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== "none");
      open = [...new Set(ids)];
    } else if (key === "lens") {
      lens = value === "names";
    } else if (key === "chrome") {
      // The only open form is `chrome=open`. Anything else (closed, empty, uppercase, garbage) stays collapsed.
      chrome = value === "open";
    }
  }
  return { open, lens, chrome };
}

/** The canonical hash for a state: `""` when nothing is set, otherwise `#open=…&lens=names&chrome=open`
 *  (only the set parts, in that fixed order). The collapsed default is never written. */
export function serializeHash(state: HashState): string {
  const parts: string[] = [];
  if (state.open !== null) parts.push(state.open.length === 0 ? "open=none" : `open=${[...state.open].sort(byRouteId).join(",")}`);
  if (state.lens) parts.push("lens=names");
  if (state.chrome) parts.push("chrome=open");
  return parts.length === 0 ? "" : `#${parts.join("&")}`;
}

/** The route ids that are open AND drawn in the current payload. Requested ids for missing routes stay in state. */
export function expandedIn(state: HashState, drawnIds: readonly string[]): string[] {
  const drawn = new Set(drawnIds);
  return (state.open ?? drawnIds).filter((id) => drawn.has(id));
}

/** Toggles one route. From the default (no `open` key) the base is every drawn route, so the toggle is a real change. */
export function toggleOpen(state: HashState, routeId: string, drawnIds: readonly string[]): HashState {
  const base = state.open ?? drawnIds;
  const open = base.includes(routeId) ? base.filter((id) => id !== routeId) : [...base, routeId];
  return { ...state, open };
}

export function setOpen(state: HashState, routeIds: readonly string[]): HashState {
  return { ...state, open: [...new Set(routeIds)] };
}

export function toggleLens(state: HashState): HashState {
  return { ...state, lens: !state.lens };
}

/** Expands / collapses the chrome shell (STRATEGY §8.2). Collapsed is the default and is never serialised. */
export function toggleChrome(state: HashState): HashState {
  return { ...state, chrome: !state.chrome };
}

/** Reads the current hash from the page (empty string when there is none). */
export function readHash(): string {
  return window.location.hash;
}

/**
 * Writes the canonical hash with replaceState, so the page never navigates and history gains no entry.
 * Skipped when the URL already carries exactly this hash, so a no-op toggle writes nothing.
 */
export function writeHash(state: HashState): void {
  const next = serializeHash(state);
  if (next === window.location.hash) return;
  const url = `${window.location.pathname}${window.location.search}${next}`;
  window.history.replaceState(null, "", url);
}
