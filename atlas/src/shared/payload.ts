// Payload contract v1, FIRST CUT (tech-director). Frozen at the end of V1 (STRATEGY §4.12).
// Pure: takes derive output and returns the JSON the server serves. No I/O, no derive calls.
// Assembly lives here, not in derive: deriveTopology -> buildPayload.
//
// Naming: snake_case for multi-word keys, matching the §4.12 sketch and the chrome consumer
// (web/src/chrome/types.ts). Open naming questions are listed for the G2 freeze, not decided here.
//
// Privacy: no absolute paths, no owner data. config_home_label is the fixed literal "config".

import {
  codeCompare,
  type Hashes,
  type OmissionCounts,
  type Topology,
  type ValidationIssue,
  type Verification,
} from "./topology";

export const PAYLOAD_SCHEMA = "pi-atlas.payload/v1" as const;
export const CONFIG_HOME_LABEL = "config" as const;
/** V0 list milestone: geometry is null and the tier is T2 for this reason. Deterministic, never wall-clock. */
export const V0_TIER_REASON = "v0-list-milestone" as const;

export type PayloadTier = "T0" | "T1" | "T2";
export type PayloadRouteKind = "dept" | "unpackaged" | "builtin";
/** Live state only. Stations carry no state field (G2 ruling 2: structure is not state). */
export type PayloadStationState = "unknown" | "running" | "idle" | "blocked";
export type PayloadLiveStatus = "absent" | "present" | "error" | "snapshot";
export type PayloadResourceKind = "skill" | "mcp";
export type PayloadParityStatus = "matches" | "mismatch" | "not_run";

export interface PayloadMeta {
  schema: typeof PAYLOAD_SCHEMA;
  hash_struct: string;
  hash_full: string;
  generated_at: string;
  config_home_label: typeof CONFIG_HOME_LABEL;
  tier: PayloadTier;
  tier_reason: string | null;
}

export interface PayloadCounts {
  agents: number;
  builtins: number;
  skills: number;
  mcp_servers: number;
  express: number;
  bars_drawn: number;
  bars_total: number;
}

/** Pixel box on the drawing grid (x, y = top-left). */
export interface PayloadBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Station tick: perpendicular to the lane, 16px. Express is drawn as a double tick by the renderer. */
export interface PayloadTick {
  x: number;
  y0: number;
  y1: number;
}

/** Station label beside its tick, on the side opposite the station's arms. `text` is identity, truncated to fit. */
export interface PayloadStationLabel extends PayloadBox {
  side: "above" | "below";
  text: string;
}

/** Bar label, `I1 · 4` (tabular). `text` is the chrome copy; names stay in the lens (D-C). */
export interface PayloadBarLabel extends PayloadBox {
  text: string;
}

export interface PayloadLane {
  /** Lane centre line y. */
  y: number;
  x0: number;
  x1: number;
}

/** A lane crossed at right angles: the lane gets a gap at x. `by` is the crossing thing. */
export interface PayloadHop {
  x: number;
  by: "arm" | "bar";
  /** Arm id or bar id. */
  ref: string;
}

/**
 * Station tooltip surface (inventory). Everything a station tooltip may show, and where it comes from:
 *   - identity, id, provenance          structure (frozen v1)
 *   - model, thinking, express          structure (frozen v1; express is the exact `subagent` token)
 *   - description, skills, tools        contract addendum #3 (below): derived front-matter, not state
 *   - live state                        NOT on the station (G2 ruling 2: structure is not state).
 *                                       It resolves via `payload.live.states[station.id]`.
 */
/**
 * Contract addendum #3 (the operator, live-feedback cycle 1, 2026-12-01): richer station tooltips. Three
 * derived fields, additive only, no other field changed. All three are structure (front matter), never
 * state, and mirror the topology `Agent` values exactly:
 *   - `description`: front-matter `description:`, trimmed raw value; null when the key is absent.
 *     A present-but-empty `description:` line is "" (mirrors `toolsRaw`'s empty value).
 *   - `skills`: declared skill names (resolved or dangling), identical to topology `Agent.skills`
 *     (derive order, deduplicated; `[]` when none). Not re-sorted here.
 *   - `tools`: the raw `tools:` value, NOT parsed (the payload interprets grants only through `express`).
 *     null when the key is absent: an absent `tools:` means inherit, which is a different thing from an
 *     empty `tools:` value (""), so the two stay distinct.
 */
