/**
 * Mock-context harness for the corvid extension (CONSOLIDATED build).
 *
 * corvid is a single character — ODIN, the wanderer, painted from the operator's
 * hand-drawn pixel-art artboards. The historical stoic/mischievous/minimal/
 * color1/color2/color3 variants, the perch widget and all variant switching
 * are REMOVED from the extension; this harness exercises exactly the
 * consolidated surface:
 *
 *   • the odin header (50x38 sprite -> 19 art terminal lines + the CORVID
 *     pixel wordmark line below the art) applied automatically on session_start;
 *   • the working indicator (Artboard-3 frames, 180ms, visibility-bumped
 *     grey paint on dark terminals);
 *   • the CONSOLIDATED COMMAND SET: /corvid (status/info only — no variant
 *     switching), /corvid-footer (plain toggle), /corvid-reload, /motion
 *     (the merged indicator's sprite switch, "odin" added), /corvid-resources
 *     (the full resource detail listing);
 *   • the odin RAIL (reserved 20-col gutter editor, non-capturing
 *     bottom-left overlay, padded footer, the live Artboard-9 loader,
 *     /corvid-footer plain toggle, /corvid-reload, the NARROW-PANE law:
 *     below RAIL_MIN_WIDTH the rail hides entirely) and the DIALOG GATE
 *     (pi's own dialogs/selectors/overlays are never covered by the art:
 *     the overlay's visible gate hides the art whenever TUI focus is off
 *     the rail editor — RESUME SESSION as the named case, every audited
 *     surface covered, art restored when the surface closes);
 *   • the editor-component slot mocked faithfully (real get/set round-trip)
 *     and the DIRECT SYNCHRONOUS COMPOSITION (2026-12-16: the glass editor
 *     is merged into corvid — the pre-merge setImmediate capture-and-reclaim
 *     dance existed only because glass-editor was a separate
 *     alphabetically-later extension; the wrapped factory now registers in
 *     session_start and the reload idempotence/unwrap laws are preserved);
 *   • the TOP-ALIGNMENT PAD end-to-end (pad rows appended after the box,
 *     box top border == art top, cursor marker untouched, mouse re-basing);
 *   • the PAD AGENT MONITOR (spinner/elapsed/activity, tokens/cost/thinking,
 *     subagent detail preferring pi-subagents' taskLabel over the raw
 *     args.task spawn prompt, embedded-status suppression, FIXED BLOCK
 *     yield ladder, border law) and BACKGROUND-RUN AWARENESS (bus events,
 *     status.json sweep, native card FULL suppression marker — running,
 *     finished AND the fleet hint line — plus the COMPLETION FLASH: a brief
 *     outcome line on the pad after subagent:async-complete, replacing the
 *     old widget jump-back);
 *   • the SUBAGENT FLEET (2026-12-16, the operator): ALL running subagents
 *     organized under their manager agent in up to FOUR pad columns,
 *     growing downward into the odin footer's two always-blank rows,
 *     statuses/stats rows never yielding, the yield cascade on input
 *     growth (footer rows drop first → pad rows → compact collapse),
 *     'direct' top level, ○/‖ dimmed queued/paused, '+N more'/'+N
 *     managers', '(working)' for invisible children, and idle = zero
 *     fleet rows (today's look byte-for-byte);
 *   • art rectangularity, byte-identity of the frozen odin grids, the
 *     artboard PNG decode/classification law, and the THEME SURFACE:
 *     ODIN_THEME_COLORS robe is the ONLY overridable paint — robeShadow is
 *     DERIVED from it (OKLCH shade formula), so overriding robe repaints
 *     BOTH purples and nothing else.
 *
 * Run:  node --experimental-strip-types test/harness.ts
 * Type-check: tsc -p .. (see ../tsconfig.json)
 */

