// Layout tokens and caps (STRATEGY §2.8 LOCKED values, §4.6 caps, §5.4 checks).
// Every number here is a pure constant: nothing in layout reads the clock, the environment or live data.
// Values marked FLEX are EPISODE-FLEXIBLE (§6.2) and recorded in the V1 deviation list.

export const GRID = 8; // px. Every coordinate is a multiple of 8 (grid points), except label/bar text boxes.
export const PAGE_MARGIN = 24; // LOCKED §2.8
export const HEADER_H = 48; // LOCKED §2.8
// Lane pitch: §2.8 said 96px (LOCKED). AMENDED 2026-12-01 (user authority, the operator — live-feedback cycle 1,
// see STATE.md Decision Log): 96 → 128 so routes visibly separate on a dense 8-lane map. Measured on the real
// tree (55 stations): T1 outcome held at 112/128/144 identically (69/69 + 37/37 arms, 0 failed, crossings avg
// 2.87 max 12 — vs 96: avg 2.9 max 13), bends max 3 everywhere; 128 chosen over 144 (identical metrics, +50%
// map height for nothing). Section value in §2.8 supersedes nothing here — this constant is the shipped value.
export const LANE_PITCH = 128; // amended §2.8 token (user authority 2026-12-01; was 96)
// Station pitch: §2.8 said 136px (LOCKED). AMENDED 2026-12-01 (user authority, the operator — live-feedback cycle 1,
// "widen spacing as needed" with the every-agent-visible-label acceptance): 136 → 200. Measured on the real
// tree (55 stations): T1 held at every candidate; at 200 the label solver reaches labels_in_list 0 (every
// agent's label places on the map) AND routing improves (crossings avg 2.9 → 2.58, max 13 → 12); 232 measured
// worse (1 label unplaced, crossings avg 2.96). Shipped value; the §2.8 token table supersedes nothing here.
export const STATION_PITCH = 200; // amended §2.8 token (user authority 2026-12-01; was 136)
export const HUB_PITCH = 48; // LOCKED §2.8
export const LABEL_GAP = 8; // LOCKED §2.8
export const TICK_HALF = 8; // station tick is 16px, perpendicular to the lane (§2.3)
export const STROKE_PX = 1.5; // LOCKED §2.8 (payload meta constant, not geometry)
export const HEADER_W = 200; // FLEX: header column width (not specified in §2.8). Fixed, never text-dependent.
export const LANE_X0 = PAGE_MARGIN + HEADER_W; // lanes start where the header column ends
export const LANE_Y0 = PAGE_MARGIN + HEADER_H / 2; // first lane centre
export const LABEL_H = 32; // identity (13px) + model (11px) line box
export const BAR_LABEL_H = 16; // `I1 · 4` at 11px
export const IDENTITY_MAX_TEXT_W = 104; // FLEX: identity truncation budget (px). Keeps a label inside its station pitch.
// FLEX (§4.6): arm departure candidates beside the tick, as multiples of GRID from the tick x. Arms already depart
// beside the tick (first candidates ±8 were the V1 starting set); the fan extends the same 8px lattice so a station
// with many arms on one side can still route (real tree: a 6-bar station). The first segment stays vertical and
// away from the tick; every §4.6 obstacle rule (ticks, labels, separation, bends) still applies, checked by the
// independent post-checks.
export const DEPARTURE_FAN = [0, 1, -1, 2, -2, 3, -3, 4, -4] as const; // × GRID offsets
export const IDENTITY_PX = 13; // type scale: 13 (identity), weight 600
export const BAR_LABEL_PX = 11; // type scale: 11 (counts), weight 400, tabular
export const GUTTER_OFFSETS = [24, 72, 120] as const; // three bar columns per gutter at HUB_PITCH (§2.3/§2.8)

// Caps and thresholds (§4.6, §5.4). Deterministic: no wall-clock trigger except the watchdog.
export const BEND_CAP = 3;
export const EXPANSION_CAP = 200_000; // per arm
export const RIPUP_PASSES = 2; // max rip-up-and-reroute passes (failed arms routed first, full reroute)
export const MIN_SEPARATION = 8; // px between parallel arms
// E2 crossing ceilings (user-approved 2026-12-01 via orchestrator): SUPERSEDED by the concept amendment
// (cross-allowed routing + hops, the operator 2026-12-01). They no longer gate tier selection (verdictOf); the values
// are retained only as measurement references.
export const CROSSINGS_AVG_MAX = 6;
export const CROSSINGS_ARM_MAX = 12;
// HUB_CAP (user-approved 2026-12-01): bars drawn by agent count desc then name asc; the rest are omitted and counted.
export const HUB_CAP = 16;
// Safety net only; recorded as reason `watchdog`. 60 s: a legitimate T0 search on the stress fixture (config-dense) takes
// ~16 s here, so the 10 s value made the outcome machine-speed dependent (V2 deviation, logged for approval).
export const WATCHDOG_MS = 60_000;

// Line-2 model reservation (S8 ruling, orchestrator under the delegated label-fit frame, the operator 2026-12-01,
// option (a)): every label box reserves at least this width so line 2 renders the model's FAMILY FORM without
// truncation for every real-tree model except the one 20-char outlier (glm-5.3-flashx-legal, legal-drafter),
// which renders its readable hyphen-boundary form ("glm-5.3-flashx…", 15 chars) — measured ladder: 104-128 all
// hold T1 + labels 0 + zero intersections; 136 (full for all) starves R5|studio.tech-director|I11 at every
// pitch. 128 is the largest grid multiple that keeps adjacent boxes coexisting at STATION_PITCH 200.
// Model-independent constant (§4.7): a model change never moves geometry.
export const LINE2_RESERVE_W = 128;

// Router costs (per grid step of 8px). Ints keep the search deterministic.
export const COST_STEP = 10;
export const COST_BEND = 16;
export const COST_HOP = 60; // lane crossing
export const COST_CROSS = 40; // arm/arm/bar crossing — perpendicular, 45° (T0), or a foreign bar (amendment 2026-12-01)

// ── T0 (octilinear, V2) ───────────────────────────────────────────────────────────────────────────────────────
// Starting values (STRATEGY §4.6, §6.2 FLEX). Each tuned value is listed in the V2 report with its evidence.
export const T0_BAR_LEN = 24; // LOCKED §2.4/§4.6: hub bar is a 45° segment, 24px (3 grid steps)
export const T0_HEURISTIC_WEIGHT = 1; // plain A* (weighted A* measured 1.5/2/3 on config-dense: no real gain, see V2 report)
export const T0_PASSES = 2; // §4.6: routed shortest-first, then ONE rip-up-and-reroute pass; two passes total
export const COST_DIAG = 14; // one 45° grid step (≈ 10·√2)
export const COST_BUNDLE = 2; // bundling bonus: follow a same-bar arm at the minimum track or share a trunk