export interface PayloadStation {
  /** Runtime id (package-qualified where packaged). Unique. */
  id: string;
  identity: string;
  model: string | null;
  thinking: string;
  /** Declares spawn capability (exact `subagent` token). Double tick. */
  express: boolean;
  provenance: string;
  /** Addendum #3: front-matter description, null when absent. */
  description: string | null;
  /** Addendum #3: declared skill names (resolved or dangling), as topology `Agent.skills`. */
  skills: string[];
  /** Addendum #3: raw `tools:` value (inherit = null), as topology `Agent.toolsRaw`. */
  tools: string | null;
  /** Station label has no room on a line and is shown in the list only. Always false in the list view. */
  list_only: boolean;
  /** Null at T2 (no geometry). */
  tick: PayloadTick | null;
  /** Null at T2, and when list_only. */
  label: PayloadStationLabel | null;
  /** Station-level arm ids (expanded view). Empty at T2. */
  arms_station: string[];
}

export interface PayloadRoute {
  /** `R1`..`R8`. */
  id: string;
  order: number;
  kind: PayloadRouteKind;
  /** Package name, `unpackaged`, or `builtin`. */
  terminus: string;
  /** No agents: listed, not drawn. */
  empty: boolean;
  station_count: number;
  express_count: number;
  /** e.g. `opus 3 · haiku 9`; `no agents` when empty. */
  model_mix_line: string;
  /** Alphabetical by identity, then id. Order is never rank. */
  stations: PayloadStation[];
  /** Null at T2, and for empty routes. */
  lane: PayloadLane | null;
  /** Route header box at the lane's left end. Null at T2, and for empty routes. */
  header: PayloadBox | null;
  /** Hops on this lane in the expanded (station-level) view. */
  hops_station: PayloadHop[];
  /** Hops on this lane in the collapsed (lane-level) view. */
  hops_lane: PayloadHop[];
  /** Lane-level arm ids (collapsed view). Empty at T2. */
  arms_lane: string[];
}

export interface PayloadBar {
  /** `I1`, `I2`, ... */
  id: string;
  agent_count: number;
  dept_count: number;
  kind: PayloadResourceKind;
  /** Shown only with the Infrastructure lens on (D-C). Always present in the payload. */
  name: string;
  provenance: string;
  /** Vertical transfer bar, top lane to bottom lane. Null at T2. */
  segment: { x1: number; y1: number; x2: number; y2: number } | null;
  /** Null at T2, and when no free position exists (counted in layout stats only). */
  label: PayloadBarLabel | null;
  /** All arm ids (both views) that meet this bar. Empty at T2. */
  arms: string[];
}

/**
 * Contract addendum #2 (concept amendment, the operator 2026-12-01): one hop-break on this arm. At every crossing
 * between two routed marks, the LOWER-precedence (later-drawn) mark yields the break; the other mark is
 * continuous. Precedence, highest first: lanes (route lines) → bars → arms (payload order, id ascending).
 * So an arm breaks at every crossing it makes (with a lane, a foreign bar, or another arm drawn before it);
 * a crossing listed on this arm with kind "arm" is always against an arm with a SMALLER id (drawn earlier).
 * Coordinates are exact px (multiples of 4: a 45° segment crosses a 0°/90° segment at half-grid points).
 * `hops` is sorted in path order (from.station → bar): by segment index, then along the segment.
 */
export interface PayloadArmHop {
  x: number;
  y: number;
  /** The crossed mark: a route id (`R3`, kind "lane"), a bar id (`I2`, kind "bar"), or an arm id
   *  (`R2|S5|I1`, kind "arm" — always an arm drawn earlier, i.e. a smaller id). */
  with: string;
  kind: "lane" | "bar" | "arm";
}

