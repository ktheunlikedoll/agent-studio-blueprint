// Serve mode entry (STRATEGY §4.11). Binds 127.0.0.1 only. Derives and lays out once before listening, then
// classifies herdr once before listening and runs the live poll loop after it. Refuses any non-loopback host at
// the API level, so the bind cannot be widened by a flag.

import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { createServeLiveAdapter } from "../live/serve";
import type { LiveAdapter } from "../live/adapter";
import { createHandler } from "./http";
import { LiveMonitor } from "./live";
import { PayloadState, type LayoutFn, type PayloadStateOptions } from "./state";
import type { LayoutTier } from "../layout/index";
import { watchConfigHome, type ConfigWatcher } from "./watch";

/** Absent-cadence when the roster overlay is wired: run artifacts change without herdr presence, so the
 *  poll must stay at the present-cadence rate (2 s) for live feedback to read as live (D-A amendment). */
const ROSTER_ABSENT_MS = 2000;

export const LOOPBACK_HOST = "127.0.0.1";
export const DEFAULT_PORT = 7529;
/** Built bundle location: <repo>/web/dist, resolved from this file (src/server -> repo root). */
export const DEFAULT_WEB_DIST = fileURLToPath(new URL("../../web/dist", import.meta.url));

export class ServeBindError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServeBindError";
  }
}

/** Live overlay (D-A) options. Omitted means the read-only herdr adapter with process.env discovery. */
export interface LiveServeOptions {
  /** Adapter override. Tests pass a mock-socket adapter, or one with an empty env (no socket: absent). */
  adapter?: LiveAdapter;
  /** Cadence while present (default 2 s). */
  presentMs?: number;
  /** Cadence while absent or errored (default 30 s). */
  absentMs?: number;
  /** Timer injection for cadence tests. */
  schedule?: (run: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

export interface ServeOptions {
  configHome: string;
  /** Optional MCP tool-evidence JSON, passed through to derive. Never spawns servers. */
  mcpEvidence?: string;
  /** Clock injection for tests. */
  now?: () => Date;
  port?: number;
  /** Must be `127.0.0.1` when given. Any other value throws ServeBindError. */
  host?: string;
  /** Web dist directory. Null disables the bundle (the API still serves). */
  webDist?: string | null;
  /** Watch the config home and re-derive on change. Default true. */
  watch?: boolean;
  debounceMs?: number;
  /** Live overlay. `false` disables herdr polling entirely (the live block stays the absent stub). */
  live?: LiveServeOptions | false;
  /** Layout entry override (tests count calls to prove the stable-position law). Default: the tier ladder. */
  layout?: LayoutFn;
  /** Serve `--tier` (2026-12-01): force t0/t1/t2 for the default layout entry — diagnostics and tests.
   *  Same semantics as the layout CLI's `--tier`; ignored when `layout` is given. */
  forceTier?: LayoutTier;
  log?: (line: string) => void;
}

export interface RunningServer {
  url: string;
  port: number;
  /** The address the socket is actually bound to (always 127.0.0.1). */
  boundAddress: string;
  state: PayloadState;
  /** Re-derive now (the watcher calls this). Exposed for tests and for a manual refresh. Never rejects. */
  refresh(): Promise<void>;
  close(): Promise<void>;
}

export async function startServer(opts: ServeOptions): Promise<RunningServer> {
  const host = opts.host ?? LOOPBACK_HOST;
  if (host !== LOOPBACK_HOST) {
    throw new ServeBindError(`refusing to bind ${host}: pi-atlas serves on ${LOOPBACK_HOST} only`);
  }
  const port = opts.port ?? DEFAULT_PORT;
  const log = opts.log ?? (() => undefined);

  const stateOptions: PayloadStateOptions = { mcpEvidencePath: opts.mcpEvidence, now: opts.now, layout: opts.layout, forceTier: opts.forceTier, log };
  const state = new PayloadState(opts.configHome, stateOptions);
  const summary = await state.init();
  log(`payload ready: ${summary}`);

  // Classify herdr once before listening, so the first GET already carries a truthful live block.
  let monitor: LiveMonitor | null = null;
  if (opts.live !== false) {
    const live = opts.live ?? {};
    // Roster overlay (D-A amendment, 2026-12-01): station ids are read fresh from the current payload outline
    // on every sample, so a re-derive that adds or removes agents is picked up without a restart.
    const stationIds = () => state.current.payload.outline.routes.flatMap((r) => r.station_ids);
    const adapter = live.adapter ?? createServeLiveAdapter({ env: process.env, stationIds });
    monitor = new LiveMonitor({
      adapter,
      onLive: (block) => state.setLive(block),
      presentMs: live.presentMs,
      // The roster source needs a fresher absent-cadence than herdr-only did (30 s): run artifacts change
      // without any herdr presence, and a station lighting up 30 s late reads as broken live feedback.
      absentMs: live.absentMs ?? (live.adapter === undefined ? ROSTER_ABSENT_MS : undefined),
      schedule: live.schedule,
      cancel: live.cancel,
      log,
    });
    await monitor.sample();
  }

  let boundPort = port;
  const handler = createHandler({
    state,
    webDist: opts.webDist === undefined ? DEFAULT_WEB_DIST : opts.webDist,
    port: () => boundPort,
  });
  const server: Server = createServer(handler);
  // Keep-alive sockets would otherwise hold close() open.
  server.keepAliveTimeout = 1000;

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, LOOPBACK_HOST, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } catch (err) {
    monitor?.stop();
    throw err;
  }
  monitor?.begin();
  const address = server.address();
  boundPort = typeof address === "object" && address ? address.port : port;
  const url = `http://${LOOPBACK_HOST}:${boundPort}`;

  const refresh = async (): Promise<void> => {
    try {
      const outcome = await state.refresh();
      if (!outcome.ok) {
        log(`payload kept (last good): re-derive failed: ${outcome.error}`);
        return;
      }
      if (outcome.changed) {
        log(`payload updated: H_struct ${outcome.hStructChanged ? "changed" : "same"} · ${outcome.summary}`);
      }
    } catch (err) {
      log(`payload kept (last good): refresh error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  let watcher: ConfigWatcher | null = null;
  if (opts.watch !== false) {
    watcher = watchConfigHome(opts.configHome, () => void refresh(), { debounceMs: opts.debounceMs, log });
  }

  let closed = false;
  return {
    url,
    port: boundPort,
    boundAddress: typeof address === "object" && address ? address.address : "",
    state,
    refresh,
    close() {
      if (closed) return Promise.resolve();
      closed = true;
      watcher?.close();
      monitor?.stop();
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
