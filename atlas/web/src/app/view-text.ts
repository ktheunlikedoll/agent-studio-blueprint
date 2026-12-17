// Pure text for the V0 list view. No React, no I/O.
// Fixed wording that already has an owner (omissions, layout, parity, live header, plural copy)
// is imported from the art-director's pure helpers in web/src/chrome/derive.ts, so there is one
// copy of each string. The legend copy is fixed here, verbatim from STRATEGY §2.5.

import { issueLine, layoutText, liveHeaderText, omissionLines, parityText, pluralStations, barNumber, routeLegendItems } from "../chrome/derive";
import type { LiveHeader } from "../chrome/types";
import type {
  Payload,
  PayloadBar,
  PayloadOmissions,
  PayloadParity,
  PayloadRoute,
  PayloadStation,
  PayloadStationState,
} from "../../../src/shared/payload";

export const LEGEND_ENTRIES = [
  // Copy owner (entry 1): web/src/chrome/Legend.tsx (art lane, element-class grammar). Same sync seam as entry 2 below.
  "R1–R8: one department per line, in alphabetical order. Each circle is an agent; a double circle means it declares spawn capability. Order along a line is alphabetical, not rank.",
  // Copy owner: web/src/chrome/Legend.tsx (art lane). The hop clause is the §2.10 amendment's art-lane
  // wording (2026-12-01), pinned by test_chrome_text + v0_list; keep this duplicate in exact sync.
  "A bar is a skill or MCP server used by two or more departments. Bar number · agents using it. A line from a station to a bar means that agent uses it. Lines that cross without a bar share nothing. A small gap at a crossing means the two lines pass; they do not touch.",
  "● running  ○ idle  ■ blocked  ▨ no live data. State never moves anything.",
] as const;

/**
 * Legend entry 4 (P4 amendment v2): the route colours, as text for the list view (the list draws no lanes, so
 * no colour here). Payload-derived, so it cannot live in the module-level LEGEND_ENTRIES above; `legendEntries`
 * appends it. Same skip-empty rule as the map swatches. Null when no route is drawn (no entry).
 */
export function routeColourLegendText(routes: readonly PayloadRoute[]): string | null {
  const items = routeLegendItems(routes).map((r) => `${r.id} ${r.terminus}`);
  return items.length === 0 ? null : `Route colours: ${items.join(" · ")}.`;
}

/** The list legend's entries: the three fixed entries, then the route-colour entry when a route is drawn. */
export function legendEntries(payload: Pick<Payload, "routes">): string[] {
  const colours = routeColourLegendText(payload.routes);
  return colours === null ? [...LEGEND_ENTRIES] : [...LEGEND_ENTRIES, colours];
}

const STATE_WORD: Record<PayloadStationState, string> = {
  running: "running",
  idle: "idle",
  blocked: "blocked",
  unknown: "no live data",
};

export function stateWord(state: PayloadStationState): string {
  return STATE_WORD[state];
}

/** Live states are only shown when Herdr is present or a snapshot exists. Otherwise: no live data. */
export function liveIsReadable(payload: Payload): boolean {
  return payload.live.status === "present" || payload.live.status === "snapshot";
}

export function headerLiveText(payload: Payload): string {
  const live = payload.live;
  let header: LiveHeader;
  switch (live.status) {
    case "present":
      header = { kind: "running" };
      break;
    case "absent":
      header = { kind: "not-running" };
      break;
    case "error":
      header = { kind: "error" };
      break;
    case "snapshot":
      header = { kind: "snapshot", at: live.at ?? "unknown time" };
      break;
  }
  const text = liveHeaderText(header);
  return live.unmatched > 0 ? `${text} · ${live.unmatched} unmatched` : text;
}

/** Route header: `R3 · studio · 12 stations · opus 3 · haiku 9`. */
export function routeHeading(route: PayloadRoute): string {
  return `${route.id} · ${route.terminus} · ${pluralStations(route.station_count)} · ${route.model_mix_line}`;
}

/**
 * Route live line (§2.3): `N of M running` when live is readable, else `no live data`.
 * D-A (LOCKED): the overlay is a session-level layer; roster agents honestly read
 * `no live data` until the later roster-level slice — an empty roster-state map must
 * never render as `0 of N running`.
 */
export function routeLiveText(payload: Payload, route: PayloadRoute): string {
  if (!liveIsReadable(payload)) return "no live data";
  const rosterStates = Object.keys(payload.live.states);
  if (rosterStates.length === 0) return "no live data";
  const running = route.stations.filter((s) => payload.live.states[s.id] === "running").length;
  return `${running} of ${route.station_count} running`;
}

export function stationState(payload: Payload, station: PayloadStation): PayloadStationState {
  if (!liveIsReadable(payload)) return "unknown";
  return payload.live.states[station.id] ?? "unknown";
}

export function stationMeta(model: string | null, state: PayloadStationState): string {
  return `${model ?? "model unset"} · ${stateWord(state)}`;
}

/** Bar line: `I1 · 4` (number · agent count). */
export function barLine(bar: PayloadBar): string {
  return `${bar.id} · ${bar.agent_count}`;
}

export function barKindLabel(bar: PayloadBar): string {
  return bar.kind === "mcp" ? "MCP server" : "skill";
}

export function barNameLine(bar: PayloadBar): string {
  return `${bar.name} (${barKindLabel(bar)})`;
}

export function sortedBars(payload: Payload): PayloadBar[] {
  return [...payload.bars].sort((a, b) => barNumber(a.id) - barNumber(b.id));
}

export function sortedRoutes(payload: Payload): PayloadRoute[] {
  return [...payload.routes].sort((a, b) => a.order - b.order);
}

/** Stations in alphabetical order by identity. Order is never rank. */
export function sortedStations(route: PayloadRoute): PayloadStation[] {
  return [...route.stations].sort((a, b) => (a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0));
}

export function parityLine(parity: PayloadParity): string {
  if (parity.status === "not_run") return "Roster parity: not run";
  return parityText({ status: parity.status, matched: parity.matched, mismatches: parity.mismatches }) ?? "Roster parity: not run";
}

export function layoutLine(payload: Payload): string {
  return layoutText(payload.meta.tier, payload.meta.tier_reason);
}

export function omissionTexts(omissions: PayloadOmissions): string[] {
  return omissionLines(omissions).map((line) => line.text);
}

/** Issue counts for the footer: `N errors, M warnings, K infos (listed in outline)`, zero-count segments omitted (S7 wording). */
export function issueCountLine(payload: Payload): string | null {
  const v = payload.verification;
  return issueLine({ errors: v.errors.length, warnings: v.warnings.length, infos: v.infos.length });
}

export function verificationLine(payload: Payload): string {
  const parts = [layoutLine(payload), parityLine(payload.verification.parity)];
  const issues = issueCountLine(payload);
  if (issues !== null) parts.push(issues);
  parts.push(`generated ${payload.meta.generated_at}`);
  return parts.join(" · ");
}
