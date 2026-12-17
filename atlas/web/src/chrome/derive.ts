/*
 * Pure helpers. No React, no I/O. Every string the chrome or the canvas shows that is derived
 * (counts, layout line, parity line, omission lines, live wording, accessible names) is produced
 * here, so the wording lives in one place and the text tests can pin it.
 * Payload v1 only (src/shared/payload.ts). Usage comes from payload.outline (always present),
 * never from payload.arms, which is empty at T2.
 */
import type {
  ChromePayload,
  LiveHeader,
  Payload,
  PayloadBar,
  PayloadOmissions,
  PayloadParity,
  PayloadRoute,
  PayloadStation,
  StationState,
  Tier,
} from "./types";

/** Array keep-where. Named to keep this file free of utility-like tokens. */
export function where<T>(xs: readonly T[], keep: (x: T) => boolean): T[] {
  const out: T[] = [];
  for (const x of xs) if (keep(x)) out.push(x);
  return out;
}

/* ── State words (STRATEGY §2.7; legend copy is fixed) ────────────────────── */

export const STATE_WORD: Record<StationState, string> = {
  running: "running",
  idle: "idle",
  blocked: "blocked",
  unknown: "no live data",
};

/* ── Live ─────────────────────────────────────────────────────────────────── */

/** Unknown is never idle or healthy: any non-live status forces "unknown". */
export function isLive(payload: Pick<Payload, "live">): boolean {
  return payload.live.status === "present" || payload.live.status === "snapshot";
}

/**
 * The live view a surface reads from: readable or not, and the station-state map.
 * `statesOverride` exists for harness glyph QA only (real payloads always have empty states, D-A).
 */
export interface LiveView {
  readable: boolean;
  states: Readonly<Record<string, StationState>>;
}

export function liveView(payload: Pick<Payload, "live">, statesOverride?: Readonly<Record<string, StationState>>): LiveView {
  if (statesOverride !== undefined) return { readable: true, states: statesOverride };
  return { readable: isLive(payload), states: payload.live.states };
}

export function stateIn(view: LiveView, stationId: string): StationState {
  if (!view.readable) return "unknown";
  return view.states[stationId] ?? "unknown";
}

/**
 * Route live line (§2.3, D-A LOCKED): `N of M running` only when the view is readable AND carries a
 * states map. An empty map never renders as `0 of N running`; it reads `no live data`.
 */
export function routeLiveIn(view: LiveView, route: PayloadRoute): string {
  if (!view.readable || Object.keys(view.states).length === 0) return "no live data";
  const running = where(route.stations, (s) => stateIn(view, s.id) === "running").length;
  return `${running} of ${route.station_count} running`;
}

export function stationState(payload: ChromePayload, station: PayloadStation): StationState {
  return stateIn(liveView(payload), station.id);
}

/** "N of M running" when live; "no live data" otherwise (D-A). */
export function routeLiveText(payload: ChromePayload, route: PayloadRoute): string {
  return routeLiveIn(liveView(payload), route);
}

/** Maps the payload's live block onto the one header string the slot renders (v1 union, total). */
export function liveHeaderFromPayload(payload: ChromePayload): LiveHeader {
  switch (payload.live.status) {
    case "present":
      return { kind: "running" };
    case "absent":
      return { kind: "not-running" };
    case "error":
      return { kind: "error" };
    case "snapshot":
      return { kind: "snapshot", at: payload.live.at ?? "unknown time" };
  }
}

/** Fixed header strings (STRATEGY §2.7 header wording). */
export function liveHeaderText(live: LiveHeader): string {
  switch (live.kind) {
    case "running":
      return "Herdr: running";
    case "not-running":
      return "Herdr: not running";
    case "error":
      return "Herdr: error (states shown as no live data)";
    case "snapshot":
      return `Herdr: snapshot at ${live.at}`;
  }
}

/* ── Routes and stations ──────────────────────────────────────────────────── */

export function sortedRoutes(payload: ChromePayload): PayloadRoute[] {
  return [...payload.routes].sort((a, b) => a.order - b.order);
}

/** Alphabetical by identity (codepoint order). Order is never rank. */
export function sortedStations(route: PayloadRoute): PayloadStation[] {
  return [...route.stations].sort((a, b) => (a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0));
}

export function pluralStations(n: number): string {
  return `${n} ${n === 1 ? "station" : "stations"}`;
}