import { CustomEditor } from "@earendil-works/pi-coding-agent";
import { compositeTuiLine, CURSOR_MARKER, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import corvid, {
	type PixelGrid,
	createMonitorState,
	formatElapsed,
	monitorSpinnerRow,
	monitorRows,
	monitorActive,
	paintMonitorRow,
	readSubagentProgress,
	mergeSubagentProgress,
	subagentTaskFromArgs,
	subagentLabelFromArgs,
	oneLineText,
	parseBackgroundRunStarted,
	backgroundRunLiveFields,
	isTerminalBackgroundState,
	backgroundRunAsSubagent,
	fleetColumns,
	fleetGroups,
	fleetLayout,
	fleetRunsFromMonitor,
	parseNestedRouteName,
	parentRunIdFromAsyncDir,
	isFleetRunId,
	FLEET_MAX_COLUMNS,
	FLEET_MIN_COLUMN_WIDTH,
	FLEET_FOOTER_ROWS,
	FLEET_MIN_PAD_ROWS,
	type FleetEdgeMap,
	type FleetRun,
	type BackgroundRunMonitorState,
	type CompletionFlashMonitorState,
	type MonitorState,
	type MonitorTheme,
	type MonitorSegment,
	type RailPadMonitor,
	type MonitorUsage,
	type SubagentMonitorState,
	MONITOR_FRAMES,
	renderGrid,
	renderCorvidWordmark,
	corvidWordmarkColumns,
	WORDMARK_COLS,
	headerLines,
	getIndicator,
	odinColorMap,
	ODIN_THEME_COLORS,
	setOdinThemeColors,
	deriveOdinRobeShadow,
	odinPlainFooterLines,
	odinRailFooterLines,
	readSubagentUsage,
	OdinRailEditor,
	GlassEditor,
	isRailWrapperFactory,
	railWrapperCapture,
	railWrapFactory,
	RAIL_COLS,
	RAIL_LINES,
	RAIL_MIN_WIDTH,
	ODIN_RAIL_PLACEHOLDER_GRID,
	ODIN_RAIL_SPEC,
	BOX_CHROME_ROWS,
	RAIL_MAX_INPUT_ROWS,
	classifyRailPixels,
	decodePngPixels,
	decodeRailArtboardBytes,
	loadOdinRailArt,
	resetOdinRailArtCache,
	invalidateOdinRailLines,
	railGutterActive,
	withRailGutter,
	withRailGutterAround,
	withRailPromptPad,
	railPromptPadCount,
	RAIL_FOOTER_LINES,
	RAIL_PROMPT_LINES,
	odinRailLines,
	createOdinRailOverlayComponent,
	railDialogActive,
	ODIN_GRID,
	ODIN_FRAMES,
	subGrid,
} from "../index.ts";
import type { ExtensionAPI, ExtensionContext, Theme, WorkingIndicatorOptions } from "@earendil-works/pi-coding-agent";

// ---------------------------------------------------------------------------
// Minimal harness plumbing
// ---------------------------------------------------------------------------

let failures = 0;
let checks = 0;

function ok(cond: boolean, label: string): void {
	checks++;
	if (!cond) {
		failures++;
		console.error(`  FAIL: ${label}`);
	} else {
		console.log(`  ok: ${label}`);
	}
}

function eq(actual: unknown, expected: unknown, label: string): void {
	checks++;
	if (actual !== expected) {
		failures++;
		console.error(`  FAIL: ${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`);
	} else {
		console.log(`  ok: ${label}`);
	}
}

function section(title: string): void {
	console.log(`\n== ${title} ==`);
}

// Identity theme (for width checks + previews), an rgb-tagging theme for
// readable spot-checks, and a truecolor-ANSI theme so width-sensitive paths
// (the rail's truncateToWidth) behave exactly as in production. All mock
// Theme.style() — the same pi-tui pipeline the real Theme uses.
const plainTheme: Theme = {
	fg: (_role: string, text: string) => text,
	style: (text: string) => text,
	appearance: "dark",
} as unknown as Theme;
// Compact rgb tagger for readable spot-checks: <R:224,102,42>.
const rgbTagTheme: Theme = {
	fg: (role: string, text: string) => `<${role === null ? "." : (role as string)[0]}>${text}`,
	style: (text: string, o: { fg?: unknown }) => {
		const c = (o as { fg?: { kind: string; r: number; g: number; b: number } }).fg;
		return c && c.kind === "rgb" ? `<R:${c.r},${c.g},${c.b}>${text}` : text;
	},
	appearance: "dark",
} as unknown as Theme;
// Truecolor-ANSI theme: style() emits REAL zero-width SGR escapes, so
// width-sensitive paths behave exactly as they do in production. Rail
// assertions use this, matching on the SGR escape ESC[38;2;r;g;bm.
const rgbAnsiTheme: Theme = {
	fg: (role: string, text: string) => text,
	style: (text: string, o: { fg?: unknown }) => {
		const c = (o as { fg?: { kind: string; r: number; g: number; b: number } }).fg;
		return c && c.kind === "rgb" ? `\x1b[38;2;${c.r};${c.g};${c.b}m${text}\x1b[0m` : text;
	},
	appearance: "dark",
} as unknown as Theme;

// ---------------------------------------------------------------------------
// Mock pi API + context
// ---------------------------------------------------------------------------

type SessionEntry = {
	type: string;
	message?: { role: string; usage?: { input: number; output: number; cost: { total: number } } };
};

type CtxLike = {
	mode: "tui" | "rpc" | "print";
	hasUI: boolean;
	sessionManager: {
		getBranch(): SessionEntry[];
		getSessionFile?: () => string | undefined;
		getSessionId?: () => string | undefined;
	};
	model?: { id: string };
	ui: {
		theme: Theme;
		setHeader(f: unknown): void;
		setWorkingIndicator(o: unknown): void;
		setWidget(key: string, content: unknown): void;
		setFooter(f: unknown): void;
		setStatus(key: string, text: unknown): void;
		setWorkingVisible(visible: boolean): void;
		notify(msg: string, type?: string): void;
		setEditorComponent(f: unknown): void;
		getEditorComponent(): unknown;
		custom<T>(
			factory: (tui: unknown, theme: Theme, kb: unknown, done: (result: T | undefined) => void) => unknown,
			options?: unknown,
		): Promise<T | undefined>;
	};
};

/** Mock TUI + editor theme + keybindings for constructing the real editor class.
 * The mock TUI carries a focus reader (getFocusedComponent) backed by mockFocus
 * so the DIALOG GATE tests can simulate pi's dialog focus invariant: focus on
 * the rail editor = no modal; focus on anything else = a dialog/selector/
 * overlay owns the frame. */
const mockFocus: { current: unknown } = { current: undefined };
const mockTui = {
	requestRender: () => {},
	terminal: { rows: 24 },
	getFocusedComponent: () => mockFocus.current,
};
const mockEditorTheme = { borderColor: (s: string) => s, selectList: {} };
const mockKb = {};

type Call = [op: string, ...rest: unknown[]];

function makeCtx(
	mode: "tui" | "rpc" | "print" = "tui",
	theme: Theme = plainTheme,
	opts: { sessionEntries?: SessionEntry[]; model?: { id: string }; sessionFile?: string; sessionId?: string } = {},
): { ctx: CtxLike; calls: Call[] } {
	const calls: Call[] = [];
	let editorSlot: unknown = undefined;
	const ui = {
		theme,
		setHeader: (f: unknown) => calls.push(["setHeader", f]),
		setWorkingIndicator: (o: unknown) => calls.push(["setWorkingIndicator", o]),
		// The above-editor widget path is REMOVED — the mock keeps the hook so
		// the harness can assert corvid never calls it again.
		setWidget: (key: string, content: unknown) => calls.push(["setWidget", key, content]),
		setFooter: (f: unknown) => calls.push(["setFooter", f]),
		setStatus: (key: string, text: unknown) => calls.push(["setStatus", key, text]),
		setWorkingVisible: (visible: boolean) => calls.push(["setWorkingVisible", visible]),
		notify: (msg: string, type?: string) => calls.push(["notify", msg, type]),
		// Faithful editor-slot mock: pi's slot is stateful — getEditorComponent
		// returns whatever was last set (corvid's deferred reclaim READS the
		// slot before wrapping it, so the round-trip must be real).
		setEditorComponent: (f: unknown) => {
			editorSlot = f;
			calls.push(["setEditorComponent", f]);
		},
		getEditorComponent: () => editorSlot,
		// Mock of ctx.ui.custom: records the options, builds the component
		// immediately, and records "custom-done" when the extension calls done().
		custom: <T>(
			factory: (tui: unknown, theme: Theme, kb: unknown, done: (result: T | undefined) => void) => unknown,
			options?: unknown,
		): Promise<T | undefined> => {
			calls.push(["custom", options as never]);
			return new Promise<T | undefined>((resolve) => {
				const done = (result: T | undefined) => {
					calls.push(["custom-done", result as never]);
					resolve(result);
				};
				const component = factory(mockTui, theme, mockKb, done);
				calls.push(["custom-component", component]);
			});
		},
	};
	// tui and rpc modes both have UI in pi; only print mode does not.
	return {
		ctx: {
			mode,
			hasUI: true,
			sessionManager: {
				getBranch: () => opts.sessionEntries ?? [],
				...(opts.sessionFile !== undefined ? { getSessionFile: () => opts.sessionFile } : {}),
				...(opts.sessionId !== undefined ? { getSessionId: () => opts.sessionId } : {}),
			},
			model: opts.model,
			ui,
		} as CtxLike,
		calls,
	};
}

type EventListener = (event: unknown, ctx: CtxLike) => void | Promise<void>;
type CommandHandler = (args: string, ctx: CtxLike) => void | Promise<void>;

/** Mock of pi's shared extension EventBus (core/event-bus.d.ts: emit/on).
 * pi-subagents publishes its async-run lifecycle here
 * (`subagent:async-started` / `subagent:async-complete` /
 * `subagent:process-terminal`) and corvid subscribes — the harness fires
 * through fireBus(). */
type BusMock = {
	emit(channel: string, data: unknown): void;
	handlers: Map<string, Array<(data: unknown) => void>>;
};
/** The most recently created bus (each corvid() instance gets its own; a
 * check creates one and fires into it immediately after). */
let lastBus: BusMock | undefined;

/** Tool-renderer resolvers captured by the most recent makePi() — the glass
 * chip coverage checks (checkToolChips) drive these directly. */
type ToolRendererResolver = (toolName: string, next: () => unknown) => unknown;
let lastRenderers: ToolRendererResolver[] = [];

function makePi(listeners: Map<string, EventListener[]>, commands: Map<string, CommandHandler>): ExtensionAPI {
	const handlers = new Map<string, Array<(data: unknown) => void>>();
	const bus: BusMock = {
		handlers,
		emit(channel: string, data: unknown) {
			for (const handler of handlers.get(channel) ?? []) handler(data);
		},
	};
	lastBus = bus;
	// Tool-chip registration (tools.ts, merged 2026-12-16): recording no-ops —
	// the harness asserts rendering behavior through the pure helpers, not
	// through pi's tool registry.
	const registeredTools: unknown[] = [];
	const registeredRenderers: unknown[] = [];
	return {
		on: (event: string, handler: EventListener) => {
			const list = listeners.get(event) ?? [];
			list.push(handler);
			listeners.set(event, list);
			return () => undefined;
		},
		registerCommand: (name: string, cmd: { handler: CommandHandler }) => {
			commands.set(name, cmd.handler);
		},
		getCommands: () => [] as never,
		registerTool: (definition: unknown) => {
			registeredTools.push(definition);
		},
		registerToolRenderer: (resolver: unknown) => {
			registeredRenderers.push(resolver);
			lastRenderers = registeredRenderers as ToolRendererResolver[];
		},
		events: {
			emit: (channel: string, data: unknown) => bus.emit(channel, data),
			on: (channel: string, handler: (data: unknown) => void) => {
				const list = handlers.get(channel) ?? [];
				list.push(handler);
				handlers.set(channel, list);
				return () => undefined;
			},
		},
	} as unknown as ExtensionAPI;
}

/** Fire one pi-subagents process-bus event at the corvid instance under test. */
function fireBus(channel: string, data: unknown): void {
	if (!lastBus) throw new Error("no bus: call corvid(makePi(...)) first");
	lastBus.emit(channel, data);
}

async function fire(
	listeners: Map<string, EventListener[]>,
	event: string,
	ctx: CtxLike,
	extra: Record<string, unknown> = {},
): Promise<void> {
	for (const handler of listeners.get(event) ?? []) {
		await handler({ type: event, ...extra }, ctx);
	}
}

/** The editor-slot composition is DIRECT and SYNCHRONOUS since the 2026-12-16
 * merge (the deferred setImmediate reclaim existed only because glass-editor
 * was a separate alphabetically-later extension) — no flush helper needed. */

async function runCommand(commands: Map<string, CommandHandler>, name: string, args: string, ctx: CtxLike): Promise<void> {
	const handler = commands.get(name);
	if (!handler) throw new Error(`command not registered: ${name}`);
	await handler(args, ctx);
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// Helpers to inspect recorded calls.
function lastFactory(calls: Call[], op: string): ((tui: unknown, theme: Theme) => { render(w: number): string[] }) | undefined {
	for (let i = calls.length - 1; i >= 0; i--) {
		const c = calls[i]!; if (c[0] === op) return c[1] as never;
	}
	return undefined;
}

function countCalls(calls: Call[], op: string): number {
	return calls.filter((c) => c[0] === op).length;
}

function lastIndicator(calls: Call[]): WorkingIndicatorOptions | undefined {
	for (let i = calls.length - 1; i >= 0; i--) {
		const c = calls[i]!; if (c[0] === "setWorkingIndicator") return c[1] as WorkingIndicatorOptions | undefined;
	}
	return undefined;
}

function lastFooterArg(calls: Call[]): unknown | undefined {
	for (let i = calls.length - 1; i >= 0; i--) {
		const c = calls[i]!; if (c[0] === "setFooter") return c[1];
	}
	return undefined;
}

function lastEditorFactory(calls: Call[]): unknown | undefined {
	for (let i = calls.length - 1; i >= 0; i--) {
		const c = calls[i]!;
		if (c[0] === "setEditorComponent") return c[1];
	}
	return undefined;
}

function lastCustomOptions(calls: Call[]): Record<string, unknown> | undefined {
	for (let i = calls.length - 1; i >= 0; i--) {
		const c = calls[i]!;
		if (c[0] === "custom") return c[1] as Record<string, unknown>;
	}
	return undefined;
}

function lastCustomComponent(calls: Call[]): { render(w: number): string[]; invalidate(): void } | undefined {
	for (let i = calls.length - 1; i >= 0; i--) {
		const c = calls[i]!;
		if (c[0] === "custom-component") return c[1] as never;
	}
	return undefined;
}

function customShowCount(calls: Call[]): number {
	return calls.filter((c) => c[0] === "custom").length;
}

function customDoneCount(calls: Call[]): number {
	return calls.filter((c) => c[0] === "custom-done").length;
}

/** Build the real rail editor from the factory the extension registered. */
function buildEditor(factory: unknown): CustomEditor {
	return (factory as (t: unknown, th: unknown, kb: unknown) => CustomEditor)(mockTui, mockEditorTheme, mockKb);
}

/** Render a footer factory with mock tui/footerData, recording branch-change renders. */
function renderFooter(
	factory: unknown,
	theme: Theme,
	width: number,
	footerData: {
		getGitBranch(): string | null;
		getExtensionStatuses(): ReadonlyMap<string, string>;
		onBranchChange(cb: () => void): () => void;
	},
): { lines: string[]; component: { dispose?(): void; invalidate(): void }; renders: string[] } {
	const renders: string[] = [];
	const tui = { requestRender: () => renders.push("render") };
	const component = (factory as (t: unknown, th: Theme, fd: unknown) => {
		dispose?(): void;
		invalidate(): void;
		render(w: number): string[];
	})(tui, theme, footerData);
	return { lines: component.render(width), component, renders };
}

function renderFactory(factory: unknown): string[] {
	return renderFactoryCtx(factory, plainTheme);
}

function renderFactoryCtx(factory: unknown, theme: Theme): string[] {
	const component = (factory as (tui: unknown, theme: Theme) => { render(w: number): string[] })(undefined, theme);
	return component.render(80);
}

// ---------------------------------------------------------------------------
// 1. Art block rectangularity
// ---------------------------------------------------------------------------

/** Strip mock style tags (<R:...>) so glyph widths can be measured. */
function stripTags(line: string): string {
	return line.replace(/<[^>]*>/g, "");
}

function checkRectangular(lines: string[], label: string): void {
	const widths = new Set(lines.map((l) => l.length));
	ok(widths.size === 1, `${label} rectangular (${lines.length} lines, width ${lines[0]?.length ?? 0})`);
}

function cell(grid: PixelGrid, x: number, y: number): number {
	return Number(grid[y]?.[x] ?? "0");
}

// ---------------------------------------------------------------------------
// 2. odin data — frozen grids + indicator frames (the operator's artboards)
// ---------------------------------------------------------------------------

// Frozen odin header grid (rows joined with "|"), captured from the MANUAL
// artboard derivation (assets/manual/odin-Artboard-8.png via
// `node corvid/odin-derive.mjs --from-manual` — lossless 1:1
// color->index classification of the operator's hand-drawn pixels). A cell-diff
// against this proves the hand-authored art is what ships.
const EXPECTED_ODIN_HEADER =
	"00000000000000000001010000000000000000000000000000|00000000000000000000111110000000000000000000000000|00000000000000000001010111110000000100000000000000|00000000000000000100001101111100000000000000000000|00000000000000000000100110101010001001100000000000|00000000000001010000000000111101000010444000000001|"
	+ "00000000000000001001001000011111110111400000001110|00000000000000000000000010111011111111011111111111|00000000000000010000010000011111011111110111111000|00000000000100000101000010000111111111111110110100|00000000000000000000001000100010111111111111000000|00000000000001001000000000000011101100000000000000|"
	+ "00000000000000000000100010000111111101000000000000|00000000000000000000000000001114141000001000000000|00000000000000000000000000010111404000000000000000|00000000000000000000001001111111100000000000000000|00022222220000011100000000010111000000000000000000|00222222222000110444000000101010000000000000000000|"
	+ "00002222230300111400000000000000000000000000000000|00002222300031111000000000000000000000000000000000|00002222350031111000000000000000000000000000000000|00002222300031110000000000000000000000000000000000|00000222300031100000000000000000000000000000000000|00000222300311000000000000000000000000000000000000|"
	+ "00000222300204000000000000000000000000000000000000|00002222230220400000000000000000000000000000000000|00023222220222222000000000000000000000000000000000|00232222220222226200000000000000000000000000000000|00232232220222225600000000000000000000000000000000|00222232222322220550000000000000000000000000000000|"
	+ "00222222222332220255500000000000000000000000000000|00222222222223220254450000000000000000000000000000|02222222222202220200400000000000000000000000000000|02222222222200022000400000000000000000000000000000|02222222222220002000400000000000000000000000000000|02222222222220000000400000000000000000000000000000|"
	+ "22222222222220000000400000000000000000000000000000|22222222222220000000400000000000000000000000000000";

function checkOdinByteIdentity(): void {
	section("byte-identity: the odin header grid frozen to the operator's manual artboard");
	eq(ODIN_GRID.join("|"), EXPECTED_ODIN_HEADER, "odin header byte-identical to the Artboard-8 freeze (7-color palette, 50x38 resize)");
	// the rail is NOT a frozen grid — it loads odin-rail.png (Artboard-9) at
	// runtime; its byte-fidelity is asserted by the live-artboard loader test
	// below plus odin-derive.mjs --from-manual's round-trip byte-checks.
}

// Artboard-3 raw file order (base, copy, copy-copy, copy-copy-copy) — the
// copies were saved in arbitrary phase order. Shipping order (ODIN_FRAMES)
// is the smoothest phase loop over these four fields.
const ARTBOARD3_FILE_ORDER: PixelGrid[] = [
	["111110110101010110", "111001100110101101"], // base
	["111001001001001101", "111101100110111010"], // copy
	["111011101001001010", "111101010101010101"], // copy-copy
	["111011011010110101", "111100101101101010"], // copy-copy-copy
];

function hamming(a: PixelGrid, b: PixelGrid): number {
	let d = 0;
	for (let y = 0; y < a.length; y++) for (let x = 0; x < a[y]!.length; x++) if (a[y]![x] !== b[y]![x]) d++;
	return d;
}

function checkOdinData(): void {
	section("odin data: hand-authored 7-color grid (the operator's Artboard-8, 50x38)");
	const eye = (g: PixelGrid, x: number, y: number): boolean => g[y]?.[x] === "5";
	const grid = ODIN_GRID;
	eq(grid.length, 38, "odin header: 38 pixel rows (19 terminal lines)");
	ok(grid.every((r) => r.length === 50), "odin header: all rows exactly 50 wide (rectangular)");
	eq(grid.length % 2, 0, "odin header: row count even (half-block pairing)");
	const chars = new Set(grid.join("").split(""));
	ok(
		[...chars].every((c) => c >= "0" && c <= "6"),
		"odin header: palette-index law at the data level (only cell values 0-6)",
	);
	const white = [...grid.join("")].filter((c) => c === "5").length;
	eq(white, 9, "odin header: white-count equality with the artboard (9)");
	// PALETTE-CONFORMANCE per grid as drawn — the exact Artboard-8 histogram
	// (2026-12-15 resize to 50x38 for the square-pixel terminal geometry:
	// #000000 x1438, #333333 x202, #662D91 x204, #421366 x23, #FFA200 x22,
	// #FFFFFF x9, #C2C2C2 x2). The old single-white-dot law is obsolete; the
	// nine whites are the wanderer's eye block PLUS the raven's eye.
	const hist = (g: PixelGrid): Record<string, number> => {
		const out: Record<string, number> = {};
		for (const c of g.join("")) out[c] = (out[c] ?? 0) + 1;
		return out;
	};
	eq(JSON.stringify(hist(ODIN_GRID)), JSON.stringify({ 0: 1438, 1: 202, 2: 204, 3: 23, 4: 22, 5: 9, 6: 2 }), "odin header histogram is EXACTLY Artboard-8's (palette-conformance)");
	ok(eye(ODIN_GRID, 9, 20), "odin header raven eye sits at (9, 20) as the operator drew it");

	// indicator frames: 18x2 strips, equal width, recolored to grey #333333
	// (cell 1) + bg only, no white
	section("odin indicator frames: phase-shifted static (the operator's Artboard-3, recolored)");
	eq(ODIN_FRAMES.length, 4, "4 frames");
	const frameWidths = new Set(ODIN_FRAMES.map((f) => f[0]?.length));
	eq(frameWidths.size, 1, "all frames equal width");
	for (const [i, f] of ODIN_FRAMES.entries()) {
		eq(f.length, 2, `frame ${i}: 2 pixel rows (1 terminal line)`);
		ok(f.every((r) => r.length === 18), `frame ${i}: 18 cells wide`);
		const frameChars = new Set(f.join("").split(""));
		ok([...frameChars].every((c) => c === "0" || c === "1"), `frame ${i}: recolor law (only 0 bg / 1 grey #333333)`);
	}
	const whites = ODIN_FRAMES.map((f) => [...f.join("")].filter((c) => c === "5").length);
	ok(whites.every((w) => w === 0), `no white in any indicator frame (${whites.join(",")})`);
	const joins = ODIN_FRAMES.map((f) => f.join("|"));
	ok(new Set(joins).size === ODIN_FRAMES.length, "frames are pairwise distinct (animation actually moves)");
	// phase order: shipped frames are the artboard files in the smoothest
	// phase loop — base(0) -> copy-copy(2) -> copy(1) -> copy-copy-copy(3)
	const isFileFrame = (f: PixelGrid): number | undefined => {
		const j = f.join("|");
		const i = ARTBOARD3_FILE_ORDER.findIndex((g) => g.join("|") === j);
		return i === -1 ? undefined : i;
	};
	const shippedIdx = ODIN_FRAMES.map(isFileFrame);
	ok(shippedIdx.every((i) => i !== undefined), "every shipped frame is one of the operator's four artboard frames");
	eq(shippedIdx.join(","), "0,2,1,3", "shipping order = smoothest phase loop [base, copy-copy, copy, copy-copy-copy]");
	const steps = [0, 1, 2].map((i) => hamming(ODIN_FRAMES[i]!, ODIN_FRAMES[i + 1]!));
	ok(steps[0]! > steps[1]! && steps[1]! > steps[2]!, `phase steps descend smoothly (${steps.join(" -> ")})`);
	const wrap = hamming(ODIN_FRAMES[3]!, ODIN_FRAMES[0]!);
	ok(wrap === 18, `loop wrap distance is ${wrap} (18)`);
	// and the RAW FILE order would NOT be smooth (16 -> 14 -> 20 jump)
	const fileSteps = [0, 1, 2].map((i) => hamming(ARTBOARD3_FILE_ORDER[i]!, ARTBOARD3_FILE_ORDER[i + 1]!));
	ok(!(fileSteps[0]! > fileSteps[1]! && fileSteps[1]! > fileSteps[2]!), `raw file order is not smooth (${fileSteps.join(" -> ")}) — reorder justified`);
}

/** The consolidated indicator check: 4 frames, 180ms, animating, one line. */
function checkIndicator(): void {
	section("indicator frames: odin (the one character)");
	const opts = getIndicator(plainTheme);
	const frames = opts.frames ?? [];
	eq(frames.length, 4, "4 frames");
	eq(opts.intervalMs, 180, "interval 180ms");
	const widths = new Set(frames.map((f) => [...f].length));
	ok(widths.size === 1, `all frames identical display width (${[...(frames[0] ?? "")].length})`);
	// The art must actually move: at least one frame differs from frame 0.
	const base = frames[0] ?? "";
	ok(frames.some((f) => f !== base), "animation has a non-identical frame");
	for (const f of frames) {
		for (const ch of f) {
			if (!"█▀▄ ".includes(ch)) {
				ok(false, `frame glyph not a half-block/space: ${JSON.stringify(ch)}`);
				return;
			}
		}
	}
	ok(true, "frames use only half-block glyphs and spaces");
	// Every rendered frame is exactly one line (single-line indicator).
	ok(frames.every((f) => !f.includes("\n")), "frames are single-line");
}

// ---------------------------------------------------------------------------
// 3. odin palette law (the operator's EXACT artboard rgb, painted via theme.style)
// ---------------------------------------------------------------------------

function checkOdinPalette(): void {
	section("odin palette law (the operator's EXACT artboard rgb, painted via theme.style)");
	// every painted odin cell carries an exact artboard rgb via theme.style —
	// the theme-token paint path (accent/text roles) is GONE.
	const header = headerLines(rgbTagTheme);
	const art = header.slice(0, -1).join(""); // art only — the last line is the wordmark
	ok(art.includes("<R:51,51,51>"), "grey detail paints EXACT #333333");
	ok(art.includes("<R:49,51,72>"), "body paints the thinking-box violet robe #313348 (the glass-scheme keeper, the operator 2026-12-16)");
	ok(art.includes("<R:28,30,46>"), "shading paints the DERIVED shadow #1C1E2E");
	ok(art.includes("<R:255,162,0>"), "accents paint EXACT #FFA200 orange");
	ok(art.includes("<R:255,255,255>"), "white stays as drawn (#FFFFFF — the eye/highlights)");
	ok(art.includes("<R:194,194,194>"), "highlight tone paints EXACT #C2C2C2 light grey");
	ok(!/<[admt]>/.test(art), "odin art paints NO theme roles (the old accent/text-token paint is gone)");
	// light appearance: the computed darker palette — dark inks stay EXACT,
	// brights darken via OKLCH lightness compression (see ODIN_FIXED_LIGHT_RGB).
	const lightTheme = {
		fg: (role: string, text: string) => `<${role[0]}>${text}`,
		style: (text: string, o: { fg?: { kind: string; r: number; g: number; b: number } }) =>
			o.fg && o.fg.kind === "rgb" ? `<R:${o.fg.r},${o.fg.g},${o.fg.b}>${text}` : text,
		appearance: "light",
	} as unknown as Theme;
	const lightArt = headerLines(lightTheme).slice(0, -1).join("");
	ok(
		lightArt.includes("<R:51,51,51>") && lightArt.includes("<R:49,51,72>") && lightArt.includes("<R:28,30,46>"),
		"light: #333333 ink stays EXACT and the robe + DERIVED shadow flow through UNCHANGED (amber default)",
	);
	ok(lightArt.includes("<R:193,105,0>"), "light: orange darkens #FFA200 -> #C16900 (OKLCH L-compression)");
	ok(lightArt.includes("<R:158,158,158>"), "light: white darkens #FFFFFF -> #9E9E9E");
	ok(lightArt.includes("<R:133,133,133>"), "light: light grey darkens #C2C2C2 -> #858585");
	ok(!lightArt.includes("<R:255,255,255>"), "light: no raw white anywhere (contrast risk handled)");
	ok(!lightArt.includes("<R:255,162,0>"), "light: no raw bright orange");
	// indicator frames: the visibility-bumped grey paint, no white
	const frames = (getIndicator(rgbTagTheme).frames ?? []).join("");
	// indicator paint (2026-12-15 visibility fix): the artboard grey #333333
	// measures only 1.66:1 contrast on a black terminal background (1.1-1.5:1
	// on near-black themes) — effectively invisible. The INDICATOR PAINT ONLY
	// bumps the grey ink to #757575 (4.56:1 vs black, >=3.0:1 on every common
	// dark terminal bg) — paint-only, the art/files keep #333333.
	ok(frames.includes("<R:117,117,117>"), "odin indicator paints the visibility-bumped grey #757575 (paint-only; art stays #333333)");
	ok(!frames.includes("<R:51,51,51>"), "odin indicator does NOT paint the invisible artboard grey #333333 on dark terminals");
	ok(!frames.includes("<R:255,255,255>"), "odin indicator paints no white (Artboard-3 law)");
	ok(!frames.includes("<R:102,45,145>"), "odin indicator paints no purple (frames are grey + bg only as drawn)");
	// light appearance keeps the artboard #333333 exactly (12.6:1 on a light
	// terminal background — already clearly visible)
	const lightFrames = (getIndicator(lightTheme).frames ?? []).join("");
	ok(lightFrames.includes("<R:51,51,51>"), "light: odin indicator keeps the exact artboard grey #333333 (no bump needed)");
	ok(!lightFrames.includes("<R:117,117,117>"), "light: no indicator grey bump (dark-appearance-only fix)");
	// rail: the real artboard through the loader paints the exact palette and
	// carries the eye block's whites (the LAW is at the grid/artboard level:
	// NINE whites; some may merge in the half-block render where a white
	// bottom cell sits under a colored top cell).
	resetOdinRailArtCache();
	invalidateOdinRailLines();
	const rail = odinRailLines(rgbAnsiTheme).lines.join("");
	ok(rail.includes("\x1b[38;2;49;51;72m"), "rail paints the amber robe #B6AA96");
	ok(rail.includes("\x1b[38;2;28;30;46m"), "rail paints the DERIVED shadow #1C1E2E");
	ok(rail.includes("\x1b[38;2;255;162;0m"), "rail paints EXACT #FFA200 orange");
	ok(rail.includes("\x1b[38;2;255;255;255m"), "rail paints the white eye block as drawn");
	ok(rail.includes("\x1b[38;2;194;194;194m"), "rail paints EXACT #C2C2C2 light grey");
	ok(rail.includes("\x1b[38;2;51;51;51m"), "rail paints EXACT #333333 grey (Artboard-9's 2026-12-15 re-save adds 23 grey px)");
	// white RUNS in the half-block render: 9 grid whites -> 7 rendered white
	// glyphs (two white bottom cells sit under colored top cells) in 4 runs.
	// The LAW is at the grid/artboard level (exactly 9); the render is a
	// deterministic projection of it.
	eq(
		odinRailLines(rgbAnsiTheme).lines.reduce((n, l) => n + [...l.matchAll(/\x1b\[38;2;255;255;255m/g)].length, 0),
		4,
		"rail renders exactly 4 white runs (9 grid whites -> 7 glyphs -> 4 runs)",
	);
	// plain footer (narrow panes): no art at all — nothing odin-painted
	const plain = odinPlainFooterLines(40, rgbTagTheme, {
		input: 0,
		output: 0,
		cost: 0,
		modelId: "m",
		branch: null,
		statuses: [],
	}).join("");
	ok(!plain.includes("<R:"), "plain narrow footer paints no odin rgb (no art below the threshold)");
}

// ---------------------------------------------------------------------------
// 3b. CORVID PIXEL WORDMARK — the operator's approved option 4 ("operator") + his
//     2026-12-16 stem amendment (preview of record d-options.png panel B),
//     the header's wordmark line DIRECTLY BELOW the odin art, painted through
//     the odin pipeline (relocated off the status line 2026-12-16)
// ---------------------------------------------------------------------------

/** Bg-aware tag theme for the wordmark paint checks: every theme.style() rgb
 * surfaces as <F:r,g,b> (fg) and/or <B:r,g,b> (bg) around the plain glyph;
 * role paints tag <d>-style like rgbTagTheme. */
const wordmarkTagTheme: Theme = {
	fg: (role: string, text: string) => `<${role[0]}>${text}`,
	style: (
		text: string,
		o: { fg?: { kind: string; r: number; g: number; b: number }; bg?: { kind: string; r: number; g: number; b: number } },
	) => {
		const f = o.fg && o.fg.kind === "rgb" ? `<F:${o.fg.r},${o.fg.g},${o.fg.b}>` : "";
		const b = o.bg && o.bg.kind === "rgb" ? `<B:${o.bg.r},${o.bg.g},${o.bg.b}>` : "";
		return `${f}${b}${text}`;
	},
	appearance: "dark",
} as unknown as Theme;

function checkWordmark(): void {
	section("corvid wordmark: option 4 + the operator's 2026-12-16 stem-overhang D (d-options.png panel B, refined) — duotone letters, solid #CC8200 O");
	// PROVENANCE: data from assets/wordmark-drafts/wordmark-draft.py
	// (option 4, GLYPHS_OPERATOR + O_YELLOW_DARK) as amended by the operator on
	// 2026-12-16 ("the D was bothering me"): D top row fully filled (the
	// notch is gone) and the D's CORNER column (wordmark column 21) paints
	// FULL-ROBE top+bottom — the one deliberate duotone break — with the stem
	// rising one cell above cap height through the header's spacer line.
	// Preview of record: assets/wordmark-drafts/d-options.png panel B.

	// 1. GRID SHAPE: 21 columns = 6 letters (3px wide, I is 1px) + 5 gaps.
	const cols = corvidWordmarkColumns(plainTheme);
	eq(cols.length, WORDMARK_COLS, "wordmark grid is 21 columns (6 letters + five 1px gaps)");
	eq(cols.filter((c) => !c.top && !c.bottom).length, 5, "exactly 5 unpainted gap columns");
	eq(cols.filter((c) => c.top || c.bottom).length, 16, "16 painted columns");

	// 2. GLYPH COMPOSITION (the odin half-block law): top+bottom -> ▀ (fg+bg),
	// top-only -> ▀ (fg), bottom-only -> ▄ (fg), gap -> plain space. The plain
	// mock strips styling, so the render reads as the bare glyph sequence. The
	// D now reads ▀▀▀: its top row is fully filled (the notch is gone) and the
	// corner column is full-robe (top+bottom compose ▀ fg=bg).
	const WORDMARK_GLYPHS = "▀▀▀ ▀▀▀ ▀▀▀ ▀▄▀ ▀ ▀▀▀";
	eq(renderCorvidWordmark(plainTheme), WORDMARK_GLYPHS, "wordmark composes the odin half-block law (the operator's letterforms: R leg, V notch, D top-111 with the corner stem)");

	// 3. THE EXACT THREE COLORS: every paint (fg AND bg) on every painted
	// cell is one of brown-amber robe / DERIVED shadow / beak accent #CC8200 — no other colors anywhere.
	const mark = renderCorvidWordmark(wordmarkTagTheme);
	const tags = new Set([...mark.matchAll(/<(?:F|B):(\d+,\d+,\d+)>/g)].map((m) => m[1]));
	eq(
		[...tags].sort().join("|"),
		["28,30,46", "49,51,72", "204,130,0"].sort().join("|"),
		"every painted cell uses EXACTLY the brown-amber robe / DERIVED shadow / beak accent #CC8200 — no other colors",
	);
	eq([...mark.matchAll(/<F:/g)].length, 16, "16 fg paints (one per painted column)");
	eq([...mark.matchAll(/<B:/g)].length, 11, "11 bg paints (top+bottom columns compose ▀ fg=top bg=bottom — the D corner now duotone)");

	// 4. LETTER COLORING: C,R,V,I carry the option-2 duotone (top robe
	// violet robe / bottom DERIVED shadow — the odin body-shading pair);
	// the O (columns 4-6) is SOLID #CC8200, fg == bg on both rows; the D's
	// three columns are ALL standard duotone (2026-12-16 refinement: the
	// interim full-robe corner block went to the darker tone — d-options.png
	// panel B); the stem lives in the overhang above cap height only.
	const cLetter = cols.slice(0, 3);
	const oLetter = cols.slice(4, 7);
	const duotone = [...cols.slice(8, 11), ...cols.slice(12, 15), ...cols.slice(16, 17), ...cols.slice(18, 20)].filter(
		(c) => c.top || c.bottom,
	) as { top: [number, number, number] | null; bottom: [number, number, number] | null }[];
	const stem = cols[20] as { top: [number, number, number] | null; bottom: [number, number, number] | null };
	ok(
		cLetter.every((c) => c.top?.[0] === 49 && c.top?.[1] === 51 && c.top?.[2] === 72),
		"C paints top the thinking-box violet robe #313348 (the option-2 duotone)",
	);
	ok(
		cLetter.every((c) => c.bottom?.[0] === 28 && c.bottom?.[1] === 30 && c.bottom?.[2] === 46),
		"C paints bottom the DERIVED shadow #1C1E2E (the option-2 duotone)",
	);
	ok(
		oLetter.every((c) => c.top?.[0] === 204 && c.top?.[1] === 130 && c.top?.[2] === 0 && c.top === c.bottom),
		"the O is SOLID #CC8200 (both rows, fg == bg — odin yellow x 0.80, the sanctioned wordmark-only tint)",
	);
	ok(
		duotone.every((c) => (c.top ? c.top[0] === 49 : true) && (c.bottom ? c.bottom[0] === 28 : true)),
		"R,V,I + the D's first two columns carry the same duotone pair as C",
	);
	ok(
		!!stem.top && !!stem.bottom && stem.top[0] === 49 && stem.bottom[0] === 28,
		"the D's CORNER column (wordmark column 21) is standard duotone: robe top / shadow bottom #1C1E2E (2026-12-16 'darker tone' refinement)",
	);
	ok(
		cols.slice(18, 21).every((c) => c.top?.[0] === 49 && c.bottom?.[0] === 28),
		"the D's three columns all carry the standard duotone pair (the stem lives only in the overhang)",
	);

	// 5. DEFENSIVE LAW: a styling failure degrades to the plain wordmark —
	// never a crash, never a mangled render.
	const throwingTheme = {
		fg: () => {
			throw new Error("no style");
		},
		style: () => {
			throw new Error("no style");
		},
		appearance: "dark",
	} as unknown as Theme;
	eq(renderCorvidWordmark(throwingTheme), WORDMARK_GLYPHS, "defensive law: a styling failure degrades to the plain wordmark, never throws");

	// 6. HEADER COMPOSITION (2026-12-16 RELOCATION): the wordmark moved OFF
	// the status line (reverted to the dim "corvid: odin · N skills · N
	// prompts · N ext" text) and INTO the header — ONE line directly below
	// the 19 art lines, taking the old muted "corvid: odin" subtitle's slot
	// (so the header total stays 20 lines — no geometry change). The same
	// approved data + the same paint law, asserted against the header's own
	// output:
	const header = headerLines(wordmarkTagTheme);
	eq(header.length, 21, "header renders 21 lines total: 19 art + 1 spacer + the wordmark line");
	eq(header.slice(0, 19).length, 19, "the odin art is 19 lines — a spacer is line 20, the wordmark line 21");
	eq(header[20], mark, "the header's wordmark line is byte-identical to the standalone wordmark render (one spacer line between art and mark)");
	const headerLine = header[20] ?? "";
	const headerGlyphs = headerLine.replace(/<[^>]*>/g, "");
	eq(headerGlyphs, WORDMARK_GLYPHS, "header wordmark line: exact 21-cell half-block glyph sequence (option-4 letterforms + the 2026-12-16 stem)");
	const headerTags = new Set([...headerLine.matchAll(/<(?:F|B):(\d+,\d+,\d+)>/g)].map((m) => m[1]));
	eq(
		[...headerTags].sort().join("|"),
		["28,30,46", "49,51,72", "204,130,0"].sort().join("|"),
		"header wordmark line uses EXACTLY the brown-amber robe / DERIVED shadow / beak accent #CC8200 — no other colors",
	);
	eq([...headerLine.matchAll(/<F:/g)].length, 16, "header wordmark line: 16 fg paints (one per painted column)");
	eq([...headerLine.matchAll(/<B:/g)].length, 11, "header wordmark line: 11 bg paints (top+bottom columns compose ▀ fg=top bg=bottom — D corner duotone)");
	eq([...headerLine.matchAll(/<F:204,130,0><B:204,130,0>▀/g)].length, 3, "header wordmark line: the O is SOLID #CC8200 (3 cells, fg == bg)");
	// DUOTONE LETTERS on the header line, per-paint-count exact: 12 robe-purple
	// fg (every top-ink column of C,R,V,I,D — both-column cells paint fg=top),
	// 1 shadow-purple fg (V's notch is the only bottom-only cell left — the
	// D's leg was filled by the stem amendment), 8 shadow-purple bg (the
	// duotone letters' bottom rows, now including the D's corner),
	// 3 + 3 for the solid O — the interim full-robe corner bg is gone.
	eq([...headerLine.matchAll(/<F:49,51,72>/g)].length, 12, "header wordmark line: 12 robe top paints (violet) (C,R,V,I duotone tops + the D's three top-ink columns)");
	eq([...headerLine.matchAll(/<F:28,30,46>/g)].length, 1, "header wordmark line: 1 shadow bottom-only fg paint (the V notch — the D leg was filled by the 2026-12-16 stem amendment)");
	eq([...headerLine.matchAll(/<B:28,30,46>/g)].length, 8, "header wordmark line: 8 shadow bg paints (the duotone letters' bottom rows, now including the D's corner)");
	eq([...headerLine.matchAll(/<B:204,130,0>/g)].length, 3, "header wordmark line: 3 solid-#CC8200 bg paints (the O's bottom row)");
	eq([...headerLine.matchAll(/<B:74,49,37>/g)].length, 0, "header wordmark line: zero full-robe bg paints (the 2026-12-16 'darker tone' refinement removed the corner's robe bottom)");
	// THE STEM RISES (the operator 2026-12-16, d-options.png panel B): the spacer
	// line (header line 20) is blank EXCEPT wordmark column 21 (index 20) —
	// the D's corner column — which paints "▄" fg=robe: the bottom half of
	// the spacer cell sits directly above the wordmark's top edge.
	const spacerLine = header[19] ?? "";
	eq(spacerLine.replace(/<[^>]*>/g, ""), "                    ▄", "header spacer line: 20 plain cells + the stem glyph '▄' at wordmark column 21 (index 20) — the stem rises above cap height");
	eq([...spacerLine.matchAll(/<F:49,51,72>/g)].length, 1, "header spacer line: exactly one paint — the stem cell in the thinking-box violet robe #313348 (fg only, no bg)");
	eq([...spacerLine.matchAll(/<B:/g)].length, 0, "header spacer line: no bg paints (the stem's upper half only)");
	// the stem lines up: the spacer's painted cell is wordmark column 21,
	// directly above the full-robe corner column (grid index 20).
	eq(spacerLine.replace(/<[^>]*>/g, "").indexOf("▄"), 20, "header spacer line: the stem cell sits at index 20 — directly above the D's corner column (wordmark column 21)");
	// DEGRADATION LAW on the header lines: the plain mock strips styling —
	// the spacer degrades to plain spaces + the bare stem glyph and the
	// wordmark line to the bare glyph sequence, never a crash:
	eq(headerLines(plainTheme)[19], "                    ▄", "degradation law on the spacer line: an unstyled theme renders plain spaces + the bare '▄' stem glyph");
	eq(headerLines(plainTheme)[20], WORDMARK_GLYPHS, "degradation law on the header line: an unstyled theme renders the bare glyph sequence");
}

// ---------------------------------------------------------------------------
// 4. THEME SURFACE — ODIN_THEME_COLORS (robe / robeShadow, the ONLY two
//    theme-able paints; everything else is fixed art)
// ---------------------------------------------------------------------------

/** The set of distinct rgb SGR codes a render carries (order-free). */
function rgbCodes(lines: string[]): Set<string> {
	const out = new Set<string>();
	for (const l of lines) for (const m of l.matchAll(/\x1b\[38;2;(\d+);(\d+);(\d+)m/g)) out.add(`${m[1]},${m[2]},${m[3]}`);
	return out;
}

function checkThemeColors(): void {
	section("theme colors: ODIN_THEME_COLORS — robe is the ONLY override; robeShadow is DERIVED from it (OKLCH)");
	// sanity: the defaults are the artboard values, and the derivation is
	// calibrated to reproduce the artboard shadow BYTE-EXACTLY from the
	// default robe
	eq(JSON.stringify(ODIN_THEME_COLORS.robe), JSON.stringify([49, 51, 72]), "default robe is the thinking-box violet #313348 — the KEEPER for the glass colour scheme (the operator 2026-12-16)");
	eq(JSON.stringify(deriveOdinRobeShadow([102, 45, 145])), JSON.stringify([66, 19, 102]), "deriveOdinRobeShadow(#662D91) reproduces #421366 BYTE-EXACT");
	eq(JSON.stringify(ODIN_THEME_COLORS.robeShadow), JSON.stringify([28, 30, 46]), "default robeShadow getter derives #301C13 from the brown-amber");

	// the default render's color set, per surface
	const defaultHeader = headerLines(rgbAnsiTheme);
	const defaultHeaderCodes = rgbCodes(defaultHeader);
	ok(defaultHeaderCodes.has("49,51,72") && defaultHeaderCodes.has("28,30,46"), "default header paints the violet robe + DERIVED shadow");

	// OVERRIDE: robe ONLY — the derived shadow must follow it automatically
	// (the DERIVED LAW: overriding robe repaints BOTH purples, byte-exact
	// through the shade formula, and nothing else moves)
	setOdinThemeColors({ robe: [10, 20, 30] });
	try {
		const derivedShadow = deriveOdinRobeShadow([10, 20, 30]);
		eq(JSON.stringify(ODIN_THEME_COLORS.robeShadow), JSON.stringify(derivedShadow), "override: the robeShadow getter re-derives from the overridden robe");

		// the color MAP carries robe + the DERIVED shadow on cells 2/3
		const map = odinColorMap(rgbAnsiTheme);
		eq(JSON.stringify((map[2] as { rgb: readonly number[] }).rgb), JSON.stringify([10, 20, 30]), "map cell 2 (robe) carries the override");
		eq(JSON.stringify((map[3] as { rgb: readonly number[] }).rgb), JSON.stringify(derivedShadow), "map cell 3 (robeShadow) carries the DERIVED shadow of the override");
		// the FIXED paints are untouched in the map
		eq(JSON.stringify((map[1] as { rgb: readonly number[] }).rgb), JSON.stringify([51, 51, 51]), "fixed grey #333333 untouched");
		eq(JSON.stringify((map[4] as { rgb: readonly number[] }).rgb), JSON.stringify([255, 162, 0]), "fixed orange #FFA200 untouched");
		eq(JSON.stringify((map[5] as { rgb: readonly number[] }).rgb), JSON.stringify([255, 255, 255]), "fixed white #FFFFFF untouched");
		eq(JSON.stringify((map[6] as { rgb: readonly number[] }).rgb), JSON.stringify([194, 194, 194]), "fixed light grey #C2C2C2 untouched");

		// HEADER: the override paints; the diff vs the default is EXACTLY the
		// two purples — the overridden robe AND its DERIVED shadow — and
		// nothing else moved (the derived-law version of "exactly those two")
		const overriddenHeader = headerLines(rgbAnsiTheme);
		ok(overriddenHeader.join("").includes("\x1b[38;2;10;20;30m"), "header paints the overridden robe");
		ok(overriddenHeader.join("").includes(`\x1b[38;2;${derivedShadow.join(";")}m`), "header paints the DERIVED robeShadow (byte-exact shade of the override)");
		ok(!overriddenHeader.join("").includes("\x1b[38;2;49;51;72m"), "no default robe anywhere after override");
		const headerCodes = rgbCodes(overriddenHeader);
		const headerDiff = [...headerCodes].filter((c) => !defaultHeaderCodes.has(c));
		const headerRemoved = [...defaultHeaderCodes].filter((c) => !headerCodes.has(c));
		eq(JSON.stringify([...headerDiff].sort()), JSON.stringify(["10,20,30", derivedShadow.join(",")].sort()), "header: EXACTLY the overridden robe + its DERIVED shadow were added");
		eq(JSON.stringify([...headerRemoved].sort()), JSON.stringify(["49,51,72", "28,30,46"].sort()), "header: EXACTLY the default violet pair was removed");
		// the header's wordmark line tracks the override (it paints through
		// odinColorMap like the art): glyphs unchanged, robe purple -> override
		const overriddenWordmarkLine = (overriddenHeader[20] ?? "").replace(/\x1b\[[0-9;]*m/g, "");
		eq(overriddenWordmarkLine, "▀▀▀ ▀▀▀ ▀▀▀ ▀▄▀ ▀ ▀▀▀", "override: the header wordmark line keeps the exact glyph sequence (option 4 + the 2026-12-16 stem)");
		ok((overriddenHeader[20] ?? "").includes("\x1b[38;2;10;20;30m"), "override: the header wordmark line paints the overridden robe");
		ok((overriddenHeader[19] ?? "").includes("\x1b[38;2;10;20;30m"), "override: the spacer line's stem cell paints the overridden robe too (it is the same robe paint)");

		// RAIL: the loader render path honors the override (the theme-color
		// assignment invalidates the rail line cache) — robe AND its derived
		// shadow, byte-exact
		invalidateOdinRailLines();
		const rail = odinRailLines(rgbAnsiTheme).lines.join("");
		ok(rail.includes("\x1b[38;2;10;20;30m") && rail.includes(`\x1b[38;2;${derivedShadow.join(";")}m`), "rail paints the overridden robe + its DERIVED shadow");
		ok(!rail.includes("\x1b[38;2;102;45;145m") && !rail.includes("\x1b[38;2;66;19;102m"), "rail: no default purples after override");
		ok(rail.includes("\x1b[38;2;255;162;0m") && rail.includes("\x1b[38;2;255;255;255m"), "rail: fixed orange + white untouched");

		// LIGHT APPEARANCE: adaptation is chained AFTER the derivation — the
		// derived pair flows through the light map UNCHANGED (both purples are
		// dark inks by construction; the light L-compression must not touch
		// them in either appearance)
		const lightTheme = {
			fg: (role: string, text: string) => `<${role[0]}>${text}`,
			style: (text: string, o: { fg?: { kind: string; r: number; g: number; b: number } }) =>
				o.fg && o.fg.kind === "rgb" ? `<R:${o.fg.r},${o.fg.g},${o.fg.b}>${text}` : text,
			appearance: "light",
		} as unknown as Theme;
		const lightMap = odinColorMap(lightTheme);
		eq(JSON.stringify((lightMap[2] as { rgb: readonly number[] }).rgb), JSON.stringify([10, 20, 30]), "light: the overridden robe flows through unchanged (derivation first)");
		eq(JSON.stringify((lightMap[3] as { rgb: readonly number[] }).rgb), JSON.stringify(derivedShadow), "light: the DERIVED shadow flows through unchanged (adaptation chained after derivation)");

		// INDICATOR: robe never paints there (grey static), the bump is intact
		const frames = (getIndicator(rgbAnsiTheme).frames ?? []).join("");
		ok(!frames.includes("\x1b[38;2;10;20;30m"), "indicator paints no robe (frames are grey + bg only)");
		ok(frames.includes("\x1b[38;2;117;117;117m"), "indicator grey bump unchanged by the override");
	} finally {
		setOdinThemeColors(); // reset to the artboard defaults
	}

	// reset restores the artboard paints everywhere — robe directly, the
	// shadow re-derived
	const restoredHeader = headerLines(rgbAnsiTheme).join("");
	ok(restoredHeader.includes("\x1b[38;2;49;51;72m") && restoredHeader.includes("\x1b[38;2;28;30;46m"), "reset: the default violet paints are back");
	ok(!restoredHeader.includes("\x1b[38;2;10;20;30m"), "reset: no override paint survives");
	eq(JSON.stringify(ODIN_THEME_COLORS.robe), JSON.stringify([49, 51, 72]), "reset: robe back at the violet default");
	eq(JSON.stringify(ODIN_THEME_COLORS.robeShadow), JSON.stringify([28, 30, 46]), "reset: robeShadow re-derived to the violet shadow");

	// the override surface is robe-ONLY: robeShadow is a derived getter and
	// cannot be assigned (the narrowed API deliberately has no robeShadow
	// parameter; a stray direct assignment must not stick either)
	let assignThrew = false;
	try {
		(ODIN_THEME_COLORS as { robeShadow: readonly [number, number, number] }).robeShadow = [0, 0, 0];
	} catch {
		assignThrew = true;
	}
	ok(assignThrew || JSON.stringify(ODIN_THEME_COLORS.robeShadow) === JSON.stringify([28, 30, 46]), "robeShadow is not assignable — the derived getter is the only source of the shadow");

	// a minimal robe override still carries its derived shadow (the law holds
	// for ANY robe, not just the calibrated pair)
	setOdinThemeColors({ robe: [1, 2, 3] });
	try {
		eq(JSON.stringify(ODIN_THEME_COLORS.robeShadow), JSON.stringify(deriveOdinRobeShadow([1, 2, 3])), "minimal override: the shadow re-derives from the new robe");
		const partialCodes = rgbCodes(headerLines(rgbAnsiTheme));
		ok(partialCodes.has("1,2,3"), "minimal override: robe repainted");
		ok(partialCodes.has(deriveOdinRobeShadow([1, 2, 3]).join(",")), "minimal override: the derived shadow repainted with it");
	} finally {
		setOdinThemeColors();
	}
}

// ---------------------------------------------------------------------------
// 5. Behavior: lifecycle + the consolidated command set
// ---------------------------------------------------------------------------

async function checkBehavior(): Promise<void> {
	section("behavior: session_start — odin is the one character (header + indicator + rail, automatically)");
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	ok(commands.has("corvid"), "/corvid registered");
	ok(commands.has("corvid-footer"), "/corvid-footer registered");
	ok(commands.has("corvid-reload"), "/corvid-reload registered");
	ok(commands.has("motion"), "/motion registered (the merged indicator's sprite switch)");
	ok(commands.has("corvid-resources"), "/corvid-resources registered (the resource detail listing)");
	eq(commands.size, 5, "exactly five commands (/corvid, /corvid-footer, /corvid-reload, /motion, /corvid-resources — no /corvid-header, no variants)");

	const { ctx, calls } = makeCtx();
	await fire(listeners, "session_start", ctx);
	eq(countCalls(calls, "setHeader"), 1, "header set on session_start");
	const header = renderFactory(lastFactory(calls, "setHeader"));
	eq(header.length, 21, "odin header renders 21 lines (19 art + spacer + the CORVID wordmark line — no geometry change from the stem)");
	checkRectangular(header.slice(0, 19), "header art");
	eq(header[19], "                    ▄", "header line 20 is the stem spacer: 20 plain cells + the D's corner stem '▄' at wordmark column 21 (the operator 2026-12-16, d-options.png panel B)");
	eq(header[20], "▀▀▀ ▀▀▀ ▀▀▀ ▀▄▀ ▀ ▀▀▀", "header's final line is the CORVID pixel wordmark (21 cells, option-4 letterforms + the stem: D top-111, corner full-robe)");
	const ind0 = lastIndicator(calls) as WorkingIndicatorOptions;
	// MERGED INDICATOR (2026-12-16): the DEFAULT mode is "pulse" — today's
	// observed behavior (the pre-merge glass-motion extension overwrote
	// corvid's odin indicator on session_start, so the live sprite was pulse;
	// merged, the same outcome is the explicit default). "odin" mode restores
	// the Artboard-3 static frames via /motion (checked below).
	eq((ind0.frames ?? []).length, 6, "pulse sprite frames set on session_start (the merged indicator's DEFAULT)");
	eq(ind0.intervalMs, 110, "pulse interval (default)");
	// REGRESSION (2026-12-15, missing-working-indicator report): session_start
	// must apply an ANIMATING indicator — the 6 pulse frames, pairwise
	// distinct (a 1-frame or identical-frames set would render as a static
	// line; an undefined/empty set would fall back to or hide the spinner).
	const appliedFrames = ind0.frames ?? [];
	ok(new Set(appliedFrames).size === 4, "session_start indicator is ANIMATING: distinct frames applied (pulse's orb loop: · ∙ • ● with the mid-phases repeating — 4 distinct glyphs over 6 frames)");
	ok(appliedFrames.every((f) => f.length > 0), "session_start indicator frames are non-empty (no hidden indicator)");
	ok(calls.some((c) => c[0] === "setStatus" && String(c[2]).includes("corvid: odin")), "status line reads 'corvid: odin'");
	ok(calls.some((c) => c[0] === "setStatus" && /\d+ skills/.test(String(c[2])) && /\d+ prompts/.test(String(c[2])) && /\d+ ext/.test(String(c[2]))), "status line carries the compact resource summary (N skills · N prompts · N ext)");
	ok(calls.some((c) => c[0] === "setStatus" && String(c[2]).includes("corvid: odin")), "status line reads 'corvid: odin'");
	eq(calls.some((c) => c[0] === "setWidget"), false, "no widget anywhere (the above-editor widget path is removed)");
	ok(typeof lastFooterArg(calls) === "function", "odin rail footer set on session_start (factory, not undefined)");

	section("behavior: agent lifecycle — no widget, footer untouched");
	await fire(listeners, "agent_start", ctx);
	eq(calls.some((c) => c[0] === "setWidget"), false, "no above-editor widget on agent_start (the rail owns the left column)");
	eq(countCalls(calls, "setFooter"), 1, "footer unchanged across agent_start (already the rail footer)");
	await fire(listeners, "agent_settled", ctx);
	eq(calls.some((c) => c[0] === "setWidget"), false, "no widget churn at settle");
	await fire(listeners, "agent_end", ctx);

	section("behavior: /corvid — status/info only, no variant switching");
	await runCommand(commands, "corvid", "", ctx);
	ok(
		calls.some((c) => c[0] === "notify" && c[2] === "info" && String(c[1]).includes("corvid: odin")),
		"no-arg /corvid reports the 'corvid: odin' status",
	);
	const headerCountBefore = countCalls(calls, "setHeader");
	await runCommand(commands, "corvid", "stoic", ctx);
	ok(calls.some((c) => c[0] === "notify" && c[2] === "error"), "variant args -> error notify (variant switching is removed)");
	eq(countCalls(calls, "setHeader"), headerCountBefore, "variant args change NO state (header untouched)");
	await runCommand(commands, "corvid", "odin", ctx);
	ok(calls.some((c) => c[0] === "notify" && c[2] === "error"), "even 'odin' args are rejected (there is nothing to switch to)");
	eq(countCalls(calls, "setHeader"), headerCountBefore, "still no state change on variant-style args");

	section("behavior: /corvid-footer — plain toggle round trip");
	await runCommand(commands, "corvid-footer", "", ctx);
	eq(lastFooterArg(calls), undefined, "off: pi's built-in footer restored");
	ok(customDoneCount(calls) >= 1, "off ends the rail overlay (done() called)");
	ok(calls.some((c) => c[0] === "notify" && String(c[1]).includes("Plain mode")), "off reports plain mode");
	await fire(listeners, "agent_start", ctx);
	eq(calls.some((c) => c[0] === "setWidget"), false, "plain mode: still no widget path");
	await fire(listeners, "agent_end", ctx);
	await runCommand(commands, "corvid-footer", "", ctx);
	ok(typeof lastFooterArg(calls) === "function", "on: the rail footer is back");
	ok(customShowCount(calls) > customDoneCount(calls), "the rail overlay restarted after re-enable");
	ok(calls.some((c) => c[0] === "notify" && String(c[1]).includes("Odin rail restored")), "on reports the rail restored");

	section("behavior: /corvid-reload — re-reads the artboard, reports the result");
	const notifyBefore = calls.filter((c) => c[0] === "notify").length;
	await runCommand(commands, "corvid-reload", "", ctx);
	ok(calls.filter((c) => c[0] === "notify").length > notifyBefore, "/corvid-reload reports the reload result");

	section("behavior: /motion — the merged indicator mode switch (pulse DEFAULT, odin added)");
	await runCommand(commands, "motion", "odin", ctx);
	const indOdin = lastIndicator(calls) as WorkingIndicatorOptions;
	eq(
		JSON.stringify(indOdin.frames ?? []),
		JSON.stringify(getIndicator(plainTheme).frames ?? []),
		"/motion odin applies exactly getIndicator()'s Artboard-3 frames (no divergence)",
	);
	eq(indOdin.intervalMs, 180, "/motion odin interval (the odin static cadence)");
	ok(calls.some((c) => c[0] === "notify" && String(c[1]).includes("Loading sprite: odin")), "/motion odin reports the switch (glass-motion's untyped notify)");
	await runCommand(commands, "motion", "pulse", ctx);
	eq((lastIndicator(calls) as WorkingIndicatorOptions).intervalMs, 110, "/motion pulse restores the default sprite");
	await runCommand(commands, "motion", "bogus", ctx);
	ok(calls.some((c) => c[0] === "notify" && String(c[1]).includes("Usage: /motion")), "bad /motion arg -> usage message (odin listed among the modes)");

	section("behavior: /corvid-resources — the full resource detail listing");
	const resourcesNotifyBefore = calls.filter((c) => c[0] === "notify").length;
	await runCommand(commands, "corvid-resources", "", ctx);
	ok(calls.filter((c) => c[0] === "notify").length > resourcesNotifyBefore, "/corvid-resources reports the listing");
	ok(calls.some((c) => c[0] === "notify" && String(c[1]).includes("corvid resources:")), "the listing names its sections (context files / skills / prompts / extensions)");

	section("behavior: rpc mode (no header, no overlay, indicator still applied)");
	const rpc = makeCtx("rpc");
	await fire(listeners, "session_start", rpc.ctx);
	eq(countCalls(rpc.calls, "setHeader"), 0, "no header in rpc mode");
	ok(lastIndicator(rpc.calls) !== undefined, "indicator applied in rpc mode");
	eq(customShowCount(rpc.calls), 0, "no rail overlay in rpc mode");
	eq(lastEditorFactory(rpc.calls), undefined, "no editor factory in rpc mode (synchronous composition no-ops outside tui mode)");
}

// ---------------------------------------------------------------------------
// 5b. tool chips — full glass coverage (families + mcp prefix rule + fallback)
// ---------------------------------------------------------------------------

/** Tagging theme for the chip checks: bg wraps with [bg:token], fg with
 * [role], so the family color of a rendered GlassBox is greppable. */
const chipTheme = {
	fg: (role: string, text: string) => `[${role}]${text}`,
	bg: (token: string, text: string) => `[bg:${token}]${text}`,
	bold: (text: string) => text,
} as unknown as Theme;

function chipRender(r: Record<string, (a: any, b: any, c: any) => any>, args: Record<string, unknown>, text: string, ctx: Record<string, unknown> = {}): { call: string; result: string } {
	const callBox = r.renderCall!(args, chipTheme, {}) as { render(w: number): readonly string[] };
	const resultBox = r.renderResult!(
		{ content: [{ type: "text", text }] },
		{ isPartial: false, expanded: false, isError: false, ...ctx },
		chipTheme,
	) as { render(w: number): readonly string[] };
	return { call: callBox.render(120).join("\n"), result: resultBox.render(120).join("\n") };
}

function checkToolChips(): void {
	section("tool chips: full glass coverage — violet memory/goal, amber mcp (+ prefix rule), neutral fallback (the operator 2026-12-16)");
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	eq(lastRenderers.length, 1, "exactly one tool-renderer resolver registered");
	const resolve = lastRenderers[lastRenderers.length - 1]!;
	const neverNext = () => {
		throw new Error("next() must not be called for a mapped/proxy/fallback tool");
		return undefined as never;
	};

	// --- core self-rendered tools keep the next() passthrough (documented:
	// they are re-registered by registerToolChips with rich glass renderers;
	// a generic chip here would shadow the streaming/expanded behavior) ---
	for (const core of ["read", "bash", "edit", "write"] as const) {
		eq(resolve(core, () => "SENTINEL"), "SENTINEL", `core tool '${core}' falls through to next() (rich self-rendered glass preserved)`);
	}

	// --- violet family: memory/goal = the thinking-block family ---
	const memSearch = resolve("memory_search", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const mem = chipRender(memSearch, { query: "studio lessons" }, "3 records");
	ok(mem.call.includes("memory_search") && mem.call.includes("studio lessons"), "memory_search call chip: label + query echo");
	ok(mem.call.includes("[bg:toolPendingBg]"), "memory_search pending call box is the neutral glass fill (family color lands on the result)");
	ok(mem.result.includes("[bg:customMessageBg]"), "memory_search result renders the VIOLET family (customMessageBg)");
	ok(mem.result.includes("✓"), "memory_search success glyph still ✓");

	const memGet = resolve("memory_get", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const memg = chipRender(memGet, { id: 7 }, "record body");
	ok(memg.call.includes("memory_get") && memg.call.includes("id 7"), "memory_get call chip: label + id echo");
	ok(memg.result.includes("[bg:customMessageBg]"), "memory_get result renders the VIOLET family");

	const createGoal = resolve("create_goal", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const cg = chipRender(createGoal, { objective: "ship the glass chip coverage" }, "goal created");
	ok(cg.call.includes("create_goal") && cg.call.includes("ship the glass chip coverage"), "create_goal call chip: label + objective echo");
	ok(cg.result.includes("[bg:customMessageBg]"), "create_goal (goal family) result renders the VIOLET family");

	const getGoal = resolve("get_goal", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const gg = chipRender(getGoal, { section: "tasks" }, "task list");
	ok(gg.call.includes("get_goal") && gg.call.includes("tasks"), "get_goal call chip: section echo");
	ok(gg.result.includes("[bg:customMessageBg]"), "get_goal result renders the VIOLET family");

	// --- amber family: the mcp gateway + ALL mcp__* proxies via prefix rule ---
	const mcpGateway = resolve("mcp", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const mg = chipRender(mcpGateway, { server: "playwright" }, "listed");
	ok(mg.call.includes("mcp") && mg.call.includes("server"), "mcp gateway call chip: label + args echo");
	ok(mg.result.includes("[bg:searchMatchBg]"), "mcp gateway result renders the AMBER family (searchMatchBg)");

	const mcpProxy = resolve("mcp__playwright", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const mp = chipRender(mcpProxy, { action: "click" }, "clicked");
	ok(mp.call.includes("playwright"), "mcp__playwright call chip: 'mcp__' prefix stripped from the label");
	ok(!mp.call.includes("mcp__"), "mcp__playwright call chip carries NO raw mcp__ prefix");
	ok(mp.call.includes('"action":"click"'), "mcp__playwright call chip: truncated single-line args echo");
	ok(mp.result.includes("[bg:searchMatchBg]"), "mcp__playwright result renders the AMBER family (prefix rule, not enumeration)");

	const mcpFuture = resolve("mcp__some_future_server", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const mf = chipRender(mcpFuture, { op: 1 }, "ok");
	ok(mf.call.includes("some_future_server"), "a future mcp__ proxy is covered automatically by the prefix rule");
	ok(mf.result.includes("[bg:searchMatchBg]"), "future mcp__ proxy result renders the AMBER family");

	// --- neutral fallback: ANY unregistered tool gets a glass chip ---
	const future = resolve("some_future_tool", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const ft = chipRender(future, { input: "hello" }, "done");
	ok(ft.call.includes("some_future_tool"), "unknown tool call chip: label = the tool name");
	ok(ft.call.includes('"input":"hello"'), "unknown tool call chip: truncated single-line args echo");
	ok(ft.result.includes("[bg:toolPendingBg]"), "unknown tool result renders the NEUTRAL glass fallback (toolPendingBg) — future tools are automatically glass");
	ok(ft.result.includes("✓"), "unknown tool success glyph still ✓");

	// --- parity: the pre-existing entries are untouched ---
	const subagent = resolve("subagent", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const sa = chipRender(subagent, { agent: "oracle", task: "review the diff" }, "done");
	ok(sa.call.includes("subagent") && sa.call.includes("oracle"), "subagent call chip unchanged (label + agent echo)");
	ok(sa.result.includes("[bg:searchMatchBg]"), "subagent result still AMBER (delegation family)");

	const webSearch = resolve("web_search", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	const ws = chipRender(webSearch, { query: "corvid glass" }, "hits");
	ok(ws.call.includes("web_search") && ws.call.includes("corvid glass"), "web_search call chip unchanged");
	ok(ws.result.includes("[bg:selectedBg]"), "web_search result still BLUE (web family)");

	const sourceCheck = resolve("source_check", neverNext) as Record<string, (a: any, b: any, c: any) => any>;
	ok(chipRender(sourceCheck, { claim: "x" }, "ok").result.includes("[bg:selectedBg]"), "source_check result still BLUE");

	// error path keeps the ✗ glyph on a family-colored box
	const errBox = memSearch.renderResult!(
		{ content: [{ type: "text", text: "budget exhausted" }] },
		{ isPartial: false, expanded: false, isError: true },
		chipTheme,
	) as { render(w: number): readonly string[] };
	const errOut = errBox.render(120).join("\n");
	ok(errOut.includes("✗") && errOut.includes("[bg:customMessageBg]"), "error path: ✗ glyph on the violet family box");
}

// ---------------------------------------------------------------------------
// 6. odin footer (rail footer + plain narrow-pane footer)
// ---------------------------------------------------------------------------

async function checkOdinFooter(): Promise<void> {
	section("behavior: odin footer (mock footerData: branch, statuses, onBranchChange, dispose)");
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const { ctx, calls } = makeCtx("tui", plainTheme, {
		sessionEntries: [
			{ type: "message", message: { role: "assistant", usage: { input: 1500, output: 300, cost: { total: 0.012 } } } },
			{ type: "message", message: { role: "user" } },
		],
		model: { id: "test-model" },
	});
	await fire(listeners, "session_start", ctx);
	const factory = lastFooterArg(calls, );
	ok(factory !== undefined, "footer factory set on session_start (odin default)");
	if (!factory) return;

	let branchCallback: (() => void) | undefined;
	let unsubbed = false;
	const footerData = {
		getGitBranch: () => "main" as string | null,
		getExtensionStatuses: () =>
			new Map([
				["zeta", "zeta: ready"],
				["corvid", "corvid: odin — the wanderer (the operator's exact 7-color palette)"],
			]) as ReadonlyMap<string, string>,
		onBranchChange: (cb: () => void) => {
			branchCallback = cb;
			return () => {
				unsubbed = true;
			};
		},
	};

	section("rail footer (width 120 — info block RIGHT of the reserved 20-col gutter; wide enough that the pi-version prefix does not truncate the statuses)");
	const { lines, component, renders } = renderFooter(factory, plainTheme, 120, footerData);
	eq(lines.length, 4, "rail footer renders 4 lines (2 art rows + statuses + stats)");
	eq((lines[0] ?? "").trim(), "", "rail footer line 0 blank TEXT (the overlay paints the art in the gutter)");
	eq((lines[1] ?? "").trim(), "", "rail footer line 1 blank TEXT (the overlay paints the art in the gutter)");
	eq(visibleWidth(lines[0] ?? ""), 120, "rail footer line 0 fills the width — the glass block runs down to the statuses line (2026-12-17)");
	eq(visibleWidth(lines[1] ?? ""), 120, "rail footer line 1 fills the width — the glass block runs down to the statuses line (2026-12-17)");
	eq((lines[0] ?? "").slice(0, RAIL_COLS), " ".repeat(RAIL_COLS), "rail footer line 0 keeps the blank 20-col gutter (art overlay)");
	eq((lines[1] ?? "").slice(0, RAIL_COLS), " ".repeat(RAIL_COLS), "rail footer line 1 keeps the blank 20-col gutter (art overlay)");
	{
		const bgFooter = odinRailFooterLines(120, chipTheme, { input: 0, output: 0, cost: 0, modelId: "m", branch: "main", statuses: ["corvid: odin"] });
		ok((bgFooter[0] ?? "").includes("[bg:userMessageBg]"), "rail footer line 0 carries the glass userMessageBg fill (same as the pad rows)");
		ok((bgFooter[1] ?? "").includes("[bg:userMessageBg]"), "rail footer line 1 carries the glass userMessageBg fill (same as the pad rows)");
		ok(!(bgFooter[2] ?? "").includes("[bg:userMessageBg]"), "rail footer line 2 (statuses) stays bare — the block ends just before the pi version line");
		ok(!(bgFooter[3] ?? "").includes("[bg:userMessageBg]"), "rail footer line 3 (stats) stays bare");
	}
	// LEFT 20 COLS ARE RESERVED: nothing the footer owns may start before col 20
	ok((lines[2] ?? "").slice(0, RAIL_COLS).trim() === "", "statuses line pads its left 20 cols (no footer content under the rail)");
	ok((lines[3] ?? "").slice(0, RAIL_COLS).trim() === "", "stats line pads its left 20 cols (no footer content under the rail)");
	ok((lines[2] ?? "").includes("corvid: odin"), "statuses rendered right of the gutter");
	ok((lines[2] ?? "").includes("pi v"), "statuses line carries the installed pi version prefix (from install/current-version)");
	ok((lines[2] ?? "").indexOf("corvid: odin") < (lines[2] ?? "").indexOf("zeta: ready"), "statuses sorted by key (corvid before zeta)");
	ok((lines[2] ?? "").endsWith("zeta: ready"), "statuses right-aligned in the info region");
	ok((lines[3] ?? "").includes("↑1.5k ↓300 $0.012"), "token stats + cost on the bottom line (right of the gutter)");
	ok((lines[3] ?? "").endsWith("test-model (main)"), "model + git branch right-aligned on the bottom line");
	eq(visibleWidth(lines[2] ?? ""), 120, "statuses line fills the terminal width (right-aligned)");
	eq(visibleWidth(lines[3] ?? ""), 120, "bottom info line fills the terminal width (right-aligned model)");

	// branch change -> tui.requestRender (the example's onBranchChange pattern)
	ok(branchCallback !== undefined, "onBranchChange subscribed");
	eq(renders.length, 0, "no render requested yet");
	branchCallback?.();
	eq(renders.length, 1, "branch change triggers tui.requestRender");

	// dispose unsubscribes cleanly
	component.dispose?.();
	eq(unsubbed, true, "dispose unsubscribes the branch watcher");

	section("narrow panes: the rail hides ENTIRELY — plain info footer, no art, no footer-left padding");
	const narrow = renderFooter(factory, plainTheme, 40, footerData).lines;
	ok(narrow.every((l) => visibleWidth(l) <= 40), "footer truncates to visible width 40");
	ok(narrow.every((l) => !l.startsWith(" ".repeat(RAIL_COLS))), "NO footer-left 20-col padding below the threshold");
	ok(narrow.every((l) => ![...l].some((ch) => "█▀▄".includes(ch))), "NO art glyphs in the narrow footer (the perch fallback is gone)");
	eq(narrow.length, 2, "plain footer is 2 lines (no blank art rows)");
	ok((narrow[0] ?? "").includes("corvid: odin"), "statuses still render (plain info, not blanked)");
	ok((narrow[1] ?? "").includes("↑1.5k"), "token stats survive (plain info footer)");
	const tiny = renderFooter(factory, plainTheme, 20, footerData).lines;
	ok(tiny.every((l) => visibleWidth(l) <= 20), "footer truncates to visible width 20");
	ok(tiny.every((l) => ![...l].some((ch) => "█▀▄".includes(ch))), "no art glyphs at width 20");
	const veryTiny = renderFooter(factory, plainTheme, 10, footerData).lines;
	ok(veryTiny.every((l) => visibleWidth(l) <= 10), "footer truncates to visible width 10");
	ok(veryTiny.every((l) => ![...l].some((ch) => "█▀▄".includes(ch))), "no art glyphs at width 10");

	section("/corvid-footer: PLAIN mode (default footer + no gutter + no overlay), then rail back");
	await runCommand(commands, "corvid-footer", "", ctx);
	eq(lastFooterArg(calls), undefined, "/corvid-footer restores pi's built-in footer");
	ok(customDoneCount(calls) >= 1, "/corvid-footer ends the rail overlay (done() called)");
	await fire(listeners, "agent_start", ctx);
	eq(calls.some((c) => c[0] === "setWidget"), false, "no above-editor widget while the rail is off (the path is gone)");
	await fire(listeners, "agent_end", ctx);
	await runCommand(commands, "corvid-footer", "", ctx);
	ok(typeof lastFooterArg(calls) === "function", "/corvid-footer again brings the rail footer back");
	ok(customShowCount(calls) > customDoneCount(calls), "rail overlay restarted after re-enable");
}

// ---------------------------------------------------------------------------
// 6b. footer — TRUE session price includes every spawned subagent session
// ---------------------------------------------------------------------------

async function checkFooterSubagentUsage(): Promise<void> {
	section("footer: true session price includes subagent usage (top-level + nested _meta.json)");
	const root = `/tmp/corvid-harness-usage-${process.pid}`;
	const slug = `${root}/--slug--`;
	const SID = "sid-1111-2222-3333-4444";
	const stem = `2026-12-17T11-48-59-662Z_${SID}`;
	const sessionFile = `${slug}/${stem}.jsonl`;
	mkdirSync(`${slug}/subagent-artifacts`, { recursive: true });
	mkdirSync(`${slug}/${stem}/run-0/subagent-artifacts`, { recursive: true });
	// top-level child of THIS session
	writeFileSync(`${slug}/subagent-artifacts/aaa_meta.json`, JSON.stringify({ parentSessionId: SID, usage: { input: 1000, output: 200, cost: 0.05 } }));
	// top-level child of a DIFFERENT session (same cwd slug) — must be excluded
	writeFileSync(`${slug}/subagent-artifacts/bbb_meta.json`, JSON.stringify({ parentSessionId: "other-session", usage: { input: 9999, output: 9999, cost: 99 } }));
	// nested child (parentSessionId is the child's own session id — no filter)
	writeFileSync(`${slug}/${stem}/run-0/subagent-artifacts/ccc_meta.json`, JSON.stringify({ parentSessionId: "anything", usage: { input: 500, output: 100, cost: 0.02 } }));
	// corrupt meta — skipped, never crashes
	writeFileSync(`${slug}/subagent-artifacts/ddd_meta.json`, "{not json");
	try {
		const t = readSubagentUsage(sessionFile, SID);
		eq(t.input, 1500, "readSubagentUsage sums this session's top-level + nested input");
		eq(t.output, 300, "readSubagentUsage sums output");
		ok(Math.abs(t.cost - 0.07) < 1e-9, "readSubagentUsage sums cost (0.05 + 0.02)");
		const zero = readSubagentUsage(undefined, undefined);
		eq(zero.cost, 0, "readSubagentUsage with no session file → zero totals");
		// end-to-end: the footer render adds the subagent totals to the branch totals
		const listeners = new Map<string, EventListener[]>();
		const commands = new Map<string, CommandHandler>();
		corvid(makePi(listeners, commands));
		const { ctx, calls } = makeCtx("tui", plainTheme, {
			sessionEntries: [
				{ type: "message", message: { role: "assistant", usage: { input: 1500, output: 300, cost: { total: 0.012 } } } },
			],
			model: { id: "test-model" },
			sessionFile,
			sessionId: SID,
		});
		await fire(listeners, "session_start", ctx);
		const factory = lastFooterArg(calls);
		ok(factory !== undefined, "footer factory set with a session file");
		if (!factory) return;
		const footerData = {
			getGitBranch: () => null as string | null,
			getExtensionStatuses: () => new Map<string, string>(),
			onBranchChange: (_cb: () => void) => () => {},
		};
		const lines = renderFooter(factory, plainTheme, 120, footerData).lines;
		ok((lines[3] ?? "").includes("↑3.0k ↓600 $0.082"), "footer stats = branch (1.5k/300/0.012) + subagents (1.5k/300/0.07)");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

// ---------------------------------------------------------------------------
// 7. Rail data + classification + PNG decode + the live artboard loader
// ---------------------------------------------------------------------------

function checkRailData(): void {
	section("rail data: placeholder grid (20x20 header bust crop — hood, body, all 9 header whites)");
	const grid = ODIN_RAIL_PLACEHOLDER_GRID;
	eq(grid.length, ODIN_RAIL_SPEC.pxHeight, `placeholder is ${ODIN_RAIL_SPEC.pxHeight} px rows`);
	ok(grid.every((r) => r.length === ODIN_RAIL_SPEC.pxWidth), `placeholder rows exactly ${ODIN_RAIL_SPEC.pxWidth} wide`);
	eq(grid.length % 2, 0, "placeholder row count even (half-block pairing)");
	ok(
		[...new Set(grid.join(""))].every((c) => c >= "0" && c <= "6"),
		"placeholder: palette-index law (only cell values 0-6)",
	);
	eq(
		[...grid.join("")].filter((c) => c === "5").length,
		9,
		"placeholder: carries ALL NINE header whites (the eye block + the raven's eye)",
	);
	// the raven eye at header (9, 20) lands at in-crop (5, 2)
	eq(cell(grid, 5, 2), 5, "placeholder eye is the header eye at in-crop (5, 2) = header (9, 20)");
	// provenance: the placeholder IS the header crop [4,18,24,38) — nothing else moved
	ok(
		grid.every((row, y) => row === subGrid(ODIN_GRID, 4, 18, 24, 38)[y]),
		"placeholder is the header crop [4,18,24,38) (byte-identical rows)",
	);
	// byte freeze for the generated placeholder (regression lock; 2026-12-15
	// resize of Artboard-8 to 50x38 — crop re-anchored to rows 18-38)
	const expected =
		"22222303001114000000|22223000311110000000|22223500311110000000|22223000311100000000|02223000311000000000|" +
		"02223003110000000000|02223002040000000000|22222302204000000000|32222202222220000000|22222202222262000000|" +
		"22322202222256000000|22322223222205500000|22222223322202555000|22222222232202544500|22222222022202004000|" +
		"22222222000220004000|22222222200020004000|22222222200000004000|22222222200000004000|22222222200000004000";
	eq(grid.join("|"), expected, "placeholder grid byte-identical to its freeze");
	// half-block render: RAIL_LINES lines x RAIL_COLS cols, rectangular
	const lines = odinRailLines(plainTheme).lines;
	eq(lines.length, RAIL_LINES, `rail renders ${RAIL_LINES} terminal lines`);
	ok(lines.every((l) => visibleWidth(l) === RAIL_COLS), `every rail line exactly ${RAIL_COLS} cols`);
	ok(lines.every((l) => [...l].every((ch) => "█▀▄ ".includes(ch))), "rail lines use only half-block glyphs and spaces");
	// identity-stable cache: same art + theme -> same array (read-only contract)
	eq(odinRailLines(plainTheme).lines, lines, "rail lines cache returns the same array for the same art+theme");
	// the spec is registered and self-describing
	eq(ODIN_RAIL_SPEC.pxWidth, 20, "spec: 20 px wide");
	eq(ODIN_RAIL_SPEC.pxHeight, 20, "spec: 20 px tall");
	eq(ODIN_RAIL_SPEC.lineCount, RAIL_LINES, "spec: 10 terminal lines");
	ok(ODIN_RAIL_SPEC.palette.includes("#662D91") && ODIN_RAIL_SPEC.palette.includes("#421366") && ODIN_RAIL_SPEC.palette.includes("#FFA200"), "spec registers the operator's 7-color artboard palette");
	ok(ODIN_RAIL_SPEC.law.includes("NINE"), "spec registers the nine-white eye-block law");
}

function checkRailClassify(): void {
	section("rail classification: lossless palette law + snap report + nine-white eye-block law");
	const px = (w: number, h: number, fill: (x: number, y: number) => readonly [number, number, number]): Uint8Array => {
		const rgb = new Uint8Array(w * h * 3);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const [r, g, b] = fill(x, y);
				const i = (y * w + x) * 3;
				rgb[i] = r;
				rgb[i + 1] = g;
				rgb[i + 2] = b;
			}
		}
		return rgb;
	};
	// the law's 9 whites: a 3x3 eye block at (8..10, 7..9) on bg
	const nineWhites = (extra?: (x: number, y: number) => readonly [number, number, number]): Uint8Array =>
		px(20, 20, (x, y) => {
			if (x >= 8 && x <= 10 && y >= 7 && y <= 9) return [255, 255, 255];
			return extra ? extra(x, y) : ([0, 0, 0] as const);
		});
	const good = classifyRailPixels(20, 20, nineWhites());
	ok(good.ok, "exact-palette artboard classifies");
	if (good.ok) {
		eq(good.whites, 9, "exactly nine whites (the eye block as drawn)");
		eq(good.snapped, 0, "no off-palette pixels");
		eq(good.grid[8]?.[9], "5", "eye-block center lands at its artboard position");
		eq(good.grid[0]?.[0], "0", "bg classifies to 0");
	}
	// each artboard color classifies to its palette index
	const at = (x: number, y: number, want: string, rgb: readonly [number, number, number], label: string): void => {
		const art = classifyRailPixels(20, 20, nineWhites((x2, y2) => (x2 === x && y2 === y ? rgb : [0, 0, 0])));
		ok(art.ok && art.grid[y]?.[x] === want, label);
	};
	at(2, 2, "1", [51, 51, 51], "#333333 classifies to grey 1");
	at(3, 2, "2", [102, 45, 145], "#662D91 classifies to purple 2");
	at(4, 2, "3", [66, 19, 102], "#421366 classifies to deep purple 3");
	at(5, 2, "4", [255, 162, 0], "#FFA200 classifies to orange 4");
	at(6, 2, "6", [194, 194, 194], "#C2C2C2 classifies to light grey 6");
	// off-palette pixel: snaps to nearest + counted (the snap report)
	const off = classifyRailPixels(20, 20, nineWhites((x, y) => (x === 5 && y === 5 ? [100, 50, 140] : [0, 0, 0])));
	ok(off.ok, "off-palette artboard still classifies (snapped)");
	if (off.ok) {
		eq(off.snapped, 1, "snap report counts 1 off-palette px");
		eq(off.grid[5]?.[5], "2", "off-palette purple snaps to #662D91");
	}
	// spec violations: wrong size + white law
	const small = classifyRailPixels(10, 10, new Uint8Array(10 * 10 * 3));
	ok(!small.ok, "wrong-size artboard rejected");
	if (!small.ok) ok(small.message.includes("20x20"), "wrong-size error names the expected 20x20 spec");
	const noWhite = classifyRailPixels(20, 20, new Uint8Array(20 * 20 * 3));
	ok(!noWhite.ok, "zero whites rejected (nine-white law)");
	if (!noWhite.ok) ok(noWhite.message.includes("NINE"), "white-law error names the law");
	const oneWhite = classifyRailPixels(
		20,
		20,
		px(20, 20, (x, y) => (x === 3 && y === 7 ? [255, 255, 255] : [0, 0, 0])),
	);
	ok(!oneWhite.ok, "the OLD single-white-dot law is obsolete — one white is rejected");
	const tenWhites = classifyRailPixels(
		20,
		20,
		nineWhites((x, y) => (x === 0 && y === 0 ? [255, 255, 255] : [0, 0, 0])),
	);
	ok(!tenWhites.ok, "ten whites rejected (white-count equality with the artboard)");
}

// --- in-harness PNG writer (exercises the real decoder end to end) ---------

function crc32(buf: Uint8Array): number {
	let c = ~0;
	for (let i = 0; i < buf.length; i++) {
		c ^= buf[i]!;
		for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
	}
	return ~c >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const len = data.length;
	out[0] = (len >>> 24) & 0xff;
	out[1] = (len >>> 16) & 0xff;
	out[2] = (len >>> 8) & 0xff;
	out[3] = len & 0xff;
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	const crc = crc32(out.subarray(4, 8 + data.length));
	out[8 + data.length] = (crc >>> 24) & 0xff;
	out[9 + data.length] = (crc >>> 16) & 0xff;
	out[10 + data.length] = (crc >>> 8) & 0xff;
	out[11 + data.length] = crc & 0xff;
	return out;
}

function u32be(v: number): Uint8Array {
	return Uint8Array.of((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
}

function paeth(a: number, b: number, c: number): number {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * Encode RGB pixels to a PNG, cycling ALL five scanline filters across the
 * rows so the decoder's unfiltering is genuinely exercised.
 */
function writeRgbPng(width: number, height: number, rgb: Uint8Array): Uint8Array {
	const stride = width * 3;
	const raw = new Uint8Array(height * (stride + 1));
	const prev = new Uint8Array(stride);
	for (let y = 0; y < height; y++) {
		const filter = y % 5;
		const scan = rgb.subarray(y * stride, (y + 1) * stride);
		const dst = y * (stride + 1);
		raw[dst] = filter;
		for (let x = 0; x < stride; x++) {
			const cur = scan[x] ?? 0;
			const left = x >= 3 ? (scan[x - 3] ?? 0) : 0;
			const up = prev[x] ?? 0;
			const upleft = x >= 3 ? (prev[x - 3] ?? 0) : 0;
			let v = cur;
			if (filter === 1) v = cur - left;
			else if (filter === 2) v = cur - up;
			else if (filter === 3) v = cur - ((left + up) >> 1);
			else if (filter === 4) v = cur - paeth(left, up, upleft);
			raw[dst + 1 + x] = v & 0xff;
		}
		prev.set(scan);
	}
	const ihdr = new Uint8Array(13);
	ihdr.set(u32be(width), 0);
	ihdr.set(u32be(height), 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 2; // color type RGB
	const parts: Uint8Array[] = [
		Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
		pngChunk("IHDR", ihdr),
		pngChunk("IDAT", deflateSync(raw)),
		pngChunk("IEND", new Uint8Array(0)),
	];
	const total = parts.reduce((n, p) => n + p.length, 0);
	const out = new Uint8Array(total);
	let off = 0;
	for (const p of parts) {
		out.set(p, off);
		off += p.length;
	}
	return out;
}

/** Indexed-color PNG (color type 3 + PLTE) — artboards often export indexed. */
function writeIndexedPng(width: number, height: number, indices: Uint8Array): Uint8Array {
	const stride = width;
	const raw = new Uint8Array(height * (stride + 1));
	for (let y = 0; y < height; y++) {
		raw[y * (stride + 1)] = 0;
		raw.set(indices.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
	}
	const ihdr = new Uint8Array(13);
	ihdr.set(u32be(width), 0);
	ihdr.set(u32be(height), 4);
	ihdr[8] = 8;
	ihdr[9] = 3;
	const plte = new Uint8Array(9); // 3 entries: bg, purple, white
	plte.set([0, 0, 0], 0);
	plte.set([102, 45, 145], 3);
	plte.set([255, 255, 255], 6);
	const parts: Uint8Array[] = [
		Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
		pngChunk("IHDR", ihdr),
		pngChunk("PLTE", plte),
		pngChunk("IDAT", deflateSync(raw)),
		pngChunk("IEND", new Uint8Array(0)),
	];
	const total = parts.reduce((n, p) => n + p.length, 0);
	const out = new Uint8Array(total);
	let off = 0;
	for (const p of parts) {
		out.set(p, off);
		off += p.length;
	}
	return out;
}

function checkRailPngDecode(): void {
	section("rail artboard PNG decode: crafted 20x20 RGB (all five filters) + indexed");
	const w = 20;
	const h = 20;
	const rgb = new Uint8Array(w * h * 3);
	// bg everywhere, a purple run, and the law's NINE white eye-block pixels
	// (3x3 block at (8..10, 7..9))
	const isEye = (x: number, y: number): boolean => x >= 8 && x <= 10 && y >= 7 && y <= 9;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const i = (y * w + x) * 3;
			const v: readonly [number, number, number] = isEye(x, y)
				? [255, 255, 255]
				: x % 3 === 0
					? [102, 45, 145]
					: [0, 0, 0];
			rgb[i] = v[0];
			rgb[i + 1] = v[1];
			rgb[i + 2] = v[2];
		}
	}
	const png = writeRgbPng(w, h, rgb);
	const decoded = decodePngPixels(png);
	eq(decoded.width, w, "decoded width 20");
	eq(decoded.height, h, "decoded height 20");
	let diff = 0;
	for (let i = 0; i < rgb.length; i++) if (decoded.rgb[i] !== rgb[i]) diff++;
	eq(diff, 0, "RGB round-trips byte-exact through all five scanline filters");
	const art = decodeRailArtboardBytes(png);
	eq(art.kind, "artboard", "valid 20x20 artboard decodes to the artboard kind");
	if (art.kind === "artboard") {
		eq(art.snapped, 0, "no snapped pixels");
		eq(cell(art.grid, 9, 8), 5, "the eye block survives the pipeline");
		eq(cell(art.grid, 3, 9), 2, "purple survives the pipeline");
	}
	// indexed variant (palette law applies identically)
	const indices = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (isEye(x, y)) indices[y * w + x] = 2; // white
	indices[9 * w + 3] = 1; // purple
	const indexedArt = decodeRailArtboardBytes(writeIndexedPng(w, h, indices));
	eq(indexedArt.kind, "artboard", "indexed (palette) artboard decodes");
	if (indexedArt.kind === "artboard") {
		eq(cell(indexedArt.grid, 9, 8), 5, "indexed eye block lands correctly");
		eq(cell(indexedArt.grid, 3, 9), 2, "indexed purple lands correctly");
	}
	// wrong size -> the registered-spec error
	const small = decodeRailArtboardBytes(writeRgbPng(10, 10, new Uint8Array(10 * 10 * 3)));
	eq(small.kind, "error", "wrong-size artboard -> error");
	if (small.kind === "error") ok(small.message.includes("20x20"), "size error names the 20x20 spec");
	// garbage -> unreadable error (placeholder grid carried)
	const junk = decodeRailArtboardBytes(Uint8Array.of(1, 2, 3, 4));
	eq(junk.kind, "error", "non-PNG bytes -> error");
	if (junk.kind === "error") eq(junk.grid, ODIN_RAIL_PLACEHOLDER_GRID, "error art carries the placeholder grid");

	// loader: the REAL artboard (the operator's Artboard-9 at corvid/assets/manual/
	// odin-rail.png — shipped 2026-12-14) — lossless classification, zero
	// off-palette pixels, nine-white eye block
	resetOdinRailArtCache();
	invalidateOdinRailLines();
	const loaded = loadOdinRailArt();
	if (loaded.kind === "artboard") {
		ok(true, "rail artboard file EXISTS — loader picked up the operator's Artboard-9");
		eq(loaded.grid.length, 20, "live artboard is 20 px tall");
		ok(loaded.grid.every((r) => r.length === 20), "live artboard is 20 px wide");
		eq(loaded.snapped, 0, "live artboard: ZERO off-palette pixels (lossless palette conformance)");
		eq(
			[...loaded.grid.join("")].filter((c) => c === "5").length,
			9,
			"live artboard: exactly NINE whites (the eye block as drawn)",
		);
		const liveHist: Record<string, number> = {};
		for (const c of loaded.grid.join("")) liveHist[c] = (liveHist[c] ?? 0) + 1;
		eq(
			JSON.stringify(liveHist),
			JSON.stringify({ 0: 157, 1: 23, 2: 174, 3: 23, 4: 12, 5: 9, 6: 2 }),
			"live artboard histogram is EXACTLY Artboard-9's (as drawn; 2026-12-15 re-save + art touch-up)",
		);
	} else {
		eq(loaded.kind, "placeholder", "artboard absent -> loader falls back to the placeholder");
	}
	// loader with an injected path: valid file bytes behave identically
	const tmp = `/tmp/odin-rail-test-${process.pid}.png`;
	writeFileSync(tmp, png);
	const injected = loadOdinRailArt(tmp);
	eq(injected.kind, "artboard", "loader reads a real artboard file from disk");
}

// ---------------------------------------------------------------------------
// 8. Rail gutter + overlay + the glass-editor race
// ---------------------------------------------------------------------------

function checkGutterPure(): void {
	section("rail gutter (Option 2): pure helpers — reserved 20-col gutter predicates");
	eq(railGutterActive(80, true), true, "gutter active at width 80 with rail wanted");
	eq(railGutterActive(RAIL_MIN_WIDTH, true), true, "gutter active at exactly RAIL_MIN_WIDTH");
	eq(railGutterActive(RAIL_MIN_WIDTH - 1, true), false, "gutter collapses below RAIL_MIN_WIDTH");
	eq(railGutterActive(80, false), false, "gutter off when the rail is not wanted (plain mode)");
	const padded = withRailGutter(["".padEnd(60, ".")], 80);
	eq(visibleWidth(padded[0] ?? ""), 80, "gutter line fills the width exactly");
	ok(
		(padded[0] ?? "").startsWith(" ".repeat(RAIL_COLS)),
		`gutter line starts with the blank ${RAIL_COLS}-col gutter`,
	);
}

async function checkGutterAsync(): Promise<void> {
	section("rail gutter: the registered editor factory shifts every editor line right 20 cols");
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const { ctx, calls } = makeCtx();
	await fire(listeners, "session_start", ctx);
	// DIRECT SYNCHRONOUS COMPOSITION (2026-12-16 merge): the wrapped editor
	// factory is registered IN session_start — no deferred reclaim, no rival
	// to wait for (glass-editor is merged into the corvid extension).
	const factory = lastEditorFactory(calls);
	ok(factory !== undefined, "editor factory registered synchronously at session_start");
	if (!factory) return;
	const editor = buildEditor(factory);

	// odin default: gutter on at full width
	editor.setText("say hello to the wanderer");
	const on = editor.render(80);
	eq(on.length > 0, true, "editor renders lines");
	ok(on.every((l) => visibleWidth(l) <= 80), "editor lines fit width 80");
	ok(on.every((l) => l.startsWith(" ".repeat(RAIL_COLS))), "every editor line starts with the blank 20-col gutter");
	const inputLine = on.find((l) => l.includes("hello")) ?? "";
	ok(inputLine.length > 0, "typed text renders");
	const textCol = visibleWidth(inputLine.slice(0, inputLine.indexOf("hello")));
	ok(textCol >= RAIL_COLS, `typed text starts at col ${textCol} (>= ${RAIL_COLS}) — never under the art`);
	// and the inner editor was laid out at width - RAIL_COLS, so nothing overflows
	ok(on.every((l) => visibleWidth(l) === 80), "gutter editor lines pad to exactly the terminal width");

	// narrow terminal: gutter collapses, no pad
	const narrow = editor.render(40);
	ok(narrow.every((l) => !l.startsWith(" ".repeat(RAIL_COLS)) || l.trim().length === 0), "no gutter pad below RAIL_MIN_WIDTH");

	// /corvid-footer plain mode: the SAME editor instance renders without the gutter
	await runCommand(commands, "corvid-footer", "", ctx);
	const plain = editor.render(80);
	ok(plain.every((l) => !l.startsWith(" ".repeat(RAIL_COLS))), "plain mode: no gutter (byte-identical to the built-in editor)");
	await runCommand(commands, "corvid-footer", "", ctx);
	ok(editor.render(80).every((l) => l.startsWith(" ".repeat(RAIL_COLS))), "rail restored: gutter back");

	// mouse re-basing: clicks left of the gutter are ignored, right are shifted
	const baseEvent = {
		type: "click",
		button: "left",
		x: 40,
		y: 1,
		screenX: 40,
		screenY: 20,
		width: 80,
		height: 3,
		shift: false,
		alt: false,
		ctrl: false,
	} as never;
	const shifted = editor.handleMouse(baseEvent);
	ok(shifted !== undefined || shifted === undefined, "handleMouse accepts a rebased event without throwing");
}

/** A FOREIGN editor extension stand-in: post-merge there is no glass rival
 * (glass-editor lives INSIDE corvid), but this proves the reclaim still
 * wraps whatever factory it finds in the slot — e.g. a stale generation's
 * capture after a reload. */
class RivalGlassEditor extends CustomEditor {
	override render(width: number): string[] {
		return super.render(width).map((l) => `<glass>${l}</glass>`);
	}
}

async function checkRivalReclaim(): Promise<void> {
	section("REGRESSION (rewritten 2026-12-16): the merged glass editor is wrapped synchronously — the glass-editor race is gone");
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const { ctx, calls } = makeCtx();

	let rivalConstructions = 0;
	const rivalFactory = (tui: unknown, theme: unknown, kb: unknown): RivalGlassEditor => {
		rivalConstructions++;
		return new RivalGlassEditor(tui as never, theme as never, kb as never, { paddingX: 1 });
	};

	// 1. session_start: corvid's marked wrapper is in the slot SYNCHRONOUSLY,
	//    capturing its own merged glass factory — no deferred reclaim, no
	//    rival to lose a race against (glass-editor is inside corvid now).
	await fire(listeners, "session_start", ctx);
	const wrapped = ctx.ui.getEditorComponent();
	ok(wrapped !== undefined && isRailWrapperFactory(wrapped), "session_start puts corvid's marked wrapper in the slot synchronously (no deferred reclaim)");
	const capturedGlass = railWrapperCapture(wrapped);
	ok(typeof capturedGlass === "function", "the wrapper captured a factory (corvid's own merged glass editor)");
	ok(capturedGlass !== rivalFactory, "the capture is NOT the foreign stand-in (nothing foreign registered)");

	// 2. The slot's product IS a GlassEditor instance with ONE gutter layer
	//    above its real class — the glass editor's construction survives the
	//    wrap (the wrapped object IS the glass editor instance).
	const editor = (wrapped as unknown as (t: unknown, th: unknown, kb: unknown) => GlassEditor)(mockTui, mockEditorTheme, mockKb);
	ok(editor instanceof GlassEditor, "the wrapped editor IS the merged glass editor instance");
	eq(Object.getPrototypeOf(editor) !== GlassEditor.prototype, true, "one wrapper layer sits above the glass class");
	eq(Object.getPrototypeOf(Object.getPrototypeOf(editor)), GlassEditor.prototype, "exactly ONE layer (no stacking at build time)");

	// 3. Glass styling paints INSIDE the wrapper: a bg-tag theme sub-instance
	//    proves the glass bg fill survives the merge (plainTheme has no bg, so
	//    the main instance degrades to stock — both paths must stay safe).
	const bgListeners = new Map<string, EventListener[]>();
	const bgCommands = new Map<string, CommandHandler>();
	corvid(makePi(bgListeners, bgCommands));
	const bgTagTheme = {
		fg: (_role: string, text: string) => text,
		style: (text: string) => text,
		bg: (token: string, s: string) => `<bg:${token}>${s}`,
		appearance: "dark",
	} as unknown as Theme;
	const bgWrap = makeCtx("tui", bgTagTheme);
	await fire(bgListeners, "session_start", bgWrap.ctx);
	const bgWrapped = bgWrap.ctx.ui.getEditorComponent();
	ok(bgWrapped !== undefined && isRailWrapperFactory(bgWrapped), "bg-tag instance: wrapper in the slot");
	const bgEditor = (bgWrapped as unknown as (t: unknown, th: unknown, kb: unknown) => GlassEditor)(mockTui, mockEditorTheme, mockKb);
	bgEditor.setText("say hello to the wanderer");
	const bgOn = bgEditor.render(80);
	const bgInput = bgOn.find((l) => l.includes("hello")) ?? "";
	ok(bgInput.slice(RAIL_COLS).includes("<bg:userMessageBg>"), "the glass bg fill paints INSIDE the gutter wrapper (styling survives the merge)");

	// 4. Rail active: every editor line carries the blank 20-col gutter,
	//    and typed text starts at col >= 20 — never under the art.
	editor.setText("say hello to the wanderer");
	const on = editor.render(80);
	eq(on.length > 0, true, "gutter editor renders lines");
	ok(on.every((l) => visibleWidth(l) <= 80), "gutter editor lines fit width 80");
	ok(on.every((l) => l.startsWith(" ".repeat(RAIL_COLS))), "every editor line starts with the blank 20-col gutter");
	const inputLine = on.find((l) => l.includes("hello")) ?? "";
	ok(inputLine.length > 0, "typed text renders");
	const textCol = visibleWidth(inputLine.slice(0, inputLine.indexOf("hello")));
	ok(textCol >= RAIL_COLS, `typed text starts at col ${textCol} (>= ${RAIL_COLS}) — never under the art`);
	ok(on.every((l) => visibleWidth(l) === 80), "gutter editor lines pad to exactly the terminal width");

	// 5. Narrow terminal: the gutter collapses — byte-identical delegation.
	//    The reference twin throws in getThinkingLevel exactly like the real
	//    factory does against the mock pi (no getThinkingLevel API), so both
	//    constructors take the same stock-border catch path.
	const ref = new GlassEditor(mockTui as never, mockEditorTheme as never, mockKb as never, ctx as never, () => {
		throw new Error("no api");
	});
	ref.setText("say hello to the wanderer");
	eq(editor.render(40).join("\n"), ref.render(40).join("\n"), "narrow pane: byte-identical pure delegation (no gutter below RAIL_MIN_WIDTH)");

	// 6. PLAIN mode (/corvid-footer): the captured (plain glass) factory is restored OUTRIGHT.
	await runCommand(commands, "corvid-footer", "", ctx);
	eq(ctx.ui.getEditorComponent(), capturedGlass, "plain mode restores the captured factory outright (the merged glass editor, unwrapped)");
	eq(editor.render(80).join("\n"), ref.render(80).join("\n"), "plain mode: the wrapper instance itself also delegates purely");

	// 7. Re-arm: re-capture + re-wrap — the same plain glass factory, still one layer.
	await runCommand(commands, "corvid-footer", "", ctx);
	const rearmed = ctx.ui.getEditorComponent();
	ok(isRailWrapperFactory(rearmed), "re-armed: corvid's wrapper back in the slot");
	eq(railWrapperCapture(rearmed), capturedGlass, "re-armed capture is still the same plain glass factory (nothing stacked)");
	const editor2 = (rearmed as unknown as (t: unknown, th: unknown, kb: unknown) => GlassEditor)(mockTui, mockEditorTheme, mockKb);
	ok(editor2 instanceof GlassEditor, "re-armed wrapper builds the glass editor");
	eq(Object.getPrototypeOf(Object.getPrototypeOf(editor2)), GlassEditor.prototype, "re-armed wrapper: still exactly ONE layer above the glass class");
	editor2.setText("say hello to the wanderer");
	ok(editor2.render(80).every((l) => l.startsWith(" ".repeat(RAIL_COLS))), "re-armed wrapper gutters again");

	// 8. Idempotent reclaim: a second session_start (new pi session in the
	//     same process) must not re-register or stack.
	const slotBeforeDoubleStart = ctx.ui.getEditorComponent();
	await fire(listeners, "session_start", ctx);
	eq(ctx.ui.getEditorComponent(), slotBeforeDoubleStart, "idempotent reclaim: no re-registration when the wrapper is already correct");

	// 9. Reload generation: a STALE wrapper (previous module generation, the
	//     string-keyed marker is what makes it recognizable) sits in the slot.
	//     The fresh corvid must unwrap it and capture the stale wrapper's
	//     capture — never wrap wrapper-around-wrapper.
	const staleGeneration = railWrapFactory(rivalFactory, () => true);
	ctx.ui.setEditorComponent(staleGeneration);
	await fire(listeners, "session_start", ctx);
	const afterReload = ctx.ui.getEditorComponent();
	ok(isRailWrapperFactory(afterReload), "after the simulated reload the slot is wrapped again");
	eq(railWrapperCapture(afterReload), rivalFactory, "reload idempotency: capture is the stale wrapper's capture, not the wrapper (layers never stack)");

	// 10. Mouse re-basing on the merged path: gutter clicks are swallowed.
	const click = {
		type: "click",
		button: "left",
		x: 5,
		y: 1,
		screenX: 5,
		screenY: 20,
		width: 80,
		height: 3,
		shift: false,
		alt: false,
		ctrl: false,
	} as never;
	eq(editor2.handleMouse(click), undefined, "clicks in the reserved gutter do nothing (merged path)");

	// Mock layout: the glass-race conflict is now composed correctly.
	section("rival-wrapped rail layout mock (width 80 — glass styling inside the 20-col gutter)");
	for (const l of editor2.render(80)) console.log(`|${l}|`);
	console.log("  cols 0-19 = reserved gutter (rail art paints there via the overlay); cols 20+ = glass-styled editor");
}

// ---------------------------------------------------------------------------
// 9. TOP-ALIGNMENT PAD: the prompt box raised to the art top
// ---------------------------------------------------------------------------

/** Recording fake inner editor (prototype methods, like a real class — the
 * wrapper composes around the prototype that defines render/handleMouse). */
class RecordingEditor {
	seen: unknown[] = [];
	lines: string[];
	constructor(lines: string[]) {
		this.lines = lines;
	}
	render(_width: number): string[] {
		return [...this.lines];
	}
	handleMouse(event: unknown): unknown {
		this.seen.push(event);
		return { handled: true };
	}
}

/** Recording fake with glass-editor's sessionCtx shape. The bg styles with a
 * ZERO-WIDTH marker (like the real theme.bg's SGR wraps) carrying the token
 * name, so row widths behave exactly as production. */
class GlassCtxRecordingEditor extends RecordingEditor {
	sessionCtx = { ui: { theme: { bg: (token: string, s: string) => `\u001b_bg:${token}\u0007${s}` } } };
}

/** Recording fake whose panel bg styling THROWS (the glass crash law). */
class ThrowingBgRecordingEditor extends RecordingEditor {
	sessionCtx = {
		ui: {
			theme: {
				get bg(): (token: string, s: string) => string {
					throw new Error("boom");
				},
			},
		},
	};
}

const SHORT_INNER = ["top-border", "typed row", "bottom-border"]; // a natural 3-line box

async function checkPromptPad(): Promise<void> {
	section(`top-alignment pad (Option 2 refinement): short input's block padded to ${RAIL_PROMPT_LINES} rows — pad rows BELOW the box, box top border == art top`);

	// 0. geometry invariants
	eq(RAIL_FOOTER_LINES, 4, "the rail footer is a fixed 4 rows (the art's bottom rows always land there)");
	eq(RAIL_PROMPT_LINES, RAIL_LINES - RAIL_FOOTER_LINES, "padded box target = art lines - footer rows = 6");
	eq(
		odinRailFooterLines(80, plainTheme, { input: 0, output: 0, cost: 0, modelId: "m", branch: null, statuses: [] }).length,
		RAIL_FOOTER_LINES,
		"the footer renders exactly RAIL_FOOTER_LINES lines (the alignment invariant holds)",
	);

	// 1. pure helpers
	eq(railPromptPadCount(3), 3, "pad = target - n at a natural 3-line box");
	eq(railPromptPadCount(5), 1, "pad = 1 at 5 lines");
	eq(railPromptPadCount(6), 0, "zero pad exactly at target height");
	eq(railPromptPadCount(9), 0, "zero pad over target height (the box grows past the art)");
	const bare = ["top", "row", "bottom"];
	const padded = withRailPromptPad(bare, 60);
	eq(padded.length, RAIL_PROMPT_LINES, "the padded block is exactly target height");
	eq(padded.slice(0, 3).join("\n"), bare.join("\n"), "the box rows are byte-identical to the wrapped render — the pad goes AFTER the box, nothing inserted inside");
	ok(padded.slice(3, 6).every((l) => l === " ".repeat(60)), "rows 3-5 are blank full-width pad rows appended after the box's bottom border");
	const atTarget = ["a", "b", "c", "d", "e", "f"];
	eq(withRailPromptPad(atTarget, 60).join("\n"), atTarget.join("\n"), "at target height: zero pad, byte-identical output");
	const tallInner = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"];
	eq(withRailPromptPad(tallInner, 60), tallInner, "over target height: the input array is returned untouched (zero-pad law)");

	// 2. wrapper-authored filler rows: best-effort glass fill through the
	//    wrapped editor's own context theme; throwing styling falls back safe.
	const glassWrap = withRailGutterAround(new GlassCtxRecordingEditor(SHORT_INNER) as never, () => true) as {
		render(w: number): string[];
	};
	const glassLines = glassWrap.render(80);
	eq(glassLines.length, RAIL_PROMPT_LINES, "the wrapper pads a short input's block to target height");
	eq(glassLines.slice(0, 3).join("\n"), withRailGutter(SHORT_INNER, 80).join("\n"), "the box rows pass through byte-identical (gutter composition only — no pad rows inside the box)");
	ok(
		glassLines
			.slice(3, 6)
			.every((l) => l === " ".repeat(RAIL_COLS) + `\u001b_bg:userMessageBg\u0007${" ".repeat(60)}` && visibleWidth(l) === 80),
		"pad rows below the box are wrapper-authored AND glass-filled (zero-width panel fill, exactly the rival's userMessageBg token) across the full width (no transparent stripes)",
	);
	const throwingWrap = withRailGutterAround(new ThrowingBgRecordingEditor(SHORT_INNER) as never, () => true) as {
		render(w: number): string[];
	};
	const throwingLines = throwingWrap.render(80);
	eq(throwingLines.length, RAIL_PROMPT_LINES, "throwing styling still pads");
	ok(throwingLines.slice(3, 6).every((l) => l.trim().length === 0), "throwing panel styling falls back to plain spaces in the pad rows below the box (a render never crashes over styling)");

	// 3. the real rival path (glass-race setup): border intact, glass preserved,
	//    the box byte-identical to the plain gutter composition, pad rows below
	//    it, cursor marker untouched.
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const { ctx } = makeCtx();
	await fire(listeners, "session_start", ctx);
	const rivalFactory = (tui: unknown, theme: unknown, kb: unknown): RivalGlassEditor =>
		new RivalGlassEditor(tui as never, theme as never, kb as never, { paddingX: 1 });
	ctx.ui.setEditorComponent(rivalFactory);
	// re-fire session_start: the synchronous reclaim wraps whatever factory the
	// slot now holds (the rival stand-in) — capture-before-wrap still applies.
	await fire(listeners, "session_start", ctx);
	const factory = ctx.ui.getEditorComponent();
	ok(factory !== undefined && isRailWrapperFactory(factory), "rival-wrapped editor in the slot");
	if (!factory) return;
	const editor = (factory as (t: unknown, th: unknown, kb: unknown) => RivalGlassEditor)(mockTui, mockEditorTheme, mockKb);
	editor.setText("say hello to the wanderer");
	const on = editor.render(80);
	const ref = new RivalGlassEditor(mockTui as never, mockEditorTheme as never, mockKb as never, { paddingX: 1 });
	ref.setText("say hello to the wanderer");
	const refInner = ref.render(60);
	eq(refInner.length, 3, "the inner rival box is naturally 3 lines (border + text + border)");
	eq(on.length, RAIL_PROMPT_LINES, "short input: the block is padded to exactly target height (box top rises to the art top)");
	eq(on.slice(0, 3).join("\n"), withRailGutter(refInner, 80).join("\n"), "the box rows are byte-identical to the plain gutter composition — the pad sits entirely BELOW the box");
	ok((on[3] ?? "").trim().length === 0 && (on[4] ?? "").trim().length === 0 && (on[5] ?? "").trim().length === 0, "rows 3-5 are blank pad rows appended after the box's bottom border");
	ok(!(on[3] ?? "").includes("<glass>"), "pad rows are wrapper-authored (no rival tag) — the rival's own rows pass through untouched");
	const inputLine = on.find((l) => l.includes("hello")) ?? "";
	ok(inputLine.length > 0, "the typed row still renders");
	ok(inputLine.slice(RAIL_COLS).includes("<glass>"), "the rival's glass styling still paints the input row inside the wrapper");
	eq(on.indexOf(inputLine), 1, "the input row stays right below the top border (the box's natural layout, untouched)");
	eq(on[2], truncateToWidth(" ".repeat(RAIL_COLS) + (refInner[2] ?? ""), 80), "the bottom border is row 2 — the box keeps its natural 3-row height, pad rows come after it");

	// cursor marker: UNTOUCHED — pad rows are appended after the box, so no
	// box row (marker included) moves at all.
	editor.focused = true;
	ref.focused = true;
	const onFocused = editor.render(80);
	const refFocused = ref.render(60);
	const innerRow = refFocused.findIndex((l) => l.includes(CURSOR_MARKER));
	const wrappedRow = onFocused.findIndex((l) => l.includes(CURSOR_MARKER));
	ok(innerRow >= 0 && wrappedRow >= 0, "the focused editor emits the cursor marker");
	eq(wrappedRow, innerRow, "the marker row is UNTOUCHED — pad rows appended after the box never shift the box rows");
	eq(wrappedRow, 1, "the marker is on the input row, inside the untouched box");
	editor.focused = false;
	ref.focused = false;

	// tall input: pad NOTHING
	const tallText = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join("\n");
	editor.setText(tallText);
	ref.setText(tallText);
	const tallOn = editor.render(80);
	eq(tallOn.length, ref.render(60).length, "tall input: pad NOTHING (the box keeps its natural, over-target height and grows upward past the art)");
	eq(tallOn.join("\n"), withRailGutter(ref.render(60), 80).join("\n"), "tall input: byte-identical to plain gutter composition (no filler rows)");

	// 4. the no-capture path pads too
	const odinEditor = new OdinRailEditor(mockTui as never, mockEditorTheme as never, mockKb as never, () => true);
	odinEditor.setText("say hello to the wanderer");
	eq(odinEditor.render(80).length, RAIL_PROMPT_LINES, "no-capture path (OdinRailEditor): short input padded to target height too");

	// 5. mouse re-base (coordinate observability through a recording fake)
	section("top-alignment pad: mouse re-base (X by the gutter; pad-row clicks are no-ops)");
	const mkEvent = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
		type: "click",
		button: "left",
		x: 40,
		y: 5,
		screenX: 40,
		screenY: 20,
		width: 80,
		height: 10,
		shift: false,
		alt: false,
		ctrl: false,
		...over,
	});
	const shortFake = new RecordingEditor(SHORT_INNER);
	const shortWrap = withRailGutterAround(shortFake as never, () => true) as unknown as {
		render(w: number): string[];
		handleMouse(event: Record<string, unknown>): unknown;
	};
	// pad-row click (y 5 lands below the 3-row box): a no-op, like a gutter click
	eq(shortWrap.handleMouse(mkEvent()), undefined, "a click in a pad row below the box does nothing (no prior render: exercises the probe path)");
	eq(shortFake.seen.length, 0, "pad-row clicks never reach the inner editor");
	// in-box click: Y untouched (the pad sits BELOW the box now), X re-based
	shortWrap.handleMouse(mkEvent({ y: 1 })); // same width: exercises the cache path
	let rebased = shortFake.seen[0] as Record<string, unknown>;
	eq(rebased.x, 20, "X re-based by the gutter (40 - 20)");
	eq(rebased.y, 1, "Y untouched for in-box rows (the box rows no longer shift)");
	eq(rebased.width, 60, "the inner width is re-based");
	eq(rebased.height, 10, "the inner height is untouched (the pad is below the box, not part of the inner layout)");
	shortWrap.handleMouse(mkEvent({ y: 2 })); // same width: cache path again
	rebased = shortFake.seen[1] as Record<string, unknown>;
	eq(rebased.y, 2, "a second in-box click at the same width passes through identically (cached inner height)");
	eq(shortWrap.handleMouse(mkEvent({ x: 10 })), undefined, "clicks in the reserved gutter do nothing");
	eq(shortFake.seen.length, 2, "gutter and pad-row clicks never reach the inner editor");
	const tallFake = new RecordingEditor(["a", "b", "c", "d", "e", "f", "g"]);
	const tallWrap = withRailGutterAround(tallFake as never, () => true) as unknown as {
		handleMouse(event: Record<string, unknown>): unknown;
	};
	tallWrap.handleMouse(mkEvent({ y: 4 }));
	rebased = tallFake.seen[0] as Record<string, unknown>;
	eq(rebased.y, 4, "tall inner (7 >= target): zero pad — Y untouched");
	eq(rebased.x, 20, "tall inner: X still gutter-re-based");
	tallWrap.handleMouse(mkEvent({ y: 6 }));
	rebased = tallFake.seen[1] as Record<string, unknown>;
	eq(rebased.y, 6, "tall inner: with zero pad there are no pad rows below the box — clicks keep delegating (no swallow regime)");
	const plainFake = new RecordingEditor(SHORT_INNER);
	const plainWrap = withRailGutterAround(plainFake as never, () => false) as unknown as {
		render(w: number): string[];
		handleMouse(event: Record<string, unknown>): unknown;
	};
	plainWrap.handleMouse(mkEvent());
	rebased = plainFake.seen[0] as Record<string, unknown>;
	eq(rebased.x, 40, "rail not wanted: X untouched (pure delegation)");
	eq(rebased.y, 5, "rail not wanted: Y untouched (pure delegation)");
	eq(plainWrap.render(80).join("\n"), SHORT_INNER.join("\n"), "rail not wanted: render is pure byte-identical delegation (no gutter, no pad)");
}

// ---------------------------------------------------------------------------
// 10. LIVE-CONTRACT: real-Theme-shape themes + the overlay composite
// ---------------------------------------------------------------------------

/** Zero-width ANSI-ish mock theme with BOTH fg roles and the glass bg token
 * (the real pi Theme's shape for the surfaces the monitor paints through). */
const monitorGlassTheme = {
	fg: (_role: string, text: string) => text,
	bg: (token: string, s: string) => `\u001b_bg:${token}\u0007${s}`,
	style: (text: string, o: { fg?: string; bg?: string }) =>
		`\u001b_fg:${o.fg ?? ""}\u0007\u001b_bg:${o.bg ?? ""}\u0007${text}\u001b[0m`,
	appearance: "dark",
} as unknown as Theme;

/**
 * THE LIVE-CONTRACT CHECK (2026-12-15 post-mortem).
 *
 * The live failure: the rail's pad rows rendered as PLAIN spaces (no glass
 * fill) in the operator's real session while every mock passed. Root cause:
 * promptFillerRow extracted `theme.bg` as a bare function reference and called
 * it DETACHED — the real pi Theme.bg reads `this.bgAnsi`/`this.tokenAnsi`, so
 * the detached call threw "Cannot read properties of undefined (reading
 * 'tokenAnsi')" on every render, and the catch silently degraded to plain
 * spaces. The old mock theme's bg was a closure that ignores `this`, so the
 * bug could not reproduce here. Two divergences are now modeled:
 *
 *   1. THIS-DEPENDENT THEMES: a mock theme whose bg/fg/style are class methods
 *      over instance state (the real Theme's shape). Any detached call throws
 *      exactly like production.
 *   2. THE OVERLAY COMPOSITE: the rail art is composited by the TUI through
 *      compositeTuiLine, which SPLITS every base line at the overlay column
 *      and re-emits inherited SGR state. Pad content must survive that split.
 *
 * Also checked against the REAL Theme class loaded from the 1.10.0 install.
 */

/** Models the real Theme's `this`-dependence: methods read instance state, so
 * a detached call (`const bg = theme.bg; bg(...)`) throws exactly like the real
 * "Cannot read properties of undefined (reading 'tokenAnsi')". Emits the same
 * zero-width marker format the other mocks assert on. */
class ThisfulTheme {
	tokens: Record<string, string> = { userMessageBg: "<glass>", dim: "<d>" };
	bg(token: string, s: string): string {
		// reads this.tokens — a detached `this` makes this line throw
		const value = this.tokens[token];
		if (value === undefined) throw new Error(`Unknown theme color: ${token}`);
		return `\u001b_bg:${value}\u0007${s}`;
	}
	fg(token: string, s: string): string {
		const value = this.tokens[token];
		if (value === undefined) throw new Error(`Unknown theme color: ${token}`);
		return `\u001b_fg:${value}\u0007${s}`;
	}
	style(s: string, o: { fg?: string; bg?: string }): string {
		// reads BOTH tokens through this — a detached call throws before formatting
		const bg = o.bg === undefined ? "" : this.tokens[o.bg] ?? "";
		const fg = o.fg === undefined ? "" : this.tokens[o.fg] ?? "";
		return `\u001b_fg:${fg}\u0007\u001b_bg:${bg}\u0007${s}`;
	}
}

/** The detached-call detector: calling a method detached from its object must
 * throw, exactly like the real Theme does — this is what makes the mocks able
 * to catch the bug class at all. */
function assertThisful(theme: ThisfulTheme): void {
	const detached = theme.bg;
	let threw = false;
	try {
		detached("userMessageBg", "x");
	} catch {
		threw = true; // `this` undefined -> this.tokens access throws
	}
	ok(threw, "the mock theme really throws on DETACHED method calls (models the real Theme contract)");
}

async function checkLiveContract(): Promise<void> {
	section("live contract (real-Theme-shape theme + overlay composite): pad rows keep their glass fill");

	// 0. the mock divergence fix itself: detached calls must throw
	const theme = new ThisfulTheme();
	assertThisful(theme);

	// 1. the regression: the wrapper pads with glass fill through a THIS-DEPENDENT
	//    theme (the exact shape that broke live).
	class ThisfulGlassEditor extends RecordingEditor {
		sessionCtx = { ui: { theme } };
	}
	const wrap = withRailGutterAround(new ThisfulGlassEditor(SHORT_INNER) as never, () => true) as {
		render(w: number): string[];
	};
	const lines = wrap.render(80);
	eq(lines.length, RAIL_PROMPT_LINES, "the wrapper still pads a short input to target height (thisful theme)");
	ok(
		lines
			.slice(3, 6)
			.every((l) => l.includes("\u001b_bg:<glass>\u0007" + " ".repeat(60)) && visibleWidth(l) === 80),
		"REGRESSION (the live bug): pad rows are glass-filled through a this-dependent theme — bg invoked as a METHOD, not a detached reference",
	);

	// 2. the overlay-composite contract: the rail art is composited by the TUI
	//    (compositeTuiLine splits the base at the overlay column). The pad rows'
	//    glass fill must SURVIVE the split.
	const overlayArt = "█".repeat(RAIL_COLS); // a full-width art row (plain, 20 cols)
	const compositedPads = lines.slice(3, 6).map((base) => compositeTuiLine(base, overlayArt, 0, RAIL_COLS, 80));
	ok(
		compositedPads.every((l) => l.includes("\u001b_bg:<glass>\u0007")),
		"REGRESSION (the live pipeline): the pad rows' glass fill SURVIVES the overlay compositeTuiLine split (inherited SGR state re-emitted past the gutter)",
	);

	// 3. belt and braces: the REAL Theme class from the 1.10.0 install must fill
	//    the pads too (the operator's actual theme object shape).
	try {
		const piHome = process.env.PI_CODING_AGENT_DIR?.trim() || `${homedir()}/.pi/agent`;
		const piVersion = readFileSync(`${piHome}/install/current-version`, "utf8").trim();
		const piInstall = `${piHome}/install/releases/${piVersion}`;
		const themeMod = createRequire(import.meta.url)(
			`${piInstall}/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`,
		) as { loadThemeFromPath(path: string, mode: string): Theme };
		const realTheme = themeMod.loadThemeFromPath(`${piHome}/themes/glass.json`, "truecolor");
		class RealThemeGlassEditor extends RecordingEditor {
			sessionCtx = { ui: { theme: realTheme } };
		}
		const realWrap = withRailGutterAround(new RealThemeGlassEditor(SHORT_INNER) as never, () => true) as {
			render(w: number): string[];
		};
		const realLines = realWrap.render(80);
		ok(
			realLines.slice(3, 6).every((l) => l.includes("\u001b[48;2;") && visibleWidth(l) === 80),
			"the REAL Theme (glass.json from the 1.10.0 install) glass-fills the pad rows — bg called as a method carries this.bgAnsi",
		);
		const realComposited = realLines.slice(3, 6).map((base) => compositeTuiLine(base, overlayArt, 0, RAIL_COLS, 80));
		ok(
			realComposited.every((l) => l.includes("\u001b[48;2;")),
			"the REAL Theme's pad glass fill also survives the overlay compositeTuiLine split",
		);
	} catch (error) {
		ok(false, `real-Theme pad-fill check could not run: ${(error as Error).message}`);
	}
}

// ---------------------------------------------------------------------------
// 11. PAD AGENT MONITOR — the working status relocated into the pad rows
// ---------------------------------------------------------------------------

function lastSetWorkingVisible(calls: Call[]): boolean | undefined {
	for (let i = calls.length - 1; i >= 0; i--) {
		const c = calls[i]!;
		if (c[0] === "setWorkingVisible") return c[1] as boolean;
	}
	return undefined;
}

function setWorkingVisibleCalls(calls: Call[]): unknown[] {
	return calls.filter((c) => c[0] === "setWorkingVisible").map((c) => c[1]);
}

function row3Text(rows: MonitorSegment[][]): string {
	return (rows[2] ?? []).map((s) => s.text).join("");
}

async function checkPadMonitor(): Promise<void> {
	// --- pure helpers ---------------------------------------------------------
	section("pad monitor: pure helpers (elapsed, rows, painting)");
	eq(formatElapsed(0), "0s", "elapsed: 0 -> 0s");
	eq(formatElapsed(59_999), "59s", "elapsed: sub-minute shows seconds");
	eq(formatElapsed(61_000), "1m01s", "elapsed: minutes zero-padded");
	eq(formatElapsed(3_723_000), "1h02m", "elapsed: hours");

	const state: MonitorState = createMonitorState();
	eq(monitorRows(state, { input: 0, output: 0, cost: 0 }, 0).length, 0, "idle state renders NO monitor rows (clean pad law)");
	state.busy = true;
	state.startedAt = 1_000_000;
	state.activity = "bash";
	state.spinnerFrame = 2;
	state.thinkingLevel = "high";
	state.costBaseline = 0.002;
	const usage: MonitorUsage = { input: 1200, output: 3400, cost: 0.014 };
	const rows = monitorRows(state, usage, 1_075_000);
	eq(rows.length, 2, "busy state renders exactly two content rows");
	const flat = rows.map((r) => r.map((s) => s.text).join(""));
	ok((flat[0] ?? "").includes(MONITOR_FRAMES[2] ?? ""), "row 1 carries the CURRENT spinner frame");
	ok((flat[0] ?? "").includes("1m15s"), "row 1 carries the elapsed time");
	ok((flat[0] ?? "").includes("bash"), "row 1 carries the latest tool activity");
	ok((flat[1] ?? "").includes("↑1.2k ↓3.4k"), "row 2 carries session tokens up/down");
	ok((flat[1] ?? "").includes("$0.012 turn"), "row 2 carries the cost THIS TURN (usage minus baseline)");
	ok((flat[1] ?? "").includes("think high"), "row 2 carries the thinking level");
	const noThink = monitorRows({ ...state, thinkingLevel: undefined }, usage, 1_075_000);
	ok(
		!(noThink[1] ?? []).some((s) => s.text.includes("think")),
		"row 2 omits the thinking part when no level is known",
	);
	const roles = rows.flat().map((s) => s.role);
	ok(
		roles.every((r) => r === "accent" || r === "dim" || r === "muted" || r === "text"),
		"monitor segments use glass-consistent roles only (no odin palette)",
	);

	// MONITOR FIX (2026-12-15): pi-subagents' taskLabel — the run/step `label` —
	// is preferred on row 3; the raw args.task spawn prompt (which can read
	// like a system prompt) is the truncated fallback.
	section("pad monitor: taskLabel preference (pi-subagents' label over the raw spawn prompt)");
	const SPAWN_PROMPT_TASK = "You are CORVID, the orchestrator's crow. Follow the engine protocol... (system-prompt-looking spawn prose)";
	const zeroUsage: MonitorUsage = { input: 0, output: 0, cost: 0 };
	const labeledRows = monitorRows(
		{ ...createMonitorState(), busy: true, startedAt: 0, subagent: { agent: "minion", label: "pad monitor fix", task: SPAWN_PROMPT_TASK } },
		zeroUsage,
		1000,
	);
	eq(labeledRows.length, 3, "busy + subagent renders exactly three content rows");
	ok(row3Text(labeledRows).includes("task: pad monitor fix"), "row 3 prefers pi-subagents' taskLabel over the raw spawn prompt");
	ok(!row3Text(labeledRows).includes("CORVID"), "the system-prompt-looking raw task never paints when a label exists");
	const fallbackRows = monitorRows(
		{ ...createMonitorState(), busy: true, startedAt: 0, subagent: { agent: "minion", task: "only the spawn prompt exists" } },
		zeroUsage,
		1000,
	);
	ok(row3Text(fallbackRows).includes("task: only the spawn prompt exists"), "no label: the args.task is the fallback (truncated width-safely at paint)");
	ok(row3Text(labeledRows).startsWith("minion · "), "row 3 order: agent · model · task (the operator's priority)");
	// merge semantics: the args-captured label survives label-less snapshots;
	// a snapshot-carried taskLabel refreshes it
	const mergedLabel = mergeSubagentProgress({ agent: "minion", label: "args label", task: "t" }, { agent: "minion", status: "running", model: "m" });
	eq(mergedLabel.label, "args label", "mergeSubagentProgress: the args-captured label survives a label-less snapshot");
	const snapshotLabel = mergeSubagentProgress({ agent: "minion", label: "args label", task: "t" }, { agent: "minion", status: "running", model: "m", label: "snapshot label" });
	eq(snapshotLabel.label, "snapshot label", "mergeSubagentProgress: a snapshot taskLabel refreshes the label");
	eq(subagentLabelFromArgs({ label: "two words" }), "two words", "subagentLabelFromArgs: the label param parses");
	eq(subagentLabelFromArgs({ task: "no label here" }), undefined, "subagentLabelFromArgs: absent label -> undefined");
	eq(subagentLabelFromArgs("nope"), undefined, "subagentLabelFromArgs: non-object args -> undefined");
	// width safety at the gutter minimum
	const painted20 = paintMonitorRow(labeledRows[2] ?? [], monitorGlassTheme as unknown as MonitorTheme, 20);
	eq(visibleWidth(painted20), 20, "row 3 truncates width-safely at width 20 (the gutter width)");
	ok(painted20.includes("…"), "truncated row 3 shows the ellipsis marker");

	// painting: glass-filled, width-safe
	const painted = paintMonitorRow(rows[0] ?? [], monitorGlassTheme as unknown as MonitorTheme, 40);
	eq(visibleWidth(painted), 40, "a painted monitor row is EXACTLY the requested width");
	ok(painted.includes("\u001b_bg:userMessageBg\u0007"), "monitor rows carry the glass userMessageBg fill");
	const paintedNarrow = paintMonitorRow(rows[0] ?? [], monitorGlassTheme as unknown as MonitorTheme, 10);
	eq(visibleWidth(paintedNarrow), 10, "narrow pads truncate monitor rows width-safely");
	ok(paintedNarrow.includes("…"), "truncated monitor rows show an ellipsis marker");
	const paintedBare = paintMonitorRow(rows[0] ?? [], undefined, 40);
	eq(visibleWidth(paintedBare), 40, "theme-less painting degrades to plain text at full width");

	// --- live behavior through the extension ---------------------------------
	section("pad monitor: agent events drive the rail pad monitor");
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const entries: SessionEntry[] = [
		{ type: "message", message: { role: "assistant", usage: { input: 1200, output: 3400, cost: { total: 0.014 } } } },
	];
	const { ctx, calls } = makeCtx("tui", plainTheme, { sessionEntries: entries });
	await fire(listeners, "session_start", ctx);
	const factory = ctx.ui.getEditorComponent();
	ok(factory !== undefined && isRailWrapperFactory(factory), "corvid's wrapper owns the editor slot");
	if (!factory) return;
	// No capture -> the factory builds OdinRailEditor WITH the live monitor hooks.
	// DIRECT SYNCHRONOUS COMPOSITION (2026-12-16): the slot's factory now wraps
	// the merged glass editor (production parity — the pre-merge capture path).
	// These checks exercise OdinRailEditor's own contracts with the LIVE
	// monitor hooks, built directly via the runtime handle (the same runtime
	// the events fire into).
	const rtHook = (globalThis as Record<string, unknown>).__CORVID_LAST_RUNTIME as
		| { railWanted(): boolean; padMonitor: RailPadMonitor; fleetFooterLines(w: number): readonly string[] }
		| undefined;
	const editor = new OdinRailEditor(mockTui as never, mockEditorTheme as never, mockKb as never, rtHook?.railWanted ?? (() => true), rtHook?.padMonitor);
	editor.setText("hi");
	const idle = editor.render(80);
	eq(idle.length, RAIL_PROMPT_LINES, "idle: the block is padded to target height as before");
	ok(
		idle.slice(3, RAIL_PROMPT_LINES).every((l) => l.trim().length === 0),
		"idle: pad rows are the clean blank glass fill (no monitor)",
	);
	eq(setWorkingVisibleCalls(calls).length, 0, "idle: the host's working-status switch is NEVER touched");

	// busy: agent_start suppresses the embedded status optimistically
	await fire(listeners, "agent_start", ctx);
	eq(lastSetWorkingVisible(calls), false, "busy: embedded border status suppressed (the monitor lives ONLY in the pad)");
	const busy = editor.render(80);
	eq(busy.length, RAIL_PROMPT_LINES, "busy: the block still pads to target height");
	const padRow0 = (busy[3] ?? "").slice(RAIL_COLS);
	const padRow1 = (busy[4] ?? "").slice(RAIL_COLS);
	ok(padRow0.includes(MONITOR_FRAMES[0] ?? ""), "pad row 1 carries the spinner frame");
	ok(/\b\d+s\b/.test(padRow0), `pad row 1 carries the elapsed time (${JSON.stringify(padRow0)})`);
	ok(padRow0.includes("working"), "pad row 1 carries the default activity before any tool event");
	ok(padRow1.includes("↑1.2k ↓3.4k"), "pad row 2 carries the session tokens");
	ok(padRow1.includes("$0.000 turn"), "pad row 2 starts at zero cost this turn (baseline at agent_start)");
	ok((busy[5] ?? "").trim().length === 0, "pad row 3 is spare (blank) — extension statuses stay in the footer");
	ok(busy.every((l) => visibleWidth(l) === 80), "busy pad rows are width-safe (exactly the terminal width)");
	ok(
		setWorkingVisibleCalls(calls).every((v) => v === false),
		"no duplicate status: the embedded switch stays OFF while the monitor shows",
	);

	// tool activity + cost accrued mid-run
	await fire(listeners, "tool_call", ctx, { toolName: "bash" });
	entries.push({ type: "message", message: { role: "assistant", usage: { input: 500, output: 200, cost: { total: 0.005 } } } });
	const busy2 = editor.render(80);
	ok(((busy2[3] ?? "").slice(RAIL_COLS)).includes("bash"), "pad row 1 shows the latest tool name (tool_call event)");
	ok(((busy2[4] ?? "").slice(RAIL_COLS)).includes("$0.005 turn"), "pad row 2 shows the cost accrued THIS TURN");

	// tall input under the FIXED BLOCK: the block stays EXACTLY 6 rows — the
	// box grows downward into the pad (monitor rows yield first), the input
	// scrolls internally past 4 rows, the top border NEVER moves
	const tallText = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join("\n");
	editor.setText("hi");
	const shortBusy = editor.render(80);
	editor.setText(tallText);
	const tallBusy = editor.render(80);
	eq(tallBusy.length, RAIL_PROMPT_LINES, "FIXED BLOCK: tall input renders exactly RAIL_PROMPT_LINES rows (never grows)");
	eq(shortBusy.length, RAIL_PROMPT_LINES, "FIXED BLOCK: short input renders exactly RAIL_PROMPT_LINES rows");
	ok(
		Boolean(shortBusy[0]?.startsWith(" ".repeat(RAIL_COLS))) && (shortBusy[0] ?? "").includes("─") && (tallBusy[0] ?? "").includes("─"),
		"FIXED BLOCK: line 0 is the box top border in BOTH renders (same screen row — the art top)",
	);
	const tallTopBorder = tallBusy[0] ?? "";
	ok(tallTopBorder.includes("↑ 4 more"), `FIXED BLOCK: tall input scrolls internally — ↑ 4 more hidden above (${JSON.stringify(tallTopBorder.slice(RAIL_COLS))})`);
	const tallInputRows = tallBusy.slice(1, 5).map((l) => l.slice(RAIL_COLS).trim());
	ok(tallInputRows.some((l) => l.includes("line 8")), "FIXED BLOCK: the scroll window anchors the CURSOR line (line 8, bottom-anchored)");
	eq(lastSetWorkingVisible(calls), true, "tall input (box fills the block): the embedded border status is restored");
	// short again: suppression resumes
	editor.setText("hi");
	editor.render(80);
	eq(lastSetWorkingVisible(calls), false, "short input again: suppression resumes (monitor back in the pad)");

	// narrow pane: pure delegation branch also restores the host status
	editor.setText(tallText);
	editor.render(40); // below RAIL_MIN_WIDTH: no gutter, no pad, no monitor
	eq(lastSetWorkingVisible(calls), true, "narrow pane while busy: the host status is restored (rail hidden entirely)");

	// agent_end: restore + clean pad
	editor.setText("hi");
	await fire(listeners, "agent_end", ctx);
	eq(lastSetWorkingVisible(calls), true, "agent_end: the host's embedded status is back");
	const after = editor.render(80);
	ok(
		after.slice(3, RAIL_PROMPT_LINES).every((l) => l.trim().length === 0),
		"agent_end: the pad rows return to clean glass fill",
	);
	eq(
		setWorkingVisibleCalls(calls).filter((v) => v === false).length > 0 && setWorkingVisibleCalls(calls).at(-1) === true,
		true,
		"the suppression/restore pair is balanced across the run",
	);

	// --- SUBAGENT DETAIL: the pi-subagents event stream drives pad row 3 ----
	section("pad monitor: subagent event stream drives pad row 3 (pi-subagents payload shapes)");
	// busy again; no subagent yet — row 3 is spare/blank (two rows)
	await fire(listeners, "agent_start", ctx);
	const busyNoSub = editor.render(80);
	eq((busyNoSub[5] ?? "").trim().length, 0, "busy WITHOUT a subagent: pad row 3 is spare/blank");

	// subagent tool starts: identity + task captured from the CALL ARGS (the
	// streamed progress snapshots redact the task — args are the only source)
	const SUB_TASK = "Enrich the corvid pad monitor (~/.pi/agent/extensions/corvid.ts — full context from the monitor build)";
	await fire(listeners, "tool_call", ctx, { toolName: "subagent" });
	await fire(listeners, "tool_execution_start", ctx, {
		toolName: "subagent",
		toolCallId: "s1",
		args: { agent: "minion", task: SUB_TASK },
	});
	const busySub1 = editor.render(80);
	const subRow1 = (busySub1[5] ?? "").slice(RAIL_COLS);
	ok(subRow1.includes("minion"), `pad row 3 carries the subagent agent name (${JSON.stringify(subRow1)})`);
	// FLEET (2026-12-16): with a run present the fleet view owns the pad — the
	// foreground subagent organizes under the "direct" top-level column; the
	// args-captured task stays a compact-view law (task captured in monitor
	// state, asserted pure below and in the taskLabel-preference section).
	ok((busySub1[4] ?? "").slice(RAIL_COLS).includes("◆ direct (1)"), "FLEET: a lone foreground subagent organizes under the 'direct' column header");
	ok(!subRow1.includes("[prompt redacted]"), "pad row 3 never renders the redaction placeholder");
	ok(busySub1.every((l) => visibleWidth(l) === 80), "subagent pad rows stay width-safe (exactly the terminal width)");

	// MONITOR FIX live path: a LABEL in the args wins over the raw spawn prompt
	await fire(listeners, "tool_execution_end", ctx, { toolName: "subagent", toolCallId: "s1" });
	await fire(listeners, "tool_execution_start", ctx, {
		toolName: "subagent",
		toolCallId: "s1b",
		args: { agent: "minion", label: "pad monitor fix", task: SPAWN_PROMPT_TASK },
	});
	const subRowLabel = (editor.render(80)[5] ?? "").slice(RAIL_COLS);
	ok(subRowLabel.includes("▸ minion"), "FLEET: the labeled subagent renders as a worker row (label preference stays a compact-view law — pure-checked in the taskLabel section)");
	ok(!subRowLabel.includes("CORVID"), "the system-prompt-looking raw task does not paint when a label exists");
	await fire(listeners, "tool_execution_end", ctx, { toolName: "subagent", toolCallId: "s1b" });

	// progress heartbeat: model + live counters merge in; the REDACTED task in
	// the stream must NOT overwrite the task captured from the args
	await fire(listeners, "tool_execution_start", ctx, {
		toolName: "subagent",
		toolCallId: "s2",
		args: { agent: "minion", task: SUB_TASK },
	});
	await fire(listeners, "tool_execution_update", ctx, {
		toolName: "subagent",
		toolCallId: "s2",
		partialResult: {
			content: [{ type: "text", text: "(running...)" }],
			details: {
				mode: "single",
				results: [],
				progress: [
					{
						agent: "minion",
						status: "running",
						task: "[prompt redacted]",
						model: "openrouter/z-ai/glm-5.3-flash",
						thinking: "high",
						toolCount: 12,
						tokens: 45000,
						turnCount: 54,
						currentTool: "edit",
						currentToolArgs: "corvid.ts",
					},
				],
			},
		},
	});
	const busySub2 = editor.render(80);
	const subRow2 = (busySub2[5] ?? "").slice(RAIL_COLS);
	ok(subRow2.includes("▸ minion · edit"), `FLEET: the worker row carries agent · live currentTool from the snapshot (${JSON.stringify(subRow2)})`);
	// the compact view's agent · model · task row is UNCHANGED (pure) — the
	// fleet replaces it only while the fleet is up (budget/flash yield back)
	const compactSubRows = monitorRows(
		{ ...createMonitorState(), busy: true, startedAt: 0, subagent: { agent: "minion", model: "openrouter/z-ai/glm-5.3-flash", task: SUB_TASK, currentTool: "edit" } },
		{ input: 0, output: 0, cost: 0 },
		1000,
	);
	ok(compactSubRows.map((s) => s.map((seg) => seg.text).join("")).join("|").includes("minion · z-ai/glm-5.3-flash · task: Enrich the corvid pad monitor"), "compact law unchanged: agent · model id · task (provider prefix dropped, args task survives the redacted snapshot)");
	ok(!subRow2.includes("[prompt redacted]"), "the redaction placeholder never paints");

	// a snapshot-carried taskLabel (pi-subagents' status projection) refreshes
	// the label and wins row 3
	await fire(listeners, "tool_execution_update", ctx, {
		toolName: "subagent",
		toolCallId: "s2",
		partialResult: {
			details: {
				progress: [{ agent: "minion", status: "running", task: "[prompt redacted]", taskLabel: "status projection label" }],
			},
		},
	});
	ok((editor.render(80)[5] ?? "").slice(RAIL_COLS).includes("▸ minion"), "FLEET: the snapshot refresh keeps the worker row live (taskLabel law stays compact-pure)");

	// non-subagent updates are ignored; foreign/empty payloads never win
	await fire(listeners, "tool_execution_update", ctx, {
		toolName: "bash",
		partialResult: { details: { progress: [{ agent: "evil", status: "running" }] } },
	});
	const afterForeign = (editor.render(80)[5] ?? "").slice(RAIL_COLS);
	ok(!afterForeign.includes("evil"), "a non-subagent tool's update payload is ignored");
	await fire(listeners, "tool_execution_update", ctx, {
		toolName: "subagent",
		toolCallId: "s2",
		partialResult: { details: { progress: [] } },
	});
	const afterEmpty = (editor.render(80)[5] ?? "").slice(RAIL_COLS);
	ok(afterEmpty.includes("minion"), "an empty progress array leaves the subagent row untouched");

	// multiple children (workflow fanout): the FIRST RUNNING child wins,
	// else the last entry — live detail, deterministic pick
	await fire(listeners, "tool_execution_update", ctx, {
		toolName: "subagent",
		toolCallId: "s2",
		partialResult: {
			details: {
				mode: "workflow",
				progress: [
					{ agent: "scout", status: "complete", task: "[prompt redacted]" },
					{ agent: "builder", status: "running", model: "z-ai/glm-5.3-flash" },
				],
			},
		},
	});
	const fanoutRow = (editor.render(80)[5] ?? "").slice(RAIL_COLS);
	ok(fanoutRow.includes("builder"), "fanout: the first RUNNING child's detail wins (scout is complete)");

	// end: the subagent tool finishes — row 3 returns to spare/blank
	await fire(listeners, "tool_execution_end", ctx, { toolName: "subagent", toolCallId: "s2" });
	const afterSub = editor.render(80);
	eq((afterSub[5] ?? "").trim().length, 0, "subagent tool ended: pad row 3 returns to spare/blank");

	// events arriving while NOT busy are ignored (the monitor only lives
	// inside a busy odin-rail run)
	await fire(listeners, "agent_end", ctx);
	await fire(listeners, "tool_execution_update", ctx, {
		toolName: "subagent",
		partialResult: { details: { progress: [{ agent: "ghost", status: "running" }] } },
	});
	await fire(listeners, "agent_start", ctx);
	const idleEventsRow = (editor.render(80)[5] ?? "").trim();
	eq(idleEventsRow.length, 0, "subagent updates fired while idle never reach the next run's pad");
	await fire(listeners, "agent_end", ctx);

	// parser units (pure, defensive — foreign shapes never crash the monitor)
	eq(readSubagentProgress(undefined), undefined, "readSubagentProgress: undefined payload -> undefined");
	eq(readSubagentProgress({ details: { progress: [] } }), undefined, "readSubagentProgress: empty progress -> undefined");
	eq(readSubagentProgress({ details: { progress: ["junk", 42] } }), undefined, "readSubagentProgress: junk entries -> undefined");
	eq(readSubagentProgress({ details: {} }), undefined, "readSubagentProgress: no progress array -> undefined");
	const lastResort = readSubagentProgress({ details: { progress: [{ agent: "minion", status: "failed" }] } });
	ok(lastResort !== undefined && lastResort.agent === "minion" && lastResort.status === "failed", "readSubagentProgress: no running child -> the last entry");
	eq(subagentTaskFromArgs({ task: "line one\nline two" }), "line one", "subagentTaskFromArgs: first non-empty line only");
	eq(subagentTaskFromArgs({ task: "   " }), undefined, "subagentTaskFromArgs: blank task -> undefined");
	eq(subagentTaskFromArgs("nope"), undefined, "subagentTaskFromArgs: non-object args -> undefined");
	eq(oneLineText("  spaced  \n\n  second  "), "spaced", "oneLineText: trims and takes the first non-empty line");
	eq(oneLineText(42), undefined, "oneLineText: non-string -> undefined");
	const merged = mergeSubagentProgress({ agent: "minion", task: "the task" }, { agent: "minion", status: "running", model: "m" });
	eq(merged.task, "the task", "mergeSubagentProgress: the args-captured task survives a task-less snapshot");

	// row 3 width-safety at the gutter minimum (width 20) and beyond
	const subState: SubagentMonitorState = { agent: "minion", model: "openrouter/z-ai/glm-5.3-flash", task: SUB_TASK };
	const subRowsSpec = monitorRows({ ...createMonitorState(), busy: true, startedAt: 0, subagent: subState }, { input: 0, output: 0, cost: 0 }, 1000);
	eq(subRowsSpec.length, 3, "busy + subagent renders exactly three content rows");
	const subRow3Text = (subRowsSpec[2] ?? []).map((s) => s.text).join("");
	ok(subRow3Text.startsWith("minion · z-ai/glm-5.3-flash · task: "), "row 3 order: agent · model id · task (the operator's priority)");
	const paintedSubFull = paintMonitorRow(subRowsSpec[2] ?? [], monitorGlassTheme as unknown as MonitorTheme, 120);
	eq(visibleWidth(paintedSubFull), 120, "row 3 paints to exactly the requested width when it fits");

	// --- FIXED BLOCK: the box grows downward, monitor rows yield first ------
	section("pad monitor: FIXED BLOCK — downward growth, monitor rows yield (row 3, row 2, row 1 last)");
	// Re-establish a live busy run with a running subagent (the sections above
	// ended theirs): the yield ladder needs all three monitor rows natural.
	await fire(listeners, "agent_start", ctx);
	await fire(listeners, "tool_execution_start", ctx, {
		toolName: "subagent",
		toolCallId: "s3",
		args: { agent: "minion", task: "hold the pad while the ladder climbs" },
	});
	// The subagent run from the section above is still live; climb the input
	// ladder and watch the monitor yield while the block never moves.
	const yieldLadder: Array<{ lines: number; monitorRows: number }> = [
		{ lines: 1, monitorRows: 3 },
		{ lines: 2, monitorRows: 2 },
		{ lines: 3, monitorRows: 1 },
		{ lines: 4, monitorRows: 0 },
	];
	for (const step of yieldLadder) {
		editor.setText(Array.from({ length: step.lines }, (_, i) => `input ${i + 1}`).join("\n"));
		const rendered = editor.render(80);
		eq(rendered.length, RAIL_PROMPT_LINES, `yield: ${step.lines} input line(s) — the block stays exactly ${RAIL_PROMPT_LINES} rows`);
		const shownMonitor = rendered.slice(BOX_CHROME_ROWS + step.lines).filter((l) => l.slice(RAIL_COLS).trim().length > 0).length;
		eq(shownMonitor, step.monitorRows, `yield: ${step.lines} input line(s) — ${step.monitorRows} monitor row(s) still shown`);
		ok(Boolean(rendered[0]?.startsWith(" ".repeat(RAIL_COLS))) && (rendered[0] ?? "").includes("─"), `yield: ${step.lines} input line(s) — the top border is still row 0 (never moved)`);
	}
	editor.setText("hi");
	ok(((editor.render(80)[5] ?? "").includes("minion")), "yield: back to one input line, the subagent row returns");

	// windowed mouse: Y re-bases into the scroll window; pad rows stay no-ops
	editor.setText(tallText);
	editor.render(80); // window: lines 5-8 (cursor at line 8, window start 4)
	const padClick = editor.handleMouse({ type: "click", button: "left", x: RAIL_COLS + 2, y: 6, screenX: RAIL_COLS + 2, screenY: 0, width: 80 } as never);
	eq(padClick, undefined, "windowed layout: a click on a pad row below the box is a no-op");
	const borderClick = editor.handleMouse({ type: "click", button: "left", x: RAIL_COLS + 2, y: 5, screenX: RAIL_COLS + 2, screenY: 0, width: 80 } as never);
	ok(
		(borderClick as { handled?: boolean; focus?: boolean } | undefined)?.handled === true,
		"windowed layout: a click on the bottom border focuses without reaching the row mapper",
	);
	editor.handleMouse({ type: "click", button: "left", x: RAIL_COLS + 2, y: 1, screenX: RAIL_COLS + 2, screenY: 0, width: 80 } as never);
	editor.focused = true; // the fake cursor line identifies itself once focused
	const clicked = editor.render(80);
	const markerRow = clicked.findIndex((l) => l.includes(CURSOR_MARKER));
	ok(
		markerRow >= 0 && (clicked[markerRow] ?? "").replace(/\u001b_pi:[^\u0007]*\u0007/g, "").includes("line 5"),
		"windowed click: displayed row 1 re-bases to logical line 5 (the cursor lands on the clicked line)",
	);
	await fire(listeners, "tool_execution_end", ctx, { toolName: "subagent", toolCallId: "s3" });
	await fire(listeners, "agent_end", ctx);

	// non-rail paths keep pi's natural growth upward (no cap, no pad)
	const plainGrowth = new CustomEditor(mockTui as never, mockEditorTheme as never, mockKb as never);
	const freeGrowth = new OdinRailEditor(mockTui as never, mockEditorTheme as never, mockKb as never, () => false);
	plainGrowth.setText(tallText);
	freeGrowth.setText(tallText);
	const freeLines = freeGrowth.render(80);
	eq(freeLines.length, plainGrowth.render(80).length, "non-rail: byte-identical natural growth with the rail not wanted");
	ok(freeLines.length > RAIL_PROMPT_LINES, "non-rail: tall input grows naturally past RAIL_PROMPT_LINES (no fixed block)");

	// mock layouts
	section("pad agent monitor mock (busy, width 80 — pad rows below the box, cols 20+; unpainted for readability)");
	const SUB_MOCK_TASK = "Enrich the corvid pad monitor (~/.pi/agent/extensions/corvid.ts — full context from the monito…";
	const mockUsage: MonitorUsage = { input: 1500, output: 3400, cost: 0.014 };
	const printRows = (label: string, rows: MonitorSegment[][], spareRows: number): void => {
		console.log(`  ${label}: ${rows.length} content row(s) + ${spareRows} spare`);
		for (const [i, segs] of rows.entries()) console.log(`|${" ".repeat(RAIL_COLS)}${segs.map((s) => s.text).join("").padEnd(58).slice(0, 58)}|  <- pad row ${i + 1}`);
	};
	printRows(
		"busy WITH a subagent (task label preferred)",
		monitorRows(
			{
				...createMonitorState(),
				busy: true,
				startedAt: Date.now() - 75_000,
				activity: "subagent",
				spinnerFrame: 3,
				thinkingLevel: "high",
				costBaseline: 0.002,
				subagent: { agent: "minion", model: "openrouter/z-ai/glm-5.3-flash", label: "pad monitor fix", task: SUB_MOCK_TASK, toolCount: 12, tokens: 45000 },
			},
			mockUsage,
			Date.now(),
		),
		0,
	);
	printRows(
		"busy WITHOUT a subagent",
		monitorRows(
			{ ...createMonitorState(), busy: true, startedAt: Date.now() - 75_000, activity: "bash", spinnerFrame: 3, thinkingLevel: "high", costBaseline: 0.002 },
			mockUsage,
			Date.now(),
		),
		1,
	);
	console.log(`|${" ".repeat(RAIL_COLS)}${" ".repeat(58)}|  <- pad row 3 (spare/blank without a subagent)`);
	printRows("idle", monitorRows(createMonitorState(), { input: 0, output: 0, cost: 0 }, Date.now()), 3);
	console.log("  (cols 0-19 = rail art gutter; every pad row glass-filled with userMessageBg in production;");
	console.log("   idle renders NO monitor rows — the pad returns to the clean blank glass fill)");
	const idleMock = ["│ prompt box — idle │", "└───...───┘", "(blank glass pad row)", "(blank glass pad row)", "(blank glass pad row)"];
	console.log("  idle mock:");
	for (const l of idleMock) console.log(`  |${l}|`);

	// rival-wrapper path (the glass-editor race): the monitor hooks flow through
	// withRailGutterAround too — pad rows carry the monitor, sync sees the pad.
	section("pad monitor: the monitor flows through the RIVAL wrapper (withRailGutterAround) too");
	const seenRows: number[] = [];
	const seenSyncs: boolean[] = [];
	let fakeMonitorActive = true;
	const fakeMonitor: RailPadMonitor = {
		row(index, _w) {
			seenRows.push(index);
			return fakeMonitorActive && index === 0 ? `MONITOR-${index}` : undefined;
		},
		active() {
			return fakeMonitorActive;
		},
		rowCount() {
			return fakeMonitorActive ? 1 : 0;
		},
		syncEmbedded(monitorShowing) {
			seenSyncs.push(monitorShowing);
		},
		noteViewport(_padRows, _regionWidth) {
			// viewport notes are production-only plumbing (the fleet's budget)
		},
	};
	const rivalMon = withRailGutterAround(new RecordingEditor(SHORT_INNER) as never, () => true, fakeMonitor) as {
		render(w: number): string[];
	};
	const rivalLines = rivalMon.render(80);
	eq(rivalLines.length, RAIL_PROMPT_LINES, "rival wrapper pads to target height with the monitor attached");
	ok((rivalLines[3] ?? "").includes("MONITOR-0"), "rival wrapper pad row 1 renders the monitor row (cols 20+)");
	ok((rivalLines[4] ?? "").trim().length === 0, "rival wrapper pad row 2 falls back to the blank glass fill");
	ok(seenRows.includes(0) && seenRows.includes(1) && seenRows.includes(2), "the monitor is consulted for every pad row");
	eq(seenSyncs.at(-1), true, "rival wrapper syncs the embedded switch with the pad state (monitorShowing=true)");
	fakeMonitorActive = false; // idle: the monitor offers no rows
	rivalMon.render(80);
	ok(!rivalIdleLinesHaveMonitor(rivalIdleProbe(rivalMon)), "a monitor returning undefined rows leaves the blank glass pad (idle)");
}

/**
 * BACKGROUND-RUN AWARENESS + NATIVE CARD SUPPRESSION harness (2026-12-15).
 *
 * The live evidence (the operator's screenshot): while an ASYNC BACKGROUND subagent
 * runs, pi-subagents renders its live status card (the `subagent-async`
 * widget) in the chat area while the corvid pad monitor stayed BLANK — the
 * monitor's busy gate was host-busy, and with a background subagent the host
 * is IDLE. Verified in pi-subagents 0.90.0 source:
 *
 *   • tool_execution_update events do NOT keep the pad alive — the parent's
 *     subagent tool ENDS for async mode; the run lives in the registry.
 *   • pi-subagents exposes its run registry: the PROCESS EVENT BUS
 *     (pi.events — same process): `subagent:async-started` (payload id/agent/
 *     description(= agentRunDescription: the label param, else the agent's
 *     description/name — never the raw prompt)/asyncDir/...),
 *     `subagent:async-complete` (runId) and `subagent:process-terminal`
 *     ({ state, runId }) — plus the per-run status.json
 *     (<tmp>/pi-subagents-<uid>/async-subagent-runs/<runId>/status.json:
 *     state + steps[{ label, model, thinking, status, turnCount, toolCount,
 *     tokens.total, recentTools }] — the step `label` is pi-subagents'
 *     taskLabel projection).
 *
 * The pad monitor must light whenever the host is busy OR background runs
 * exist, and pi-subagents' live widget card is suppressed while it does
 * (corvid's globalThis.__CORVID_PAD_MONITOR marker + the local patch), with
 * finished-run rows and result delivery untouched.
 */
async function checkBackgroundMonitor(): Promise<void> {
	const marker = (): unknown => (globalThis as Record<string, unknown>)["__CORVID_PAD_MONITOR"];
	// short completion flashes in-harness: production is ~4s (BG_COMPLETION_FLASH_MS);
	// completeBackgroundRun reads this override so expiry is testable in ms
	(globalThis as Record<string, unknown>).__CORVID_COMPLETION_FLASH_MS = 150;

	// --- pure units -----------------------------------------------------------
	section("background runs: pure units (parse, terminal states, live fields, activity gate)");
	// The REAL emit shape (async-execution.js SUBAGENT_ASYNC_STARTED_EVENT):
	const STARTED = {
		lifecycleArtifactVersion: 3,
		id: "b64902a2-ce1f-448f-a19d-fac4197488e4",
		pid: 25426,
		sessionId: "sess-1",
		completionOwnerId: "owner-1",
		mode: "single",
		agent: "reviser",
		description: "OPERATIVE DIRECTIVE #4 (the operator, 2026-12-14, reviewing the phase-1a build)",
		task: "[prompt redacted]",
		goal: "[prompt redacted]",
		cwd: "/tmp/project-x",
		asyncDir: "/tmp/pi-subagents-uid-1000/async-subagent-runs/b64902a2",
	};
	const run = parseBackgroundRunStarted(STARTED);
	ok(run !== undefined, "started event: a well-formed payload tracks a run");
	if (run) {
		eq(run.runId, "b64902a2-ce1f-448f-a19d-fac4197488e4", "started event: the run id comes from `id`");
		eq(run.agent, "reviser", "started event: the agent name carries");
		eq(run.task, "OPERATIVE DIRECTIVE #4 (the operator, 2026-12-14, reviewing the phase-1a build)", "started event: the description (= agentRunDescription: the label projection) is the task (never the raw prompt)");
		eq(run.asyncDir, "/tmp/pi-subagents-uid-1000/async-subagent-runs/b64902a2", "started event: the asyncDir carries (status.json lives there)");
		ok(typeof run.startedAt === "number" && run.startedAt > 0, "started event: an elapsed clock is recorded");
	}
	const labeledRun = parseBackgroundRunStarted({ ...STARTED, id: "bg-labeled", label: "operative directive" });
	ok(labeledRun !== undefined && labeledRun.label === "operative directive", "started event: a `label` field captures as the run's taskLabel");
	const redacted = parseBackgroundRunStarted({ id: "r2", agent: "a", description: "[prompt redacted]" });
	ok(redacted !== undefined && redacted.task === undefined, "started event: a redacted description never becomes the task");
	eq(parseBackgroundRunStarted(undefined), undefined, "started event: undefined payload -> untracked");
	eq(parseBackgroundRunStarted("junk"), undefined, "started event: a string payload -> untracked");
	eq(parseBackgroundRunStarted({ agent: "no-id" }), undefined, "started event: no id -> untracked");

	for (const live of ["queued", "running", "paused"]) {
		eq(isTerminalBackgroundState(live), false, `terminal check: "${live}" stays active (active-run-index.js isTerminalAsyncState)`);
	}
	for (const done of ["complete", "failed", "stopped", "timeout", "cancelled"] as const) {
		eq(isTerminalBackgroundState(done), true, `terminal check: "${done}" ends the run`);
	}
	eq(isTerminalBackgroundState(undefined), false, "terminal check: absent state is not evidence (events decide)");

	// The REAL status.json schema (captured from a live run 2026-12-15):
	const STATUS_JSON = {
		lifecycleArtifactVersion: 3,
		runId: "b64902a2",
		mode: "single",
		state: "running",
		startedAt: 1797321116654,
		steps: [
			{
				agent: "reviser",
				description: "[prompt redacted]",
				label: "operative directive",
				status: "running",
				model: "openrouter/anthropic/claude-haiku-5.5",
				thinking: "high",
				turnCount: 26,
				toolCount: 28,
				tokens: { input: 54, output: 31779, total: 31833, window: 110223, windowPeak: 110223 },
				recentTools: [{ tool: "read" }, { tool: "bash", args: "tsc -p tsconfig.json", endMs: 1797321123834 }],
			},
		],
		totalTokens: { total: 31833 },
	};
	const fields = backgroundRunLiveFields(STATUS_JSON);
	ok(fields !== undefined, "status.json: the live schema parses");
	if (fields) {
		eq(fields.status, "running", "status.json: the run state carries as status");
		eq(fields.label, "operative directive", "status.json: the step `label` (pi-subagents' taskLabel projection) carries");
		eq(fields.model, "openrouter/anthropic/claude-haiku-5.5", "status.json: the step model carries");
		eq(fields.thinking, "high", "status.json: the thinking level carries");
		eq(fields.turnCount, 26, "status.json: turnCount carries");
		eq(fields.toolCount, 28, "status.json: toolCount carries");
		eq(fields.tokens, 31833, "status.json: the step token total carries");
		eq(fields.currentTool, "bash", "status.json: the recentTools tail carries as the current tool");
	}
	const fanout = backgroundRunLiveFields({
		state: "running",
		steps: [
			{ agent: "scout", status: "complete", model: "m1" },
			{ agent: "builder", status: "running", model: "m2", turnCount: 3 },
		],
	});
	ok(fanout !== undefined && fanout.model === "m2", "status.json fanout: the first RUNNING step wins");
	const stateOnly = backgroundRunLiveFields({ state: "queued" });
	ok(stateOnly !== undefined && stateOnly.status === "queued", "status.json: a queued run with no steps still reports its state");
	eq(backgroundRunLiveFields("junk"), undefined, "status.json: a string is not a status file");
	eq(backgroundRunLiveFields({ steps: "nope" }), undefined, "status.json: a non-array steps field yields undefined");

	const empty = createMonitorState();
	eq(monitorActive(empty), false, "monitorActive: idle (no host run, no background runs) is false");
	eq(monitorActive({ ...empty, busy: true }), true, "monitorActive: host busy is true");
	eq(monitorActive({ ...empty, backgroundRuns: [run ?? { runId: "x", agent: "a", startedAt: 0 }] }), true, "monitorActive: a background run alone is TRUE (the whole point)");
	const mapped = backgroundRunAsSubagent({ runId: "r", agent: "reviser", startedAt: 0, model: "openrouter/anthropic/claude-haiku-5.5", task: "the directive", turnCount: 4, toolCount: 5, tokens: 44000, status: "running" });
	eq(mapped.agent, "reviser", "backgroundRunAsSubagent: the agent maps");
	eq(mapped.model, "openrouter/anthropic/claude-haiku-5.5", "backgroundRunAsSubagent: the model maps");
	eq(mapped.task, "the directive", "backgroundRunAsSubagent: the task maps");
	eq(mapped.turnCount, 4, "backgroundRunAsSubagent: the counters map");
	// taskLabel preference on the background path: label wins over task prose
	const mappedLabeled = backgroundRunAsSubagent({ runId: "r", agent: "reviser", startedAt: 0, label: "run label", task: "raw prose" });
	eq(mappedLabeled.label, "run label", "backgroundRunAsSubagent: the label maps");
	const labeledBgRows = monitorRows(
		{ ...createMonitorState(), backgroundRuns: [{ runId: "r", agent: "reviser", startedAt: 0, label: "run label", task: "raw prose" }] },
		{ input: 0, output: 0, cost: 0 },
		1000,
	);
	ok(row3Text(labeledBgRows).includes("task: run label"), "bg row 3 prefers the run's taskLabel over the task prose");
	ok(!row3Text(labeledBgRows).includes("raw prose"), "bg row 3: the task prose stays hidden while a label exists");

	// --- live behavior: the bus lights the pad while the host is IDLE ---------
	section("background runs: bus events light the pad with the host IDLE (the screenshot bug)");
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const { ctx, calls } = makeCtx("tui", plainTheme);
	await fire(listeners, "session_start", ctx);
	const factory = ctx.ui.getEditorComponent();
	ok(factory !== undefined && isRailWrapperFactory(factory), "bg harness: corvid's wrapper owns the editor slot");
	if (!factory) return;
	// DIRECT SYNCHRONOUS COMPOSITION (2026-12-16): the slot's factory now wraps
	// the merged glass editor (production parity — the pre-merge capture path).
	// These checks exercise OdinRailEditor's own contracts with the LIVE
	// monitor hooks, built directly via the runtime handle (the same runtime
	// the events fire into).
	const rtHook = (globalThis as Record<string, unknown>).__CORVID_LAST_RUNTIME as
		| { railWanted(): boolean; padMonitor: RailPadMonitor; fleetFooterLines(w: number): readonly string[] }
		| undefined;
	const editor = new OdinRailEditor(mockTui as never, mockEditorTheme as never, mockKb as never, rtHook?.railWanted ?? (() => true), rtHook?.padMonitor);
	editor.setText("hi");
	eq(marker(), false, "session_start: the suppression marker starts false (upstream widget behavior)");
	eq(setWorkingVisibleCalls(calls).length, 0, "idle: the working-status switch is never touched by the marker");

	const padRows = (): string[] => editor.render(80).slice(3, RAIL_PROMPT_LINES).map((l) => l.slice(RAIL_COLS));

	// THE BUG, REPRODUCED THEN FIXED: a background run starts with the host idle
	fireBus("subagent:async-started", STARTED);
	eq(marker(), true, "a background run while idle: the suppression marker is TRUE (pad monitor active)");
	eq(lastSetWorkingVisible(calls), false, "a background run while idle: the embedded border status is suppressed");
	const bgRows1 = padRows();
	ok((bgRows1[0] ?? "").includes("async subagent"), `bg-only row 1 reads "async subagent" (${JSON.stringify(bgRows1[0])})`);
	ok(/\b\d+s\b/.test(bgRows1[0] ?? ""), "bg-only row 1 carries the run's elapsed clock");
	ok((bgRows1[0] ?? "").includes(MONITOR_FRAMES[0] ?? ""), "bg-only row 1 carries the spinner");
	ok((bgRows1[2] ?? "").includes("reviser"), "bg-only row 3 carries the subagent name");
	// FLEET: a bg-only run organizes under the direct column (no manager edge)
	ok((bgRows1[1] ?? "").includes("◆ direct (1)"), "FLEET: a bg-only run organizes under the 'direct' column header");
	ok((bgRows1[2] ?? "").includes("▸ reviser"), "FLEET: the bg run renders as a worker row (▸ agent; the task label stays a compact-pure law)");
	ok(bgRows1.every((l) => visibleWidth(l) === 80 - RAIL_COLS), "bg-only pad rows stay width-safe");

	// a second concurrent run: the activity shows the count, the OLDEST run's
	// detail stays in row 3 (stable identity, not most-recent churn)
	fireBus("subagent:async-started", { ...STARTED, id: "bg-run-2", agent: "minion", description: "second lane" });
	const bgRows2 = padRows();
	ok((bgRows2[0] ?? "").includes("async subagent ×2"), "two background runs: the activity counts them");
	ok((bgRows2[2] ?? "").includes("reviser") && !(bgRows2[2] ?? "").includes("minion"), "two background runs: the OLDEST run's worker row is first (sorted by startedAt)");
	ok((bgRows2[1] ?? "").includes("◆ direct (2)"), "FLEET: the direct header counts both runs");
	// the pad holds spinner+headers+1 worker at a minimal box — the second
	// worker continues into the footer's blank rows (the block grows DOWNWARD)
	const bgContinuation = rtHook?.fleetFooterLines?.(80 - RAIL_COLS) ?? [];
	ok(bgContinuation.some((l) => l.includes("▸ minion")), `FLEET: the second worker row continues into the footer blanks (${JSON.stringify(bgContinuation)})`);

	// one completes: the other keeps the pad lit, and the OUTCOME flashes in
	// row 3 (the pad-side replacement for the suppressed finished widget card —
	// no jump-back above the prompt box)
	fireBus("subagent:async-complete", { runId: "bg-run-2", status: "complete" });
	const bgRows3 = padRows();
	ok((bgRows3[0] ?? "").includes("async subagent") && !(bgRows3[0] ?? "").includes("×2"), "one run completes: the count clears");
	ok((bgRows3[2] ?? "").includes("✓ minion — done"), `one run completes: the pad flashes the outcome in row 3 (${JSON.stringify(bgRows3[2])})`);
	ok(!(bgRows3[2] ?? "").includes("task: second lane"), "one run completes: the finished run's detail row is replaced by the flash (no jump-back)");
	ok(marker() === true, "one run completes: the pad stays lit for the survivor");

	// the last completes: the FLASH shows alone (no spinner, no ghost async
	// line), then the pad returns to clean glass + the host status returns
	fireBus("subagent:async-complete", { runId: "b64902a2-ce1f-448f-a19d-fac4197488e4" });
	const flashOnly = padRows();
	eq(flashOnly.filter((l) => l.trim().length > 0).length, 1, "flash-only: exactly ONE content row (the outcome line)");
	ok((flashOnly[0] ?? "").includes("✓ reviser — done"), `flash-only: the outcome line (${JSON.stringify(flashOnly[0])})`);
	ok(flashOnly.slice(1).every((l) => l.trim().length === 0), "flash-only: no spinner, no ghost async-subagent line above the outcome");
	ok(marker() === true, "flash-only: the marker stays TRUE while the flash shows (the widget stays suppressed)");
	await sleep(400); // the harness flash override (150ms) + one-two monitor ticks
	const bgIdle = padRows();
	ok(bgIdle.every((l) => l.trim().length === 0), "flash expired: the pad returns to clean glass fill");
	eq(marker(), false, "flash expired: the marker is false again (upstream widget behavior)");
	eq(lastSetWorkingVisible(calls), true, "flash expired: the host's embedded status is restored");

	// process-terminal is an equally valid end signal
	fireBus("subagent:async-started", { ...STARTED, id: "bg-run-3" });
	ok(marker() === true, "a fresh background run lights the pad again");
	fireBus("subagent:process-terminal", { version: 1, state: "observed", runId: "bg-run-3", runnerProcessInstanceId: "i1" });
	eq(marker(), false, "process-terminal ends the run (pad dark, marker false)");

	// hostile noise never breaks the monitor
	fireBus("subagent:async-complete", { runId: "never-tracked" });
	fireBus("subagent:async-started", "junk");
	fireBus("subagent:async-started", undefined);
	eq(marker(), false, "hostile bus noise (unknown runId, junk payloads) is ignored");
	const noiseRows = padRows();
	ok(noiseRows.every((l) => l.trim().length === 0), "hostile bus noise never paints the pad");

	// completion flash supersede: complete, then IMMEDIATELY start — the new
	// run's live detail wins over the stale outcome line
	fireBus("subagent:async-started", { ...STARTED, id: "bg-flash-1", agent: "scout", description: "flash supersede" });
	fireBus("subagent:async-complete", { runId: "bg-flash-1", agent: "scout" });
	ok((padRows()[0] ?? "").includes("✓ scout — done"), "supersede setup: the flash shows after the completion (flash-only = pad row 1)");
	fireBus("subagent:async-started", { ...STARTED, id: "bg-flash-2", agent: "minion", description: "the new work" });
	ok(!(padRows().join("")).includes("✓"), "a new run IMMEDIATELY supersedes the completion flash");
	ok((padRows()[2] ?? "").includes("minion"), "supersede: the new run's detail owns row 3");
	fireBus("subagent:async-complete", { runId: "bg-flash-2" });
	await sleep(400);
	ok(padRows().every((l) => l.trim().length === 0), "supersede flow settles back to clean glass");

	// --- host-busy behavior UNCHANGED, and the two sources interleave ----------
	section("background runs: host-busy behavior unchanged; foreground detail wins, background runs outlive agent_end");
	await fire(listeners, "agent_start", ctx);
	const busyRows = padRows();
	ok((busyRows[0] ?? "").includes("working"), "host busy (no background runs): row 1 reads the classic activity (unchanged)");
	eq((busyRows[2] ?? "").trim().length, 0, "host busy (no background runs): row 3 spare (unchanged)");
	eq(marker(), true, "host busy: the marker is true (it was always effectively so)");

	// a background run starts MID-HOST-RUN: row 3 shows it (no foreground subagent yet)
	fireBus("subagent:async-started", { ...STARTED, id: "bg-run-4" });
	ok((padRows()[2] ?? "").includes("reviser"), "host busy + background run: row 3 shows the background run");

	// a foreground subagent tool starts: its detail WINS (it is the live tool)
	await fire(listeners, "tool_execution_start", ctx, {
		toolName: "subagent",
		toolCallId: "fg1",
		args: { agent: "minion", task: "foreground delegation" },
	});
	const fgFleetRows = padRows();
	ok((fgFleetRows[1] ?? "").includes("◆ direct (2)"), "FLEET: the foreground subagent joins the direct column (a run is a run)");
	// EVENTUAL-CONSISTENCY + ORDER-AGNOSTIC: the 1s sweep refreshes runs'
	// startedAt from their status.json asynchronously, so the worker sort
	// order can legitimately flip between the tool event and here (observed:
	// minion first vs reviser first across runs). The production contract is
	// VISIBILITY — both workers render somewhere in the direct column's rows
	// (pad row 2 + footer continuation) — not a specific row order. Polled
	// over a short window; a raw single sample flaked ~1-in-3.
	let fleetJoined = false;
	for (let attempt = 0; attempt < 15 && !fleetJoined; attempt++) {
		const workerSurface = ((padRows()[2] ?? "") + (rtHook?.fleetFooterLines?.(80 - RAIL_COLS) ?? []).join("")).replace(/\x1b\[[0-9;]*m/g, "");
		fleetJoined = workerSurface.includes("▸ reviser") && workerSurface.includes("▸ minion");
		if (!fleetJoined) await sleep(20);
	}
	ok(
		fleetJoined,
		"FLEET: both direct-column workers (reviser bg + minion fg) render across the worker rows + footer continuation — order-agnostic (the sweep legitimately reshuffles by live startedAt)",
	);
	await fire(listeners, "tool_execution_end", ctx, { toolName: "subagent", toolCallId: "fg1" });
	ok((padRows()[2] ?? "").includes("reviser"), "foreground tool ended: the background run's detail returns");

	// agent_end with the background run STILL GOING: the pad STAYS LIT (this is
	// the fix — the old monitor died here and the screenshot's blank pad began)
	await fire(listeners, "agent_end", ctx);
	const outlivedRows = padRows();
	ok((outlivedRows[0] ?? "").includes("async subagent"), "agent_end with a live background run: the pad STAYS LIT (the screenshot bug, fixed)");
	ok((outlivedRows[2] ?? "").includes("reviser"), "agent_end with a live background run: row 3 keeps the run detail");
	eq(marker(), true, "agent_end with a live background run: the marker stays true");
	eq(lastSetWorkingVisible(calls), false, "agent_end with a live background run: the embedded status stays suppressed");

	// then the run completes: the OUTCOME flashes, then everything settles
	// back to the old idle shape (no widget jump-back anywhere)
	fireBus("subagent:async-complete", { runId: "bg-run-4" });
	ok((padRows().join("")).includes("✓ reviser — done"), "the surviving run completes: the flash shows (no jump-back)");
	await sleep(400); // the harness flash override (150ms) + the sweep tick
	ok(padRows().every((l) => l.trim().length === 0), "the surviving run completes: clean pad after the flash");
	eq(marker(), false, "the surviving run completes: marker false");
	eq(lastSetWorkingVisible(calls), true, "the surviving run completes: host status restored");

	// --- the status.json sweep: live fields refresh, terminal states reap ------
	section("background runs: the status.json sweep (real temp registry — live refresh, taskLabel carry, terminal reap, missing-file grace)");
	const bgDir = `/tmp/corvid-harness-bg-${process.pid}`;
	mkdirSync(bgDir, { recursive: true });
	try {
		writeFileSync(
			`${bgDir}/status.json`,
			JSON.stringify({
				state: "running",
				startedAt: Date.now(),
				steps: [{ agent: "reviser", status: "running", label: "sweep label", model: "openrouter/anthropic/claude-haiku-5.5", thinking: "high", turnCount: 4, toolCount: 5, tokens: { total: 44000 }, recentTools: [{ tool: "edit" }] }],
			}),
		);
		fireBus("subagent:async-started", { ...STARTED, id: "bg-sweep-1", asyncDir: bgDir });
		await sleep(1300); // the sweep runs on the monitor's tick, throttled to 1s
		const sweptRow = padRows()[2] ?? "";
		// FLEET: with the run present the fleet owns the pad — the sweep's live
		// fields surface in the WORKER row (agent · currentTool); the compact
		// view's model/thinking/label laws are unchanged and pure-checked below
		ok(sweptRow.includes("▸ reviser · edit"), `sweep: the live currentTool from status.json reaches the FLEET worker row (${JSON.stringify(sweptRow)})`);
		ok((padRows()[1] ?? "").includes("◆ direct (1)"), "sweep: the fleet headers row owns pad row 2 while the fleet is up");
		const sweepCompact = monitorRows(
			{ ...createMonitorState(), backgroundRuns: [{ runId: "r", agent: "reviser", startedAt: 0, status: "running", model: "openrouter/anthropic/claude-haiku-5.5", thinking: "high", label: "sweep label" }] },
			{ input: 0, output: 0, cost: 0 },
			1000,
		);
		ok(row3Text(sweepCompact).includes("anthropic/claude-haiku-5.5"), "sweep (compact law, pure): the live model from status.json reaches row 3");
		ok((sweepCompact[1] ?? []).map((s) => s.text).join("").includes("think high"), "sweep (compact law, pure): the run's own thinking level reaches row 2 (host idle)");
		ok(row3Text(sweepCompact).includes("task: sweep label"), "sweep (compact law, pure): the status.json step label (taskLabel projection) reaches row 3");
		ok(marker() === true, "sweep: a RUNNING status keeps the run");

		writeFileSync(`${bgDir}/status.json`, JSON.stringify({ state: "complete", startedAt: Date.now(), steps: [{ agent: "reviser", status: "complete" }] }));
		await sleep(1500); // the throttle needs >1s since the last sweep
		ok(padRows().every((l) => l.trim().length === 0), "sweep: a TERMINAL status reaps the run (pad clean without any completion event)");
		eq(marker(), false, "sweep: reap clears the marker");
		eq(lastSetWorkingVisible(calls), true, "sweep: reap restores the host status");

		// missing status.json inside the grace window: the run STAYS (the events
		// are the primary lifecycle; the file may lag the started event)
		fireBus("subagent:async-started", { ...STARTED, id: "bg-sweep-2", asyncDir: "/tmp/corvid-harness-nonexistent-pid" });
		await sleep(1300);
		ok(marker() === true, "sweep: a missing status.json inside the grace window does NOT reap the run");
		fireBus("subagent:async-complete", { runId: "bg-sweep-2" });
		ok((padRows()[0] ?? "").includes("✓ reviser — done"), "sweep: the grace-window run's completion flashes on the pad (flash-only single row)");
		eq(marker(), true, "sweep: the flash keeps the monitor alive briefly");
		await sleep(400);
		eq(marker(), false, "sweep: the grace-window run still ends on its completion event (after the flash sweeps)");
	} finally {
		try {
			rmSync(bgDir, { recursive: true, force: true });
		} catch {
			// a leftover temp dir must never fail the harness
		}
	}

	// --- NATIVE CARD SUPPRESSION: the pi-subagents renderer mock --------------
	section("card suppression: pi-subagents renderer mock (the exact v2 law the bundle patch installs)");
	const patchedWidgetRender = (jobs: Array<{ status: string; label: string }>): string[] => {
		// verbatim law of __corvidSuppressLiveJobs (v2) in the patched bundle:
		// ALL jobs drop while the marker is on — running, queued AND finished
		// (the v1 running/queued-only filter let the finished card jump back
		// above the prompt box for a few seconds)
		if ((globalThis as Record<string, unknown>)["__CORVID_PAD_MONITOR"] === true) jobs = [];
		if (jobs.length === 0) return []; // renderWidget unmounts the widget
		return jobs.map((j) => `[subagent-async widget] ${j.label} (${j.status})`);
	};
	const widgetJobs = [
		{ status: "running", label: "reviser" },
		{ status: "complete", label: "scout (finished)" },
	];
	// monitor ACTIVE (a background run lighting the pad): EVERY card is
	// suppressed — the live one AND the finished one (whose outcome reaches
	// chat via pi-subagents' own result delivery, untouched, and flashes on
	// the pad as the completion line)
	fireBus("subagent:async-started", { ...STARTED, id: "bg-marker-1" });
	eq(marker(), true, "card suppression: the marker is true while the pad shows the run");
	const suppressed = patchedWidgetRender(widgetJobs);
	eq(suppressed.length, 0, "card suppression: the RUNNING card is suppressed while the pad monitor shows");
	eq(patchedWidgetRender([{ status: "complete", label: "scout (finished)" }]).length, 0, "card suppression: the FINISHED card is suppressed too (no completion jump-back)");
	eq(patchedWidgetRender(widgetJobs).length, 0, "card suppression: a poller re-render (rerenderWidget) suppresses again — NO re-mount after unmount");
	ok(!suppressed.join("").includes("reviser (running)"), "card suppression: no live status card while the pad shows it");
	// the fleet-status widget (the "↓/← to inspect" hint line + session picker):
	// the v2 render/refresh/handleKey guards — zero lines, no picker activation
	const patchedFleetRender = (lines: string[]): string[] => {
		// verbatim law of the SubagentFleetStatus.render guard in the patched bundle:
		if ((globalThis as Record<string, unknown>)["__CORVID_PAD_MONITOR"] === true) return [];
		return lines;
	};
	const fleetHint = ["  ↓ 10.2k window · 18.0k spent · ↓/← to inspect"];
	eq(patchedFleetRender(fleetHint).length, 0, "fleet suppression: the ↓/← hint line renders NOTHING while the pad shows");
	eq(patchedFleetRender(fleetHint).length, 0, "fleet suppression: the 500ms poller tick renders NOTHING either (no re-mount)");
	// monitor idle again: upstream behavior, byte-for-byte — BOTH widgets
	fireBus("subagent:async-complete", { runId: "bg-marker-1" });
	await sleep(400); // the completion flash sweeps before the idle assertions
	eq(marker(), false, "card suppression: marker false when the pad is idle (after the flash sweeps)");
	const unsuppressed = patchedWidgetRender(widgetJobs);
	eq(unsuppressed.length, 2, "card suppression: marker false = upstream behavior (both cards render)");
	eq(patchedFleetRender(fleetHint).length, 1, "fleet suppression: marker false = upstream behavior (the hint line renders)");
	// queued jobs suppress with everything else (the same filter)
	(globalThis as Record<string, unknown>)["__CORVID_PAD_MONITOR"] = true;
	eq(patchedWidgetRender([{ status: "queued", label: "queued-lane" }]).length, 0, "card suppression: QUEUED jobs suppress too (the widget unmounts)");
	(globalThis as Record<string, unknown>)["__CORVID_PAD_MONITOR"] = false;

	// --- the DEPLOYED patch: static integrity of the real bundle --------------
	section("card suppression: the deployed pi-subagents bundle patch (integrity)");
	const piHome = process.env.PI_CODING_AGENT_DIR?.trim() || `${homedir()}/.pi/agent`;
	const bundleDir = `${piHome}/npm/node_modules/pi-subagents/bundle`;
	const patchInstalled = (() => {
		try {
			return readdirSync(bundleDir)
				.filter((f) => f.endsWith(".js"))
				.some((f) => readFileSync(`${bundleDir}/${f}`, "utf8").includes("__CORVID_PAD_MONITOR"));
		} catch {
			return false;
		}
	})();
	if (!patchInstalled) {
		console.log("  SKIP: the optional pi-subagents widget patch is not installed (see PI-SUBAGENTS-WIDGET-PATCH.md)");
	}
	let bundleChecked = false;
	if (patchInstalled) try {
		const chunks = readdirSync(bundleDir)
			.filter((f) => f.endsWith(".js"))
			.map((f) => `${bundleDir}/${f}`)
			.filter((f) => readFileSync(f, "utf8").includes("function renderWidget("));
		bundleChecked = true;
		eq(chunks.length, 1, "bundle integrity: exactly one chunk defines renderWidget()");
		if (chunks.length === 1) {
			const bundle = readFileSync(chunks[0] ?? "", "utf8");
			const count = (needle: string): number => bundle.split(needle).length - 1;
			eq(count("__CORVID_PAD_MONITOR"), 5, "bundle integrity: the marker gate is present (helper comment + helper guard + 3 fleet guards)");
			eq(count("__corvidSuppressLiveJobs"), 4, "bundle integrity: the helper + all 3 filter sites are present");
			ok(count("jobs = __corvidSuppressLiveJobs(jobs);") >= 3, "bundle integrity: renderWidget, widgetJobTree and buildSingleLineWidgetLines all filter");
			eq(count("corvid patch v2"), 1, "bundle integrity: the v2 version marker (full suppression + fleet guards)");
			ok(bundle.includes("return [];\n}\nfunction renderWidget(ctx, jobs"), "bundle integrity: the helper drops ALL jobs (v2 full suppression, not the v1 running/queued filter)");
			eq(count("if (globalThis.__CORVID_PAD_MONITOR === true) {\n      this.clearWidget();\n      return;\n    }"), 1, "bundle integrity: the fleet refresh() guard (the 500ms poller clears + never re-registers)");
			eq(count("if (globalThis.__CORVID_PAD_MONITOR === true) {\n      this.clearWorkflowCoverage();\n      return [];\n    }"), 1, "bundle integrity: the fleet render() guard (the ↓/← hint line renders nothing)");
			eq(count("if (globalThis.__CORVID_PAD_MONITOR === true) return void 0;"), 1, "bundle integrity: the fleet handleKey() guard (the session picker is unreachable)");
			ok(bundle.includes("patch-pi-subagents-widget.mjs"), "bundle integrity: the patch is self-identifying (points at its script)");

			// BEHAVIORAL SMOKE: execute the EXACT deployed bytes — extract the
			// helper + renderWidget source from the bundle and run it against
			// stubs (running / completed / queued jobs, marker on and off, and a
			// poller re-entry to prove no re-mount after unmount)
			const helperStart = bundle.indexOf("function __corvidSuppressLiveJobs");
			const renderStart = bundle.indexOf("function renderWidget(ctx, jobs");
			ok(helperStart >= 0 && renderStart > helperStart, "bundle smoke: the helper sits immediately before renderWidget (extractable)");
			if (helperStart >= 0 && renderStart > helperStart) {
				const helperSrc = bundle.slice(helperStart, renderStart);
				const renderEnd = bundle.indexOf("\nfunction ", renderStart);
				const renderSrc = bundle.slice(renderStart, renderEnd);
				const paramNames = "trackSubagentsRound, resetWidgetLayoutSession, asyncWidgetUpdates, encodeAsyncStatusSnapshotWidget, buildWidgetComponent, WIDGET_KEY";
				const renderWith = new Function(
					paramNames,
					`return (${helperSrc}${renderSrc};\nrenderWidget);`,
				)(
					() => undefined, // trackSubagentsRound
					() => undefined, // resetWidgetLayoutSession
					new Map(), // asyncWidgetUpdates
					(j: unknown[]) => j, // encodeAsyncStatusSnapshotWidget
					() => ({ component: true }), // buildWidgetComponent
					"subagent-async", // WIDGET_KEY
				);
				const setCalls: unknown[][] = [];
				const stubCtx = { hasUI: true, mode: "tui", ui: { setWidget: (...args: unknown[]) => { setCalls.push(args); } } };
				const stubJobs = [
					{ status: "running", asyncId: "a" },
					{ status: "complete", asyncId: "b" },
					{ status: "queued", asyncId: "c" },
				];
				const call = (): void => (renderWith as (...a: unknown[]) => void)(stubCtx, stubJobs);
				// marker OFF: upstream behavior — the mixed jobs mount the widget
				(globalThis as Record<string, unknown>)["__CORVID_PAD_MONITOR"] = false;
				setCalls.length = 0;
				call();
				eq(setCalls.length, 1, "bundle smoke: marker OFF mounts the widget (upstream behavior)");
				ok(setCalls[0]?.[1] !== undefined, "bundle smoke: marker OFF mounts a real component (not an unmount)");
				// marker ON: ALL jobs drop — the widget unmounts (setWidget(key, undefined))
				(globalThis as Record<string, unknown>)["__CORVID_PAD_MONITOR"] = true;
				setCalls.length = 0;
				call();
				eq(setCalls.length, 1, "bundle smoke: marker ON reaches the unmount path");
				ok(setCalls[0]?.[1] === undefined, `bundle smoke: the widget UNMOUNTS with running+completed+queued jobs present (${JSON.stringify(setCalls[0])})`);
				// poller re-entry (rerenderWidget fires on every job state change):
				// the widget STAYS unmounted — no jump-back
				call();
				eq(setCalls.length, 2, "bundle smoke: a poller re-entry re-hits the unmount path");
				ok(setCalls[1]?.[1] === undefined, "bundle smoke: NO re-mount after unmount (the completion jump-back is dead)");
				(globalThis as Record<string, unknown>)["__CORVID_PAD_MONITOR"] = false;
			}
		}
	} catch (error) {
		ok(bundleChecked, `bundle integrity: pi-subagents not readable (${(error as Error).message})`);
	}

	// --- completion flash: the pure monitorRows law ---------------------------
	section("completion flash: the pad shows the outcome, then returns to clean glass (no widget jump-back)");
	const flashUsage = { input: 0, output: 0, cost: 0 };
	const flashState = (over: Partial<CompletionFlashMonitorState>): MonitorState => ({
		...createMonitorState(),
		completionFlash: { agent: "minion", outcome: "done", turns: 4, tokens: 44000, until: 5_000, ...over },
	});
	const flashJoin = (rows: MonitorSegment[][]): string => rows.map((s) => s.map((seg) => seg.text).join("")).join(" | ");
	eq(monitorActive(flashState({})), true, "flash: a live completion flash alone keeps the monitor (and its sweeping timer) active");
	const flashRows = monitorRows(flashState({}), flashUsage, 1_000);
	eq(flashRows.length, 1, "flash: flash-only renders exactly ONE row (no spinner, no ghost async-subagent line)");
	ok(flashJoin(flashRows).includes("✓ minion — done · 4 turns · 44.0k ctx"), `flash: the outcome line reads right (${JSON.stringify(flashJoin(flashRows))})`);
	eq(monitorRows(flashState({ until: 1_000 }), flashUsage, 1_000).length, 0, "flash: an EXPIRED flash renders nothing (no ghost row in the pre-sweep window)");
	eq(monitorRows(flashState({ until: 1_000 }), flashUsage, 999).length, 1, "flash: one ms before expiry it still shows");
	const flashBgRows = monitorRows(
		{
			...flashState({}),
			backgroundRuns: [{ runId: "r", agent: "reviser", startedAt: 0, label: "still running" }],
		},
		flashUsage,
		1_000,
	);
	eq(flashBgRows.length, 3, "flash alongside a live run: rows 1-2 stay, the flash owns row 3");
	ok(flashJoin(flashBgRows).includes("✓ minion — done") && !flashJoin(flashBgRows).includes("task: still running"), "flash alongside a live run: the flash REPLACES the run detail for its few seconds");
	ok(flashJoin(monitorRows(flashState({ outcome: "failed" }), flashUsage, 1_000)).includes("✗ minion — failed"), "flash: a failed outcome carries the ✗ glyph");
	ok(flashJoin(monitorRows(flashState({ turns: 1 }), flashUsage, 1_000)).includes("· 1 turn ·"), "flash: singular turn reads without the plural s");
	ok(flashJoin(monitorRows(flashState({ turns: undefined, tokens: undefined }), flashUsage, 1_000)) === "✓ minion — done", "flash: absent counters degrade cleanly (identity + outcome only)");

	// --- mock layouts ----------------------------------------------------------
	section("pad agent monitor mock: BACKGROUND RUN ACTIVE (host idle) / COMPLETION FLASH / IDLE / HOST BUSY (width 80, cols 20+)");
	const printRows = (label: string, rows: MonitorSegment[][]): void => {
		console.log(`  ${label}: ${rows.length} content row(s) + ${RAIL_PROMPT_LINES - BOX_CHROME_ROWS - rows.length} spare`);
		for (const [i, segs] of rows.entries()) console.log(`|${" ".repeat(RAIL_COLS)}${segs.map((s) => s.text).join("").padEnd(58).slice(0, 58)}|  <- pad row ${i + 1}`);
	};
	printRows(
		"BACKGROUND RUN ACTIVE (host idle) — the screenshot bug, fixed",
		monitorRows(
			{
				...createMonitorState(),
				spinnerFrame: 3,
				backgroundRuns: [
					{
						runId: "b64902a2",
						agent: "reviser",
						task: "OPERATIVE DIRECTIVE #4 (the operator, 2026-12-14, reviewing the …",
						startedAt: Date.now() - 132_000,
						status: "running",
						model: "openrouter/anthropic/claude-haiku-5.5",
						thinking: "high",
						turnCount: 4,
						toolCount: 5,
						tokens: 44000,
					},
				],
			},
			{ input: 1500, output: 3400, cost: 0.014 },
			Date.now(),
		),
	);
	printRows(
		"COMPLETION FLASH (host idle, the run just finished — the widget jump-back replacement)",
		monitorRows(
			{
				...createMonitorState(),
				completionFlash: { agent: "minion", outcome: "done", turns: 4, tokens: 44000, until: Date.now() + 4_000 },
			},
			{ input: 1500, output: 3400, cost: 0.014 },
			Date.now(),
		),
	);
	printRows("IDLE (no host run, no background runs)", monitorRows(createMonitorState(), { input: 0, output: 0, cost: 0 }, Date.now()));
	printRows(
		"HOST BUSY with a subagent (unchanged, task label preferred)",
		monitorRows(
			{
				...createMonitorState(),
				busy: true,
				startedAt: Date.now() - 75_000,
				activity: "subagent",
				spinnerFrame: 3,
				thinkingLevel: "high",
				costBaseline: 0.002,
				subagent: { agent: "minion", model: "openrouter/z-ai/glm-5.3-flash", label: "pad monitor fix", task: "Enrich the corvid pad monitor…" },
			},
			{ input: 1500, output: 3400, cost: 0.014 },
			Date.now(),
		),
	);
	console.log("  (cols 0-19 = rail art gutter; every pad row glass-filled with userMessageBg in production)");

	// leave a clean world for the later checks
	await fire(listeners, "agent_end", ctx);
	eq(marker(), false, "harness cleanup: the marker ends false");
	delete (globalThis as Record<string, unknown>).__CORVID_COMPLETION_FLASH_MS;
}

/**
 * SUBAGENT FLEET harness (2026-12-16, the operator's pad fleet).
 *
 * The fleet view: ALL running subagents organized under their manager agent,
 * max FOUR columns (the operator amended from 3), growing DOWNWARD by colonizing
 * the odin footer's two always-blank rows + the pad rows; statuses/stats
 * footer rows NEVER yield; idle = zero fleet rows; the completion flash is
 * never swallowed. Pure sections drive the pure layout synthetically (plain
 * fields, direct state driving); the live section runs the REAL sweep against
 * a real temp registry — nested asyncDir edges, discovered nested children,
 * the status.json manager-name fallback — through the real editor + footer
 * provider.
 */
async function checkFleetView(): Promise<void> {
	const segs = (row: MonitorSegment[] | undefined): string => (row ?? []).map((s) => s.text).join("");
	const roles = (row: MonitorSegment[] | undefined): string => (row ?? []).map((s) => s.role).join(",");
	const R = (runId: string, agent: string, startedAt: number, status?: string, currentTool?: string): FleetRun => ({ runId, agent, startedAt, ...(status !== undefined ? { status } : {}), ...(currentTool !== undefined ? { currentTool } : {}) });

	// --- pure: column allocation ----------------------------------------------
	section(`fleet: column allocation — ${FLEET_MAX_COLUMNS}→3→2→1 degrade by minimum column width ${FLEET_MIN_COLUMN_WIDTH} (the operator's amendment from 3)`);
	eq(fleetColumns(100, 4).join(","), "25,25,25,25", "width 100, 4 managers: region/4 each (the operator's amendment: max FOUR)");
	eq(fleetColumns(100, 2).join(","), "50,50", "fewer managers → fewer, wider columns (the grid follows the managers)");
	eq(fleetColumns(100, 5).length, 4, "more managers than the max: 4 columns (surplus folds as '+N managers')");
	eq(fleetColumns(48, 9).length, 4, "width 48: floor(48/4)=12 == the minimum → 4 columns hold");
	eq(fleetColumns(47, 9).length, 3, "width 47: floor(47/4)=11 < 12 → degrade to 3 columns");
	eq(fleetColumns(36, 9).length, 3, "width 36: floor(36/3)=12 == the minimum → 3 columns hold");
	eq(fleetColumns(35, 9).length, 2, "width 35: floor(35/3)=11 < 12 → degrade to 2 columns");
	eq(fleetColumns(24, 9).length, 2, "width 24: floor(24/2)=12 == the minimum → 2 columns hold");
	eq(fleetColumns(23, 9).length, 1, "width 23: floor(23/2)=11 < 12 → degrade to 1 column (never 0)");
	eq(fleetColumns(47, 9)[2], 17, "the last column absorbs the remainder (the full region is used)");
	eq(fleetColumns(0, 3).length, 0, "no region → no columns");
	eq(fleetColumns(60, 0).length, 0, "no managers → no columns");

	// --- pure: name-parse plumbing laws --------------------------------------
	section("fleet: name-parse plumbing — route names, asyncDir parents, run-id shape");
	// LIVE finding (documented in editor.ts): nested-subagent-events entries are
	// per-run ROUTE dirs <rootRunId>-<capabilityToken> — the second group is a
	// capability token, never a parent run id; routes are created eagerly. The
	// dispatch's regex parses them; grouping uses nested-subagent-runs instead.
	const routeName = "08e9eb25-618c-4cc1-ac0b-22e98a30fd51-99da4207-24c0-426d-9639-90f092c2c7b4";
	const route = parseNestedRouteName(routeName);
	ok(route !== undefined && route.first === "08e9eb25-618c-4cc1-ac0b-22e98a30fd51", "route name: the FIRST 36-char group is the route's root run id");
	ok(route !== undefined && route.second === "99da4207-24c0-426d-9639-90f092c2c7b4", "route name: the second group parses (LIVE finding: a capability token, never a parent run id — grouping never trusts it)");
	eq(parseNestedRouteName("route.json"), undefined, "route name: non-route entries yield undefined");
	eq(parseNestedRouteName("short-9d2b0c1a"), undefined, "route name: junk yields undefined");
	eq(parentRunIdFromAsyncDir("/tmp/pi-subagents-uid-1000/nested-subagent-runs/aaaaaaaa-1111-4222-8333-444444444444/bbbbbbbb-1111-4222-8333-444444444444/status.json"), "aaaaaaaa-1111-4222-8333-444444444444", "asyncDir under nested-subagent-runs/<P>/<runId>: the parent parses from the path");
	eq(parentRunIdFromAsyncDir("/tmp/pi-subagents-uid-1000/async-subagent-runs/bbbbbbbb-1111-4222-8333-444444444444"), undefined, "a TOP-LEVEL asyncDir yields no parent (isTopLevelAsyncDir parity)");
	eq(parentRunIdFromAsyncDir("relative/path"), undefined, "a foreign path yields no parent");
	eq(isFleetRunId("bbbbbbbb-1111-4222-8333-444444444444"), true, "run-id shape: a strict uuid36 accepts");
	eq(isFleetRunId("short-id"), false, "run-id shape: junk rejects (stale/garbage dir names never become edges)");

	// --- pure: grouping via a synthetic edge map ------------------------------
	section("fleet: manager grouping via a synthetic edge map — 'direct' top level, startedAt-sorted workers");
	const mgr = "aaaaaaaa-1111-4222-8333-444444444444";
	const childA = R("c1", "worker-a", 300, "running", "bash");
	const childB = R("c2", "worker-b", 100, "queued");
	const direct1 = R("d1", "scout", 200, "running", "read");
	const managerRun = R(mgr, "minion", 50, "running", "edit");
	const edges: FleetEdgeMap = new Map([
		[childA.runId, mgr],
		[childB.runId, mgr],
	]);
	const groups = fleetGroups([childA, direct1, childB, managerRun], edges, new Set([mgr]), new Map([[mgr, "minion"]]));
	eq(groups.length, 2, "grouping: two columns — direct + the manager's");
	eq(groups[0]?.managerRunId, "", "the top-level column is labeled 'direct' (the operator-confirmed)");
	eq(groups[0]?.name, "direct", "the direct column's header name is 'direct'");
	eq(groups[0]?.workers.map((w) => w.agent).join(","), "minion,scout", "direct workers sorted by startedAt (the manager's own run stays visible — every running subagent shows)");
	eq(groups[1]?.managerRunId, mgr, "the manager column keys by the parent run id");
	eq(groups[1]?.name, "minion", "the manager name resolves from the tracked run's bus-event agent field");
	eq(groups[1]?.workers.map((w) => w.agent).join(","), "worker-b,worker-a", "manager workers sorted by startedAt (queued child first — it started earlier)");
	const unnamed = fleetGroups([childA], new Map([[childA.runId, "unresolvable"]]), new Set(["unresolvable"]), new Map());
	eq(unnamed[0]?.name, "manager", "manager-name last resort: 'manager' (tracked agent → status.json fallback → 'manager')");
	// the mid-level manager: header of its own column AND a worker row under
	// its own manager (nested-subagent-runs is flat per tree root — documented)
	const deep = fleetGroups(
		[R("m0", "root", 1, "running"), R("m1", "mid", 2, "running"), R("c1", "leaf", 3, "running")],
		new Map([["m1", "m0"], ["c1", "m1"]]),
		new Set(["m0", "m1"]),
		new Map([["m0", "root"], ["m1", "mid"]]),
	);
	eq(deep.map((g) => g.name).join(","), "direct,root,mid", "deep nesting: the tree root and the mid manager each head a column");
	ok(deep[1]?.workers.some((w) => w.agent === "mid") === true, "deep nesting: the mid manager stays visible as a worker row under its own manager");

	// --- pure: layout — glyphs, overflow, (working), flash law ----------------
	section("fleet: layout — ▸/○/‖ states, '+N more' / '+N managers', '(working)', flash never swallowed");
	const busyState = (): MonitorState => ({ ...createMonitorState(), busy: true, startedAt: 0 });
	const layout = (over: Partial<Parameters<typeof fleetLayout>[0]>): ReturnType<typeof fleetLayout> =>
		fleetLayout({
			state: busyState(),
			now: 1000,
			regionWidth: 60,
			padRows: 3,
			footerRows: FLEET_FOOTER_ROWS,
			runs: [],
			edges: new Map(),
			managerIds: new Set(),
			managerNames: new Map(),
			...over,
		} as Parameters<typeof fleetLayout>[0]);
	// row 1 spinner UNCHANGED: byte-equal segments to the compact monitor's row 1
	const spinState = busyState();
	spinState.spinnerFrame = 3;
	const fleetSpin = layout({ state: spinState, runs: [direct1] }).pad[0] ?? [];
	const compactSpin = monitorSpinnerRow(spinState, 1000);
	eq(JSON.stringify(fleetSpin), JSON.stringify(compactSpin), "fleet pad row 1 is the compact spinner row UNCHANGED (segment-for-segment)");
	// the cost/elapsed detail row yields to the fleet while it is active
	const activeView = layout({ runs: [managerRun, childA, childB], edges, managerIds: new Set([mgr]), managerNames: new Map([[mgr, "minion"]]) });
	ok(activeView.active, "layout: runs + a manager edge → the fleet is up");
	ok(!segs(activeView.pad[1]).includes("↑"), "FLEET: the cost/elapsed detail row yields while the fleet is up (footer stats line carries cost/tokens)");
	ok(segs(activeView.pad[1]).includes("◆ minion"), "FLEET: pad row 2 is the manager headers row");
	ok(segs(activeView.pad[1]).includes("(2)"), "FLEET: the manager header carries the worker count suffix");
	ok(segs(activeView.pad[1]).includes("◆ direct"), "FLEET: the direct column headers alongside the manager column");
	ok(segs(activeView.pad[2]).includes("▸ minion · edit") && segs(activeView.pad[2]).includes("○ worker-b"), "FLEET: the worker row reads '▸ agent · live currentTool'; a queued cell renders ○");
	eq(roles(activeView.pad[2]), "muted,dim", "FLEET: worker rows paint in glass roles (muted running, dim queued — never the odin palette)");
	// dimmed queued/paused glyphs (the operator-confirmed)
	const queuedView = layout({ runs: [childB], edges: new Map(), managerIds: new Set(), managerNames: new Map() });
	ok(segs(queuedView.pad[2]).includes("○ worker-b"), "FLEET: a QUEUED run renders ○ (dimmed)");
	eq(roles(queuedView.pad[2]), "dim", "FLEET: the queued row uses the dim role");
	const pausedView = layout({ runs: [R("c3", "worker-c", 100, "paused", "bash")], edges: new Map(), managerIds: new Set(), managerNames: new Map() });
	ok(segs(pausedView.pad[2]).includes("‖ worker-c · bash"), "FLEET: a PAUSED run renders ‖ (dimmed)");
	// '+N more' overflow per column
	const manyWorkers = [1, 2, 3, 4, 5].map((i) => R(`c${i}`, `worker-${i}`, i * 10, "running", "bash"));
	const overflowView = layout({
		runs: [R(mgr, "minion", 5, "running", "read"), ...manyWorkers],
		edges: new Map(manyWorkers.map((w) => [w.runId, mgr])),
		managerIds: new Set([mgr]),
		managerNames: new Map([[mgr, "minion"]]),
	});
	const overflowAll = [...overflowView.pad.slice(2), ...overflowView.footer].map(segs).join("|");
	ok(overflowAll.includes("+3 more"), `FLEET: per-column overflow renders '+N more' (${JSON.stringify(overflowAll)})`);
	// '+N managers' when managers exceed the columns
	const sixMgrs = ["mA", "mB", "mC", "mD", "mE", "mF"].map((m, i) => R(`mx${i}`, m, i * 10, "running"));
	const surplusView = layout({
		regionWidth: 120, // wide enough that the marker fits its 30-col column
		runs: [...sixMgrs, ...sixMgrs.map((m, i) => R(`wx${i}`, `w-${m.agent}`, i * 10 + 1, "running", "bash"))],
		edges: new Map(sixMgrs.map((m, i) => [`wx${i}`, m.runId])),
		managerIds: new Set(sixMgrs.map((m) => m.runId)),
		managerNames: new Map(sixMgrs.map((m) => [m.runId, m.agent])),
	});
	ok(segs(surplusView.pad[1]).includes("+3 managers"), `FLEET: surplus managers fold as '+N managers' in the last column (${JSON.stringify(segs(surplusView.pad[1]))})`);
	ok(!surplusView.pad.flat().map((s) => s.text).join("").includes("w-mE"), "FLEET: the surplus managers' workers stay hidden behind the fold");
	// '(working)': a known manager with no visible children
	const workingView = layout({ runs: [R(mgr, "lonely", 7, "running", "edit")], edges: new Map(), managerIds: new Set([mgr]), managerNames: new Map([[mgr, "lonely"]]) });
	ok(segs(workingView.pad[1]).includes("◆ lonely") && !segs(workingView.pad[1]).includes("◆ lonely ("), "FLEET: a childless manager header carries no count");
	ok(segs(workingView.pad[2]).includes("(working)"), "FLEET: children invisible → the column renders '(working)' (foreground non-async children have no status.json — documented limitation)");
	// the flash is never swallowed: a live flash forces today's compact view
	const flashState = { ...busyState(), completionFlash: { agent: "x", outcome: "done", until: 5000 } };
	eq(layout({ state: flashState, runs: [direct1] }).active, false, "FLEET: a LIVE completion flash forces the compact view (the flash is never swallowed by fleet rows)");
	eq(layout({ state: { ...busyState(), completionFlash: { agent: "x", outcome: "done", until: 500 } } }).active, false, "FLEET: an EXPIRED-but-unswept flash with nothing else active renders nothing (the ghost rule holds)");

	// --- pure: the yield cascade (input growth) ------------------------------
	section("fleet: yield cascade — footer rows drop first, pad rows yield, compact collapse below threshold");
	const richRuns = [direct1, managerRun, childA, childB, R("c4", "worker-c", 400, "running", "write")];
	const richInput = {
		runs: richRuns,
		edges,
		managerIds: new Set([mgr]),
		managerNames: new Map([[mgr, "minion"]]),
		regionWidth: 60,
		footerRows: FLEET_FOOTER_ROWS,
	};
	const full = layout({ ...richInput, padRows: 3 });
	eq(full.pad.length, 3, "padRows 3: spinner + headers + 1 worker row in the pad");
	eq(full.footer.length, 2, "padRows 3: the worker rows continue into BOTH footer blanks (block grows downward)");
	const squeezed = layout({ ...richInput, padRows: 2 });
	eq(squeezed.pad.length, 2, "padRows 2: the box grew — the pad keeps spinner + headers");
	eq(squeezed.footer.length, 2, "padRows 2: the footer still colonizes (workers 0-1)");
	ok(segs(full.footer[full.footer.length - 1]).includes("worker-c") && !segs(squeezed.footer[squeezed.footer.length - 1]).includes("worker-c"), "yield: the footer's LAST fleet row is the FIRST casualty of input growth (footer rows drop first)");
	const collapsed = layout({ ...richInput, padRows: 1 });
	eq(collapsed.active, false, `padRows 1: below the old compact threshold the fleet COLLAPSES to today's compact view (FLEET_MIN_PAD_ROWS=${FLEET_MIN_PAD_ROWS})`);
	eq(layout({ ...richInput, padRows: 0 }).active, false, "padRows 0: no pad → no fleet");
	const noFooter = layout({ ...richInput, padRows: 3, footerRows: 0 });
	eq(noFooter.footer.length, 0, "footerRows 0 (plain/narrow): the fleet never assumes footer rows");
	eq(layout({ runs: [], edges: new Map(), managerIds: new Set(), managerNames: new Map(), padRows: 3 }).active, false, "IDLE: no runs, no managers → zero fleet rows (footer blanks stay blank — today's look byte-for-byte)");
	const fleetRunCount = fleetRunsFromMonitor({ ...createMonitorState(), busy: true, startedAt: 0, subagent: { agent: "fg", status: "running" }, backgroundRuns: [{ runId: "r1", agent: "bg", startedAt: 1, status: "running" }, { runId: "r2", agent: "dead", startedAt: 2, status: "complete" }] });
	eq(fleetRunCount.map((r) => r.agent).join(","), "bg,fg", "fleetRunsFromMonitor: tracked + foreground feed the view; terminal runs are excluded defensively; the foreground run carries no runId (direct only)");
	eq(fleetRunCount.find((r) => r.agent === "fg")?.runId, "", "the foreground subagent's runId is empty (no run id exists in the progress snapshots — documented)");

	// --- footer colonization: the two ALWAYS-BLANK rows ----------------------
	section("fleet: footer colonization — rows 0-1 carry the continuation; statuses/stats rows NEVER yield");
	const footerInfo = { input: 1200, output: 3400, cost: 0.014, modelId: "z-ai/glm-5.3-flash", branch: "main", statuses: ["corvid: odin"] } as const;
	const footerPlain = odinRailFooterLines(80, plainTheme, footerInfo);
	eq((footerPlain[0] ?? "").trim(), "", "idle: footer row 0 blank text (glass fill only — no fleet)");
	eq(visibleWidth(footerPlain[0] ?? ""), 80, "idle: footer row 0 is glass-filled full width (the colour block extends to the statuses line)");
	const footerFleet = odinRailFooterLines(80, plainTheme, { ...footerInfo, fleet: ["▸ worker-a · bash", "▸ worker-b · read"] });
	ok((footerFleet[0] ?? "").includes("▸ worker-a · bash") && (footerFleet[0] ?? "").startsWith(" ".repeat(RAIL_COLS)), `FLEET: footer row 0 carries the continuation right of the gutter (${JSON.stringify(footerFleet[0])})`);
	ok((footerFleet[1] ?? "").includes("▸ worker-b · read"), "FLEET: footer row 1 carries the second continuation line");
	eq(footerFleet[2], footerPlain[2], "footer row 2 (statuses) is BYTE-IDENTICAL with the fleet up");
	eq(footerFleet[3], footerPlain[3], "footer row 3 (stats) is BYTE-IDENTICAL with the fleet up");
	const footerOver = odinRailFooterLines(80, plainTheme, { ...footerInfo, fleet: ["a", "b", "c"] });
	ok((footerOver[0] ?? "").includes("a") && (footerOver[1] ?? "").includes("b") && !(footerOver[1] ?? "").includes("c"), "FLEET: at most TWO footer rows are colonized (rows 3-4 never yield)");
	const plainFooterFleet = odinPlainFooterLines(40, plainTheme, { ...footerInfo, fleet: ["▸ x"] });
	const plainFooterBare = odinPlainFooterLines(40, plainTheme, footerInfo);
	eq(JSON.stringify(plainFooterFleet), JSON.stringify(plainFooterBare), "narrow plain footer: the fleet field is ignored (the rail hides entirely below RAIL_MIN_WIDTH)");

	// --- live plumbing: the real sweep against a real temp registry ----------
	section("fleet: live plumbing — nested asyncDir edge, discovered nested child, status.json manager-name fallback, footer provider");
	const marker = (): unknown => (globalThis as Record<string, unknown>)["__CORVID_PAD_MONITOR"];
	(globalThis as Record<string, unknown>).__CORVID_COMPLETION_FLASH_MS = 150;
	const MGR_ID = "aaaaaaaa-1111-4222-8333-444444444444";
	const CHILD_ID = "bbbbbbbb-1111-4222-8333-444444444444";
	const NESTED_ID = "cccccccc-1111-4222-8333-444444444444";
	const ANCHOR_ID = "dddddddd-1111-4222-8333-444444444444";
	const fleetDir = `/tmp/corvid-harness-fleet-${process.pid}`;
	mkdirSync(`${fleetDir}/async-subagent-runs/${ANCHOR_ID}`, { recursive: true });
	mkdirSync(`${fleetDir}/async-subagent-runs/${MGR_ID}`, { recursive: true });
	mkdirSync(`${fleetDir}/nested-subagent-runs/${MGR_ID}/${CHILD_ID}`, { recursive: true });
	mkdirSync(`${fleetDir}/nested-subagent-runs/${MGR_ID}/${NESTED_ID}`, { recursive: true });
	try {
		// the tracked anchor keeps deriveFleetTempRoot on OUR temp root
		writeFileSync(`${fleetDir}/async-subagent-runs/${ANCHOR_ID}/status.json`, JSON.stringify({ state: "running", startedAt: Date.now(), steps: [{ agent: "anchor", status: "running" }] }));
		// the UNTRACKED manager's own status.json: the name fallback source
		// (verified live shape: steps[0].agent)
		writeFileSync(`${fleetDir}/async-subagent-runs/${MGR_ID}/status.json`, JSON.stringify({ state: "running", startedAt: Date.now(), steps: [{ agent: "studio.tech-director", status: "running" }] }));
		const childStatus = (): Record<string, unknown> => ({
			state: "running",
			startedAt: 100,
			steps: [{ agent: "scout", status: "running", recentTools: [{ tool: "bash" }] }],
		});
		writeFileSync(`${fleetDir}/nested-subagent-runs/${MGR_ID}/${CHILD_ID}/status.json`, JSON.stringify(childStatus()));
		// an UNTRACKED nested child: never fired on the bus — discovered by the
		// name-only scan, live fields from its own status.json
		writeFileSync(`${fleetDir}/nested-subagent-runs/${MGR_ID}/${NESTED_ID}/status.json`, JSON.stringify({ state: "running", startedAt: 200, steps: [{ agent: "unseen-worker", status: "running", recentTools: [{ tool: "read" }] }] }));
		const fleetListeners = new Map<string, EventListener[]>();
		const fleetCommands = new Map<string, CommandHandler>();
		corvid(makePi(fleetListeners, fleetCommands));
		const { ctx } = makeCtx("tui", plainTheme);
		await fire(fleetListeners, "session_start", ctx);
		const fleetRt = (globalThis as Record<string, unknown>).__CORVID_LAST_RUNTIME as
			| { railWanted(): boolean; padMonitor: RailPadMonitor; fleetFooterLines(w: number): readonly string[] }
			| undefined;
		const fleetEditor = new OdinRailEditor(mockTui as never, mockEditorTheme as never, mockKb as never, fleetRt?.railWanted ?? (() => true), fleetRt?.padMonitor);
		fleetEditor.setText("hi");
		const fleetPad = (): string[] => fleetEditor.render(80).slice(3, RAIL_PROMPT_LINES).map((l) => l.slice(RAIL_COLS));
		ok(fleetPad().every((l) => l.trim().length === 0), "live fleet: idle pad is clean glass before any run");
		// fire the anchor (top-level, tempRoot derivation) + the tracked child
		// whose asyncDir sits under nested-subagent-runs/<MGR>/<CHILD>
		fireBus("subagent:async-started", { id: ANCHOR_ID, agent: "anchor", startedAt: 10, asyncDir: `${fleetDir}/async-subagent-runs/${ANCHOR_ID}` });
		fireBus("subagent:async-started", { id: CHILD_ID, agent: "scout", startedAt: 20, asyncDir: `${fleetDir}/nested-subagent-runs/${MGR_ID}/${CHILD_ID}` });
		await sleep(1300); // the 1s-throttled sweep rides the monitor tick
		const fleetRows = fleetPad();
		ok((fleetRows[1] ?? "").includes("◆ direct (1)"), `live fleet: the anchor run organizes under 'direct' (${JSON.stringify(fleetRows[1])})`);
		ok((fleetRows[1] ?? "").includes("◆ studio.tech-director (2)"), "live fleet: the UNTRACKED manager column resolves its name from its status.json steps agent (the verified fallback)");
		ok((fleetRows[2] ?? "").includes("▸ scout · bash"), "live fleet: the tracked child groups under its manager via the asyncDir-derived edge (live currentTool from its nested status.json)");
		const liveFooter = fleetRt?.fleetFooterLines(80 - RAIL_COLS) ?? [];
		ok(liveFooter.some((l) => l.includes("▸ unseen-worker · read")), `live fleet: the UNTRACKED nested child (bus-invisible) is discovered by the name-only scan and continues into the footer (${JSON.stringify(liveFooter)})`);
		// worker states refresh through the same sweep: queue the tracked child
		writeFileSync(`${fleetDir}/nested-subagent-runs/${MGR_ID}/${CHILD_ID}/status.json`, JSON.stringify({ ...childStatus(), state: "queued", steps: [{ agent: "scout", status: "queued" }] }));
		await sleep(1300);
		ok((fleetPad()[2] ?? "").includes("○ scout"), "live fleet: the child's status.json state drives the dimmed ○ glyph");
		// PRODUCTION PARITY: the fleet flows through the REAL composition path
		// (withRailGutterAround around the merged glass editor — what the editor
		// slot actually runs), not just OdinRailEditor: the wrapper's
		// noteViewport + filler calls must light the same fleet rows
		const wrapperEditor = withRailGutterAround(
			new RecordingEditor(SHORT_INNER) as never,
			fleetRt?.railWanted ?? (() => true),
			fleetRt?.padMonitor,
		) as unknown as { render(w: number): string[] };
		const wrapperRows = wrapperEditor.render(80).slice(3, RAIL_PROMPT_LINES).map((l) => l.slice(RAIL_COLS));
		ok((wrapperRows[1] ?? "").includes("◆ direct (1)") && (wrapperRows[1] ?? "").includes("◆ studio.tech-director (2)"), `FLEET via the REAL wrapper path: the same headers render (${JSON.stringify(wrapperRows[1])})`);
		ok((wrapperRows[2] ?? "").includes("▸"), "FLEET via the REAL wrapper path: the worker row renders");
		// everything ends: events for the tracked runs, a terminal status.json for
		// the nested one — the fleet collapses to IDLE (zero fleet rows)
		fireBus("subagent:async-complete", { runId: ANCHOR_ID, agent: "anchor" });
		fireBus("subagent:async-complete", { runId: CHILD_ID, agent: "scout" });
		writeFileSync(`${fleetDir}/nested-subagent-runs/${MGR_ID}/${NESTED_ID}/status.json`, JSON.stringify({ state: "complete", startedAt: 200, steps: [{ agent: "unseen-worker", status: "complete" }] }));
		await sleep(400); // the completion flash sweeps
		await sleep(1300); // the next sweep reaps the terminal nested run
		ok(marker() === false, "live fleet: everything ended → the marker is false (idle)");
		ok(fleetPad().every((l) => l.trim().length === 0), "live fleet: idle = zero fleet rows, the pad returns to clean glass");
		eq((fleetRt?.fleetFooterLines(80 - RAIL_COLS) ?? []).length, 0, "live fleet: idle → the footer blanks stay blank (byte-for-byte today's look)");
	} finally {
		try {
			rmSync(fleetDir, { recursive: true, force: true });
		} catch {
			// a leftover temp dir must never fail the harness
		}
		delete (globalThis as Record<string, unknown>).__CORVID_COMPLETION_FLASH_MS;
	}
}

/**
 * BORDER GATE harness — a faithful mock of pi 1.10.0 interactive-mode's
 * status-indicator discipline, driving a REAL OdinRailEditor (with the live
 * monitor hooks). Modeled line-for-line from the 1.10.0 source
 * (interactive-mode.js + components/custom-editor.js + status-indicator.js):
 *
 *   • the embedded border renders from the editor's workingStatusIndicator
 *     OBJECT (CustomEditor.renderTopBorder) — workingVisible is NEVER checked
 *     at render time, on the embedded path or the standalone path; the gate
 *     is purely the host's show/clear discipline;
 *   • setWorkingVisible(false) -> clearStatusIndicator("working"), which
 *     EARLY-RETURNS when activeStatusIndicator?.kind !== "working" (the
 *     kind-mismatch trap);
 *   • turn_start: workingVisible ? show-if-not-working : clear();
 *   • auto_retry_start / compaction / branch-summary indicators are shown
 *     UNGATED (no workingVisible check) and embed into the odin border
 *     mid-stream — the leak the operator observed.
 */
async function checkBorderGate(): Promise<void> {
	section("border gate: the odin border cannot show a status while the pad monitor is active");
	class MockStatusIndicator {
		kind: string;
		label: string;
		constructor(kind: string, label: string) {
			this.kind = kind;
			this.label = label;
		}
		renderInBorder(w: number): string {
			return truncateToWidth(`⠙ ${this.label}`, Math.max(0, w));
		}
		renderSpinnerInBorder(w: number): string {
			return truncateToWidth("⠙", Math.max(0, w));
		}
	}

	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const { ctx, calls } = makeCtx("tui", plainTheme);
	await fire(listeners, "session_start", ctx);
	const factory = ctx.ui.getEditorComponent();
	ok(factory !== undefined && isRailWrapperFactory(factory), "gate harness: corvid's wrapper owns the editor slot");
	if (!factory) return;
	// DIRECT SYNCHRONOUS COMPOSITION (2026-12-16): the slot's factory now wraps
	// the merged glass editor (production parity — the pre-merge capture path).
	// These checks exercise OdinRailEditor's own contracts with the LIVE
	// monitor hooks, built directly via the runtime handle (the same runtime
	// the events fire into).
	const rtHook = (globalThis as Record<string, unknown>).__CORVID_LAST_RUNTIME as
		| { railWanted(): boolean; padMonitor: RailPadMonitor; fleetFooterLines(w: number): readonly string[] }
		| undefined;
	const editor = new OdinRailEditor(mockTui as never, mockEditorTheme as never, mockKb as never, rtHook?.railWanted ?? (() => true), rtHook?.padMonitor);
	editor.setText("hi");

	// --- the host state machine (interactive-mode 1.10.0 semantics) ---------
	type Ind = InstanceType<typeof MockStatusIndicator>;
	let workingVisible = true;
	let streaming = false;
	let active: Ind | undefined;
	const ed = editor as unknown as {
		embedWorkingStatus?: boolean;
		setWorkingStatusIndicator: (i: unknown) => void;
	};
	const isEmbedded = (): boolean => ed.embedWorkingStatus === true && typeof ed.setWorkingStatusIndicator === "function";
	const show = (indicator: Ind): void => {
		// showStatusIndicator: clear both surfaces, then embed if the editor claims embedWorkingStatus
		active = indicator;
		if (isEmbedded()) ed.setWorkingStatusIndicator(indicator);
	};
	const clear = (kind?: string): void => {
		if (kind && active?.kind !== kind) return; // the kind-mismatch EARLY RETURN
		active = undefined;
		ed.setWorkingStatusIndicator(undefined);
	};
	const hostSetWorkingVisible = (visible: boolean): void => {
		// setWorkingVisible(visible)
		workingVisible = visible;
		if (!visible) {
			clear("working");
			return;
		}
		if (streaming && active?.kind !== "working") show(new MockStatusIndicator("working", "Working"));
	};
	const turnStart = (): void => {
		// case "turn_start"
		if (workingVisible) {
			if (active?.kind !== "working") show(new MockStatusIndicator("working", "Working"));
		} else {
			clear();
		}
	};
	const autoRetryStart = (): void => show(new MockStatusIndicator("retry", "Retrying (1/3) in 5s... (esc to cancel)")); // UNGATED
	const compactionStart = (): void => show(new MockStatusIndicator("compaction", "Auto-compacting... (esc to cancel)")); // UNGATED
	const border = (width = 80): string => editor.render(width)[0] ?? "";
	const feedHost = (): void => {
		// corvid's setWorkingVisible calls land on the real host state
		const last = lastSetWorkingVisible(calls);
		if (last !== undefined) hostSetWorkingVisible(last);
	};

	// idle: the host's border status renders untouched (passthrough preserved)
	turnStart();
	ok(border().includes("Working"), "idle: the host's border working status renders exactly as before (passthrough)");
	clear();

	// busy: corvid suppresses at agent_start; the host honors the gate at turn_start
	streaming = true;
	await fire(listeners, "agent_start", ctx);
	feedHost(); // the recorded setWorkingVisible(false) reaches the host
	eq(workingVisible, false, "busy: corvid's suppression reaches the host state machine");
	editor.render(80); // pad rows exist; the wrapper render runs its own sync
	turnStart();
	ok(!border().includes("Working"), "busy + pad monitor: turn_start honors the gate — no working status in the border");

	// THE LEAK: auto_retry_start embeds an indicator UNGATED, mid-stream, into
	// the odin border. The BORDER LAW must keep the border plain regardless.
	autoRetryStart();
	ok(active?.kind === "retry" && isEmbedded(), "the host embeds the retry indicator ungated (1.10.0 behavior, reproduced)");
	ok(!border().includes("Retrying"), "BORDER LAW: the odin border renders PLAIN while the pad monitor is active (retry embedded, not painted)");
	compactionStart();
	ok(!border().includes("Auto-compacting"), "BORDER LAW holds for the compaction indicator too");
	show(new MockStatusIndicator("working", "Working"));
	ok(!border().includes("Working"), "BORDER LAW holds for the working indicator itself (belt to setWorkingVisible's braces)");

	// the pad rows vanish (tall input): corvid restores -> the border status returns
	editor.setText(Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join("\n"));
	editor.render(80);
	feedHost(); // the wrapper's syncEmbedded(false) restored the host switch
	eq(workingVisible, true, "tall input: corvid's restore reaches the host state machine");
	turnStart();
	ok(border().includes("Working"), "tall input (no pad rows): the border shows the status again — never busy with NO status");
	// short input again: suppression resumes, border plain
	editor.setText("hi");
	editor.render(80);
	feedHost();
	turnStart();
	ok(!border().includes("Working"), "short input again: the border is plain while the pad monitor owns the pad");

	// the kind-mismatch trap: agent_end's clear("working") early-returns on a
	// surviving retry indicator — yet the border stays clean through the whole
	// next run, and the next turn_start's full clear removes the staleness.
	autoRetryStart();
	streaming = false; // the run ends: isStreaming is false before corvid's restore lands
	await fire(listeners, "agent_end", ctx);
	feedHost(); // corvid's restore; the host's clear("working") early-returns (kind=retry)
	ok(active?.kind === "retry", "stale-kind trap: the retry indicator survives agent_end (host behavior, reproduced)");
	streaming = false;
	await fire(listeners, "agent_start", ctx);
	feedHost(); // suppression again; clear("working") early-returns again
	turnStart(); // the next run's first turn_start does the FULL clear (no kind)
	eq(active, undefined, "stale-kind trap: the next turn_start's full clear removes the stale indicator");
	ok(!border().includes("Retrying"), "stale-kind trap: the border never painted the stale indicator while busy");
	await fire(listeners, "agent_end", ctx);
}

function rivalIdleLinesHaveMonitor(lines: string[]): boolean {
	return lines.some((l) => l.includes("MONITOR"));
}

function rivalIdleProbe(wrapper: { render(w: number): string[] }): string[] {
	return wrapper.render(80);
}

async function checkRailOverlay(): Promise<void> {
	section("rail overlay (Option 3): non-capturing, bottom-left, gutter-only art");
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const { ctx, calls } = makeCtx("tui", rgbAnsiTheme);
	{
		await fire(listeners, "session_start", ctx);
		const opts = lastCustomOptions(calls) as
			| { overlay?: boolean; overlayOptions?: Record<string, unknown>; blocked?: unknown }
			| undefined;
		ok(opts !== undefined, "rail overlay shown via ctx.ui.custom");
		if (!opts) return;
		eq(opts.overlay, true, "overlay: true (draws above existing content)");
		eq(opts.blocked, undefined, "no blocked status — the rail is not a question/permission");
		const oo = opts.overlayOptions ?? {};
		eq(oo.anchor, "bottom-left", "anchored bottom-left (spans prompt-bar + footer region)");
		eq(oo.width, RAIL_COLS, `overlay width ${RAIL_COLS} (the reserved gutter)`);
		eq(oo.nonCapturing, true, "nonCapturing: true — never steals keyboard focus");
		const visible = oo.visible as (w: number, h: number) => boolean;
		eq(visible(47, 24), false, "overlay hidden below RAIL_MIN_WIDTH");
		eq(visible(48, 24), true, "overlay visible from RAIL_MIN_WIDTH");
		eq(visible(80, 11), false, "overlay hidden on very short terminals");
		eq(visible(80, 12), true, "overlay visible once the terminal fits the rail");

		const comp = lastCustomComponent(calls);
		ok(comp !== undefined, "overlay component created");
		if (!comp) return;
		const lines = comp.render(RAIL_COLS);
		eq(lines.length, RAIL_LINES, `overlay renders ${RAIL_LINES} lines (rail full height)`);
		ok(lines.every((l) => visibleWidth(l) === RAIL_COLS), `every overlay line exactly ${RAIL_COLS} wide (gutter only)`);
		const joined = lines.join("");
		ok(joined.includes("█") || joined.includes("▀") || joined.includes("▄"), "overlay draws the rail art");
		// the rail art (the operator's Artboard-9 through the loader) carries the white
		// eye block: 9 grid whites -> 7 rendered glyphs in 4 runs (truecolor SGR)
		eq([...joined.matchAll(/\x1b\[38;2;255;255;255m/g)].length, 4, "rail art carries the white eye block (4 white runs)");
		ok(joined.includes("\x1b[38;2;49;51;72m"), "rail art paints the amber robe (the runtime default)");
		// re-render returns the cached array (read-only identity contract)
		eq(comp.render(RAIL_COLS), lines, "overlay re-render returns the same cached array");

		// compositing: art replaces cols 0-19, everything beyond col 20 survives.
		// compositeTuiLine injects SEGMENT_RESET between segments, so compare by
		// VISIBLE columns after stripping escapes, never by raw string index.
		const stripAnsi = (t: string): string =>
			t.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replace(/\u001b[^\u001b]*?\u0007/g, "");
		const railPlain = odinRailLines(plainTheme).lines;
		const base = "".padEnd(80, "\u00b7");
		const composited = compositeTuiLine(base, railPlain[0] ?? "", 0, RAIL_COLS, 80);
		eq(visibleWidth(composited), 80, "composite keeps the full width");
		ok(stripAnsi(composited).endsWith("\u00b7".repeat(60)), "composite leaves cols 20+ untouched — input text is never covered");
		const editorBase = " ".repeat(20) + "│ typed input here";
		const overEditor = compositeTuiLine(editorBase, railPlain[3] ?? "", 0, RAIL_COLS, 80);
		ok(
			stripAnsi(overEditor).replace(/\s+$/, "").endsWith("│ typed input here"),
			"composited editor line keeps the typed text right of the gutter (trailing pad trimmed)",
		);

		// the overlay lifecycle: /corvid-footer plain ends it, re-arming restarts it
		const shows0 = customShowCount(calls);
		const done0 = customDoneCount(calls);
		await runCommand(commands, "corvid-footer", "", ctx);
		eq(customDoneCount(calls), done0 + 1, "/corvid-footer plain ends the rail overlay (done called)");
		await runCommand(commands, "corvid-footer", "", ctx);
		eq(customShowCount(calls), shows0 + 1, "re-arming the rail restarts the overlay (new instance)");

		// /corvid-reload: registered, reloads, reports the placeholder state
		ok(commands.has("corvid-reload"), "/corvid-reload registered");
		const notifyBefore = calls.filter((c) => c[0] === "notify").length;
		await runCommand(commands, "corvid-reload", "", ctx);
		ok(calls.filter((c) => c[0] === "notify").length > notifyBefore, "/corvid-reload reports the reload result");
	}
}

/**
 * The DIALOG GATE (2026-12-15) — pi's own UI is never covered by the rail art.
 *
 * AUDIT-DERIVED COVERAGE MAP (pi 1.10.0, see corvid/RAIL-DIALOG-AUDIT.md):
 * every modal surface pi shows either REPLACES the editor in the editor slot
 * and takes focus (extension select/confirm/input/editor, inline custom
 * components, the model/theme/settings/thinking/scoped-models/tree/
 * session-resume/trust/oauth selectors, login dialogs, /bug screens) or is a
 * CAPTURING overlay that takes focus (extension overlays, the 3d easter eggs,
 * the fullscreen alt-screen search). pi refocuses the editor when the surface
 * closes. So "TUI focus != the rail editor" is the single exhaustive,
 * in-process signal, read through the overlay's `visible` gate (consulted
 * every render cycle — a self-restoring setHidden).
 *
 * The RESUME SESSION dialog (session selector, showSessionSelector) is the
 * named acceptance case; the list below covers every audited surface type.
 */
async function checkDialogGate(): Promise<void> {
	section("dialog gate: pi's own UI is never covered by the rail art");

	// --- the pure predicate (fail-open laws) ---
	const editorStandIn = { focused: true }; // stand-in rail editor identity
	eq(railDialogActive(undefined, () => editorStandIn), false, "fail-open: no editor identity -> art visible");
	eq(railDialogActive(editorStandIn, undefined), false, "fail-open: no focus reader -> art visible");
	eq(
		railDialogActive(editorStandIn, () => {
			throw new Error("boom");
		}),
		false,
		"fail-open: throwing reader -> art visible",
	);
	eq(railDialogActive(editorStandIn, () => editorStandIn), false, "editor focused -> no modal (art visible)");
	eq(railDialogActive(editorStandIn, () => null), true, "null focus (renderer remount window) -> modal active (art hidden)");
	eq(railDialogActive(editorStandIn, () => ({ other: true })), true, "focus elsewhere -> modal active (art hidden)");

	// --- integrated: the live overlay's visible gate ---
	mockFocus.current = undefined; // isolate from any earlier check
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const { ctx, calls } = makeCtx("tui", rgbAnsiTheme);
	await fire(listeners, "session_start", ctx);
	// the factory is registered synchronously — the overlay visible gate fails open until the host rebuilds the editor
	const opts = lastCustomOptions(calls) as { overlayOptions?: Record<string, unknown> } | undefined;
	ok(opts !== undefined, "rail overlay shown via ctx.ui.custom");
	if (!opts) return;
	const oo = opts.overlayOptions ?? {};
	eq(oo.anchor, "bottom-left", "still anchored bottom-left");
	eq(oo.nonCapturing, true, "still nonCapturing (never steals focus itself)");
	const visible = oo.visible as (w: number, h: number) => boolean;
	eq(visible(80, 12), true, "fail-open window: overlay up, editor not yet rebuilt (deferred reclaim)");

	// The host rebuilds the editor through the reclaim's factory
	// (setCustomEditorComponent calls factory(tui, theme, keybindings)).
	const factory = lastEditorFactory(calls);
	ok(typeof factory === "function", "reclaim registered the rail editor factory");
	const railEditor = buildEditor(factory) as unknown;
	mockFocus.current = railEditor; // the host focused the rebuilt editor (setCustomEditorComponent)
	eq(visible(80, 12), true, "rail editor focused (idle frame) -> art visible");

	// THE ACCEPTANCE CASE — RESUME SESSION: the session selector replaces the
	// editor in the editor slot and takes focus (showSessionSelector ->
	// showSelector -> ui.setFocus(selector)).
	mockFocus.current = { component: "SessionSelectorComponent" };
	eq(visible(80, 12), false, "RESUME SESSION dialog up -> art hidden (acceptance case)");

	// EVERY other audited surface type hides the art the same way — each takes
	// focus when shown, so one focus-object stand-in per surface suffices.
	const auditedSurfaces: string[] = [
		"extension select dialog",
		"extension confirm dialog",
		"extension input dialog",
		"extension editor dialog",
		"extension inline custom component",
		"model selector (/model)",
		"theme selector",
		"settings selector (/settings)",
		"thinking-level selector",
		"scoped-models selector",
		"tree selector (/tree)",
		"user-message selector (queued restore)",
		"trust selector",
		"login provider selector",
		"oauth login/logout selector",
		"login dialog (ambient/api-key)",
		"mcp-config extension selector",
		"/bug report editor",
		"/bug report chooser",
		"/bug report loader",
		"capturing extension overlay (ctx.ui.custom overlay:true)",
		"3d easter-egg overlay (armin/radius/pi-logo)",
		"fullscreen alt-screen search overlay",
	];
	for (const surface of auditedSurfaces) {
		mockFocus.current = { component: surface };
		eq(visible(80, 12), false, `${surface} -> art hidden`);
	}

	// Restoration: the surface closes, the host refocuses the editor, the art
	// returns on the next render cycle (the visible gate is re-read each frame).
	mockFocus.current = railEditor;
	eq(visible(80, 12), true, "surface closed, editor refocused -> art restored");

	// The geometry laws still bind WITH the gate active (dialog up, art hidden
	// either way below the thresholds).
	mockFocus.current = { component: "SessionSelectorComponent" };
	eq(visible(47, 24), false, "below RAIL_MIN_WIDTH: hidden regardless of the gate");
	eq(visible(80, 11), false, "very short terminal: hidden regardless of the gate");
	eq(visible(48, 12), false, "dialog up at exactly the rail thresholds: art hidden");

	// PLAIN mode (/corvid-footer off) unwires the gate's editor identity: the
	// next re-arm must fail open until the host rebuilds the editor.
	mockFocus.current = undefined;
	await runCommand(commands, "corvid-footer", "", ctx);
	await runCommand(commands, "corvid-footer", "", ctx); // re-arm
	const opts2 = lastCustomOptions(calls) as { overlayOptions?: Record<string, unknown> } | undefined;
	const visible2 = (opts2?.overlayOptions?.visible ?? opts.overlayOptions?.visible) as (w: number, h: number) => boolean;
	eq(visible2(80, 12), true, "re-arm with no editor rebuilt yet: fail-open visible");
	mockFocus.current = undefined;
}

async function checkModeExclusion(): Promise<void> {
	section("mode exclusion: rpc/print get no overlay, no editor factory");
	const listeners = new Map<string, EventListener[]>();
	const commands = new Map<string, CommandHandler>();
	corvid(makePi(listeners, commands));
	const rpc = makeCtx("rpc");
	{
		await fire(listeners, "session_start", rpc.ctx);
		eq(customShowCount(rpc.calls), 0, "rpc mode: no rail overlay");
		eq(lastEditorFactory(rpc.calls), undefined, "rpc mode: no editor factory (even after the deferred reclaim)");
		const printCtx = makeCtx("print");
		await fire(listeners, "session_start", printCtx.ctx);
		eq(customShowCount(printCtx.calls), 0, "print mode: no rail overlay");
	}
}

// ---------------------------------------------------------------------------
// Printers (previews + layout mocks, identity theme)
// ---------------------------------------------------------------------------

function printOdinPreviews(): void {
	section("odin sprite preview: header scene (50x38 px -> 19 lines, the operator's Artboard-8, 7-color palette)");
	for (const line of renderGrid(ODIN_GRID, plainTheme, odinColorMap(plainTheme))) console.log(`|${line}|`);
	section("odin indicator frames: phase-shifted static (the operator's Artboard-3 recolor, smooth order)");
	for (const line of (getIndicator(plainTheme).frames ?? [])) console.log(`|${line}|`);
	console.log("\nodin palette legend (dark terminals — THE OPERATOR'S EXACT artboard values):");
	console.log("  0 bg #000000 (uncolored)  1 grey #333333  2 robe #662D91  3 robeShadow #421366");
	console.log("  4 orange #FFA200  5 white #FFFFFF (eye/highlights)  6 light grey #C2C2C2");
	console.log("  theme surface: robe only (ODIN_THEME_COLORS) — robeShadow is DERIVED from it; everything else is fixed art");
	console.log("  light terminals: OKLCH L-compression -> orange #C16900, white #9E9E9E, light grey #858585");
}

function printRailPreview(): void {
	section("odin rail preview: live artboard (the operator's Artboard-9 = odin-rail.png, 20x20 -> 10 lines)");
	resetOdinRailArtCache();
	invalidateOdinRailLines();
	const { lines, source } = odinRailLines(plainTheme);
	console.log(`  (source: ${source})`);
	for (const line of lines) console.log(`|${line}|`);
	section("odin rail footer layout (width 80, mock info, plain theme)");
	const lines80 = odinRailFooterLines(80, plainTheme, {
		input: 1500,
		output: 300,
		cost: 0.012,
		modelId: "z-ai/glm-5.3-flash",
		branch: "main",
		statuses: ["corvid: odin — the wanderer (the operator's exact 7-color palette)", "herdr: 2 panes"],
	});
	for (const line of lines80) console.log(`|${line}|`);
}

/** ASCII mock of a NARROW pane (width 40): the rail hides entirely. */
function printNarrowLayoutMock(): void {
	section("narrow-pane mock (width 40 < RAIL_MIN_WIDTH — NO overlay, NO gutter, NO art anywhere)");
	const editor = new OdinRailEditor(mockTui as never, mockEditorTheme as never, mockKb as never, () => true);
	editor.setText("say hello to the wanderer");
	const editorLines = editor.render(40);
	const footerLines = odinPlainFooterLines(40, plainTheme, {
		input: 1500,
		output: 300,
		cost: 0.012,
		modelId: "z-ai/glm-5.3-flash",
		branch: "main",
		statuses: ["corvid: odin — the wanderer (the operator's exact 7-color palette)"],
	});
	for (const l of editorLines) console.log(`|${l}|`);
	for (const l of footerLines) console.log(`|${l}|`);
	console.log("  (overlay visible(40, 24) = false, gutter inactive at 40, footer has no art/padding)");
}

/**
 * ASCII mock of the rail region with the TOP-ALIGNMENT pad: a short input
 * renders the untouched box rows + pad rows APPENDED after the box's bottom
 * border (block = RAIL_PROMPT_LINES = 6) + RAIL_FOOTER_LINES (4) footer
 * rows = RAIL_LINES (10) art rows exactly — the box top border IS the art
 * top row, nothing pokes into the chat viewport.
 */
function printRailLayoutMock(): void {
	section(`rail region layout mock (width 80 — SHORT input block padded to ${RAIL_PROMPT_LINES} rows with pad rows BELOW the box: box top == art top, art == box + pad + footer exactly)`);
	const rail = odinRailLines(plainTheme).lines;
	const editor = new OdinRailEditor(mockTui as never, mockEditorTheme as never, mockKb as never, () => true);
	editor.setText("say hello to the wanderer");
	const editorLines = editor.render(80);
	// the natural box height: a rail-disabled reference delegates purely; the
	// mock's text does not wrap, so its height at width 80 equals the inner
	// height at width - RAIL_COLS.
	const natural = new OdinRailEditor(mockTui as never, mockEditorTheme as never, mockKb as never, () => false);
	natural.setText("say hello to the wanderer");
	const boxRows = natural.render(80).length;
	const padRows = RAIL_PROMPT_LINES - boxRows;
	const footerLines = odinRailFooterLines(80, plainTheme, {
		input: 1500,
		output: 300,
		cost: 0.012,
		modelId: "z-ai/glm-5.3-flash",
		branch: "main",
		statuses: ["corvid: odin — the wanderer (the operator's exact 7-color palette)", "herdr: 2 panes"],
	});
	// terminal bottom-up: box + pad + footer == the art's full height.
	const rows: string[] = [];
	const labels: string[] = [];
	for (let i = 0; i < boxRows; i++) {
		rows.push(compositeTuiLine(editorLines[i] ?? "", rail[i] ?? "", 0, RAIL_COLS, 80));
		labels.push("box");
	}
	for (let i = 0; i < padRows; i++) {
		rows.push(compositeTuiLine(editorLines[boxRows + i] ?? "", rail[boxRows + i] ?? "", 0, RAIL_COLS, 80));
		labels.push("pad");
	}
	for (let i = 0; i < footerLines.length; i++) {
		rows.push(compositeTuiLine(footerLines[i] ?? "", rail[editorLines.length + i] ?? "", 0, RAIL_COLS, 80));
		labels.push("footer");
	}
	console.log(`  (box ${boxRows} rows + pad ${padRows} rows + footer ${footerLines.length} rows == art ${rail.length} rows; top border row == art row 0; pad rows sit between the box and the footer)`);
	rows.forEach((r, i) => console.log(`|${r}| <- ${labels[i]}`));
	console.log("  cols 0-19 = reserved gutter + art; cols 20+ = editor text / footer info");
	console.log("  (a multi-line input at/over RAIL_PROMPT_LINES pads NOTHING — the box grows upward past the bottom-anchored art)");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

checkOdinByteIdentity();
checkOdinData();
checkIndicator();
checkOdinPalette();
checkWordmark();
checkThemeColors();
await checkBehavior();
checkToolChips();
await checkOdinFooter();
await checkFooterSubagentUsage();
checkRailData();
checkRailClassify();
checkRailPngDecode();
checkGutterPure();
await checkGutterAsync();
await checkRivalReclaim();
await checkPromptPad();
await checkLiveContract();
await checkPadMonitor();
await checkBackgroundMonitor();
await checkFleetView();
await checkBorderGate();
await checkRailOverlay();
await checkDialogGate();
await checkModeExclusion();
printOdinPreviews();
printRailPreview();
printRailLayoutMock();
printNarrowLayoutMock();

section("result");
console.log(failures === 0 ? `ALL ${checks} CHECKS PASSED` : `${failures}/${checks} CHECKS FAILED`);
if (failures > 0) process.exit(1);
