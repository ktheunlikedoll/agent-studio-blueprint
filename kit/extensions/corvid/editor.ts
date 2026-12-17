/**
 * editor — the odin rail editor slot: the glass editor, the rail wrapper,
 * the pad agent monitor, the overlay and the runtime that wires them.
 *
 * Moved verbatim from the pre-merge extensions/corvid.ts (2026-12-16
 * directory-extension merge) except where documented below.
 *
 * EDITOR SLOT COMPOSITION — HISTORY AND THE 2026-12-16 CHANGE:
 *
 *   The pre-merge setup had TWO editor extensions: corvid.ts (loaded first,
 *   alphabetically) and glass-editor.ts (loaded after, silently overwriting
 *   a synchronous registration — the live bug was the glass editor rendering
 *   full-width under the rail art). corvid therefore reclaimed the slot
 *   DEFERRED: a setImmediate after all session_start handlers captured
 *   whatever factory owned the slot (glass-editor's) and registered a
 *   wrapper AROUND it (capture-and-wrap).
 *
 *   MERGED (2026-12-16, oracle finding 7): glass-editor now lives INSIDE
 *   this extension (GlassEditor below) — there is no rival to lose a race
 *   against, so the setImmediate capture-and-reclaim dance is GONE. The
 *   slot is composed DIRECTLY and SYNCHRONOUSLY in one session_start: the
 *   wrapper factory wraps corvid's own glass factory (an empty/unwrapped
 *   slot defaults to it; a stale wrapper from a previous reload generation
 *   is unwrapped first — the reload idempotence law survives unchanged).
 *   The composition mechanics (withRailGutterAround's ONE prototype layer,
 *   byte-identical delegation when the rail is not wanted, restore-on-plain,
 *   re-wrap-on-rearm) are untouched.
 *
 *   The wrapper composes the RAIL_COLS gutter — and the TOP-ALIGNMENT pad —
 *   around the ALREADY-BUILT glass editor: while the rail is wanted, render
 *   is laid out at width - RAIL_COLS and padded to RAIL_PROMPT_LINES when
 *   the box is shorter (blank rows APPENDED after the box's bottom border —
 *   the box's own rows pass through byte-identical, so the box top meets
 *   the art top; at/over target height pad NOTHING) and prefixed with the
 *   blank gutter (the glass border + styling shift right with it, pad rows
 *   best-effort glass-filled through the editor's own context theme); mouse
 *   clicks are re-based by the gutter (X) while clicks in the pad rows below
 *   the box do nothing (like gutter clicks) — in-box rows never shift, so Y
 *   passes through untouched. When the rail is not wanted, render and input
 *   are PURE byte-identical delegation — no gutter, no pad. The wrapped
 *   object stays the glass editor instance — its text buffer, focus,
 *   autocomplete, app shortcuts (the host wires actionHandlers onto the very
 *   object we return) and styling all keep working, because nothing is
 *   copied or proxied.
 *
 *   The PAD AGENT MONITOR fills the pad rows while the agent is busy (and
 *   while background subagent runs / a completion flash keep it alive) and
 *   syncs the host's embedded working status per render (hidden while the
 *   monitor has pad rows, restored otherwise). Rendered BYTES only change
 *   through pad-row fill; the guarded sync emits no bytes and no-ops when
 *   nothing changed.
 *
 *   OPTION 3 — draw the crow: a continuously-rendered NON-CAPTURING overlay
 *   (ctx.ui.custom, overlay: true, nonCapturing: true — the doom-overlay
 *   pattern minus the focus steal) anchored bottom-left of the terminal,
 *   RAIL_COLS wide, renders the rail art bottom-anchored across the
 *   prompt+footer height. The DIALOG GATE hides the art whenever TUI focus
 *   is anywhere but the rail editor (pi's own UI is never covered).
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { CURSOR_MARKER, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { CustomEditor } from "@earendil-works/pi-coding-agent";
import type {
	ExtensionAPI,
	ExtensionContext,
	Theme,
} from "@earendil-works/pi-coding-agent";
import type { EditorTheme, TUI } from "@earendil-works/pi-tui";
import type { ThemeColor } from "@earendil-works/pi-coding-agent";
import type { KeybindingsManager } from "@earendil-works/pi-coding-agent";
import type { TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import {
	type RailPadFiller,
	RAIL_COLS,
	RAIL_LINES,
	RAIL_MIN_WIDTH,
	RAIL_PROMPT_LINES,
	corvidDebugRender,
	corvidDebugRenderError,
	fmtTokens,
	invalidateOdinRailLines,
	odinRailLines,
	railPromptPadCount,
	withRailPromptPad,
} from "./odin-art.ts";

/** pi's editor-slot factory + component types. The package does not
 * re-export `EditorFactory` from its root, so derive both structurally
 * from the UI context's own set/getEditorComponent signatures — always in
 * sync with the real API by construction. */
type CorvidUI = ExtensionContext["ui"];
type CorvidEditorFactory = Exclude<Parameters<CorvidUI["setEditorComponent"]>[0], undefined>;
type CorvidEditorComponent = ReturnType<Exclude<ReturnType<CorvidUI["getEditorComponent"]>, undefined>>;

// ---------------------------------------------------------------------------
// PAD AGENT MONITOR — the working status relocated INTO the rail pad rows
// ---------------------------------------------------------------------------

// SUBAGENT EVENT SURFACE (pi 1.10.0 + pi-subagents) — what a running subagent
//   actually streams to the parent session, verified in source:
//
//   • pi types (core/extensions/types.d.ts): ToolExecutionStartEvent
//     { type, toolCallId, toolName, args, parentToolCallId? };
//     ToolExecutionUpdateEvent { type, toolCallId, toolName, args,
//     partialResult: any, parentToolCallId? }; ToolExecutionEndEvent { type,
//     toolCallId, toolName, result, isError, durationMs?, parentToolCallId? }.
//     A tool's execute() gets onUpdate(partialResult) — each call surfaces to
//     the whole session as a tool_execution_update carrying that object.
//
//   • pi-subagents registers the `subagent` tool (extension/index.js via
//     registerPinnedTool; label "Subagent") whose execute streams progress
//     through onUpdate: every update is
//     { content, details: { mode, results, progress, controlEvents } }
//     (runs/foreground/execution.js emitUpdateSnapshot). `details.progress`
//     is an ARRAY of per-child snapshots; each snapshot (built at
//     execution.js `const progress = {` + update sites) carries:
//     agent (child name), sessionName?, status ("running"|"failed"|…),
//     task — REDACTED to "[prompt redacted]" in streamed snapshots
//     (snapshotProgress) —, model (qualified provider/id), thinking,
//     toolCount, tokens, turnCount, durationMs, lastActivityAt,
//     inputTokens/outputTokens/cacheRead/cacheWrite, window/windowPeak,
//     currentTool + currentToolArgs + currentToolStartedAt + currentPath
//     (the child's LIVE tool), progressText (only for contact_supervisor
//     progress_update calls), activityState ("needs_attention" |
//     "active_long_running"), recentTools[{tool,args,endMs}] and
//     recentOutput[] (bounded tails). Multiple children (workflows/fanout):
//     one snapshot each — the monitor shows the first running child, else
//     the last entry (most-recent-wins for live detail).
//
//   • The task TEXT is not in the updates (redacted), but the tool_call /
//     tool_execution_start ARGS carry it: args.agent + args.task
//     (extension/schemas.js SubagentParamProperties). The monitor captures
//     the task at tool start and merges the live fields from each update.
//
//   • The NATIVE busy display for a subagent is the chat tool card:
//     interactive-mode.js creates a ToolExecutionComponent per
//     tool_execution_start and feeds every update via updateResult() into
//     the subagent tool's renderResult (pi-subagents tui/render.js), which
//     renders the running entry as spinner + agent, a status line
//     `running (model · thinking …) · N turns · N tool uses · ctx …`, a
//     `task: …` line and a live current-tool line — that is the richer
//     information the pad monitor now mirrors in compact form (the operator's
//     priority: model, current task, agent name; the async status entry
//     `⠸ minion [fresh] · running (model · thinking) · 54 turns · 60 tool
//     uses · ctx 74k/1M (7%)` / `task: …` is the reference). The border
//     WorkingStatusIndicator itself is spinner + message only.
//
//   • ASYNC (background) subagents detach: the parent's subagent tool ENDS
//     (tool_execution_end) and the run continues under bg_wait / the async
//     status widget — the pad row clears with the tool, by design. The
//     live run is then visible ONLY through the registry:
//
//       - PROCESS EVENT BUS (verified in source): pi-subagents emits on
//         pi.events (same process, the shared extension EventBus):
//         `subagent:async-started` (runs/background/async-execution.js —
//         payload { lifecycleArtifactVersion, id (= runId), pid, sessionId,
//         mode, agent, description (= the run label, UNREDACTED — the only
//         task-prose source), task ("[prompt redacted]"), asyncDir, agents,
//         chain, ... }), `subagent:async-complete`
//         (runs/background/result-watcher.js — payload { ...result, runId,
//         results[], ... }) and `subagent:process-terminal`
//         (async-execution.js emitProcessTerminalEvent — { version, state,
//         runId, runnerProcessInstanceId }). corvid subscribes to all
//         three; started tracks, complete/terminal drop (keyed by runId).
//
//       - RUN REGISTRY on disk: <TEMP_ROOT>/async-subagent-runs/<runId>/
//         status.json (TEMP_ROOT = /tmp/pi-subagents-<uid>/ by default,
//         shared/types.js). Schema (verified against a live run):
//         { runId, mode, state ("queued"|"running"|"paused"|terminal),
//         startedAt, steps: [{ agent, description (redacted), status,
//         model, thinking, turnCount, toolCount, tokens { input, output,
//         total, window, ... }, recentTools[{ tool, args, endMs }], ... }],
//         totalTokens, ... }. The monitor refreshes live fields from it at
//         most once per second (pi-subagents' own widget animation
//         cadence) while a tracked run exists; a terminal state (anything
//         outside queued/running/paused — active-run-index.js
//         isTerminalAsyncState) or a status.json that never appears drops
//         the run. pi-subagents renders its widget from this same data via
//         its own poller — host-busy plays no part, which is exactly why
//         the pad must not gate on it either.
//
// BORDER GATE (pi 1.10.0) — why setWorkingVisible(false) alone is not enough:
//   the embedded border status renders in CustomEditor.renderTopBorder purely
//   from the editor's workingStatusIndicator OBJECT — it never checks
//   workingVisible at render time. The gate is procedural: the host shows/
//   clears indicator objects (turn_start honors workingVisible; agent_end and
//   setWorkingVisible(false) clear the working kind). But the host ALSO shows
//   indicator objects UNGATED mid-stream — auto_retry_start, compaction,
//   summarization retries and branch summaries all embed straight into the
//   odin border while the pad monitor is active — and
//   clearStatusIndicator(kind) early-returns on kind mismatch, so
//   setWorkingVisible(false) cannot clear them. The BORDER LAW below (the
//   renderTopBorder override) is the corvid-side guarantee: while the monitor
//   owns the pad rows the border renders plain, whatever the host embedded.
//
// INVESTIGATION (pi 1.10.0) — what the built-in working status shows today:
//   dist/modes/interactive/components/status-indicator.js — WorkingStatusIndicator
//   extends pi-tui's Loader: a SPINNER FRAME (default braille ⠋⠙⠹… at 80ms, or
//   the extension's WorkingIndicatorOptions frames via ctx.ui.setWorkingIndicator)
//   plus a MESSAGE ("Working"; extensions can reword it via
//   ctx.ui.setWorkingMessage). NO elapsed time, NO tool names, NO token/cost
//   data — the built-in status is spinner + "Working", nothing more.
//   interactive-mode.js gates it behind `workingVisible` (only
//   ctx.ui.setWorkingVisible and the dispose/reset path ever set it true),
//   shows it at turn_start, and renders it INSIDE the editor's top border when
//   the editor has embedWorkingStatus: true (custom-editor.js renderTopBorder),
//   otherwise as a standalone row above the editor (statusContainer — outside
//   extension control). Retry/compaction/branchSummary indicators share the
//   same show path but are NOT gated on workingVisible.
//   Extension-rebuildable from events: elapsed (agent_start timestamp),
//   activity (tool_call / tool_execution_start toolName, assistant message
//   streaming), tokens/cost (ctx.sessionManager.getBranch() — the footer
//   pattern), thinking level (ctx.thinkingLevel / pi.getThinkingLevel()).
//   Host-internal: the loader's frame counter, the retry countdown, and the
//   compaction/branchSummary indicators.
//
// SUPPRESSION CHOICE (documented per the dispatch): embedWorkingStatus:false
// is the UNCLEAN path — it makes showStatusIndicator fall back to the
// standalone statusContainer row, a working line outside our control. The
// CLEAN suppression is ctx.ui.setWorkingVisible(false) — the official
// extension API for hiding the built-in working row; nothing re-enables it
// behind our back (verified: only an explicit setWorkingVisible(true) or the
// host's dispose/reset path does). While the pad monitor occupies the pad
// rows the embedded status is suppressed; the wrapper re-enables it on any
// render where the monitor has no pad rows to live in (a tall input grows the
// box past RAIL_PROMPT_LINES, leaving zero pad rows), so there is never a
// busy state with NO status at all, and never a frame where both the border
// spinner and the pad monitor show. The spinner in pad row 1 is our own
// (pi's default braille frames, glass-consistent accent paint — UI chrome,
// NOT the odin palette), animated by our own interval driving
// tui.requestRender(). The retry/compaction indicators still surface through
// the border when they appear (host-managed, distinct information).

/** pi's default braille spinner frames (pi-tui Loader DEFAULT_FRAMES) — the
 * pad monitor is UI chrome, painted in theme roles, not the odin palette. */
export const MONITOR_FRAMES: readonly string[] = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
/** Pad monitor animation tick: advances the spinner + refreshes elapsed. */
export const MONITOR_INTERVAL_MS = 100;
/** The glass token the pad rows (and their monitor text) are filled with —
 * the same token promptFillerRow uses for the blank idle pad. */
const MONITOR_BG_TOKEN = "userMessageBg";