/** Model-mix line, e.g. `opus 3 · haiku 9` (D-B). Computed by tech; chrome shows it as given. */
export function modelMixText(route: PayloadRoute): string {
  return route.model_mix_line;
}

/** Null model reads `model unset` (§3.5 accessible names). */
export function stationModelText(model: string | null): string {
  return model === null || model === "" ? "model unset" : model;
}

/* ── Label line 2: the model id's family form (S8 owner ruling, 2026-12-01) ──────────── */

/**
 * Station-label line 2 shows a DERIVED SHORT FORM of the model id — never the full provider-qualified string
 * and never a one-character fragment (S8 ruling): strip the provider prefix (`openrouter/x` → `x`), and when the
 * family form does not fit the box, truncate at the last hyphen/dot boundary with an ellipsis, never below
 * MODEL_SHORT_MIN_CHARS readable characters. The full id stays everywhere else it is shown: accessible name,
 * provenance tooltip, route model-mix line, outline (all already shipped). Strings only — a model change still
 * never moves geometry (§4.7).
 */
export const MODEL_SHORT_MIN_CHARS = 8;

/** ≈Average lowercase glyph width at 11/400 in the bundled font. Box-to-char budgets only; real strings are
 *  measured by the tests, not by this constant. */
export const CHAR_W_11PX = 5.8;

/** Line-2 spend before the model text: the 20px indent (GLYPH-ONLY ruling, the operator 2026-12-01 — the state
 *  word no longer renders on the label, so the old 8px separator is gone too). */
export const LINE2_FIXED_PX = 20;

/**
 * How many model characters fit on line 2 of a label box `boxW` px wide (state-independent since the
 * GLYPH-ONLY ruling: line 2 renders the model only — the state glyph sits on line 1, the word in tooltip and
 * legend). At least MODEL_SHORT_MIN_CHARS (the floor may overflow the box — the ruling accepts that to kill
 * fragments), and more when the box is wide.
 */
export function line2ModelBudget(boxW: number, state: StationState): number {
  void state;
  return Math.max(MODEL_SHORT_MIN_CHARS, Math.floor((boxW - LINE2_FIXED_PX) / CHAR_W_11PX));
}

/** The family form of a model id for label line 2 (S8 ruling, see MODEL_SHORT_MIN_CHARS). `model` is the
 *  stationModelText form; the unset sentinel passes through unchanged. */
export function modelShortForm(model: string | null | undefined, maxChars: number): string {
  if (model === null || model === undefined || model === "" || model === "model unset") return "model unset";
  const seg = model.slice(model.lastIndexOf("/") + 1);
  if (seg.length <= maxChars) return seg;
  // Last hyphen/dot boundary that keeps the floor reachable; a trailing separator is dropped before the ellipsis.
  const cut = Math.max(seg.lastIndexOf("-", maxChars - 1), seg.lastIndexOf(".", maxChars - 1));
  const n = cut + 1 > MODEL_SHORT_MIN_CHARS ? cut + 1 : MODEL_SHORT_MIN_CHARS;
  return `${seg.slice(0, n)}…`;
}

/** §3.5 station accessible name: `identity, model X, state`. */
export function stationAriaLabel(station: PayloadStation, state: StationState): string {
  const model = stationModelText(station.model);
  const modelPhrase = model === "model unset" ? model : `model ${model}`;
  return `${station.identity}, ${modelPhrase}, ${STATE_WORD[state]}`;
}

/** §3.5 route accessible name, shared by the canvas header and the outline (`Route R3, studio, 7 stations, 2 running`). */
export function routeAriaLabel(route: PayloadRoute, live: string): string {
  return `Route ${route.id}, ${route.terminus}, ${pluralStations(route.station_count)}, ${live}`;
}

/* ── Bars and usage ───────────────────────────────────────────────────────── */

export function barNumber(id: string): number {
  const n = Number.parseInt(id.replace(/\D/g, ""), 10);
  return Number.isNaN(n) ? Number.MAX_SAFE_INTEGER : n;
}

export function sortedBars(payload: ChromePayload): PayloadBar[] {
  return [...payload.bars].sort((a, b) => barNumber(a.id) - barNumber(b.id));
}

/** `skill` or `MCP server`. The lens reveals the name and this kind (D-C). */
export function barKindLabel(bar: PayloadBar): string {
  return bar.kind === "mcp" ? "MCP server" : "skill";
}

