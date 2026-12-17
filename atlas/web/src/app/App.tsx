// App shell. Polls /api/topology every 2s (serve mode) with the stored ETag. A 304 keeps the
// current payload; a new payload replaces it; any error keeps the last good payload on screen
// and shows the error line in the header. Nothing here writes or navigates.
//
// Shell (S7): payload.geometry !== null (T0/T1) mounts the chrome MapFrame with AtlasCanvas in its canvas
// slot. payload.geometry === null (T2) keeps the list view. View state (open routes, lens, chrome shell) lives
// in the URL hash (hash-state.ts), client-side only, and survives every poll.
// Chrome shell (STRATEGY §8.2, 2026-12-17): `hash.chrome` is the single source of truth for collapsed/expanded.
// It is threaded to BOTH views (MapFrame and ListView) and to the canvas (which re-fits on the toggle, since the
// header/footer height change resizes <main>), so the two views carry the same chrome language.

import { useEffect, useRef, useState } from "react";
import type { Payload } from "../../../src/shared/payload";
import { AtlasCanvas } from "../canvas";
import { MapFrame } from "../chrome";
import { ListView } from "./ListView";
import {
  drawnRouteIds,
  expandedIn,
  parseHash,
  readHash,
  setOpen,
  toggleChrome,
  toggleLens,
  toggleOpen,
  writeHash,
  type HashState,
} from "./hash-state";
import { pollTopology, type FetchLike } from "./topology-client";

export const POLL_MS = 2000;

export interface AppProps {
  fetchImpl?: FetchLike;
  pollMs?: number;
}

interface ViewState {
  payload: Payload | null;
  error: string | null;
}

export function App({ fetchImpl, pollMs = POLL_MS }: AppProps) {
  const [view, setView] = useState<ViewState>({ payload: null, error: null });
  const [hash, setHash] = useState<HashState>(() => parseHash(readHash()));
  const etag = useRef<string | null>(null);
  // The latest hash state, read by handlers. Handlers write through `commit`, never through a state updater,
  // so the URL write is never run twice under StrictMode.
  const hashRef = useRef<HashState>(hash);

  const commit = (next: HashState) => {
    hashRef.current = next;
    setHash(next);
    writeHash(next);
  };

  useEffect(() => {
    const onHashChange = () => {
      const next = parseHash(readHash());
      hashRef.current = next;
      setHash(next);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    const doFetch: FetchLike = fetchImpl ?? ((input, init) => window.fetch(input, init));
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      const outcome = await pollTopology(etag.current, doFetch);
      if (!alive) return;
      if (outcome.kind === "updated") {
        etag.current = outcome.etag;
        setView({ payload: outcome.payload, error: null });
      } else if (outcome.kind === "error") {
        setView((v) => ({ ...v, error: outcome.message }));
      } else {
        setView((v) => (v.error === null ? v : { ...v, error: null }));
      }
      timer = setTimeout(tick, pollMs);
    };
    void tick();

    return () => {
      alive = false;
      if (timer !== undefined) clearTimeout(timer);
    };
    // fetchImpl and pollMs are read once at mount; the poll loop owns its own timer.
  }, []);

  if (view.payload === null) {
    return (
      <div className="page">
        <header className="app-header rule-b">
          <h1 className="wordmark">pi-atlas</h1>
        </header>
        <main>
          <p role="status" className="empty-state">
            {view.error === null ? "Loading the map…" : `The map cannot be loaded yet: ${view.error}. Retrying.`}
          </p>
        </main>
      </div>
    );
  }

  const payload = view.payload;

  // The list is the view at T2 (no geometry) and whenever nothing is drawn (an empty config home: its
  // "No agents found" copy lives in the list). Otherwise the map.
  const drawn = drawnRouteIds(payload);
  if (payload.geometry === null || drawn.length === 0) {
    return (
      <ListView
        payload={payload}
        lensOn={hash.lens}
        onToggleLens={() => commit(toggleLens(hashRef.current))}
        refreshError={view.error}
        chromeOpen={hash.chrome}
        onToggleChrome={() => commit(toggleChrome(hashRef.current))}
      />
    );
  }

  const expanded = expandedIn(hash, drawn);

  return (
    <div className="mx-auto max-w-[1152px]">
      {view.error !== null && (
        <p role="status" className="refresh-error px-3 pt-1 text-12">
          could not refresh ({view.error}); showing last good payload
        </p>
      )}
      <MapFrame
        payload={payload}
        lensOn={hash.lens}
        onToggleLens={() => commit(toggleLens(hashRef.current))}
        onExpandAll={() => commit(setOpen(hashRef.current, drawn))}
        onCollapseAll={() => commit(setOpen(hashRef.current, []))}
        chromeOpen={hash.chrome}
        onToggleChrome={() => commit(toggleChrome(hashRef.current))}
        canvas={
          <AtlasCanvas
            payload={payload}
            expandedRoutes={expanded}
            onToggleRoute={(routeId) => commit(toggleOpen(hashRef.current, routeId, drawn))}
            lensOn={hash.lens}
            chromeOpen={hash.chrome}
          />
        }
      />
    </div>
  );
}