/** `12s` / `1m05s` / `1h02m` — compact elapsed, no spaces (width-safe). */
export function formatElapsed(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	const rs = s % 60;
	if (m < 60) return `${m}m${String(rs).padStart(2, "0")}s`;
	return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`;
}

/** One styled run of a monitor row. Roles only — glass-consistent chrome. */
export interface MonitorSegment {
	text: string;
	role: "accent" | "dim" | "muted" | "text";
}

/** Session usage snapshot for the monitor (the footer's branch-sum pattern). */
export interface MonitorUsage {
	input: number;
	output: number;
	cost: number;
}

/** Live detail of a running subagent, merged from the subagent tool's event
 * stream (see the SUBAGENT EVENT SURFACE notes above): identity + task from
 * the tool call args, the live fields from each tool_execution_update's
 * details.progress snapshot. Plain optional fields — absent stays absent. */
export interface SubagentMonitorState {
	/** Child agent name (progress.agent, else args.agent, else "subagent"). */
	agent: string;
	/** Child status ("running" | "failed" | …). */
	status?: string;
	/** Qualified child model id (provider/id, as pi-subagents renders it). */
	model?: string;
	/** pi-subagents' task label — the run/step `label` (the short "2-4 words
	 * on what it does" tag; the status projection exposes it as `taskLabel`,
	 * extension/index.js). Preferred over the raw task prompt for display: the
	 * raw `task` is the spawn prompt and can read like a system prompt. */
	label?: string;
	/** The child's task text — from the tool call args (streamed snapshots
	 * redact it); first line, one-line compact. The TRUNCATED FALLBACK when no
	 * label exists. */
	task?: string;
	/** The child's current tool name + args preview (live). */
	currentTool?: string;
	currentToolArgs?: string;
	/** pi-subagents reported step text (contact_supervisor progress_update). */
	progressText?: string;
	/** Live counters from the progress snapshot. */
	toolCount?: number;
	tokens?: number;
	turnCount?: number;
}

/** One tracked async (background) subagent run: identity + task label from
 * the `subagent:async-started` bus event, live fields refreshed from the
 * run's status.json. Plain fields — tests drive it directly. */
export interface BackgroundRunMonitorState {
	/** pi-subagents run id (the started event's `id`). */
	runId: string;
	/** Child agent name (the started event's `agent`). */
	agent: string;
	/** The run's task label — the started event's `description` (=
	 * agentRunDescription: the caller's `label` param, else the agent's own
	 * description/name — never the raw prompt). */
	task?: string;
	/** The run's own label (status.json step `label` — pi-subagents'
	 * taskLabel projection, the run/step label field). Preferred over task. */
	label?: string;
	/** Absolute run dir — status.json lives here. */
	asyncDir?: string;
	/** Epoch ms recorded when the started event arrived (elapsed clock when
	 * the host is idle — the host's own startedAt is gone by then). */
	startedAt: number;
	/** Live fields from status.json (absent until the first refresh). */
	status?: string;
	model?: string;
	thinking?: string;
	turnCount?: number;
	toolCount?: number;
	tokens?: number;
	/** The child's latest tool name (status.json recentTools tail). */
	currentTool?: string;
}

/** A just-finished background run's brief pad flash (OUTCOME VISIBILITY,
 * 2026-12-15): with the pi-subagents widget FULLY suppressed (patch v2 — the
 * finished card no longer jumps back above the prompt box), the pad shows one
 * completion line — `✓ agent — done · N turns · Nk ctx` — for a few seconds
 * after `subagent:async-complete`, then the monitor timer sweeps it and the
 * pad returns to clean glass. Plain fields — tests drive it directly. */
export interface CompletionFlashMonitorState {
	/** The child agent's name. */
	agent: string;
	/** Terminal outcome label: "done" | "failed" | "stopped". */
	outcome: string;
	/** Final turn count (the run's last status.json snapshot when available). */
	turns?: number;
	/** Final context tokens (the run's last status.json snapshot when available). */
	tokens?: number;
	/** Epoch ms after which the flash clears (the monitor timer sweeps it). */
	until: number;
}

/** Mutable pad-monitor state, updated by agent/tool events. Plain fields so
 * tests (and the mock layouts) can drive it directly. */
export interface MonitorState {
	busy: boolean;
	/** Epoch ms of agent_start (elapsed = now - startedAt). */
	startedAt: number;
	/** Latest activity label: a tool name, or "streaming" while the model streams. */
	activity: string | undefined;
	/** Spinner frame index (advanced by the monitor's own interval). */
	spinnerFrame: number;
	/** Thinking level label, when known. */
	thinkingLevel: string | undefined;
	/** Session cost at agent_start — "cost this turn" = usage.cost - baseline. */
	costBaseline: number;
	/** Live subagent detail while a subagent tool executes; undefined = the
	 * spare row 3 stays blank (busy without delegation renders two rows). */
	subagent: SubagentMonitorState | undefined;
	/** Tracked async (background) subagent runs — OUTLIVE the host run.
	 * The monitor stays lit while this is non-empty even when busy is false
	 * (BACKGROUND-RUN AWARENESS): the pad must not gate on host-busy when
	 * pi-subagents' own widget stays live through the registry. */
	backgroundRuns: BackgroundRunMonitorState[];
	/** The just-finished run's brief completion flash (OUTCOME VISIBILITY) —
	 * undefined = no flash. Swept by the monitor timer after `until`. */
	completionFlash: CompletionFlashMonitorState | undefined;
}

export function createMonitorState(): MonitorState {
	return { busy: false, startedAt: 0, activity: undefined, spinnerFrame: 0, thinkingLevel: undefined, costBaseline: 0, subagent: undefined, backgroundRuns: [], completionFlash: undefined };
}

/** The monitor's real activity gate: the host is busy OR background
 * subagent runs exist OR a completion flash is showing. Everything the
 * monitor gates (rows, border law, embedded-status suppression, the
 * animation timer, the widget-suppression marker) derives from this —
 * never from busy alone. */
export function monitorActive(state: MonitorState): boolean {
	return state.busy || state.backgroundRuns.length > 0 || state.completionFlash !== undefined;
}

/** Defensive parse of one `subagent:async-started` bus event: only a
 * well-formed runId + agent survives; anything foreign stays untracked. */
export function parseBackgroundRunStarted(data: unknown): BackgroundRunMonitorState | undefined {
	if (typeof data !== "object" || data === null) return undefined;
	const d = data as Record<string, unknown>;
	if (typeof d.id !== "string" || d.id.length === 0) return undefined;
	const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
	const run: BackgroundRunMonitorState = {
		runId: d.id,
		agent: str(d.agent) ?? "subagent",
		startedAt: typeof d.startedAt === "number" && Number.isFinite(d.startedAt) ? d.startedAt : Date.now(),
	};
	const task = str(d.description) ?? str(d.goal);
	if (task && task !== SUBAGENT_REDACTED) run.task = oneLineText(task);
	const label = str(d.label);
	if (label) run.label = oneLineText(label);
	if (str(d.asyncDir)) run.asyncDir = str(d.asyncDir);
	return run;
}

/** status.json states outside this set are terminal (active-run-index.js
 * isTerminalAsyncState: everything but queued/running/paused). */
const BG_ACTIVE_STATES = new Set(["queued", "running", "paused"]);

/** True when a status.json `state` (or a run's live `status`) ends the run. */
export function isTerminalBackgroundState(state: unknown): boolean {
	if (typeof state !== "string" || state.length === 0) return false;
	return !BG_ACTIVE_STATES.has(state);
}

/** Live fields extracted from one run's status.json (defensively — a
 * malformed file yields undefined and the run keeps its last known state,
 * the same policy pi-subagents' tracker applies to unreadable runs).
 * Picks the first running step, else the first step at all. `agent` is the
 * picked step's agent name — the FLEET's manager-name fallback (the parent
 * run's status.json steps[0].agent, verified live) and a discovered nested
 * run's display name. */
export function backgroundRunLiveFields(statusJson: unknown):
	| { status: string; agent?: string; model?: string; thinking?: string; turnCount?: number; toolCount?: number; tokens?: number; currentTool?: string; label?: string }
	| undefined {
	if (typeof statusJson !== "object" || statusJson === null) return undefined;
	const d = statusJson as Record<string, unknown>;
	if (typeof d.state !== "string") return undefined;
	const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
	const steps = Array.isArray(d.steps) ? d.steps : [];
	const parsed = steps
		.map((step: unknown) => {
			if (typeof step !== "object" || step === null) return undefined;
			const s = step as Record<string, unknown>;
			const tokens = typeof s.tokens === "object" && s.tokens !== null ? (s.tokens as Record<string, unknown>) : undefined;
			const recentTools = Array.isArray(s.recentTools) ? s.recentTools : [];
			const lastTool = recentTools.length > 0 && typeof recentTools[recentTools.length - 1] === "object" && recentTools[recentTools.length - 1] !== null
				? (recentTools[recentTools.length - 1] as Record<string, unknown>)
				: undefined;
			return {
				status: typeof s.status === "string" ? s.status : "unknown",
				agent: typeof s.agent === "string" && s.agent ? s.agent : undefined,
				label: typeof s.label === "string" && s.label ? s.label : undefined,
				model: typeof s.model === "string" && s.model ? s.model : undefined,
				thinking: typeof s.thinking === "string" && s.thinking ? s.thinking : undefined,
				turnCount: num(s.turnCount),
				toolCount: num(s.toolCount),
				tokens: num(tokens?.total),
				currentTool: typeof lastTool?.tool === "string" && lastTool.tool ? lastTool.tool : undefined,
			};
		})
		.filter((s): s is NonNullable<typeof s> => s !== undefined);
	const pick = parsed.find((s) => s.status === "running") ?? parsed[0];
	if (!pick) return { status: d.state };
	return { ...pick, status: d.state };
}

/** One-line compact of a task/step text: first non-empty line, trimmed —
 * the same "task prose on one line" shape pi-subagents' compactTaskText
 * feeds its `task: …` line. Truncation to the pad width happens at paint. */
export function oneLineText(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const line = value.split("\n").find((l) => l.trim())?.trim();
	return line ? line : undefined;
}

/** The subagent task text from the subagent tool call args (agent + task per
 * SubagentParamProperties); undefined when the args carry none. */
export function subagentTaskFromArgs(args: unknown): string | undefined {
	if (typeof args !== "object" || args === null) return undefined;
	const a = args as Record<string, unknown>;
	return oneLineText(a.task);
}

/** pi-subagents' task label from the subagent tool call args — the optional
 * `label` param ("2-4 words on what it does; appears wherever the run is
 * listed", schemas.js SubagentParamProperties); undefined when absent. The
 * status projection exposes this as `taskLabel` (extension/index.js). */
export function subagentLabelFromArgs(args: unknown): string | undefined {
	if (typeof args !== "object" || args === null) return undefined;
	const a = args as Record<string, unknown>;
	return oneLineText(a.label);
}

const SUBAGENT_REDACTED = "[prompt redacted]";

/** Parse one pi-subagents progress snapshot defensively: only well-typed
 * fields survive; anything absent/foreign stays absent. */
function parseSubagentProgressEntry(entry: unknown): SubagentMonitorState | undefined {
	if (typeof entry !== "object" || entry === null) return undefined;
	const p = entry as Record<string, unknown>;
	const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
	const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
	const agent = str(p.agent) ?? "subagent";
	const task = str(p.task);
	const label = str(p.taskLabel) ?? str(p.label);
	return {
		agent,
		status: str(p.status),
		model: str(p.model),
		...(label && label !== SUBAGENT_REDACTED ? { label: oneLineText(label) } : {}),
		...(task && task !== SUBAGENT_REDACTED ? { task: oneLineText(task) } : {}),
		currentTool: str(p.currentTool),
		currentToolArgs: str(p.currentToolArgs),
		progressText: str(p.progressText),
		toolCount: num(p.toolCount),
		tokens: num(p.tokens),
		turnCount: num(p.turnCount),
	};
}

/** Extract the live subagent state from a tool_execution_update's
 * partialResult — `{ details: { progress: [...] } }` per emitUpdateSnapshot.
 * Picks the first running child, else the last entry (live detail wins).
 * Undefined when the payload carries no usable progress (non-subagent tools
 * stream other shapes; foreign payloads are ignored, never trusted). */
export function readSubagentProgress(partial: unknown): SubagentMonitorState | undefined {
	if (typeof partial !== "object" || partial === null) return undefined;
	const details = (partial as Record<string, unknown>).details;
	if (typeof details !== "object" || details === null) return undefined;
	const list = (details as Record<string, unknown>).progress;
	if (!Array.isArray(list) || list.length === 0) return undefined;
	const parsed = list.map(parseSubagentProgressEntry).filter((e): e is SubagentMonitorState => e !== undefined);
	if (parsed.length === 0) return undefined;
	return parsed.find((e) => e.status === "running") ?? parsed[parsed.length - 1];
}

/** The pad's model display: the qualified id minus the provider segment
 * ("openrouter/z-ai/glm-5.3-flash" -> "z-ai/glm-5.3-flash") — the pad row is
 * 60 columns and the task text has priority; the footer and the async status
 * widget carry the full qualified id. */
export function shortModelId(model: string): string {
	const slash = model.indexOf("/");
	return slash >= 0 ? model.slice(slash + 1) : model;
}

/** Merge a live progress snapshot into the running subagent state: identity
 * (agent/task) captured at tool start survives — streamed snapshots redact
 * the task — while live fields refresh. */
export function mergeSubagentProgress(
	current: SubagentMonitorState | undefined,
	next: SubagentMonitorState,
): SubagentMonitorState {
	return {
		...next,
		agent: next.agent !== "subagent" ? next.agent : current?.agent ?? next.agent,
		task: next.task ?? current?.task,
		label: next.label ?? current?.label,
	};
}

/** Pad row 1 — spinner frame + elapsed + current activity — shared verbatim by
 * the compact monitor and the FLEET view (the fleet's row 1 is this row
 * UNCHANGED; the fleet only claims the rows below it). */
export function monitorSpinnerRow(state: MonitorState, now: number): MonitorSegment[] {
	const primary = state.backgroundRuns[0];
	const elapsedFrom = state.busy ? state.startedAt : primary?.startedAt ?? now;
	const spinner = MONITOR_FRAMES[state.spinnerFrame % MONITOR_FRAMES.length] ?? "";
	const bgActivity = state.backgroundRuns.length > 1 ? `async subagent ×${state.backgroundRuns.length}` : "async subagent";
	return [
		{ text: spinner, role: "accent" },
		{ text: ` ${formatElapsed(now - elapsedFrom)}`, role: "muted" },
		{ text: ` ${state.activity ?? (state.busy ? "working" : bgActivity)}`, role: "dim" },
	];
}

/**
 * The monitor's content, as styled-segment rows (UNPAINTED — painting happens
 * in paintMonitorRow against whichever theme the wrapper can reach):
 *   row 1  spinner frame + elapsed + current activity (latest tool / state;
 *          with the host idle and only background runs tracked, the activity
 *          reads "async subagent" and the elapsed clock is the oldest
 *          running run's)
 *   row 2  session tokens up/down + cost this turn + thinking level
 *   row 3  while a subagent tool executes OR a background run is tracked:
 *          `agent · model · task: …` — the pi-subagents async-status detail
 *          the operator asked for (priority: agent name, model, current task; the
 *          child's counters would not fit and the chat tool card already
 *          carries them). The task shown is pi-subagents' taskLabel (the
 *          run/step `label`) when one exists — the raw args.task spawn
 *          prompt is the truncated fallback. The FOREGROUND subagent detail
 *          wins while its tool runs; otherwise the oldest tracked background
 *          run renders. Without any subagent row 3 is spare/blank again —
 *          two rows, as before.
 *          COMPLETION FLASH (2026-12-15): for a few seconds after a tracked
 *          background run completes, row 3 is the outcome line instead —
 *          `✓ agent — done · N turns · Nk ctx` — the pad-side replacement for
 *          the suppressed widget's finished card (no jump-back). With nothing
 *          else active the flash is the ONLY row (no spinner, no ghost
 *          "async subagent" line); anything richer (host busy, other runs, a
 *          live subagent) keeps rows 1-2 and the flash still owns row 3 until
 *          it sweeps. A new run/subagent/turn clears the flash immediately.
 * Empty array when idle — the pad rows return to clean glass fill.
 */
export function monitorRows(state: MonitorState, usage: MonitorUsage, now: number): MonitorSegment[][] {
	const flash = state.completionFlash;
	const flashLive = flash !== undefined && now < flash.until;
	if (!monitorActive(state)) return [];
	if (!flashLive && flash !== undefined) {
		// an EXPIRED flash the timer has not swept yet (≤ one monitor tick):
		// it must not gate the pad — without this, the idle sweep window would
		// render a ghost "async subagent 0s" spinner line
		if (!monitorActive({ ...state, completionFlash: undefined })) return [];
	}
	const row1 = monitorSpinnerRow(state, now);
	const primary = state.backgroundRuns[0];
	const turnCost = Math.max(0, usage.cost - state.costBaseline);
	const row2: MonitorSegment[] = [
		{ text: `↑${fmtTokens(usage.input)} ↓${fmtTokens(usage.output)}`, role: "muted" },
		{ text: ` $${turnCost.toFixed(3)} turn`, role: "dim" },
	];
	// with the host idle the tracked run's own thinking level surfaces (the
	// host's ctx.thinkingLevel is a stale session value then — the run's is live)
	if (state.thinkingLevel) row2.push({ text: ` · think ${state.thinkingLevel}`, role: "dim" });
	else if (!state.busy && primary?.thinking) row2.push({ text: ` · think ${primary.thinking}`, role: "dim" });
	const rows: MonitorSegment[][] = [row1, row2];
	if (flashLive && flash) {
		const flashRow: MonitorSegment[] = [
			{ text: flash.outcome === "done" ? "✓" : "✗", role: "accent" },
			{ text: ` ${flash.agent} — ${flash.outcome}`, role: "muted" },
		];
		if (flash.turns !== undefined) flashRow.push({ text: ` · ${flash.turns} turn${flash.turns === 1 ? "" : "s"}`, role: "dim" });
		if (flash.tokens !== undefined) flashRow.push({ text: ` · ${fmtTokens(flash.tokens)} ctx`, role: "dim" });
		// flash-only: the pad shows exactly one row — no spinner, no ghost
		// "async subagent" line above a finished outcome
		if (!state.busy && state.backgroundRuns.length === 0 && !state.subagent) return [flashRow];
		rows.push(flashRow);
		return rows;
	}
	const sub = state.subagent ?? (primary ? backgroundRunAsSubagent(primary) : undefined);
	if (sub) {
		const row3: MonitorSegment[] = [{ text: sub.agent, role: "accent" }];
		if (sub.model) row3.push({ text: ` · ${shortModelId(sub.model)}`, role: "muted" });
		// MONITOR FIX (2026-12-15): pi-subagents' taskLabel — the run/step
		// `label` ("2-4 words on what it does") — is preferred; the raw
		// args.task is the spawn prompt and can read like a system prompt, so
		// it is the truncated fallback when no label exists (paint truncates
		// width-safely).
		const step = sub.label ?? sub.task ?? sub.progressText ?? (sub.currentTool ? `${sub.currentTool} ${sub.currentToolArgs ?? ""}`.trim() : undefined) ?? sub.status;
		if (step) row3.push({ text: ` · task: ${step}`, role: "dim" });
		rows.push(row3);
	}
	return rows;
}

/** A tracked background run renders in row 3 through the same
 * SubagentMonitorState shape as a foreground subagent — the pad shows one
 * detail row either way (the operator's priority: agent name, model, task). */
export function backgroundRunAsSubagent(run: BackgroundRunMonitorState): SubagentMonitorState {
	return {
		agent: run.agent,
		status: run.status,
		model: run.model,
		task: run.task,
		label: run.label,
		currentTool: run.currentTool,
		toolCount: run.toolCount,
		tokens: run.tokens,
		turnCount: run.turnCount,
	};
}

// ---------------------------------------------------------------------------
// SUBAGENT FLEET — the pad's manager→worker columns (the operator, 2026-12-16)
// ---------------------------------------------------------------------------
// the operator's request: in the pad area below the prompt bar, show ALL running
// subagents ORGANISED UNDER THEIR MANAGER AGENT. The block grows DOWNWARD by
// colonizing the odin footer's two always-blank rows + the pad rows; max FOUR
// columns (the operator amended from 3); the footer's statuses + stats rows NEVER
// yield; idle = zero fleet rows (today's look byte-for-byte); the completion
// flash is never swallowed (flash live → today's compact rendering; the flash
// is the replacement for the suppressed widget's finished card).
//
// DATA PLUMBING — verified against pi-subagents' on-disk reality (2026-12-16):
//
//   The dispatch specified a childRunId→parentRunId edge map parsed from FILE
//   NAMES in <TEMP_ROOT>/nested-subagent-events/. The live directory does NOT
//   match that model: its entries are per-run ROUTE DIRECTORIES named
//   `<rootRunId>-<capabilityToken>` (nested-events.js createNestedRoute — the
//   second UUID is a random capability token, NOT a parent run id; route.json
//   on disk confirms it), and they are created EAGERLY for every nested-
//   capable run (33 route dirs vs 28 async runs live) — so a route's presence
//   is not even a has-children signal. The real child→parent structure lives
//   in `<TEMP_ROOT>/nested-subagent-runs/<rootRunId>/<childRunId>/`: a nested
//   async run's asyncDir is validated to sit exactly there
//   (resolveNestedAsyncDir), so NAME-ONLY parsing of that tree gives exactly
//   the childRunId→parentRunId edge map the dispatch wanted — and each
//   child's status.json (same schema the monitor already sweeps) carries its
//   live fields. The fleet therefore:
//
//   • derives edges from (a) a tracked run's OWN asyncDir path (a tracked run
//     whose asyncDir sits under nested-subagent-runs/<P>/<runId> is P's child
//     — zero extra I/O) and (b) an mtime-cached readdir of nested-subagent-
//     runs/ (name-only, per the dispatch's perf law); nested-subagent-events
//     is still scanned name-only (parseNestedRouteName) per the dispatch,
//     but its route roots are deliberately NOT used for grouping (eager
//     creation + capability token — documented deviation, not improvisation);
//   • refreshes discovered nested runs' live fields inside the EXISTING 1s
//     status.json sweep (no new timers), mtime-cached per child;
//   • treats the fleet as a VIEW: the pure layout below takes explicit runs/
//     edges/manager inputs (the harness drives them synthetically); the
//     runtime just feeds it.
//
//   KNOWN LINKAGE LIMITATIONS (documented per the dispatch): the foreground
//   subagent's progress snapshots carry NO run id (verified in pi-subagents'
//   foreground execution.js), so monitor.subagent has no runId — the edge map
//   cannot apply to it and it renders in the "direct" column. A foreground
//   manager's FOREGROUND (non-async) children leave no status.json at all,
//   so they are invisible to the fleet: a manager known to have children but
//   with none visible renders "(working)" in its column. Nested async runs
//   deeper than one level flatten under their TREE ROOT (the nested-subagent-
//   runs layout is flat per root), so a manager-of-managers chain shows the
//   mid-level manager as both a header column and a worker row under its own
//   manager — every running subagent stays visible, per the operator's ask.

/** A run known to the fleet view. `runId` "" = the foreground subagent
 * (no run id exists for it — direct only). */
export interface FleetRun {
	runId: string;
	agent: string;
	/** Live state: "queued" | "running" | "paused" (terminal runs are never fed in). */
	status?: string;
	currentTool?: string;
	startedAt: number;
}

/** A fleet-discovered nested run: not tracked by the monitor's bus events —
 * found via the nested-subagent-runs dir tree, live fields from its own
 * status.json (refreshed by the existing 1s sweep). */
export interface NestedFleetRun extends FleetRun {
	parentRunId: string;
}

/** childRunId → parentRunId (the manager). Name-derived only — no contents. */
export type FleetEdgeMap = ReadonlyMap<string, string>;

/** One fleet column: a manager (or the top-level "direct" column) and its
 * live worker runs, sorted by startedAt. */
export interface FleetGroup {
	/** The manager's run id; "" for the direct top-level column. */
	managerRunId: string;
	name: string;
	workers: FleetRun[];
}

/** the operator's column laws. */
export const FLEET_MAX_COLUMNS = 4;
export const FLEET_MIN_COLUMN_WIDTH = 12;
/** The footer's two ALWAYS-BLANK rows (footer.ts `lines = ["", ""]`) — the
 * fleet's continuation capacity. Rows 3-4 (statuses + stats) NEVER yield. */
export const FLEET_FOOTER_ROWS = 2;
/** The fleet needs spinner + headers in the PAD to be worth rendering; below
 * this the fleet collapses to today's compact single-view monitor (the old
 * compact threshold — the compact view then yields per the existing law). */
export const FLEET_MIN_PAD_ROWS = 2;

/** Strict pi-subagents run id shape (a UUID v4-ish 36-char hex-dash token). */
export function isFleetRunId(value: string): boolean {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

/** Parse one nested-subagent-events entry name per the dispatch's law:
 * /^([0-9a-f-]{36})-([0-9a-f-]{36})/ → the two 36-char groups. LIVE FINDING
 * (documented above): the first group is the route's ROOT run id (a manager
 * candidate); the second is a random capability token, never a parent run id
 * — the fleet groups via nested-subagent-runs instead. Undefined for foreign
 * names (route.json, .route-index, junk). */
export function parseNestedRouteName(name: string): { first: string; second: string } | undefined {
	const m = name.match(/^([0-9a-f-]{36})-([0-9a-f-]{36})/);
	return m ? { first: m[1] ?? "", second: m[2] ?? "" } : undefined;
}

/** The parent run id when an asyncDir sits inside pi-subagents' nested run
 * tree: `<TEMP_ROOT>/nested-subagent-runs/<parentRunId>/<runId>` — name-parse
 * of the tracked run's own asyncDir (zero extra I/O). Undefined for top-level
 * runs (async-subagent-runs/<runId>) and foreign paths. */
export function parentRunIdFromAsyncDir(asyncDir: string): string | undefined {
	const marker = "/nested-subagent-runs/";
	const i = asyncDir.indexOf(marker);
	if (i < 0) return undefined;
	const seg = asyncDir.slice(i + marker.length).split("/")[0] ?? "";
	return isFleetRunId(seg) ? seg : undefined;
}

/** Column allocation (PURE — the degrade cascade): the fleet lays out
 * `managerCount` columns across `regionWidth` (the editor width minus the
 * RAIL_COLS gutter), max FLEET_MAX_COLUMNS, degrading 4→3→2→1 whenever a
 * column would drop under FLEET_MIN_COLUMN_WIDTH. Each column gets
 * floor(regionWidth/count); the last absorbs the remainder (the full region
 * is used — no ragged right edge). */
export function fleetColumns(regionWidth: number, managerCount: number): number[] {
	if (managerCount <= 0 || regionWidth <= 0) return [];
	let count = Math.min(FLEET_MAX_COLUMNS, managerCount);
	while (count > 1 && Math.floor(regionWidth / count) < FLEET_MIN_COLUMN_WIDTH) count--;
	const base = Math.floor(regionWidth / count);
	const widths = Array.from({ length: count }, () => base);
	widths[count - 1] = regionWidth - base * (count - 1);
	return widths;
}

/** The live glyph/status law (the operator-confirmed): running ▸ solid; queued ○
 * dimmed; paused ‖ dimmed. Terminal states never reach the view. */
function fleetWorkerSegments(run: FleetRun, width: number): MonitorSegment[] {
	const dim = run.status === "queued" || run.status === "paused";
	const glyph = run.status === "queued" ? "○" : run.status === "paused" ? "‖" : "▸";
	const label = `${glyph} ${run.agent}`;
	const text = run.currentTool ? `${label} · ${run.currentTool}` : label;
	return [{ text: truncateToWidth(text, Math.max(0, width), "…"), role: dim ? "dim" : "muted" }];
}

/** Fleet groups (PURE): runs organized under their manager via the edge map;
 * parentless runs land in the "direct" top-level column; a known manager
 * with no visible workers still yields its column (rendered "(working)").
 * Order: direct first, then managers by their oldest worker's startedAt
 * ("(working)" managers last, by their own tracked startedAt when known).
 * A run that is itself a manager keeps its header column AND appears as a
 * worker row under its own manager (every running subagent stays visible). */
export function fleetGroups(
	runs: readonly FleetRun[],
	edges: FleetEdgeMap,
	managerIds: ReadonlySet<string>,
	managerNames: ReadonlyMap<string, string>,
): FleetGroup[] {
	const byManager = new Map<string, FleetRun[]>();
	const direct: FleetRun[] = [];
	for (const run of runs) {
		const parent = run.runId ? edges.get(run.runId) : undefined;
		if (parent && managerIds.has(parent)) {
			const list = byManager.get(parent);
			if (list) list.push(run);
			else byManager.set(parent, [run]);
		} else {
			direct.push(run);
		}
	}
	for (const list of byManager.values()) list.sort((a, b) => a.startedAt - b.startedAt);
	direct.sort((a, b) => a.startedAt - b.startedAt);
	const groups: FleetGroup[] = [];
	if (direct.length > 0) groups.push({ managerRunId: "", name: "direct", workers: direct });
	const trackedStart = new Map<string, number>();
	for (const run of runs) if (run.runId) trackedStart.set(run.runId, run.startedAt);
	const managerEntries = Array.from(byManager.entries());
	// managers known to manage but with no live workers → "(working)" columns
	for (const id of managerIds) {
		if (!byManager.has(id) && (trackedStart.has(id) || managerNames.has(id))) {
			managerEntries.push([id, []]);
		}
	}
	// sort key: a group's oldest worker; a "(working)" group falls back to its
	// own tracked run's startedAt, else last (Infinity — deterministic)
	const workingKey = (id: string): number => trackedStart.get(id) ?? Infinity;
	managerEntries.sort(([ida, wa], [idb, wb]) => {
		const ka = wa.length > 0 ? wa[0]?.startedAt ?? Infinity : workingKey(ida);
		const kb = wb.length > 0 ? wb[0]?.startedAt ?? Infinity : workingKey(idb);
		return ka - kb;
	});
	for (const [id, workers] of managerEntries) {
		groups.push({ managerRunId: id, name: managerNames.get(id) ?? "manager", workers });
	}
	return groups;
}

/** The fleet's tracked-run feed: live background runs + the foreground
 * subagent (runId "" — it has none, so the edge map cannot apply to it and
 * it renders in the direct column). Terminal states are excluded defensively
 * (the sweep reaps them, but a render never shows a dead run). */
export function fleetRunsFromMonitor(state: MonitorState): FleetRun[] {
	const runs: FleetRun[] = [];
	for (const run of state.backgroundRuns) {
		if (run.status !== undefined && isTerminalBackgroundState(run.status)) continue;
		runs.push({ runId: run.runId, agent: run.agent, status: run.status, currentTool: run.currentTool, startedAt: run.startedAt });
	}
	if (state.subagent) {
		runs.push({
			runId: "",
			agent: state.subagent.agent,
			status: state.subagent.status,
			currentTool: state.subagent.currentTool,
			startedAt: state.busy ? state.startedAt : Date.now(),
		});
	}
	return runs;
}

/** One fleet view input — everything the PURE layout needs; the runtime and
 * the harness both build it (plain fields, direct state driving). */
export interface FleetViewInput {
	state: MonitorState;
	now: number;
	/** Region width right of the RAIL_COLS gutter (the pad's inner width). */
	regionWidth: number;
	/** The pad's current row capacity (the noted viewport; 3 at a minimal box). */
	padRows: number;
	/** Footer blank rows available (2 in rail mode; 0 plain/narrow). */
	footerRows: number;
	runs: readonly FleetRun[];
	edges: FleetEdgeMap;
	managerIds: ReadonlySet<string>;
	managerNames: ReadonlyMap<string, string>;
}

export interface FleetView {
	/** True when fleet rows replace the compact monitor view. */
	active: boolean;
	/** The pad's fleet rows: [spinner, headers, worker...]. */
	pad: MonitorSegment[][];
	/** Fleet continuation rows for the footer's two blank rows. */
	footer: MonitorSegment[][];
}

const FLEET_INACTIVE: FleetView = { active: false, pad: [], footer: [] };

/** Join one row's column cells to fixed widths (each cell truncated
 * width-safely, then space-padded — the row is exactly regionWidth wide
 * before painting, and paintMonitorRow fills the remainder with glass). */
function fleetJoinRow(cells: MonitorSegment[][], widths: readonly number[]): MonitorSegment[] {
	const out: MonitorSegment[] = [];
	for (let i = 0; i < widths.length; i++) {
		const width = widths[i] ?? 0;
		const cell = cells[i] ?? [];
		let text = cell.map((s) => s.text).join("");
		const role = cell[0]?.role ?? "dim";
		if (visibleWidth(text) > width) text = truncateToWidth(text, width, "…");
		const padWidth = Math.max(0, width - visibleWidth(text));
		out.push({ text: `${text}${" ".repeat(padWidth)}`, role });
	}
	return out;
}

/**
 * The fleet layout (PURE): pad row 1 is the UNCHANGED spinner row; pad row 2
 * the manager headers ("◆ <name> (N)", up to 4 columns, surplus managers
 * folded as "+N managers" in the last column); pad rows 3.. the worker rows
 * ("▸ <agent> · <currentTool>", sorted by startedAt; overflow "+N more" per
 * column); the footer's two blank rows carry the fleet continuation when the
 * worker rows outgrow the pad. YIELD CASCADE (input growth — the block clips
 * from the BOTTOM, so the footer fleet rows drop first, then pad worker rows,
 * then the headers): shown = min(desired, padRows + footerRows). Below the
 * old compact threshold (padRows < 2 — the spinner row alone would be left)
 * the fleet COLLAPSES to today's compact monitor view, which then yields per
 * the existing monitorCount law. A live completion flash forces the compact
 * view too (the flash is never swallowed). Inactive when there is nothing to
 * organize (no runs, no known managers) — idle = zero fleet rows.
 */
export function fleetLayout(input: FleetViewInput): FleetView {
	const { state, now } = input;
	// completion flash law: a LIVE flash renders today's compact view (flash
	// owns row 3 exactly as before); an EXPIRED-but-unswept flash must not
	// gate the pad (the same ghost rule monitorRows applies)
	const flash = state.completionFlash;
	if (flash) {
		if (now < flash.until) return FLEET_INACTIVE;
		if (!monitorActive({ ...state, completionFlash: undefined })) return FLEET_INACTIVE;
	}
	if (input.padRows < FLEET_MIN_PAD_ROWS) return FLEET_INACTIVE; // compact collapse
	const groups = fleetGroups(input.runs, input.edges, input.managerIds, input.managerNames);
	if (groups.length === 0) return FLEET_INACTIVE;
	const widths = fleetColumns(input.regionWidth, groups.length);
	if (widths.length === 0) return FLEET_INACTIVE;
	const shownGroups = groups.slice(0, widths.length);
	const surplus = groups.length - shownGroups.length;
	// headers row: "◆ <name> (N)", the last column carrying "+N managers"
	const headerCells = shownGroups.map((g, i) => {
		let text = `◆ ${g.name}`;
		if (g.workers.length > 0) text += ` (${g.workers.length})`;
		if (surplus > 0 && i === shownGroups.length - 1) text += ` +${surplus} managers`;
		return [{ text, role: "accent" as const }];
	});
	const headers = fleetJoinRow(headerCells, widths);
	const naturalDepth = Math.max(...shownGroups.map((g) => g.workers.length || 1));
	const desiredRows = 2 + naturalDepth;
	const shown = Math.min(desiredRows, input.padRows + input.footerRows);
	if (shown < 2) return FLEET_INACTIVE; // defensive — padRows >= 2 already guarantees this
	const padCount = Math.min(shown, input.padRows);
	const footerCount = Math.min(input.footerRows, Math.max(0, shown - padCount));
	const workerRows = Math.max(0, shown - 2);
	const buildWorkerRow = (index: number): MonitorSegment[] =>
		fleetJoinRow(
			shownGroups.map((g, col) => {
				const width = widths[col] ?? 0;
				if (g.workers.length === 0) {
					// manager known to manage, children invisible → "(working)"
					return index === 0 ? [{ text: truncateToWidth("(working)", width, "…"), role: "dim" as const }] : [];
				}
				// overflow law: a column with more workers than visible rows shows
				// its first (workerRows - 1) workers and "+N more" in the last row
				const reserve = g.workers.length > workerRows ? 1 : 0;
				const shownWorkers = workerRows - reserve;
				if (index < Math.min(g.workers.length, shownWorkers)) {
					return fleetWorkerSegments(g.workers[index] as FleetRun, width);
				}
				if (reserve && index === workerRows - 1) {
					return [{ text: truncateToWidth(`+${g.workers.length - shownWorkers} more`, width, "…"), role: "dim" as const }];
				}
				return [];
			}),
			widths,
		);
	const pad: MonitorSegment[][] = [monitorSpinnerRow(state, now), headers];
	const footer: MonitorSegment[][] = [];
	for (let i = 0; i < workerRows; i++) {
		const row = buildWorkerRow(i);
		if (2 + i < padCount) pad.push(row);
		else if (2 + i < padCount + footerCount) footer.push(row);
	}
	return { active: true, pad, footer };
}

/** The theme surface the monitor paints through, duck-typed like
 * promptFillerRow's sessionCtx reach: the real pi Theme (fg/bg/style) when the
 * wrapped editor exposes it; anything missing degrades to plain text. */
export type MonitorTheme = {
	fg?(role: string, text: string): string;
	bg?(token: string, text: string): string;
	style?(text: string, options: { fg?: string; bg?: string }): string;
};

function paintMonitorSegment(theme: MonitorTheme | undefined, segment: MonitorSegment): string {
	if (theme?.style) {
		try {
			const painted = theme.style(segment.text, { fg: segment.role, bg: MONITOR_BG_TOKEN });
			if (typeof painted === "string") return painted;
		} catch {
			// style unavailable — fall through to fg/plain (a render never crashes over styling)
		}
	}
	if (theme?.fg) {
		try {
			return theme.fg(segment.role, segment.text);
		} catch {
			return segment.text;
		}
	}
	return segment.text;
}

/** Paint one monitor row to EXACTLY `width` columns: styled segments (fg role
 * + glass bg when the theme supports it), truncated width-safely, then the
 * remainder filled with the same glass background — a monitor row never
 * stripes the pad. Unpaintable themes degrade to plain text + spaces. */
export function paintMonitorRow(segments: readonly MonitorSegment[], theme: MonitorTheme | undefined, width: number): string {
	if (width <= 0) return "";
	let content = segments.map((s) => paintMonitorSegment(theme, s)).join("");
	if (visibleWidth(content) > width) content = truncateToWidth(content, width, theme?.fg?.("dim", "…") ?? "…");
	const rest = width - visibleWidth(content);
	if (rest <= 0) return content;
	const fill = " ".repeat(rest);
	if (theme?.bg) {
		try {
			return content + theme.bg(MONITOR_BG_TOKEN, fill);
		} catch {
			return content + fill;
		}
	}
	return content + fill;
}

/** Paint one FLEET continuation line for the odin footer's blank rows: fg
 * roles only here — the footer's odinRailFooterLines owns the row's
 * userMessageBg glass fill (the colour block extends down to just before
 * the statuses line, the operator 2026-12-17) and the statuses/stats rows around
 * them keep their own bare styling. Unpaintable themes degrade to plain
 * text; a render never crashes over styling. */
export function paintFleetFooterLine(segments: readonly MonitorSegment[], theme: MonitorTheme | undefined): string {
	return segments
		.map((s) => {
			if (theme?.fg) {
				try {
					return theme.fg(s.role, s.text);
				} catch {
					return s.text;
				}
			}
			return s.text;
		})
		.join("");
}

/** What the editor wrappers need from the live monitor (provided by the
 * extension closure; undefined monitor = the pre-monitor behavior exactly). */
export interface RailPadMonitor {
	/** Painted pad row `index` (0 = the first row below the box) at the given
	 * inner width, or undefined when that row is blank (idle / beyond content). */
	row(index: number, innerWidth: number): string | undefined;
	/** True while the monitor owns the pad (agent busy) — the BORDER LAW's
	 * render-time signal for OdinRailEditor.renderTopBorder. */
	active(): boolean;
	/** How many monitor rows the pad WOULD show right now (0 when idle) —
	 * the fixed-block budget's input: monitor rows yield, from the bottom,
	 * before the box may grow into their rows. */
	rowCount(): number;
	/** Per-render sync of the host's embedded working status: monitorShowing
	 * true hides it (the monitor lives ONLY in the pad), false restores it
	 * (zero pad rows / rail not wanted — never a busy state with no status).
	 * Guarded no-op when nothing changed or when idle. */
	syncEmbedded(monitorShowing: boolean): void;
	/** Per-render viewport note from the editor wrapper: how many pad rows the
	 * current render has below the box (3 at a minimal box, shrinking as the
	 * input grows) and the pad's inner width. The SUBAGENT FLEET's yield
	 * cascade budgets its pad/footer split from this — called BEFORE rowCount()
	 * in the same render so the fleet and the box agree on the geometry. */
	noteViewport(padRows: number, regionWidth: number): void;
}

// ---------------------------------------------------------------------------
// OPTION 2: the reserved gutter
// ---------------------------------------------------------------------------

/** True when the editor should render with the reserved left gutter. */
export function railGutterActive(width: number, railWanted: boolean): boolean {
	return railWanted && width >= RAIL_MIN_WIDTH;
}

/** Chrome rows the box always carries (top + bottom border). */
export const BOX_CHROME_ROWS = 2;
/** Max visible input rows while the rail is active: the FIXED BLOCK of
 * RAIL_PROMPT_LINES rows holds at most RAIL_PROMPT_LINES - 2 input rows —
 * the box grows downward into the pad only this far, then scrolls
 * internally. (Non-rail paths keep pi's natural growth upward.) */
export const RAIL_MAX_INPUT_ROWS = RAIL_PROMPT_LINES - BOX_CHROME_ROWS;

/** The rendered inner geometry of the rail editor at a width (mouse
 * hit-test + windowing state). */
interface RailGeom {
	width: number;
	/** Input rows DISPLAYED (the window size, ≤ RAIL_MAX_INPUT_ROWS). */
	inputRows: number;
	/** First displayed row within the editor's own visible row space
	 * (0 = no windowing). */
	windowStart: number;
	/** True when the display is a window onto more input rows. */
	windowed: boolean;
	/** Rendered non-pad inner rows: borders + displayed input rows
	 * (+ autocomplete rows when the menu is open). */
	contentRows: number;
}

/** The hidden-count a pi-tui scroll border carries (`↑ N more` / `↓ N more`,
 * components/editor.js createScrollBorder); 0 for a plain border. The
 * editor's scrollOffset is private — its borders are the public record. */
function parseScrollHidden(borderLine: string | undefined): number {
	if (!borderLine) return 0;
	const m = borderLine.match(/[↑↓] (\d+) more/);
	return m ? Number(m[1]) : 0;
}

/** Prefix every editor line with the blank gutter, clamped to the width. */
export function withRailGutter(inner: readonly string[], width: number): string[] {
	const pad = " ".repeat(RAIL_COLS);
	return inner.map((l) => truncateToWidth(pad + l, width));
}

/**
 * Odin's editor: pi's own CustomEditor (app shortcuts + agent controls
 * preserved; embedWorkingStatus keeps the working status INSIDE the top
 * border so it shifts with the gutter) plus a fixed RAIL_COLS left gutter
 * while the rail is wanted — and the FIXED BLOCK: while the rail is active
 * the block (box + pad) is EXACTLY RAIL_PROMPT_LINES rows tall, the top
 * border always on the same screen row (== the art top):
 *
 *   - the box grows DOWNWARD into the pad as the input grows; the monitor
 *     rows yield first, from the bottom (row 3, then row 2, the spinner row
 *     last) — the box never shows more than RAIL_MAX_INPUT_ROWS input rows;
 *   - input beyond that scrolls INTERNALLY: pi-tui's Editor caps its own
 *     scroll window at max(5, 30% of terminal rows) — no option, and its
 *     minimum (5) is above our budget — so the wrapper windows the editor's
 *     rendered input rows around the cursor (CURSOR_MARKER line kept
 *     visible, anchored to the window bottom) and rebuilds both borders
 *     with the true hidden counts (the editor's own scroll indicators are
 *     parsed from its borders and folded into ours — its scrollOffset and
 *     visible-row count are private); arrow navigation still follows the
 *     cursor and the window follows it on every render;
 *   - leftover rows (below the box, past the monitor rows) stay blank glass;
 *   - an active autocomplete menu still appends its rows below the bottom
 *     border (host-managed interactive surface) and suspends windowing —
 *     the documented exception to the fixed height;
 *   - when the rail is NOT wanted (/corvid-footer plain,
 *     narrow terminals) render and input behave byte-identically to the
 *     built-in editor — natural growth upward, no cap.
 *
 * The gutter is BLANK — the overlay paints the art there; no typed
 * character is ever covered. Mouse clicks are re-based by the gutter (X)
 * and by the scroll window (Y); clicks in the pad rows below the box do
 * nothing (like gutter clicks); in-box rows never shift, so unscrolled Y
 * passes through untouched.
 */
export class OdinRailEditor extends CustomEditor {
	private railWanted: () => boolean;
	/** The pad agent monitor (undefined = pre-monitor behavior exactly). */
	private monitor: RailPadMonitor | undefined;
	/** Whether the pad monitor owns the pad rows for the render CURRENTLY in
	 * flight — computed at the top of renderInner (before super.render, whose
	 * border pass consults it) and honored by the renderTopBorder override.
	 * Defaults false: idle / narrow / pre-monitor behavior exactly. */
	private monitorShowing = false;
	/** The rendered inner geometry at the last width (mouse hit-test): how
	 * many input rows are displayed, where the scroll window starts, whether
	 * the display is a window onto more rows, and how many non-pad content
	 * rows the inner render carried. */
	private lastGeom: RailGeom | undefined;

	constructor(
		tui: ConstructorParameters<typeof CustomEditor>[0],
		theme: ConstructorParameters<typeof CustomEditor>[1],
		keybindings: ConstructorParameters<typeof CustomEditor>[2],
		railWanted: () => boolean,
		monitor?: RailPadMonitor,
	) {
		super(tui, theme, keybindings, { embedWorkingStatus: true });
		this.railWanted = railWanted;
		this.monitor = monitor;
	}

	/** BORDER LAW — the pad monitor's render-time guarantee that the border
	 * cannot show a status while the pad monitor is active. The host's
	 * embedded status renders from the editor's workingStatusIndicator OBJECT
	 * and never checks workingVisible (see the BORDER GATE notes); the host
	 * also embeds UNGATED non-working indicators (auto-retry, compaction,
	 * branch summary) mid-stream. While the monitor owns the pad rows, this
	 * override strips the indicator object for the duration of the border
	 * pass, so CustomEditor falls through to pi-tui's PLAIN border — the
	 * host's indicator object itself is preserved (restored in finally), so
	 * the very next non-monitor render (idle, tall input) shows it again.
	 * No host state is mutated; nothing to restore, nothing to leak. */
	protected override renderTopBorder(width: number, hiddenLineCount: number): string {
		if (!this.monitorShowing) return super.renderTopBorder(width, hiddenLineCount);
		// workingStatusIndicator is private on CustomEditor's typing — the strip
		// goes through a structural cast, runtime field only (same field the
		// host's setWorkingStatusIndicator writes; restored in finally).
		const slot = this as unknown as { workingStatusIndicator: unknown };
		const saved = slot.workingStatusIndicator;
		slot.workingStatusIndicator = undefined;
		try {
			return super.renderTopBorder(width, hiddenLineCount);
		} finally {
			slot.workingStatusIndicator = saved;
		}
	}

	override render(width: number): string[] {
		try {
			const out = this.renderInner(width);
			corvidDebugRender("rail-editor", this, width, out);
			return out;
		} catch (error) {
			corvidDebugRenderError("rail-editor", this, error);
			throw error;
		}
	}

	private renderInner(width: number): string[] {
		if (!railGutterActive(width, this.railWanted())) {
			this.monitorShowing = false; // no rail: the host status renders untouched
			this.monitor?.syncEmbedded(false); // monitor not visible: the host status must be
			this.lastGeom = undefined;
			return super.render(width);
		}
		const innerWidth = width - RAIL_COLS;
		// Full natural render of the wrapped editor: [top border, input rows,
		// bottom border, (autocomplete rows)]. The editor's OWN scroll window
		// (max(5, 30% of terminal rows)) may already have windowed tall input;
		// its hidden counts are parsed back out of the borders below.
		const full = super.render(innerWidth);
		const ed = this as unknown as { renderedVisibleLineCount?: number };
		const shownByEditor = typeof ed.renderedVisibleLineCount === "number" && ed.renderedVisibleLineCount > 0
			? ed.renderedVisibleLineCount
			: Math.max(0, full.length - 2);
		const topBorder = full[0] ?? "";
		const inputRows = full.slice(1, 1 + shownByEditor);
		const bottomBorder = full[1 + shownByEditor] ?? "";
		const tail = full.slice(2 + shownByEditor); // autocomplete rows (usually empty)
		const hiddenAbove = parseScrollHidden(topBorder);
		const hiddenBelow = parseScrollHidden(bottomBorder);
		const totalInput = hiddenAbove + shownByEditor + hiddenBelow;
		// The monitor rows yield first, from the bottom, as the box grows
		// downward: the fixed block holds the box (2 chrome rows + shown input
		// rows) plus at most RAIL_MAX_INPUT_ROWS - shown monitor rows.
		// FLEET viewport note: the pad row capacity of THIS render (the box's
		// inner row count is 2 chrome + displayed input + autocomplete rows),
		// noted before rowCount() so the fleet's pad/footer split agrees with
		// the box in the same frame. The autocomplete branch displays the FULL
		// input rows (no windowing), hence the input-row count choice here.
		const fleetInputRows = tail.length > 0 ? shownByEditor : Math.min(totalInput, RAIL_MAX_INPUT_ROWS);
		this.monitor?.noteViewport(railPromptPadCount(2 + fleetInputRows + tail.length), innerWidth);
		const naturalMonitor = this.monitor?.rowCount() ?? 0;
		const shown = Math.min(totalInput, RAIL_MAX_INPUT_ROWS);
		const monitorCount = Math.max(0, Math.min(naturalMonitor, RAIL_MAX_INPUT_ROWS - shown));
		this.monitorShowing = (this.monitor?.active() ?? false) && monitorCount > 0;
		let inner: string[];
		let geom: RailGeom;
		if (tail.length > 0) {
			// AUTOCOMPLETE EXCEPTION: the menu is a host-managed interactive
			// surface — it renders in full below the box (windowing suspended);
			// the block may exceed RAIL_PROMPT_LINES while it is open.
			inner = [topBorder, ...inputRows, bottomBorder, ...tail];
			geom = { width, inputRows: shownByEditor, windowStart: 0, windowed: false, contentRows: 2 + shownByEditor + tail.length };
		} else if (totalInput > shown) {
			// INTERNAL SCROLL: window the editor's rendered input rows around
			// the cursor (kept visible, anchored to the window bottom) and
			// rebuild both borders with the true hidden counts.
			const cursorLocal = inputRows.findIndex((l) => l.includes(CURSOR_MARKER));
			const cursorAt = cursorLocal >= 0 ? cursorLocal : shownByEditor - 1;
			const start = Math.max(0, Math.min(cursorAt, shownByEditor - shown));
			inner = [
				this.renderTopBorder(innerWidth, hiddenAbove + start),
				...inputRows.slice(start, start + shown),
				this.renderBottomBorder(innerWidth, hiddenBelow + (shownByEditor - start - shown)),
			];
			geom = { width, inputRows: shown, windowStart: start, windowed: true, contentRows: 2 + shown };
		} else {
			inner = [topBorder, ...inputRows, bottomBorder];
			geom = { width, inputRows: shownByEditor, windowStart: 0, windowed: false, contentRows: 2 + shownByEditor };
		}
		this.lastGeom = geom;
		this.monitor?.syncEmbedded(monitorCount > 0); // monitor rows in the pad <-> host status suppressed
		return withRailGutter(
			withRailPromptPad(
				inner,
				innerWidth,
				(w, index) =>
					index < monitorCount
						? (this.monitor?.row(index, w) ?? " ".repeat(Math.max(0, w)))
						: " ".repeat(Math.max(0, w)),
			),
			width,
		);
	}

	override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (!railGutterActive(event.width, this.railWanted())) return super.handleMouse(event);
		if (event.x < RAIL_COLS) return undefined; // clicks in the reserved gutter do nothing
		const rebased: TuiMouseEvent = { ...event, x: event.x - RAIL_COLS, width: event.width - RAIL_COLS };
		const geom = this.geometryAt(event.width);
		if (!geom) return super.handleMouse(rebased);
		if (geom.windowed) {
			// SCROLLED layout: the displayed input rows are a window starting at
			// windowStart — re-base Y into the editor's visible row space. The
			// borders map by position (top border delegates; the bottom border
			// sits at inputRows+1 and must NOT reach super, whose own row count
			// is larger than the window). Everything below the box (monitor
			// rows, blank pad rows) is a no-op, like the gutter.
			if (event.y >= 1 && event.y <= geom.inputRows) {
				return super.handleMouse({ ...rebased, y: event.y + geom.windowStart });
			}
			if (event.y === 0) return super.handleMouse(rebased);
			if (event.y === geom.inputRows + 1) return { handled: true, focus: true };
			return undefined;
		}
		// Unscrolled layout: pad/monitor rows sit BELOW the box's bottom border
		// (contentRows) — clicks there are no-ops. In-box rows pass through with
		// only the X/width gutter re-base (Y needs no re-base without a window).
		if (event.y >= geom.contentRows) return undefined;
		return super.handleMouse(rebased);
	}

	/** The rendered inner geometry at this width (the TUI dispatches mouse
	 * events against the RENDERED layout, so the last render is authoritative;
	 * on a cache miss the full wrapper pipeline is re-run to rebuild it). */
	private geometryAt(width: number): RailGeom | undefined {
		if (this.lastGeom && this.lastGeom.width === width) return this.lastGeom;
		try {
			this.renderInner(width);
		} catch {
			return undefined; // a mouse event never crashes over a render problem
		}
		return this.lastGeom;
	}
}

// --- Capture-and-wrap composition (direct, synchronous since the merge) ----

/**
 * String-keyed marker identifying corvid's wrapper factory in the editor
 * slot. Deliberately a STRING key, not a Symbol: a reloaded corvid is a new
 * module generation whose fresh Symbols would fail to recognize the previous
 * generation's wrapper — and the reload idempotency law (no wrapper
 * stacking) depends on recognizing it.
 */
const WRAPPER_FLAG = "__corvidRailWrapper";
/** String key under which our wrapper stores the factory it captured. */
const CAPTURED_SLOT = "__corvidRailCaptured";

type MarkedFactory = CorvidEditorFactory & Record<string, unknown>;

/** True when the editor slot holds corvid's rail wrapper (any generation). */
export function isRailWrapperFactory(factory: unknown): boolean {
	return typeof factory === "function" && (factory as MarkedFactory)[WRAPPER_FLAG] === true;
}

/** The factory corvid's wrapper captured (undefined = pi's default editor). */
export function railWrapperCapture(factory: unknown): CorvidEditorFactory | undefined {
	return isRailWrapperFactory(factory) ? (factory as MarkedFactory)[CAPTURED_SLOT] as CorvidEditorFactory | undefined : undefined;
}

/** The prototype in the chain that defines `key` as an own property. */
function prototypeDefining(obj: object, key: string): object | undefined {
	let p: object | null = Object.getPrototypeOf(obj);
	while (p && !Object.prototype.hasOwnProperty.call(p, key)) p = Object.getPrototypeOf(p);
	return p ?? undefined;
}

/**
 * Compose the RAIL_COLS gutter — and the TOP-ALIGNMENT pad — around an
 * ALREADY-BUILT editor component by inserting ONE prototype layer above its
 * real class (see the module header for the full composition contract and
 * the 2026-12-16 change to direct synchronous composition).
 */
export function withRailGutterAround<T extends CorvidEditorComponent>(
	editor: T,
	railWanted: () => boolean,
	monitor?: RailPadMonitor,
): T {
	const renderOwner = prototypeDefining(editor, "render");
	if (!renderOwner) return editor; // no render to compose around — pure pass-through
	const prevRender = (renderOwner as { render: (width: number) => string[] }).render;
	const mouseOwner = prototypeDefining(editor, "handleMouse");
	const prevMouse = mouseOwner
		? (mouseOwner as { handleMouse: (event: TuiMouseEvent) => TuiMouseEventResult | undefined }).handleMouse
		: undefined;
	/** The inner render's row count at the last width (mouse hit-test cache;
	 * the TUI dispatches mouse events against the RENDERED layout). */
	const lastInner = { width: -1, lines: 0 };
	const layer = Object.create(Object.getPrototypeOf(editor) ?? Object.prototype) as Record<string, unknown>;
	/** The captured editor's own render at the gutter-less width. */
	const renderInner = (width: number): string[] => {
		if (!railGutterActive(width, railWanted())) {
			monitor?.syncEmbedded(false); // monitor not visible: the host status must be
			const full = prevRender.call(editor, width);
			corvidDebugRender("rail-wrapper-inner", editor, width, full);
			return full;
		}
		const inner = prevRender.call(editor, width - RAIL_COLS);
		corvidDebugRender("rail-wrapper-inner", editor, width - RAIL_COLS, inner);
		return inner;
	};
	/** Pad + gutter composition around the inner render. */
	const composeOuter = (inner: string[], width: number): string[] => {
		if (!railGutterActive(width, railWanted())) return inner;
		lastInner.width = width;
		lastInner.lines = inner.length;
		const padRows = railPromptPadCount(inner.length);
		// FLEET viewport note: the pad's row capacity + inner width, before the
		// filler runs (the fleet budgets its pad/footer split from this)
		monitor?.noteViewport(padRows, width - RAIL_COLS);
		monitor?.syncEmbedded(padRows > 0);
		return withRailGutter(
			withRailPromptPad(inner, width - RAIL_COLS, (w, index) => monitor?.row(index, w) ?? promptFillerRow(editor, w)),
			width,
		);
	};
	layer.render = (width: number): string[] => {
		try {
			const inner = renderInner(width);
			const out = composeOuter(inner, width);
			corvidDebugRender("rail-wrapper", editor, width, out);
			return out;
		} catch (error) {
			corvidDebugRenderError("rail-wrapper", editor, error);
			throw error;
		}
	};
	if (prevMouse) {
		layer.handleMouse = (event: TuiMouseEvent): TuiMouseEventResult | undefined => {
			if (!railGutterActive(event.width, railWanted())) return prevMouse.call(editor, event);
			if (event.x < RAIL_COLS) return undefined; // clicks in the reserved gutter do nothing
			let lines = lastInner.lines;
			if (lastInner.width !== event.width) {
				// stale cache: probe with the same inner render call the frame made
				// (a mouse dispatch always follows a render pass)
				lines = prevRender.call(editor, event.width - RAIL_COLS).length;
				lastInner.width = event.width;
				lastInner.lines = lines;
			}
			// Pad rows sit BELOW the box: clicks there (and anywhere past the box
			// while a pad exists) are no-ops, exactly like gutter-column clicks.
			// In-box rows are untouched by the pad, so Y needs no re-base at all.
			if (railPromptPadCount(lines) > 0 && event.y >= lines) return undefined;
			return prevMouse.call(editor, { ...event, x: event.x - RAIL_COLS, width: event.width - RAIL_COLS });
		};
	}
	Object.setPrototypeOf(editor, layer);
	return editor;
}

/**
 * corvid's editor-slot factory: the captured factory (corvid's own merged
 * glass editor in production; a stale generation's capture after a reload)
 * builds the underlying editor and the gutter layer is composed around it;
 * if the captured factory throws (e.g. a stale closure after a reload), the
 * pi-default-equivalent OdinRailEditor is the fallback. The returned factory
 * carries the string-keyed marker + capture so a later reclaim can recognize
 * and unwrap it (idempotency across reloads).
 */
export function railWrapFactory(
	captured: CorvidEditorFactory | undefined,
	railWanted: () => boolean,
	monitor?: RailPadMonitor,
	onEditor?: (editor: CorvidEditorComponent) => void,
): CorvidEditorFactory {
	const factory: CorvidEditorFactory = (tui, theme, keybindings) => {
		const report = (editor: CorvidEditorComponent): CorvidEditorComponent => {
			onEditor?.(editor); // the DIALOG GATE's editor identity (focus comparison)
			return editor;
		};
		if (!captured) return report(new OdinRailEditor(tui, theme, keybindings, railWanted, monitor));
		let inner: CorvidEditorComponent;
		try {
			inner = captured(tui, theme, keybindings);
		} catch {
			return report(new OdinRailEditor(tui, theme, keybindings, railWanted, monitor));
		}
		if (!inner || typeof inner.render !== "function") {
			return report(new OdinRailEditor(tui, theme, keybindings, railWanted, monitor));
		}
		return report(withRailGutterAround(inner, railWanted, monitor));
	};
	return Object.assign(factory, { [WRAPPER_FLAG]: true, [CAPTURED_SLOT]: captured }) as CorvidEditorFactory;
}

// ---------------------------------------------------------------------------
// THE MERGED GLASS EDITOR (pre-merge extensions/glass-editor.ts, verbatim)
// ---------------------------------------------------------------------------

/**
 * glass editor — solid glass input block for pi's prompt editor.
 *
 * Minimal by design (v2, after a crash post-mortem):
 * - Every editor row is filled with the panel background (userMessageBg).
 * - Border rows are left EXACTLY as pi renders them — including pi's own
 *   thinking-level border color behavior. No restyling, no corners.
 * - No dynamic theme-token lookups: only the fixed BG_TOKEN that is known
 *   to work through ctx.ui.theme's restricted proxy. (A dynamic
 *   bg("thinkingHigh") probe threw "Unknown theme color" inside a render
 *   pass and killed pi via uncaughtException — never again.)
 * - Defensive try/catch: if styling fails for any reason, the stock editor
 *   rendering is returned untouched. Styling must never crash the app.
 */

const BG_TOKEN = "userMessageBg";

const THINKING_TOKENS: Record<string, string> = {
	off: "thinkingOff",
	minimal: "thinkingMinimal",
	low: "thinkingLow",
	medium: "thinkingMedium",
	high: "thinkingHigh",
	xhigh: "thinkingXhigh",
	max: "thinkingMax",
};

export class GlassEditor extends CustomEditor {
	private sessionCtx: ExtensionContext;

	constructor(
		tui: TUI,
		theme: EditorTheme,
		keybindings: KeybindingsManager,
		sessionCtx: ExtensionContext,
		getThinkingLevel: () => string,
	) {
		super(tui, theme, keybindings, { paddingX: 1 });
		this.sessionCtx = sessionCtx;
		// Restore pi's thinking-level border color: pi copies the default
		// editor's borderColor onto custom editors at swap time (losing the
		// level signal) and only re-applies it on theme/level changes.
		try {
			// THINKING_TOKENS' values are valid theme color names; the runtime
			// accepts them — the cast only satisfies the ThemeColor-typed API
			// (behavior identical to the pre-merge glass-editor.ts).
			const token = (THINKING_TOKENS[getThinkingLevel()] ?? "thinkingOff") as ThemeColor;
			const themed = sessionCtx.ui.theme;
			themed.fg(token, ""); // validate the token exists in this theme state
			this.borderColor = (s: string) => themed.fg(token, s);
		} catch {
			// token unavailable in this theme state — keep stock border
		}
	}

	render(width: number): string[] {
		const lines = super.render(width);
		if (width < 4 || lines.length === 0) return lines;
		try {
			const bg = (s: string) => this.sessionCtx.ui.theme.bg(BG_TOKEN, s);
			return lines.map((line) => bg(line + " ".repeat(Math.max(0, width - visibleWidth(line)))));
		} catch {
			// styling failed — return stock rendering untouched, never crash pi
			return lines;
		}
	}
}

/** The plain (unwrapped) glass editor factory — what the pre-merge
 * glass-editor.ts registered on session_start, and what PLAIN mode
 * (/corvid-footer off) restores to the editor slot. */
export function makeGlassFactory(ctx: ExtensionContext, pi: ExtensionAPI): CorvidEditorFactory {
	return (tui: TUI, theme: EditorTheme, keybindings: KeybindingsManager) =>
		new GlassEditor(tui, theme, keybindings, ctx, () => pi.getThinkingLevel());
}

/**
 * THE LIVE BUG (2026-12-15): promptFillerRow used to extract `theme.bg` as a
 * bare function reference and call it DETACHED — `const bg = theme?.bg;
 * bg(...)`. The real pi Theme.bg reads `this.bgAnsi`/`this.tokenAnsi`, so a
 * detached call throws "Cannot read properties of undefined (reading
 * 'tokenAnsi')" on EVERY render, the catch silently fell back to plain
 * spaces, and the rail's pad rows lost their glass fill live (while every
 * mock — whose theme closures ignore `this` — passed). Theme methods MUST be
 * invoked as methods on the theme object, never as detached references. */
function promptFillerRow(editor: object, innerWidth: number): string {
	const blank = " ".repeat(Math.max(0, innerWidth));
	try {
		const theme = (
			editor as { sessionCtx?: { ui?: { theme?: { bg?: (token: string, s: string) => string } } } }
		).sessionCtx?.ui?.theme;
		if (theme && typeof theme.bg === "function") return theme.bg("userMessageBg", blank);
	} catch {
		// styling unavailable — plain spaces (a render must never crash over styling)
	}
	return blank;
}

// ---------------------------------------------------------------------------
// Option 3: the overlay + the DIALOG GATE
// ---------------------------------------------------------------------------

/** The overlay component: continuously rendered, static art, theme-live. */
const railOverlayComponentName = "OdinRailOverlay";
export function createOdinRailOverlayComponent(theme: Theme): {
	render(width: number): string[];
	invalidate(): void;
} {
	return {
		render(width: number): string[] {
			try {
				const { lines } = odinRailLines(theme);
				let out: string[];
				// full width: hand back the cached array itself (parents reuse unchanged
				// arrays by identity); narrower than the gutter (defensive): truncated copies
				if (width >= RAIL_COLS) out = lines;
				else out = lines.map((l) => truncateToWidth(l, width));
				corvidDebugRender("rail-overlay", railOverlayComponentName, width, out);
				return out;
			} catch (error) {
				corvidDebugRenderError("rail-overlay", railOverlayComponentName, error);
				throw error;
			}
		},
		invalidate(): void {
			invalidateOdinRailLines();
		},
	};
}

/**
 * True when a modal surface (dialog/selector/login/capturing overlay) owns
 * the frame instead of the rail editor — the rail art must be hidden.
 *
 * WHY FOCUS IS THE SIGNAL: pi 1.10.0 shows every modal surface by REPLACING
 * the editor in the editor slot (or, for overlays, by focusing the overlay)
 * and calling ui.setFocus(component); when the surface closes the host
 * refocuses the editor (interactive-mode.js showTopExtensionDialog /
 * showSelector / showExtensionCustom / bug-report showOverlay /
 * setCustomEditorComponent). The invariant "focus == the rail editor
 * ⟺ no modal is up" therefore covers EVERY audited surface with one check —
 * including surfaces that report no lifecycle event an extension could
 * subscribe to. (The docs' "a newer dialog or component shown in its place
 * reports its own status" (docs/tui.md) is the same invariant seen through
 * the OSC 7501 blocked status — terminal-facing, not readable in-process.)
 *
 * Fail-open by design: a missing editor reference, a missing reader, or a
 * throwing reader returns false (art stays visible) — an undetectable state
 * must never blank the art; the window between the overlay coming up and the
 * host rebuilding the editor is the documented fail-open case.
 */
export function railDialogActive(
	editor: unknown,
	getFocusedComponent: (() => unknown) | undefined,
): boolean {
	if (!editor || !getFocusedComponent) return false;
	try {
		return getFocusedComponent() !== editor;
	} catch {
		return false; // a broken TUI handle must never blank the art
	}
}

// ---------------------------------------------------------------------------
// THE RAIL RUNTIME — state + wiring for the rail, the editor slot and the
// pad monitor (moved verbatim from the pre-merge extension closure, except
// the editor-slot reclaim: DIRECT SYNCHRONOUS COMPOSITION since the merge —
// see the module header).
// ---------------------------------------------------------------------------

/** What index.ts needs from the rail runtime. */
export interface RailRuntime {
	/** The rail's single source of truth. */
	railWanted(): boolean;
	/** Flip rail mode (/corvid-footer). */
	toggleRail(): void;
	/** The live monitor state (index's event handlers mutate it directly). */
	monitor: MonitorState;
	/** The RailPadMonitor handed to the editor wrappers. */
	padMonitor: RailPadMonitor;
	/** Record the current ExtensionContext (theme, session branch, ui API). */
	setLastCtx(ctx: ExtensionContext): void;
	/** The SUBAGENT FLEET's continuation lines for the odin footer's two
	 * always-blank rows (painted, left-aligned right of the gutter) at the
	 * given region width — empty when idle / plain mode / collapsed. The
	 * footer factory stays monitor-free: it renders the lines it is given. */
	fleetFooterLines(regionWidth: number): readonly string[];
	/** Subscribe to pi-subagents' process event bus (session lifetime). */
	subscribeBackgroundRuns(): void;
	/** agent_start: begin monitoring (rail mode only). */
	startPadMonitor(): void;
	/** agent_end: stop monitoring — UNLESS background runs keep it alive. */
	stopPadMonitor(): void;
	/** Restore the host's embedded status after we suppressed it. */
	restoreEmbeddedStatus(): void;
	/** Capture the footer/overlay TUI handle (pad monitor + DIALOG GATE). */
	setTui(tui: unknown): void;
	/** Bring the rail up / take it down to match the current mode. */
	applyRail(ctx: ExtensionContext): void;
	/** Request a TUI render (the pad monitor's repaint trigger). */
	requestRender(): void;
	/** session_shutdown: drop the bus subscriptions, clear the
	 * widget-suppression marker, stop the monitor timer. A reload generation
	 * must not leave a stale suppression or orphaned timer behind. */
	shutdown(): void;
}

export function createRailRuntime(pi: ExtensionAPI): RailRuntime {
	// odin is the one character, applied automatically on session_start
	// (header + indicator + rail) — no variant state, no switching.
	/** Rail mode (left gutter + crow overlay + padded footer) — on by default. */
	let railEnabled = true;
	/** done() of the live rail overlay; undefined while no overlay is up. */
	let railOverlayDone: ((result: undefined) => void) | undefined;
	/** The factory that owned the editor slot before corvid wrapped it —
	 * corvid's own merged glass factory in production; a stale generation's
	 * capture after a reload. Captured at reclaim time. */
	let capturedEditorFactory: CorvidEditorFactory | undefined;
	/** True while corvid's wrapper owns the editor slot. */
	let railEditorWired = false;
	/** The TUI the rail overlay renders in — captured when the overlay (or the
	 * rail footer) is built. The DIALOG GATE reads focus through it. */
	let railTui: { getFocusedComponent(): unknown } | undefined;
	/** The rail editor wrapper instance — recorded by the wrapper factory when
	 * the host rebuilds the editor (the reclaim). The DIALOG GATE compares the
	 * TUI's focused component against this identity. */
	let railEditorRef: CorvidEditorComponent | undefined;

	/** The rail is wanted while rail mode is on. Single source of truth: the
	 * editor gutter, the overlay and the footer padding all derive from this
	 * so they can never disagree. */
	const railWanted = (): boolean => railEnabled;

	// --- PAD AGENT MONITOR — live state + the RailPadMonitor the wrappers get ---

	/** Most recent ExtensionContext (theme, session branch, ui API). */
	let lastCtx: ExtensionContext | undefined;
	/** The monitor's live state, driven by agent/tool events. */
	const monitor = createMonitorState();
	/** The monitor's animation interval (drives tui.requestRender while busy). */
	let monitorTimer: ReturnType<typeof setInterval> | undefined;
	/** globalThis key for the timer, so a reloaded corvid generation can reap
	 * the previous generation's orphaned timer (module-local state dies with
	 * the module; the interval must not). */
	const MONITOR_TIMER_KEY = "__corvidPadMonitorTimer";
	/** The TUI handle, captured from the rail overlay / footer factories, used
	 * to request renders for the spinner + elapsed animation. */
	let monitorTui: { requestRender(): void } | undefined;
	/** Last applied embedded-status visibility (null = untouched this run).
	 * true = the host's border/container status is shown, false = suppressed
	 * because the pad monitor is showing. Guards every host call. */
	let embeddedHidden: boolean | null = null;

	// --- NATIVE CARD SUPPRESSION (pi-subagents' async status widget) --------
	// While the pad monitor is showing, corvid sets globalThis.__CORVID_PAD_MONITOR
	// = true; the documented local patch to pi-subagents (corvid/
	// patch-pi-subagents-widget.mjs, v2 — see corvid/PI-SUBAGENTS-WIDGET-PATCH.md)
	// checks this exact marker at SIX render paths — the `subagent-async`
	// widget's renderWidget/widgetJobTree/buildSingleLineWidgetLines (ALL jobs
	// dropped: running, queued AND finished — the old running/queued-only
	// filter let the finished card jump back above the prompt box for a few
	// seconds) and the `subagent-fleet-status` widget's refresh/render/
	// handleKey (the "↓/← to inspect" hint line + its session picker, which
	// rendered under the rail art). Both widgets unmount and STAY unmounted
	// (the pollers re-hit the empty/guarded paths). The completion outcome
	// surfaces on the pad as the completion flash below. Marker false =
	// upstream behavior byte-for-byte.
	const PAD_MONITOR_MARKER = "__CORVID_PAD_MONITOR";
	const setPadMonitorMarker = (active: boolean): void => {
		(globalThis as Record<string, unknown>)[PAD_MONITOR_MARKER] = active;
	};
	/** The marker's single derivation: pad monitor showing == the rail is
	 * wanted AND (host busy OR background runs exist). Every monitor
	 * lifecycle transition calls this so the marker can never drift. */
	const updatePadMonitorMarker = (): void => {
		setPadMonitorMarker(railWanted() && monitorActive(monitor));
	};

	// --- BACKGROUND-RUN TRACKING (pi-subagents process event bus) -----------
	/** status.json refresh throttle — pi-subagents' own widget animation
	 * cadence (WIDGET_ANIMATION_INTERVAL_MS); fast enough to feel live, rare
	 * enough that the monitor's 100ms spinner tick never hammers the disk. */
	const BG_STATUS_REFRESH_MS = 1000;
	/** How long the pad shows a completed run's outcome line (OUTCOME
	 * VISIBILITY — the replacement for the suppressed widget's finished card).
	 * The harness overrides this via globalThis.__CORVID_COMPLETION_FLASH_MS to
	 * exercise expiry without real-time waits. */
	const BG_COMPLETION_FLASH_MS = 4_000;
	/** A tracked run whose status.json never appears (runner died before
	 * writing it) is dropped after this long — the events remain the primary
	 * lifecycle, this only bounds a lost race. */
	const BG_RUN_MISSING_STATUS_GRACE_MS = 30_000;
	/** pi-subagents process-bus channels (src/shared/types.js):
	 * SUBAGENT_ASYNC_STARTED_EVENT / SUBAGENT_ASYNC_COMPLETE_EVENT /
	 * SUBAGENT_PROCESS_TERMINAL_EVENT. String literals — pi-subagents is a
	 * runtime sibling, not a corvid dependency. */
	const BG_STARTED_EVENT = "subagent:async-started";
	const BG_COMPLETE_EVENT = "subagent:async-complete";
	const BG_TERMINAL_EVENT = "subagent:process-terminal";
	/** Unsubscribers for the bus handlers (session_shutdown). */
	const bgBusUnsubs: Array<() => void> = [];
	/** Last status.json refresh (throttle clock). */
	let lastBgStatusRead = 0;

	// --- SUBAGENT FLEET plumbing (a VIEW over monitor state + the nested-run
	// --- edge data; fed by the SAME 1s sweep — no new timers) ----------------
	/** The pad viewport noted by the editor wrapper this render (pad row
	 * capacity + inner width; 3/80 = the minimal-box defaults until noted). */
	let fleetNotedPadRows = 3;
	let fleetNotedRegionWidth = 80;
	/** childRunId → parentRunId edges derived from tracked runs' asyncDir paths
	 * and the nested-subagent-runs dir names (name-parse only). */
	let fleetEdges: FleetEdgeMap = new Map();
	/** Fleet-discovered nested runs (untracked by the bus — live ones only). */
	let nestedFleetRuns: NestedFleetRun[] = [];
	/** Run ids known to manage children (nested-subagent-runs parent dirs that
	 * match a tracked run or have live nested children). */
	let fleetManagerIds: ReadonlySet<string> = new Set();
	/** Resolved manager display names (tracked agent → status.json fallback →
	 * "manager"); populated by the sweep, cached for the session. */
	const fleetManagerNames = new Map<string, string>();
	/** nested-subagent-events route roots (name-parse per the dispatch's law;
	 * see the fleet header for why they do NOT drive grouping). */
	let fleetRouteRoots: ReadonlySet<string> = new Set();
	/** mtime cache for name-only directory reads (readdir only on change). */
	const fleetDirCache = new Map<string, { mtimeMs: number; names: string[] }>();
	/** Per-child cache for nested status.json reads (mtime-gated) + first-sight
	 * clock for the missing-file grace. */
	const nestedRunCache = new Map<string, { mtimeMs: number; run: NestedFleetRun | undefined; firstSeen: number }>();
	/** Cached manager-name fallback reads (mtime-gated per status.json). */
	const managerNameCache = new Map<string, { mtimeMs: number; name: string }>();

	/** pi-subagents' TEMP_ROOT, derived the same way the monitor's asyncDir
	 * plumbing works: from a tracked run's asyncDir
	 * (<TEMP_ROOT>/async-subagent-runs/<runId>), then the env override, then
	 * the default /tmp/pi-subagents-<uid> convention (shared/types.js
	 * resolveTempScopeId's uid branch). Undefined = no basis; the fleet degrades
	 * to monitor-state-only grouping (never crashes a render). */
	const deriveFleetTempRoot = (): string | undefined => {
		for (const run of monitor.backgroundRuns) {
			const dir = run.asyncDir;
			if (dir) {
				const i = dir.lastIndexOf("/async-subagent-runs/");
				if (i > 0) return dir.slice(0, i);
			}
		}
		const env = process.env.PI_SUBAGENTS_TEMP_ROOT?.trim();
		if (env) return env;
		const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
		return uid !== undefined ? `/tmp/pi-subagents-uid-${uid}` : undefined;
	};

	/** Name-only, mtime-cached readdir: names re-read only when the directory's
	 * mtime changed; unreadable/absent dirs degrade to undefined. */
	const readDirCached = (dir: string): string[] | undefined => {
		try {
			const st = statSync(dir);
			const hit = fleetDirCache.get(dir);
			if (hit && hit.mtimeMs === st.mtimeMs) return hit.names;
			const names = readdirSync(dir);
			fleetDirCache.set(dir, { mtimeMs: st.mtimeMs, names });
			return names;
		} catch {
			fleetDirCache.delete(dir);
			return undefined;
		}
	};

	/** Manager display name resolution (DEFENSIVE): tracked run's agent first;
	 * fallback = the parent run's own status.json steps agent (mtime-gated);
	 * last resort "manager". Every read is guarded — a hostile path degrades
	 * to the fallback, never a crash. */
	const ensureManagerName = (tempRoot: string, runId: string): string => {
		const tracked = monitor.backgroundRuns.find((r) => r.runId === runId);
		if (tracked) {
			fleetManagerNames.set(runId, tracked.agent); // the bus event's agent name WINS (and refreshes the cache)
			return tracked.agent;
		}
		const cached = fleetManagerNames.get(runId);
		if (cached) return cached;
		const statusPath = `${tempRoot}/async-subagent-runs/${runId}/status.json`;
		try {
			const mtimeMs = statSync(statusPath).mtimeMs;
			const hit = managerNameCache.get(runId);
			if (hit && hit.mtimeMs === mtimeMs) {
				fleetManagerNames.set(runId, hit.name);
				return hit.name;
			}
			const fields = backgroundRunLiveFields(JSON.parse(readFileSync(statusPath, "utf8")));
			const name = fields?.agent ?? "manager";
			managerNameCache.set(runId, { mtimeMs, name });
			fleetManagerNames.set(runId, name);
			return name;
		} catch {
			fleetManagerNames.set(runId, "manager");
			return "manager";
		}
	};

	/** The fleet's disk sweep (called from the SAME 1s-throttled sweep as the
	 * background-run status refresh — no new timers, no extra cadence):
	 * rebuild the child→parent edge map from tracked asyncDir paths + the
	 * nested-subagent-runs dir names, refresh discovered nested runs' live
	 * fields (mtime-gated status.json reads), resolve manager names, and scan
	 * nested-subagent-events route names. Every step is defensive: an
	 * unreadable dir/file degrades that piece to its last known state. */
	const sweepFleetDirs = (): void => {
		try {
			const tempRoot = deriveFleetTempRoot();
			if (!tempRoot) return;
			const edges = new Map<string, string>();
			// (a) tracked runs' own asyncDir paths — a tracked run whose asyncDir
			// sits under nested-subagent-runs/<P>/<runId> is P's child (name-parse)
			for (const run of monitor.backgroundRuns) {
				const parent = run.asyncDir ? parentRunIdFromAsyncDir(run.asyncDir) : undefined;
				if (parent && parent !== run.runId) edges.set(run.runId, parent);
			}
			// (b) the nested run tree: nested-subagent-runs/<P>/<C>/ — name-only
			// readdir (mtime-cached) gives childRunId→parentRunId edges; each
			// child's live fields refresh from its own status.json (mtime-gated)
			const nestedRoot = `${tempRoot}/nested-subagent-runs`;
			const parentDirs = readDirCached(nestedRoot) ?? [];
			const trackedIds = new Set(monitor.backgroundRuns.map((r) => r.runId));
			const managerIds = new Set<string>();
			const nextNested: NestedFleetRun[] = [];
			const now = Date.now();
			for (const parent of parentDirs) {
				if (!isFleetRunId(parent)) continue;
				const childDirs = readDirCached(`${nestedRoot}/${parent}`) ?? [];
				for (const child of childDirs) {
					if (!isFleetRunId(child)) continue;
					if (trackedIds.has(child)) {
						if (parent !== child) edges.set(child, parent);
						continue; // tracked runs render from monitor state
					}
					const statusPath = `${nestedRoot}/${parent}/${child}/status.json`;
					let entry = nestedRunCache.get(child);
					if (!entry) {
						entry = { mtimeMs: -1, run: undefined, firstSeen: now };
						nestedRunCache.set(child, entry);
					}
					let mtimeMs: number | undefined;
					try {
						mtimeMs = statSync(statusPath).mtimeMs;
					} catch {
						mtimeMs = undefined;
					}
					if (mtimeMs === undefined) {
						// missing status.json: keep the last known state inside the
						// grace window (the file may lag the run's start), drop after
						if (now - entry.firstSeen <= BG_RUN_MISSING_STATUS_GRACE_MS && entry.run) nextNested.push(entry.run);
						continue;
					}
					if (mtimeMs !== entry.mtimeMs) {
						entry.mtimeMs = mtimeMs;
						try {
							const parsed = JSON.parse(readFileSync(statusPath, "utf8")) as Record<string, unknown>;
							const fields = backgroundRunLiveFields(parsed);
							if (fields && !isTerminalBackgroundState(fields.status)) {
								const startedAt = typeof parsed.startedAt === "number" && Number.isFinite(parsed.startedAt)
									? (parsed.startedAt as number)
									: entry.run?.startedAt ?? now;
								entry.run = {
									runId: child,
									parentRunId: parent,
									agent: fields.agent ?? entry.run?.agent ?? "subagent",
									status: fields.status,
									currentTool: fields.currentTool,
									startedAt,
								};
							}
						} catch {
							// mid-write / malformed file — keep the last known state
						}
					}
					if (entry.run) {
						// the edge map is THE child→parent map the view consults, and it
						// is rebuilt every sweep — discovered nested children get their
						// edge here every time (the run only survives while its
						// status.json shows a live state, so the edge is never stale)
						edges.set(child, parent);
						if (!nextNested.some((r) => r.runId === child)) nextNested.push(entry.run);
					} else nestedRunCache.delete(child);
				}
				// the parent dir's presence makes a TRACKED run a fleet manager
				if (trackedIds.has(parent) || nextNested.some((r) => r.parentRunId === parent)) managerIds.add(parent);
			}
			// drop cache entries for children that vanished (retention / restart)
			for (const child of nestedRunCache.keys()) {
				if (!nextNested.some((r) => r.runId === child) && !trackedIds.has(child)) nestedRunCache.delete(child);
			}
			// (c) nested-subagent-events route names (the dispatch's named source;
			// name-parse only — see the fleet header for why they do not group)
			const routeRoots = new Set<string>();
			for (const name of readDirCached(`${tempRoot}/nested-subagent-events`) ?? []) {
				const parsed = parseNestedRouteName(name);
				if (parsed && isFleetRunId(parsed.first)) routeRoots.add(parsed.first);
			}
			// every edge parent manages its tracked children (the edge exists only
			// from live structure) — a manager column even when the parent run
			// itself is untracked (name via the status.json fallback below)
			for (const parent of edges.values()) managerIds.add(parent);
			// manager names for every parent the view will need
			for (const parent of edges.values()) ensureManagerName(tempRoot, parent);
			for (const run of nextNested) ensureManagerName(tempRoot, run.parentRunId);
			fleetEdges = edges;
			nestedFleetRuns = nextNested;
			fleetManagerIds = managerIds;
			fleetRouteRoots = routeRoots;
		} catch {
			// a render never crashes over fleet data — keep the last known state
		}
	};

	/** The fleet's live run feed: tracked runs + discovered nested runs. */
	const fleetRunsNow = (): FleetRun[] => [...fleetRunsFromMonitor(monitor), ...nestedFleetRuns];

	/** The fleet view for the CURRENT pad viewport (fleet rows when active,
	 * today's compact monitor rows otherwise). Pure inputs; nothing throws. */
	const fleetViewNow = (regionWidth: number): { pad: MonitorSegment[][]; footer: MonitorSegment[][]; active: boolean } => {
		try {
			return fleetLayout({
				state: monitor,
				now: Date.now(),
				regionWidth,
				padRows: fleetNotedPadRows,
				footerRows: railWanted() ? FLEET_FOOTER_ROWS : 0,
				runs: fleetRunsNow(),
				edges: fleetEdges,
				managerIds: fleetManagerIds,
				managerNames: fleetManagerNames,
			});
		} catch {
			return { active: false, pad: [], footer: [] }; // a render never crashes over fleet data
		}
	};

	/** Drop every monitor ligament when nothing keeps it alive: timer,
	 * embedded-status suppression, marker, one last repaint. A stale flash
	 * must never outlive the idle decision. */
	const stopMonitorForIdle = (): void => {
		monitor.completionFlash = undefined;
		stopMonitorTimer();
		restoreEmbeddedStatus();
		updatePadMonitorMarker();
		monitorTui?.requestRender();
	};

	/** Make sure the monitor's ligaments (timer, embedded-status suppression)
	 * are up whenever it has something to show — the bg-only activation path
	 * AND the re-arm-mid-run path (/corvid odin while a run is tracked). */
	const ensureMonitorAlive = (): void => {
		if (!railWanted() || !monitorActive(monitor)) return;
		if (!monitor.busy) {
			// bg-only activation: suppress the embedded status and start the spinner
			embeddedHidden = null;
			padMonitor.syncEmbedded(true);
		}
		if (!monitorTimer) startMonitorTimer();
	};

	/** subagent:async-started: track the run; light the pad even when the host
	 * is idle (the whole point of BACKGROUND-RUN AWARENESS — pi-subagents'
	 * widget stays live through its registry, so the pad must too). A NEW run
	 * supersedes a completion flash: the live work is the news. */
	const trackBackgroundRun = (data: unknown): void => {
		const run = parseBackgroundRunStarted(data);
		if (!run) return;
		monitor.completionFlash = undefined;
		const existing = monitor.backgroundRuns.findIndex((r) => r.runId === run.runId);
		if (existing >= 0) monitor.backgroundRuns[existing] = run;
		else monitor.backgroundRuns.push(run);
		ensureMonitorAlive();
		updatePadMonitorMarker(); // never drifts, even when nothing renders
		if (railWanted()) monitorTui?.requestRender();
	};

	/** subagent:async-complete: the run's OUTCOME lands on the pad as a brief
	 * completion flash (the replacement for the suppressed widget's finished
	 * card — no jump-back above the prompt box), then the run drops by runId.
	 * The flash prefers the tracked run's identity + live counters, refreshed
	 * once more from status.json (the final snapshot); an untracked run (a
	 * corvid reload mid-run, an awaited workflow child) still flashes from the
	 * event fields alone. */
	const completeBackgroundRun = (data: unknown): void => {
		const d = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
		const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
		const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
		const run = typeof d.runId === "string" ? monitor.backgroundRuns.find((r) => r.runId === d.runId) : undefined;
		// NO IDENTITY, NO FLASH: a completion event for a run corvid never
		// tracked (hostile noise, foreign payloads) carries no agent name —
		// flashing an anonymous "✓ subagent — done" would be noise too
		if (!run && !str(d.agent)) {
			dropBackgroundRun(d.runId);
			return;
		}
		// final status.json snapshot: counters the last 1s sweep may have missed
		if (run) refreshBackgroundRunStatus(run, Date.now());
		const state = str(d.state) ?? str(d.status) ?? run?.status;
		const success = typeof d.success === "boolean" ? d.success : undefined;
		const outcome =
			success === false || state === "failed" || state === "error" ? "failed"
			: state === "stopped" || state === "cancelled" || state === "aborted" || state === "timeout" ? "stopped"
			: "done";
		const flashMs = typeof (globalThis as Record<string, unknown>).__CORVID_COMPLETION_FLASH_MS === "number"
			? ((globalThis as Record<string, unknown>).__CORVID_COMPLETION_FLASH_MS as number)
			: BG_COMPLETION_FLASH_MS;
		monitor.completionFlash = {
			agent: run?.agent ?? str(d.agent) ?? "subagent",
			outcome,
			...(run?.turnCount !== undefined ? { turns: run.turnCount } : num(d.turnCount) !== undefined ? { turns: num(d.turnCount) } : {}),
			...(run?.tokens !== undefined ? { tokens: run.tokens } : num(d.tokens) !== undefined ? { tokens: num(d.tokens) } : {}),
			until: Date.now() + flashMs,
		};
		// the flash alone keeps the monitor (and its sweeping timer) alive when
		// the host is idle — the expiry sweep below returns the pad to glass
		ensureMonitorAlive();
		updatePadMonitorMarker();
		if (railWanted()) monitorTui?.requestRender();
		dropBackgroundRun(d.runId);
	};

	/** Sweep an expired completion flash off the pad (called from the monitor's
	 * animation tick). With nothing else active the monitor settles to idle
	 * exactly like a run drop. */
	const sweepCompletionFlash = (): void => {
		const flash = monitor.completionFlash;
		if (!flash || Date.now() < flash.until) return;
		monitor.completionFlash = undefined;
		if (monitorActive(monitor)) {
			updatePadMonitorMarker();
			monitorTui?.requestRender();
		} else {
			stopMonitorForIdle();
		}
	};

	/** subagent:async-complete / subagent:process-terminal: drop by runId.
	 * With no runs left the monitor falls back to its host-busy state — and
	 * if the host is idle too, the pad goes back to clean glass. */
	const dropBackgroundRun = (runId: unknown): void => {
		if (typeof runId !== "string" || !monitor.backgroundRuns.some((r) => r.runId === runId)) return;
		monitor.backgroundRuns = monitor.backgroundRuns.filter((r) => r.runId !== runId);
		if (monitorActive(monitor)) {
			updatePadMonitorMarker();
			if (railWanted()) monitorTui?.requestRender();
			return;
		}
		// nothing is active any more (also covers the rail having gone away
		// mid-run — the timer must never outlive its reason)
		stopMonitorForIdle();
	};

	/** Refresh one run's live fields from <asyncDir>/status.json. Returns
	 * "live" | "terminal" | "missing" (the file is absent — grace clock
	 * decides). A malformed file keeps the last known state. */
	const refreshBackgroundRunStatus = (run: BackgroundRunMonitorState, now: number): "live" | "terminal" | "missing" => {
		if (!run.asyncDir) return "live";
		let raw: string;
		try {
			raw = readFileSync(`${run.asyncDir}/status.json`, "utf8");
		} catch {
			return now - run.startedAt > BG_RUN_MISSING_STATUS_GRACE_MS ? "terminal" : "missing";
		}
		let fields: ReturnType<typeof backgroundRunLiveFields>;
		try {
			fields = backgroundRunLiveFields(JSON.parse(raw));
		} catch {
			return "missing"; // mid-write file — keep the last known state
		}
		if (!fields) return "missing";
		run.status = fields.status;
		if (fields.model) run.model = fields.model;
		if (fields.label) run.label = fields.label;
		if (fields.thinking) run.thinking = fields.thinking;
		if (fields.turnCount !== undefined) run.turnCount = fields.turnCount;
		if (fields.toolCount !== undefined) run.toolCount = fields.toolCount;
		if (fields.tokens !== undefined) run.tokens = fields.tokens;
		if (fields.currentTool) run.currentTool = fields.currentTool;
		return isTerminalBackgroundState(fields.status) ? "terminal" : "live";
	};

	/** Throttled status.json sweep for all tracked runs (called from the
	 * monitor's animation tick). Drops terminal/lost runs; when the last one
	 * goes and the host is idle, the monitor settles. The SUBAGENT FLEET's
	 * disk scan rides the same 1s throttle (sweepFleetDirs) — one clock, no
	 * new timers — and runs whenever the monitor is active (a foreground
	 * subagent or a flash keeping the pad lit also feeds the fleet). */
	const sweepBackgroundRunStatuses = (): void => {
		if (!monitorActive(monitor)) return;
		const now = Date.now();
		if (now - lastBgStatusRead < BG_STATUS_REFRESH_MS) return;
		lastBgStatusRead = now;
		let dropped = false;
		if (monitor.backgroundRuns.length > 0) {
			monitor.backgroundRuns = monitor.backgroundRuns.filter((run) => {
				const verdict = refreshBackgroundRunStatus(run, now);
				if (verdict === "terminal") {
					dropped = true;
					return false;
				}
				return true;
			});
		}
		sweepFleetDirs(); // name-parse scan + nested live fields (defensive)
		if (!dropped) return;
		if (monitorActive(monitor)) {
			updatePadMonitorMarker();
			monitorTui?.requestRender();
		} else {
			stopMonitorForIdle();
		}
	};

	/** Subscribe to pi-subagents' process event bus (same process). No-op
	 * when the host exposes no bus (degrades to the pre-2026-12-15 monitor). */
	const subscribeBackgroundRuns = (): void => {
		const bus = (pi as { events?: { on(channel: string, handler: (data: unknown) => void): () => void } }).events;
		if (!bus) return;
		bgBusUnsubs.push(bus.on(BG_STARTED_EVENT, trackBackgroundRun));
		bgBusUnsubs.push(bus.on(BG_COMPLETE_EVENT, completeBackgroundRun));
		bgBusUnsubs.push(bus.on(BG_TERMINAL_EVENT, (data) => dropBackgroundRun((data as { runId?: unknown } | null)?.runId)));
	};

	/** Session usage snapshot — the same branch-sum the footer uses. */
	const sessionUsage = (): MonitorUsage => {
		let input = 0;
		let output = 0;
		let cost = 0;
		try {
			for (const e of lastCtx?.sessionManager.getBranch() ?? []) {
				if (e.type === "message" && e.message.role === "assistant") {
					const m = e.message as AssistantMessage;
					input += m.usage.input;
					output += m.usage.output;
					cost += m.usage.cost.total;
				}
			}
		} catch {
			// session unavailable — zeroed usage beats a crashed render
		}
		return { input, output, cost };
	};

	/** The thinking level, from the context or the extension API. */
	const readThinkingLevel = (): string | undefined => {
		if (lastCtx?.thinkingLevel) return lastCtx.thinkingLevel;
		try {
			return pi.getThinkingLevel();
		} catch {
			return undefined;
		}
	};

	/** Apply the embedded-status visibility to the host (guarded). */
	const applyEmbeddedVisible = (visible: boolean): void => {
		try {
			lastCtx?.ui.setWorkingVisible(visible);
		} catch {
			// host API unavailable — the border status simply stays as the host left it
		}
	};

	/** The pad rows to render right now: the SUBAGENT FLEET's rows when the
	 * fleet is up, today's compact monitor rows otherwise (flash live, no
	 * runs, or below the fleet's pad threshold). */
	const padRowsNow = (regionWidth: number): MonitorSegment[][] => {
		monitor.thinkingLevel = readThinkingLevel();
		const view = fleetViewNow(regionWidth);
		return view.active ? view.pad : monitorRows(monitor, sessionUsage(), Date.now());
	};

	/** The RailPadMonitor handed to the editor wrappers. */
	const padMonitor: RailPadMonitor = {
		row(index, innerWidth) {
			if (!monitorActive(monitor) || innerWidth <= 0) return undefined;
			const spec = padRowsNow(innerWidth)[index];
			if (!spec) return undefined;
			return paintMonitorRow(spec, lastCtx?.ui.theme as MonitorTheme | undefined, innerWidth);
		},
		active() {
			return monitorActive(monitor);
		},
		rowCount() {
			if (!monitorActive(monitor)) return 0;
			// fleet rows self-limit to the noted pad capacity (their count is
			// width-independent — column math changes widths, not row counts)
			return padRowsNow(fleetNotedRegionWidth).length;
		},
		noteViewport(padRows, regionWidth) {
			fleetNotedPadRows = Math.max(0, Math.min(padRows, RAIL_PROMPT_LINES));
			if (regionWidth > 0) fleetNotedRegionWidth = regionWidth;
		},
		syncEmbedded(monitorShowing) {
			if (!monitorActive(monitor)) return; // idle: the host owns its status untouched
			const desiredHidden = monitorShowing; // monitor showing -> embedded hidden
			if (embeddedHidden === desiredHidden) return;
			embeddedHidden = desiredHidden;
			applyEmbeddedVisible(!desiredHidden);
		},
	};

	/** Restore the host's embedded status after we suppressed it. */
	const restoreEmbeddedStatus = (): void => {
		if (embeddedHidden === null) return;
		const wasHidden = embeddedHidden === true;
		embeddedHidden = null;
		if (wasHidden) applyEmbeddedVisible(true);
	};

	const startMonitorTimer = (): void => {
		stopMonitorTimer(); // never two timers (a reload generation's leftover included)
		monitorTimer = setInterval(() => {
			monitor.spinnerFrame = (monitor.spinnerFrame + 1) % MONITOR_FRAMES.length;
			sweepBackgroundRunStatuses(); // throttled inside — live model/counters + lost-run reaping
			sweepCompletionFlash(); // the completion line clears after its few seconds
			monitorTui?.requestRender();
		}, MONITOR_INTERVAL_MS);
		// unref: the monitor must never keep the process (or a test harness) alive
		monitorTimer.unref?.();
		(globalThis as Record<string, unknown>)[MONITOR_TIMER_KEY] = monitorTimer;
	};

	const stopMonitorTimer = (): void => {
		const g = globalThis as Record<string, unknown>;
		// Clear the GLOBAL handle too: a reloaded generation inherits this key, so
		// its first stop/start reaps a previous generation's orphaned timer.
		const stale = [monitorTimer, g[MONITOR_TIMER_KEY]] as (ReturnType<typeof setInterval> | undefined)[];
		for (const t of stale) if (t) clearInterval(t);
		g[MONITOR_TIMER_KEY] = undefined;
		monitorTimer = undefined;
	};

	/** agent_start: begin monitoring (rail mode only) and suppress the host's
	 * embedded working status — the monitor lives ONLY in the pad. Optimistic
	 * hide: the first render corrects it if the box currently leaves no pad
	 * rows (tall input). */
	const startPadMonitor = (): void => {
		monitor.busy = true;
		monitor.startedAt = Date.now();
		monitor.activity = undefined;
		monitor.spinnerFrame = 0;
		monitor.costBaseline = sessionUsage().cost;
		monitor.subagent = undefined; // a fresh run starts with no delegation
		monitor.completionFlash = undefined; // a fresh turn supersedes the last outcome's flash
		embeddedHidden = null;
		padMonitor.syncEmbedded(true);
		startMonitorTimer();
		updatePadMonitorMarker();
	};

	/** agent_end: stop monitoring — UNLESS background runs keep it alive
	 * (BACKGROUND-RUN AWARENESS: an async run outlives the host turn; the
	 * elapsed clock switches to the oldest tracked run, row 1 reads "async
	 * subagent", and the pad stays lit until the run completes). */
	const stopPadMonitor = (): void => {
		monitor.busy = false;
		monitor.activity = undefined;
		monitor.subagent = undefined;
		// a live completion flash keeps the monitor alive through agent_end
		// (the timer must keep sweeping so the flash can expire)
		if (railWanted() && (monitor.backgroundRuns.length > 0 || monitor.completionFlash !== undefined)) {
			updatePadMonitorMarker();
			monitorTui?.requestRender();
			return;
		}
		stopMonitorForIdle();
	};

	const stopRailOverlay = () => {
		railTui = undefined; // the overlay's TUI handle dies with the overlay
		railEditorRef = undefined; // plain mode unwraps the editor — the gate's identity is gone
		const done = railOverlayDone;
		railOverlayDone = undefined;
		done?.(undefined);
	};

	/**
	 * Show the rail overlay: continuously rendered (re-renders on every TUI
	 * frame), NON-CAPTURING (never takes keyboard focus — the editor keeps
	 * input, per the docs' focused-overlay rule), anchored to the bottom-left
	 * of the terminal so it spans the prompt-bar + footer region, RAIL_COLS
	 * wide. The promise is intentionally not awaited (session_start must not
	 * block on an interaction that stays open); done() is kept to end it.
	 */
	const startRailOverlay = (ctx: ExtensionContext) => {
		if (ctx.mode !== "tui" || !ctx.hasUI || railOverlayDone) return;
		let localDone: ((result: undefined) => void) | undefined;
		void ctx.ui
			.custom<undefined>((tui, theme, _keybindings, done) => {
				localDone = done;
				railOverlayDone = done;
				railTui = tui as unknown as { getFocusedComponent(): unknown }; // DIALOG GATE: focus reader (getFocusedComponent lives on TuiBase, not the TUI interface)
				monitorTui = tui as { requestRender(): void } | undefined; // pad-monitor animation driver
				return createOdinRailOverlayComponent(theme);
			}, {
				overlay: true,
				overlayOptions: {
					anchor: "bottom-left",
					width: RAIL_COLS,
					nonCapturing: true,
					// DIALOG GATE: pi's own UI is never covered by the art. The
					// visible gate is consulted EVERY render cycle (pi-tui
					// isOverlayVisible), so it is a self-restoring setHidden:
					// while a dialog/selector/login/capturing overlay owns the
					// frame (focus anywhere but the rail editor) the art is
					// skipped; when the host refocuses the editor the art returns
					// on the next frame. Fail-open while the gate's inputs are
					// not wired yet (overlay up, editor not yet rebuilt by the
					// host) — an undetectable state never blanks the art. Full
					// surface inventory: corvid/RAIL-DIALOG-AUDIT.md.
					visible: (w, h) => {
						if (w < RAIL_MIN_WIDTH || h < RAIL_LINES + 2) return false;
						const editor = railEditorRef;
						const tui = railTui;
						if (!editor || !tui) return true; // gate inputs not wired yet
						return !railDialogActive(editor, () => tui.getFocusedComponent());
					},
				},
			})
			.catch(() => undefined)
			.finally(() => {
				if (localDone && railOverlayDone === localDone) railOverlayDone = undefined;
			});
	};

	/** True when the editor slot currently holds corvid's wrapper. */
	const slotIsOurs = (ctx: ExtensionContext): boolean => isRailWrapperFactory(ctx.ui.getEditorComponent());

	/**
	 * Compose the editor slot: read whatever factory currently owns it (a
	 * stale wrapper from a previous reload generation is unwrapped first —
	 * layers never stack), default an empty slot to corvid's OWN merged glass
	 * factory, and register corvid's wrapper AROUND it. DIRECT SYNCHRONOUS
	 * COMPOSITION (2026-12-16 merge, oracle finding 7): the pre-merge
	 * setImmediate capture-and-reclaim dance existed only because glass-editor
	 * was a separate alphabetically-later extension that would overwrite a
	 * synchronous registration — with glass merged there is no rival, so the
	 * composition happens in one session_start pass. Idempotent: skipped
	 * entirely when the slot already holds our wrapper with the same capture
	 * (no factory churn on double session_start / rail toggle round-trips).
	 */
	const reclaimEditorSlot = (ctx: ExtensionContext): void => {
		if (ctx.mode !== "tui" || !ctx.hasUI) return;
		const current = ctx.ui.getEditorComponent();
		let slot = current;
		if (isRailWrapperFactory(slot)) slot = railWrapperCapture(slot); // unwrap: layers never stack
		if (slot === undefined) slot = makeGlassFactory(ctx, pi); // the merged glass editor is OURS
		if (railEditorWired && slotIsOurs(ctx) && capturedEditorFactory === slot) return;
		capturedEditorFactory = slot;
		railEditorWired = true;
		ctx.ui.setEditorComponent(
			railWrapFactory(capturedEditorFactory, railWanted, padMonitor, (editor) => {
				railEditorRef = editor; // the DIALOG GATE's focus-comparison identity
			}),
		);
	};

	/**
	 * PLAIN mode (/corvid-footer off): give the editor slot back to the
	 * captured factory outright (the merged glass editor, unwrapped — glass
	 * styling without the rail). Only when the slot is still ours — another
	 * extension may have claimed it after our reclaim, and clobbering it
	 * would be rude.
	 */
	const restoreEditorSlot = (ctx: ExtensionContext): void => {
		if (!railEditorWired) return;
		railEditorWired = false;
		railEditorRef = undefined; // the wrapper leaves the slot — the gate's identity is gone
		if (slotIsOurs(ctx)) ctx.ui.setEditorComponent(capturedEditorFactory);
	};

	/**
	 * Bring the rail up / take it down to match the current mode. Direct
	 * composition: the editor slot is composed synchronously (no deferred
	 * reclaim — see reclaimEditorSlot).
	 */
	const applyRail = (ctx: ExtensionContext) => {
		if (railWanted()) {
			reclaimEditorSlot(ctx);
			startRailOverlay(ctx);
		} else {
			stopRailOverlay();
			// PLAIN mode (the only not-wanted state — railWanted() == railEnabled):
			// restore the captured factory outright.
			restoreEditorSlot(ctx);
		}
		// railWanted() just changed — the widget-suppression marker follows it
		// (the pad monitor only exists while the rail is up), and a re-arm
		// while a background run is tracked restarts the monitor's ligaments.
		updatePadMonitorMarker();
		ensureMonitorAlive();
	};

	const runtimeHandle: RailRuntime = {
		railWanted,
		toggleRail: () => {
			railEnabled = !railEnabled;
		},
		monitor,
		padMonitor,
		setLastCtx: (ctx: ExtensionContext) => {
			lastCtx = ctx;
		},
		fleetFooterLines: (regionWidth: number): readonly string[] => {
			// the fleet continuation lives ONLY in the rail footer's blank rows
			// (plain mode / narrow panes have no rail footer to colonize)
			if (!railWanted() || regionWidth <= 0 || !monitorActive(monitor)) return [];
			const view = fleetViewNow(regionWidth);
			if (!view.active) return [];
			const theme = lastCtx?.ui.theme as MonitorTheme | undefined;
			return view.footer.slice(0, FLEET_FOOTER_ROWS).map((segs) => paintFleetFooterLine(segs, theme));
		},
		subscribeBackgroundRuns,
		startPadMonitor,
		stopPadMonitor,
		restoreEmbeddedStatus,
		setTui: (tui: unknown) => {
			monitorTui = tui as { requestRender(): void } | undefined; // pad-monitor animation driver
			railTui = tui as unknown as { getFocusedComponent(): unknown } | undefined; // DIALOG GATE focus reader
		},
		applyRail,
		requestRender: () => {
			monitorTui?.requestRender();
		},
		shutdown: () => {
			for (const unsub of bgBusUnsubs) {
				try {
					unsub();
				} catch {
					// a dead bus must never block shutdown
				}
			}
			bgBusUnsubs.length = 0;
			setPadMonitorMarker(false);
			stopMonitorTimer();
		},
	};

	// Test/debug handle: the most recently created RailRuntime. The harness
	// builds OdinRailEditor + the LIVE monitor hooks against it (the slot's
	// factory now wraps the merged glass editor — production parity — so the
	// OdinRailEditor contracts are exercised via this handle). Same pattern as
	// the other documented globalThis hooks (__CORVID_PAD_MONITOR,
	// __CORVID_COMPLETION_FLASH_MS, __corvidPadMonitorTimer).
	(globalThis as Record<string, unknown>).__CORVID_LAST_RUNTIME = runtimeHandle;
	return runtimeHandle;
}