export function barCountText(bar: PayloadBar): string {
  return `${bar.agent_count} ${bar.agent_count === 1 ? "agent" : "agents"} in ${bar.dept_count} ${
    bar.dept_count === 1 ? "department" : "departments"
  }`;
}

/** §3.5 bar accessible name: `Interchange I1, skill syn-skill-03, used by 3 agents in 3 departments`. */
export function barAriaLabel(bar: PayloadBar): string {
  return `Interchange ${bar.id}, ${barKindLabel(bar)} ${bar.name}, used by ${barCountText(bar)}`;
}

/** Station ids that use a bar, from the outline (proven usage, P1). */
export function barUserIds(payload: ChromePayload, bar: PayloadBar): string[] {
  return payload.outline.bars.find((b) => b.id === bar.id)?.station_ids ?? [];
}

/** Bars route R uses, in bar-number order: `I1, I4`. Empty when none. Derived from the outline. */
export function routeUses(payload: ChromePayload, route: PayloadRoute): string[] {
  const mine = new Set(route.stations.map((s) => s.id));
  return payload.outline.bars
    .filter((b) => b.station_ids.some((id) => mine.has(id)))
    .map((b) => b.id)
    .sort((a, b) => barNumber(a) - barNumber(b));
}

export interface BarUser {
  route: string;
  station: string;
  identity: string;
}

/** Users of a bar, from the outline. Identity is the agent name; route is its department line. */
export function barUsers(payload: ChromePayload, bar: PayloadBar): BarUser[] {
  const routeOf = new Map<string, { route: string; identity: string }>();
  for (const r of payload.routes) for (const s of r.stations) routeOf.set(s.id, { route: r.id, identity: s.identity });
  return barUserIds(payload, bar)
    .map((id) => {
      const hit = routeOf.get(id);
      return hit ? { route: hit.route, station: id, identity: hit.identity } : null;
    })
    .filter((u): u is BarUser => u !== null)
    .sort((a, b) => (a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0));
}

/* ── Verification ─────────────────────────────────────────────────────────── */

const TIER_NAME: Record<Tier, string> = { T0: "octilinear", T1: "orthogonal", T2: "list" };

/**
 * "Layout: octilinear (T0)" for the planned tier. Degraded tiers carry their
 * deterministic reason code in place of the tier code, e.g.
 * "Layout: list (arm budget exceeded)". Never wall-clock.
 */
export function layoutText(tier: Tier, reason: string | null | undefined): string {
  const parenthetical = reason && reason.trim() ? reason.trim() : tier;
  return `Layout: ${TIER_NAME[tier]} (${parenthetical})`;
}

/** Parity line. `not_run` is a real v1 state and reads as such (never as a mismatch). */
export function parityText(parity: Pick<PayloadParity, "status" | "matched" | "mismatches"> | null | undefined): string | null {
  if (!parity) return null;
  if (parity.status === "matches") return `Roster parity: matches (${parity.matched} agents)`;
  if (parity.status === "mismatch") return `Roster parity: mismatch (${parity.mismatches.length})`;
  return "Roster parity: not run";
}

/* ── Issues (verification block) ──────────────────────────────────────────── */

export interface IssueCounts {
  errors: number;
  warnings: number;
  infos: number;
}

/**
 * Footer issue line (§3.4 verification footer). Shows only the non-zero counts, in the order errors, warnings,
 * infos, then "(listed in outline)". Returns null when all three are zero, so a clean payload renders no issue
 * text. The full lines live in the outline (the same convention as the omission lines).
 */
export function issueLine(c: IssueCounts): string | null {
  const parts: string[] = [];
  if (c.errors > 0) parts.push(`${c.errors} ${c.errors === 1 ? "error" : "errors"}`);
  if (c.warnings > 0) parts.push(`${c.warnings} ${c.warnings === 1 ? "warning" : "warnings"}`);
  if (c.infos > 0) parts.push(`${c.infos} ${c.infos === 1 ? "info" : "infos"}`);
  if (parts.length === 0) return null;
  return `${parts.join(", ")} (listed in outline)`;
}

/* ── Omissions (STRATEGY §2.6 — fixed wording) ────────────────────────────── */

export const WHO_COMMANDS_WHOM =
  "Who commands whom: declared in department READMEs, not in config. Not drawn.";

export interface OmissionLine {
  key: string;
  text: string;
}

type CountKey = Exclude<keyof PayloadOmissions, "who_commands_whom">;

