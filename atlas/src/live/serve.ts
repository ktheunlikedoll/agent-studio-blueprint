// Serve-side live adapter (D-A amendment, 2026-12-01): the herdr sessions snapshot and the roster overlay,
// composed into one LiveAdapter. The herdr block is taken exactly as before; the roster overlay rides alongside
// it on the same snapshot (`snapshot.roster`) and never replaces any herdr field. Read-only, like both parts.
//
// The roster needs the station ids, which only the caller knows (they come from the derived topology), so the
// caller passes `stationIds`. Without it there is no roster source and this is the herdr adapter unchanged.

import { createLiveAdapter, type LiveAdapter, type LiveAdapterOptions, type LiveSnapshot } from "./adapter";
import { createRosterSource, type RosterSource, type RunnerProbe } from "./roster";

export interface ServeLiveAdapterOptions extends LiveAdapterOptions {
  /** Roster station ids, read on every sample. Omit for the herdr-only adapter. */
  stationIds?: () => readonly string[];
  /** Explicit runs root (tests). Default: derived from `env` the way the runtime derives its own. */
  runsRoot?: string;
  /** Runner liveness facts (tests inject; default reads this machine). */
  probe?: RunnerProbe;
}

export function createServeLiveAdapter(options: ServeLiveAdapterOptions = {}): LiveAdapter {
  const herdr = createLiveAdapter(options);
  const roster: RosterSource | null = options.stationIds
    ? createRosterSource({ stationIds: options.stationIds, runsRoot: options.runsRoot, env: options.env, probe: options.probe })
    : null;

  async function read(): Promise<LiveSnapshot> {
    const snapshot = await herdr.snapshot();
    if (roster === null) return snapshot;
    return { ...snapshot, roster: roster.read() };
  }

  return {
    async probe() {
      return herdr.probe();
    },
    async snapshot() {
      return read();
    },
  };
}