/**
 * Usage arm: undirected, no arrowheads, no hue. `path` is the corner list; `angles[i]` is the orientation
 * (0 = horizontal, 90 = vertical) of segment i, so every segment is one of the two. `from.station` null
 * means the lane-level (collapsed) arm of `from.route`. Frozen shape (G2 ruling 3); `hops` added by
 * contract addendum #2 (2026-12-01, concept amendment).
 */
export interface PayloadArm {
  id: string;
  from: { route: string; station: string | null };
  to: string;
  path: [number, number][];
  angles: number[];
  /** Hop-break points on this arm (addendum #2): where this arm yields to a crossed mark. */
  hops: PayloadArmHop[];
}

export interface PayloadCrossing {
  x: number;
  y: number;
  arms: [string, string];
}

export interface PayloadArmSetSummary {
  arms: number;
  routed: number;
  crossings_avg: number;
  crossings_max: number;
  bends_max: number;
  expansions_max: number;
  hops: number;
}

export interface PayloadGeometry {
  units: "px";
  grid_px: number;
  width: number;
  height: number;
  /** Which bar-column order was used. ELK is accepted only if it passes the conflict check (§4.5). */
  column_order: "baseline" | "elk";
  bar_columns: number;
  /** Station labels with no room on the line (also `omissions.labels_in_list`). */
  labels_in_list: number;
  arm_sets: { station: PayloadArmSetSummary; lane: PayloadArmSetSummary };
  crossings: { station: PayloadCrossing[]; lane: PayloadCrossing[] };
}

export interface PayloadOmissions {
  /** Always true: the locked v1 omission (§2.6). */
  who_commands_whom: true;
  single_dept_skills: number;
  single_dept_mcp: number;
  /** Defined but used by no agent. */
  unused: number;
  /** Shared resources not drawn in the default view. Zero in the list view (every bar is listed). */
  bars_capped: number;
  unreadable_files: number;
  /** Station labels with no room on the line. Zero in the list view (no line exists). */
  labels_in_list: number;
}

export interface PayloadParity {
  status: PayloadParityStatus;
  matched: number;
  /** One display line per mismatch. The full row detail stays in derive's result. */
  mismatches: string[];
  /** Deterministic reason when not run. */
  reason: string | null;
}

export interface PayloadVerification {
  parity: PayloadParity;
  unreadable: { path: string; reason: string }[];
  /** Warning-severity issues, one line each: `code: message`. */
  warnings: string[];
  /** Info-severity issues, one line each: `code: message`. Documented mechanisms reported for
   * the record; never blocks a run and never counts as broken. */
  infos: string[];
  /** Error-severity (config-broken class) issues, one line each: `code: message`. Never blocks serving. */
  errors: string[];
}

/**
 * One herdr top-level pi session (D-A sessions layer). Owner data never appears here: `project` is the basename
 * of the session's cwd (or null), and the raw cwd and session path are not carried at all.
 */
export interface PayloadLiveSession {
  /** herdr pane id (or terminal id). Local identifier, not a path. */
  id: string;
  project: string | null;
  state: PayloadStationState;
  /** Locked wording: these are sessions, not roster agents. */
  label: "sessions";
}

export interface PayloadLive {
  status: PayloadLiveStatus;
  /** ISO-8601 time the current live state was first observed. Moves only when the live content changes. */
  at: string | null;
  /** station id -> state. Empty when there is no live data. D-A as amended 2026-12-01: the roster-level
   *  source (subagent run artifacts) now contributes here, joined by exact station id; the herdr session
   *  overlay stays in `sessions` and never writes into this map. */
  states: Record<string, PayloadStationState>;
  /** Adapter records not returned as sessions or states (non-pi agents, no usable id, duplicate ids,
   *  roster run dirs that name no roster agent, unreadable or shapeless run dirs). */
  unmatched: number;
  /** G2 addendum. Export only: true when the block was left out on purpose (`--no-live`). Absent from serve. */
  omitted?: boolean;
  /** G2 addendum. Session-level overlay. Serve always sends the array (possibly empty); the V0 stub omits it. */
  sessions?: PayloadLiveSession[];
}

/** The complete list data: every route, station and bar appears exactly once. */
export interface PayloadOutline {
  routes: { id: string; station_ids: string[] }[];
  /** `station_ids` are the agents that use the bar (proven usage). */
  bars: { id: string; station_ids: string[] }[];
}

