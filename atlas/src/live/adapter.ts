// Read-only herdr live adapter (STRATEGY §4.9, D-A). A SESSIONS layer: top-level pi sessions from the
// herdr snapshot, returned with cwd/project/sessionPath so the payload can join them to a config home.
// It never joins roster agents (headless subagent children never report to herdr). Roster agents are read by the
// roster source (src/live/roster.ts), which composes WITH this sessions block in src/live/serve.ts.
//
// The adapter exposes exactly two operations (`probe`, `snapshot`). Each is ONE `session.snapshot`
// call on a fresh connection. It has no timers of its own and no loop: the server owns polling
// with POLL_PRESENT_MS / POLL_ABSENT_MS. Never throws: failures become status "error" or "absent".

import { discoverSocketPath, readOnce } from "./socket";
import { normalizeSnapshotReply, type NormalizedSession } from "./normalize";
import type { RosterOverlay } from "./roster";

/** Reply deadline for one call. Tests may override through options. */
export const DEFAULT_TIMEOUT_MS = 1000;
/** Poll cadence once herdr answered. Server-owned loop. */
export const POLL_PRESENT_MS = 2000;
/** Poll cadence while herdr is absent or errored. Server-owned loop. */
export const POLL_ABSENT_MS = 30000;

export type LiveStatus = "present" | "error" | "absent";
export type ProbeStatus = LiveStatus;

export interface LiveSnapshot {
  status: LiveStatus;
  /** ISO-8601 time the reply was received (or the failure was seen). Always set. */
  at: string;
  /** Empty unless status is "present". */
  sessions: NormalizedSession[];
  /** Agent records not returned as sessions: non-pi agents, records with no usable id, and duplicate ids. */
  unmatched: number;
  /** Roster-level overlay (src/live/roster.ts). Absent for the herdr-only snapshot; set by the serve composition. */
  roster?: RosterOverlay;
}

export interface LiveAdapter {
  /** One read-only call. Reports the status only. */
  probe(): Promise<ProbeStatus>;
  /** One read-only call. Returns the normalized sessions. */
  snapshot(): Promise<LiveSnapshot>;
}

export interface LiveAdapterOptions {
  /** Exact socket path. Overrides discovery (the spike probe's argv[2]). Tests use this. */
  socketPath?: string;
  /** Environment for discovery. Defaults to process.env. Tests pass `{}` to avoid the runner's herdr. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Reply deadline in ms. Default DEFAULT_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Clock for `at`. Defaults to the wall clock. */
  now?: () => Date;
}

export function createLiveAdapter(options: LiveAdapterOptions = {}): LiveAdapter {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? (() => new Date());

  // Discovery runs per call, so an env change takes effect without rebuilding the adapter.
  async function read(): Promise<LiveSnapshot> {
    const socketPath = discoverSocketPath({ socketPath: options.socketPath, env: options.env ?? process.env });
    if (socketPath === null) return empty("absent", now());

    const result = await readOnce(socketPath, timeoutMs);
    const at = now();
    if (result.kind === "absent") return empty("absent", at);
    if (result.kind === "error") return empty("error", at);

    const verdict = normalizeSnapshotReply(result.message);
    if (!verdict.ok) return empty("error", at);
    return { status: "present", at: at.toISOString(), sessions: verdict.sessions, unmatched: verdict.unmatched };
  }

  return {
    async probe() {
      return (await read()).status;
    },
    async snapshot() {
      return read();
    },
  };
}

function empty(status: LiveStatus, at: Date): LiveSnapshot {
  return { status, at: at.toISOString(), sessions: [], unmatched: 0 };
}
