// Pure normalization of a `session.snapshot` reply into atlas sessions. No I/O.
// Schema-nullable fields (cwd, agent_session, agent_status, ...) are tolerated: missing means null or "unknown".
// Only fields the atlas uses are kept. Titles, names, tokens, and revisions are never copied (they are
// process-controlled text or volatile counters; RESEARCH §B.6).

import { basename } from "node:path";
import { codeCompare } from "../shared/topology";
import { mapState, type AtlasState } from "./state-map";

/** Herdr protocol integer this client understands (RESEARCH §B.4; schema protocol 22). Other values fail closed. */
export const SUPPORTED_PROTOCOL = 22;

/** Only top-level pi sessions are sessions (RESEARCH §B.5). Every other record is counted as unmatched. */
export const PI_AGENT = "pi";

export interface NormalizedSession {
  /** Stable per record within one snapshot: `pane_id`, falling back to `terminal_id`. */
  id: string;
  state: AtlasState;
  /** Shell cwd, live and changes with `cd`. Grouping only. Owner data: never serialize to the browser. */
  cwd: string | null;
  /** Basename of cwd, or null. Used only to group sessions under a config home. */
  project: string | null;
  /** `agent_session.value` when `kind === "path"`. Identity key. Owner data: never serialize to the browser. */
  sessionPath: string | null;
  /** Locked wording: these are sessions, not roster agents (D-A). */
  label: "sessions";
}

export type ReplyVerdict =
  | { ok: true; sessions: NormalizedSession[]; unmatched: number }
  | { ok: false; reason: "no-result" | "not-snapshot" | "no-snapshot" | "protocol-mismatch" | "no-agents" };

export function normalizeSnapshotReply(message: Record<string, unknown>): ReplyVerdict {
  const result = asRecord(message.result);
  if (!result) return { ok: false, reason: "no-result" };
  if (result.type !== "session_snapshot") return { ok: false, reason: "not-snapshot" };
  const snapshot = asRecord(result.snapshot);
  if (!snapshot) return { ok: false, reason: "no-snapshot" };
  if (snapshot.protocol !== SUPPORTED_PROTOCOL) return { ok: false, reason: "protocol-mismatch" };
  // `agents` is required by the schema; a snapshot without it is not one we can read.
  if (!Array.isArray(snapshot.agents)) return { ok: false, reason: "no-agents" };
  return { ok: true, ...normalizeAgents(snapshot.agents) };
}

/** Sessions sorted by id (code-point order). `unmatched` counts records not returned as sessions. */
export function normalizeAgents(agents: unknown[]): { sessions: NormalizedSession[]; unmatched: number } {
  const sessions: NormalizedSession[] = [];
  const seen = new Set<string>();
  let unmatched = 0;

  for (const record of agents) {
    const agent = asRecord(record);
    if (!agent || agent.agent !== PI_AGENT) {
      unmatched += 1;
      continue;
    }
    const id = nonEmptyString(agent.pane_id) ?? nonEmptyString(agent.terminal_id);
    if (id === null || seen.has(id)) {
      unmatched += 1;
      continue;
    }
    seen.add(id);

    const cwd = nonEmptyString(agent.cwd);
    sessions.push({
      id,
      state: mapState(typeof agent.agent_status === "string" ? agent.agent_status : null),
      cwd,
      project: cwd === null ? null : nonEmptyString(basename(cwd)),
      sessionPath: sessionPathOf(agent.agent_session),
      label: "sessions",
    });
  }

  sessions.sort((a, b) => codeCompare(a.id, b.id));
  return { sessions, unmatched };
}

function sessionPathOf(value: unknown): string | null {
  const session = asRecord(value);
  if (!session || session.kind !== "path") return null;
  return nonEmptyString(session.value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
