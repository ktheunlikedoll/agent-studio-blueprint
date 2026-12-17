// Herdr agent_status -> atlas station state. LOCKED table (STRATEGY §2.7, spike/herdr-probe.md §3).
// Explicit data, never derived. Anything not in the table is "unknown": never idle, never healthy.
// `done` maps to idle because herdr's done means "ready for input, not yet seen" (oracle F10).

import type { PayloadStationState } from "../shared/payload";

export type AtlasState = "running" | "idle" | "blocked" | "unknown";

// Compile-time guard: the atlas state must stay identical to the payload's station state.
type SameStates<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const STATES_MATCH: SameStates<AtlasState, PayloadStationState> = true;
void STATES_MATCH;

export const STATE_MAP: Readonly<Record<string, AtlasState>> = Object.freeze({
  working: "running",
  done: "idle",
  idle: "idle",
  blocked: "blocked",
  unknown: "unknown",
});

/** Total function: every input maps to one AtlasState. Unmapped, absent, or non-string input is "unknown". */
export function mapState(raw: string | null | undefined): AtlasState {
  if (typeof raw !== "string") return "unknown";
  return Object.prototype.hasOwnProperty.call(STATE_MAP, raw) ? STATE_MAP[raw]! : "unknown";
}
