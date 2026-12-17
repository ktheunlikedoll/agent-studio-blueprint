// Export live block (STRATEGY §4.11, D-A as amended 2026-12-01 — roster-level live source by user request).
// Pure: one snapshot (or none) in, the payload's live block out. No I/O.
//
// The herdr sessions layer carries the labelled session overlay (project basename + atlas state per session);
// the roster overlay (snapshot.roster) contributes `states` for roster agents whose subagent run artifacts
// show activity. Owner data never appears: states are keyed by station id, sessions carry projections only.
//
// Owner-data rule: the strip itself lives in src/live/compose.ts (one home, shared with serve). This module
// only chooses the export status words and the export shape `{ project, state }` per session.

import type { LiveSnapshot } from "../live/adapter";
import { projectSession, type ProjectedSession } from "../live/compose";
import type { PayloadLive } from "../shared/payload";

/** Per session, the export carries the projection only (no herdr id, no raw path). */
export type ExportSession = ProjectedSession;

/** The payload live block as embedded in an export. `omitted` is true only for `--no-live`. */
export type ExportLive = Omit<PayloadLive, "omitted" | "sessions"> & {
  omitted: boolean;
  sessions: ExportSession[];
};

/** `--no-live`: the live block is omitted entirely. Status is `absent` and the flag says why. */
export function omittedLive(): ExportLive {
  return { status: "absent", at: null, states: {}, unmatched: 0, omitted: true, sessions: [] };
}

/**
 * One live snapshot to the export live block. `null` means the snapshot was not taken (`--no-live`).
 * Roster `states` ride along when the snapshot carries a roster overlay (D-A amendment 2026-12-01).
 * The adapter's status maps 1:1, except that `present` is labelled as a snapshot in the payload.
 */
export function composeLive(snapshot: LiveSnapshot | null): ExportLive {
  if (snapshot === null) return omittedLive();
  if (snapshot.status === "present") {
    return {
      status: "snapshot",
      at: snapshot.at,
      states: { ...(snapshot.roster?.states ?? {}) },
      unmatched: snapshot.unmatched,
      omitted: false,
      sessions: snapshot.sessions.map(projectSession),
    };
  }
  return {
    status: snapshot.status,
    at: snapshot.at,
    states: { ...(snapshot.roster?.states ?? {}) },
    unmatched: snapshot.unmatched,
    omitted: false,
    sessions: [],
  };
}

/** Export header copy for the live state (the single Herdr line the export shows). Locked wording. */
export function exportHeaderCopy(live: ExportLive): string {
  if (live.omitted) return "Herdr: not queried (--no-live export)";
  switch (live.status) {
    case "snapshot":
      return `Herdr: snapshot at ${live.at ?? "unknown time"}`;
    case "absent":
      return "Herdr: not running at export";
    case "error":
      return "Herdr: error (states shown as no live data)";
    case "present":
      // Not produced by composeLive (present maps to snapshot). Kept total for the type.
      return `Herdr: snapshot at ${live.at ?? "unknown time"}`;
  }
}
