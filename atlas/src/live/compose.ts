// Live composition (STRATEGY §4.11, D-A). Pure: one adapter snapshot in, payload live-block pieces out. No I/O.
//
// This module is the ONE home of the owner-data strip. A session reaches a payload or an export only through
// `projectSession` / `sessionForPayload`, which copy named fields. Raw `cwd` and `sessionPath` are never copied,
// so they cannot be serialized by construction.
//
// D-A: a SESSIONS layer (herdr). `states` carries roster agents only when a roster overlay is composed in
// (src/live/roster.ts, via src/live/serve.ts); a herdr-only snapshot leaves it empty, so roster agents read
// "no live data". `unmatched` is the count of records that were not returned as sessions or states, herdr's
// and the roster source's together.

import type { LiveSnapshot } from "./adapter";
import type { NormalizedSession } from "./normalize";
import type { PayloadLive, PayloadLiveSession, PayloadStationState } from "../shared/payload";

/** The two fields the export embeds per session. Named copy: `cwd` and `sessionPath` are not in it. */
export interface ProjectedSession {
  /** Basename of the session's working directory, or null. Never the raw path. */
  project: string | null;
  state: PayloadStationState;
}

/** The only projection of a live session that an export may carry. */
export function projectSession(s: NormalizedSession): ProjectedSession {
  return { project: s.project, state: s.state };
}

/** The session entry the serve payload carries: id (herdr pane id), project basename, state, locked label. */
export function sessionForPayload(s: NormalizedSession): PayloadLiveSession {
  return { id: s.id, project: s.project, state: s.state, label: "sessions" };
}

/**
 * One adapter snapshot to the serve live block. The herdr status passes through unchanged (`present` stays
 * `present`; the chrome words it as `Herdr: running`); a roster overlay never changes it. The sessions array is
 * herdr's alone. `states` and `unmatched` add the roster overlay when one is present. Every field is copied by name.
 */
export function composeServeLive(snapshot: LiveSnapshot): PayloadLive {
  const roster = snapshot.roster;
  return {
    status: snapshot.status,
    at: snapshot.at,
    states: { ...(roster?.states ?? {}) },
    unmatched: snapshot.unmatched + (roster?.unmatched ?? 0),
    sessions: snapshot.sessions.map(sessionForPayload),
  };
}