/**
 * Layout output in payload shape. Produced by src/layout (pure function of topology). `buildPayload` merges it.
 * Omitted (or T2) means the list payload: no geometry anywhere.
 */
export interface PayloadLayout {
  tier: PayloadTier;
  tier_reason: string | null;
  geometry: PayloadGeometry | null;
  labels_in_list: number;
  routes: Record<string, Pick<PayloadRoute, "lane" | "header" | "hops_station" | "hops_lane" | "arms_lane">>;
  stations: Record<string, Pick<PayloadStation, "tick" | "label" | "list_only" | "arms_station">>;
  bars: Record<string, Pick<PayloadBar, "segment" | "label" | "arms">>;
  arms: PayloadArm[];
}

export interface Payload {
  meta: PayloadMeta;
  counts: PayloadCounts;
  /** Null at T2. Present at T1 (see src/layout). */
  geometry: PayloadGeometry | null;
  routes: PayloadRoute[];
  bars: PayloadBar[];
  arms: PayloadArm[];
  omissions: PayloadOmissions;
  verification: PayloadVerification;
  live: PayloadLive;
  outline: PayloadOutline;
}

export interface PayloadSource {
  topology: Topology;
  verification: Verification;
  omissions: OmissionCounts;
  hashes: Hashes;
}

/** The live block before any herdr snapshot: the default when buildPayload gets no live argument. */
export function absentLive(): PayloadLive {
  return { status: "absent", at: null, states: {}, unmatched: 0 };
}

function routeKind(kind: Topology["routes"][number]["kind"]): PayloadRouteKind {
  return kind === "package" ? "dept" : kind;
}

function issueLine(i: ValidationIssue): string {
  return `${i.code}: ${i.message}`;
}

function parityOf(verification: Verification): PayloadParity {
  const p = verification.parity;
  return {
    status: p.status,
    matched: p.matched,
    mismatches: p.mismatches.map((m) => {
      const fields = m.fields && m.fields.length > 0 ? ` (${m.fields.join(", ")})` : "";
      return `${m.key}: ${m.kind}${fields}`;
    }),
    reason: p.reason ?? null,
  };
}

/** Assemble payload v1 from derive output. `generatedAt` is injected (ISO-8601) so callers control the clock. */
/**
 * Assemble payload v1 from derive output. `generatedAt` is injected (ISO-8601) so callers control the clock.
 * Without `layout` the payload is the V0 list payload (tier T2, geometry null, no arms). With a layout
 * from src/layout the geometry blocks are filled in; the list data (routes, stations, bars, outline) is
 * identical either way. `live` is the composed live block (src/live/compose); omitted means the absent stub.
 */