/**
 * Returns the lines to render, in §2.6 order. The "who commands whom" line is
 * ALWAYS first. Each conditional line appears only when its count is > 0.
 */
export function omissionLines(o: PayloadOmissions): OmissionLine[] {
  const lines: OmissionLine[] = [{ key: "who_commands_whom", text: WHO_COMMANDS_WHOM }];
  const conditional: { key: CountKey; text: string }[] = [
    { key: "single_dept_skills", text: `${o.single_dept_skills} single-department skills hidden (count from front matter).` },
    { key: "single_dept_mcp", text: `${o.single_dept_mcp} single-department MCP servers hidden (count from config).` },
    { key: "unused", text: `${o.unused} skills or MCP servers defined but used by no agent (not drawn).` },
    { key: "bars_capped", text: `${o.bars_capped} shared resources not drawn in default view (open the Infrastructure lens).` },
    { key: "unreadable_files", text: `${o.unreadable_files} config files could not be read (listed in outline).` },
    { key: "labels_in_list", text: `${o.labels_in_list} station labels in list only (no room on the line).` },
  ];
  for (const line of conditional) {
    if (o[line.key] > 0) lines.push({ key: line.key, text: line.text });
  }
  return lines;
}

/* ── Rollover rows (art lane, cycle 1: spec §3) ───────────────────────────── */

/** One tooltip row (mirrors canvas/Tooltip.tsx TooltipRow; kept structural so chrome stays free of canvas imports). */
export interface RollRow {
  text: string;
  tone: "value" | "meta";
  /** Tool chips (CORVID chip families). Only the station tools row carries them. */
  chips?: readonly ToolChip[];
  /** Plain label rendered before the chips (`tools:`). Its text is the first part of `text`. */
  chipLabel?: string;
}

/* ── Tool chips (CORVID chrome layer, CORVID-LANGUAGE §4.2) ───────────────── */

/** The four chip families. Each one is a flat fill on the chrome-only chip surface; the text is always ink. */
export type ToolChipFamily = "amber" | "blue" | "violet" | "neutral";

/**
 * One config-proven tool name, as it sits in the raw `tools:` string. `name` is the tool name without its leading
 * whitespace; `lead` is the whitespace that preceded it in the raw string (the space after a comma), so the
 * rendered text reproduces `tools: <raw>` byte for byte.
 */
export interface ToolChip {
  name: string;
  family: ToolChipFamily;
  lead: string;
}

const AMBER_TOOLS: ReadonlySet<string> = new Set(["subagent", "contact_supervisor", "bg_wait", "intercom", "mcp"]);
const BLUE_TOOLS: ReadonlySet<string> = new Set(["web_search", "fetch_content", "get_search_content", "source_check"]);
const VIOLET_TOOLS: ReadonlySet<string> = new Set([
  "memory_search",
  "memory_get",
  "create_goal",
  "get_goal",
  "update_goal",
  "set_goal_tasks",
  "update_goal_task",
  "goal_questionnaire",
  "propose_goal_draft",
]);

/** Chip family of one tool name (CORVID-LANGUAGE §4.2). Unclassified names are neutral, never invented into a family. */
export function toolChipFamily(tool: string): ToolChipFamily {
  if (tool.startsWith("mcp__") || AMBER_TOOLS.has(tool)) return "amber";
  if (BLUE_TOOLS.has(tool)) return "blue";
  if (VIOLET_TOOLS.has(tool)) return "violet";
  return "neutral";
}

/**
 * The raw `tools:` string split on commas into chips. Pure. Each part keeps its leading whitespace in `lead`, so
 * concatenating `lead` and `name` (joined by the commas) reproduces the raw string exactly. The family is read from
 * the trimmed name. An empty raw string yields no chips.
 */
export function parseToolChips(raw: string): ToolChip[] {
  if (raw.trim() === "") return [];
  return raw.split(",").map((part) => {
    const lead = part.match(/^\s*/)?.[0] ?? "";
    const name = part.slice(lead.length);
    return { name, family: toolChipFamily(name.trim()), lead };
  });
}

/** Plain-word route kind for the lane strip: `dept` reads as department (the terminus is a package name, a
 *  builtin, or the unpackaged bucket). */
export function routeKindLabel(route: Pick<PayloadRoute, "kind">): string {
  switch (route.kind) {
    case "dept":
      return "department";
    case "unpackaged":
      return "unpackaged";
    case "builtin":
      return "builtin";
  }
}

/**
 * Station rollover (§3): identity (600) · `model X` / `model unset` · `thinking: v` · spawn capability · [if
 * present] skills, tools, description · provenance · live-state word. Optional fields render only when the
 * payload carries them (addendum #3 fields are defensive: an absent or empty value adds no row).
 */
export function stationRollRows(station: PayloadStation, state: StationState): RollRow[] {
  const rows: RollRow[] = [{ text: station.identity, tone: "value" }];
  const model = stationModelText(station.model);
  rows.push({ text: model === "model unset" ? model : `model ${model}`, tone: "meta" });
  rows.push({ text: `thinking: ${station.thinking || "unset"}`, tone: "meta" });
  rows.push({ text: `spawn capability: ${station.express ? "yes" : "no"}`, tone: "meta" });
  const skills = station.skills;
  if (Array.isArray(skills) && skills.length > 0) rows.push({ text: `skills: ${skills.join(", ")}`, tone: "meta" });
  const tools = station.tools;
  if (typeof tools === "string" && tools.trim() !== "") {
    rows.push({ text: `tools: ${tools}`, tone: "meta", chipLabel: "tools:", chips: parseToolChips(tools) });
  }
  const description = station.description;
  if (typeof description === "string" && description.trim() !== "") rows.push({ text: description, tone: "value" });
  rows.push({ text: station.provenance, tone: "value" });
  rows.push({ text: STATE_WORD[state], tone: "meta" });
  return rows;
}

/**
 * Bar rollover (§3). Lens off: `I<n> · count` · `used by N agents in M departments` · provenance. Lens on adds
 * the name · kind row (D-C: bar names and kinds are gated behind the Infrastructure lens exactly as on the map).
 */
export function barRollRows(bar: PayloadBar, lensOn: boolean): RollRow[] {
  const rows: RollRow[] = [
    { text: `${bar.id} · ${bar.agent_count}`, tone: "value" },
    { text: `used by ${barCountText(bar)}`, tone: "meta" },
    { text: bar.provenance, tone: "value" },
  ];
  if (lensOn) rows.push({ text: `${bar.name} · ${barKindLabel(bar)}`, tone: "value" });
  return rows;
}

/** Lane-strip rollover (§3, pointer-only, aria-hidden): `R<n> · terminus (kind)` · `N stations · M spawn capable` ·
 *  model mix · live line. Every line duplicates drawn content (the route header block). */
export function laneRollRows(route: PayloadRoute, live: string): RollRow[] {
  return [
    { text: `${route.id} · ${route.terminus} (${routeKindLabel(route)})`, tone: "value" },
    { text: `${pluralStations(route.station_count)} · ${route.express_count} spawn capable`, tone: "meta" },
    { text: route.model_mix_line, tone: "meta" },
    { text: live, tone: "meta" },
  ];
}

/* ── Route palette (P4 amendment v2: hue carries identity, user authority 2026-12-01) ───────────────────────── */

/** Route order range covered by the frozen palette (`--color-route-1` .. `--color-route-8`, theme.css). */
export const ROUTE_PALETTE_SIZE = 8;

/**
 * The CSS colour for a route's lane and arms: `var(--color-route-N)` for order N in 1..8 (the payload orders the
 * eight departments 1..8). An order outside that range maps to `currentColor` (ink, inherited): a route is never
 * given an invented hue. Pure: the palette itself lives in theme.css only.
 */
export function routeColorVar(route: Pick<PayloadRoute, "order">): string {
  const n = route.order;
  return Number.isInteger(n) && n >= 1 && n <= ROUTE_PALETTE_SIZE ? `var(--color-route-${n})` : "currentColor";
}

/** One legend swatch: the route id, its terminus (identity in ink), and the swatch's CSS colour. */
export interface RouteLegendItem {
  id: string;
  terminus: string;
  colorVar: string;
}

/**
 * The legend's route items, in order 1..8. Routes with `empty: true` are not drawn and get no swatch (the same
 * rule as the canvas, which draws no lane for an empty route). Pure; the input is not mutated.
 */
export function routeLegendItems(routes: readonly PayloadRoute[]): RouteLegendItem[] {
  return [...routes]
    .filter((r) => !r.empty)
    .sort((a, b) => a.order - b.order)
    .map((r) => ({ id: r.id, terminus: r.terminus, colorVar: routeColorVar(r) }));
}