export function buildPayload(source: PayloadSource, generatedAt: string, layout?: PayloadLayout, live?: PayloadLive): Payload {
  const { topology, verification, omissions, hashes } = source;
  const agentById = new Map(topology.agents.map((a) => [a.id, a]));
  const geo = layout ?? null;

  const routes: PayloadRoute[] = [...topology.routes]
    .sort((a, b) => a.order - b.order)
    .map((route) => {
      const stations: PayloadStation[] = route.agentIds.map((id) => {
        const a = agentById.get(id);
        if (!a) throw new Error(`internal: route ${route.id} references unknown agent ${id}`);
        const st = geo?.stations[a.id];
        return {
          id: a.id,
          identity: a.identity,
          model: a.model,
          thinking: a.thinking,
          express: a.express,
          provenance: a.provenance,
          description: a.description ?? null,
          skills: [...a.skills],
          tools: a.toolsRaw,
          list_only: st?.list_only ?? false,
          tick: st?.tick ?? null,
          label: st?.label ?? null,
          arms_station: st?.arms_station ?? [],
        };
      });
      const rg = geo?.routes[route.id];
      return {
        id: route.id,
        order: route.order,
        kind: routeKind(route.kind),
        terminus: route.name,
        empty: route.empty,
        station_count: route.stationCount,
        express_count: route.expressCount,
        model_mix_line: route.modelMixLine,
        stations,
        lane: rg?.lane ?? null,
        header: rg?.header ?? null,
        hops_station: rg?.hops_station ?? [],
        hops_lane: rg?.hops_lane ?? [],
        arms_lane: rg?.arms_lane ?? [],
      };
    });

  const resourceById = new Map(topology.resources.map((r) => [r.id, r]));
  const bars: PayloadBar[] = topology.interchanges.map((i) => {
    const bg = geo?.bars[i.id];
    return {
      id: i.id,
      agent_count: i.agentCount,
      dept_count: i.routeIds.length,
      kind: i.kind,
      name: i.name,
      provenance: resourceById.get(i.resourceId)?.provenance ?? "",
      segment: bg?.segment ?? null,
      label: bg?.label ?? null,
      arms: bg?.arms ?? [],
    };
  });

  const usersByResource = new Map<string, string[]>();
  for (const edge of topology.usage) {
    const list = usersByResource.get(edge.resourceId) ?? [];
    list.push(edge.agentId);
    usersByResource.set(edge.resourceId, list);
  }
  const outline: PayloadOutline = {
    routes: routes.map((r) => ({ id: r.id, station_ids: r.stations.map((s) => s.id) })),
    bars: topology.interchanges.map((i) => ({
      id: i.id,
      station_ids: [...(usersByResource.get(i.resourceId) ?? [])].sort(codeCompare),
    })),
  };

  const errors = verification.issues.filter((i) => i.severity === "error").map(issueLine);
  const infos = verification.issues.filter((i) => i.severity === "info").map(issueLine);
  const warnings = verification.issues.filter((i) => i.severity === "warning").map(issueLine);

  return {
    meta: {
      schema: PAYLOAD_SCHEMA,
      hash_struct: hashes.hStruct,
      hash_full: hashes.hFull,
      generated_at: generatedAt,
      config_home_label: CONFIG_HOME_LABEL,
      tier: geo ? geo.tier : "T2",
      tier_reason: geo ? geo.tier_reason : V0_TIER_REASON,
    },
    counts: {
      agents: topology.agents.filter((a) => a.kind === "custom").length,
      builtins: topology.agents.filter((a) => a.kind === "builtin").length,
      skills: topology.resources.filter((r) => r.kind === "skill").length,
      mcp_servers: topology.mcpServers.length,
      express: topology.agents.filter((a) => a.express).length,
      bars_drawn: bars.length,
      bars_total: topology.interchanges.length,
    },
    geometry: geo?.geometry ?? null,
    routes,
    bars,
    arms: geo?.arms ?? [],
    omissions: {
      who_commands_whom: true,
      single_dept_skills: omissions.singleDeptSkills,
      single_dept_mcp: omissions.singleDeptMcp,
      unused: omissions.definedUnused,
      bars_capped: 0,
      unreadable_files: omissions.unreadableFiles,
      labels_in_list: geo?.labels_in_list ?? 0,
    },
    verification: {
      parity: parityOf(verification),
      unreadable: topology.unreadable.map((u) => ({ path: u.provenance, reason: u.reason })),
      warnings,
      infos,
      errors,
    },
    live: live ?? absentLive(),
    outline,
  };
}

/** One-line, deterministic summary for logs and smoke checks. Contains no paths. */
export function describePayload(payload: Payload): string {
  const stations = payload.routes.reduce((n, r) => n + r.station_count, 0);
  const parity = payload.verification.parity;
  const parityText = parity.status === "matches" ? `matches ${parity.matched}` : parity.status === "mismatch" ? `mismatch ${parity.mismatches.length}` : "not run";
  return [
    `routes ${payload.routes.length}`,
    `stations ${stations}`,
    `bars ${payload.bars.length}`,
    `tier ${payload.meta.tier} (${payload.meta.tier_reason ?? "no reason"})`,
    `parity ${parityText}`,
    `errors ${payload.verification.errors.length}`,
    `infos ${payload.verification.infos.length}`,
    `warnings ${payload.verification.warnings.length}`,
    `H_struct ${payload.meta.hash_struct.slice(0, 12)}`,
  ].join(" · ");
}
