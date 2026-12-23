/**
 * footer — the odin footer. The rail owns the left column end-to-end: while
 * rail mode is on the footer renders ONLY the info block right of the
 * reserved RAIL_COLS gutter (the overlay draws the art there); below
 * RAIL_MIN_WIDTH it falls back to the PLAIN info footer (the rail hides
 * entirely). Moved verbatim from the pre-merge extensions/corvid.ts
 * (2026-12-16 directory-extension merge).
 *
 * The old FOOTER PERCH (a 4-line hood+eye crop of the header artboard in
 * the footer's left corner, with the info rebuilt to its right) is REMOVED
 * (2026-12-14 recolor): with the operator's rail artboard (Artboard-9) landed,
 * the rail owns the left column end-to-end and a second, smaller art block
 * in the footer is redundant. Below RAIL_MIN_WIDTH the rail hides ENTIRELY
 * (no overlay, no gutter, no footer-left padding) — narrow panes get the
 * plain info footer via odinPlainFooterLines; there is no narrow art
 * fallback anymore.
 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { readdirSync, readFileSync } from "node:fs";
import type { Dirent } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { fmtTokens, RAIL_COLS, RAIL_MIN_WIDTH } from "./odin-art.ts";

/** Subagent usage for the CURRENT session (the footer's "true price"): every
 * spawned subagent's `_meta.json` usage summed — top-level artifacts filtered
 * by parentSessionId (shared per-cwd dir) + every nested meta under the
 * session-stem dir (children of subagents). Missing/unreadable files are
 * skipped silently; a broken artifact dir must never crash a footer render.
 * Cached briefly: the footer renders on every TUI repaint. */
export interface SubagentUsageTotals {
	input: number;
	output: number;
	cost: number;
}

let subagentUsageCache: { key: string; at: number; totals: SubagentUsageTotals } | undefined;
const SUBAGENT_USAGE_TTL_MS = 1000;

function addMetaUsage(file: string, totals: SubagentUsageTotals, requireParent?: string): void {
	try {
		const m = JSON.parse(readFileSync(file, "utf8")) as {
			parentSessionId?: string;
			usage?: { input?: number; output?: number; cost?: number };
		};
		if (requireParent !== undefined && m?.parentSessionId !== requireParent) return;
		const u = m?.usage;
		if (!u) return;
		totals.input += Number(u.input) || 0;
		totals.output += Number(u.output) || 0;
		totals.cost += Number(u.cost) || 0;
	} catch {
		// corrupt/partial/absent meta — skip this artifact only
	}
}

function walkMetaFiles(dir: string, out: string[]): void {
	let entries: Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const e of entries) {
		const p = join(dir, e.name);
		if (e.isDirectory()) walkMetaFiles(p, out);
		else if (e.name.endsWith("_meta.json")) out.push(p);
	}
}

export function readSubagentUsage(sessionFile: string | undefined, sessionId: string | undefined): SubagentUsageTotals {
	const totals: SubagentUsageTotals = { input: 0, output: 0, cost: 0 };
	if (!sessionFile || !sessionId) return totals;
	const slugDir = dirname(sessionFile);
	const stem = basename(sessionFile).replace(/\.jsonl$/, "");
	// top-level children: the subagent-artifacts dir is shared by every session
	// in that cwd, so filter by parentSessionId (the orchestrator session id)
	const top = join(slugDir, "subagent-artifacts");
	try {
		for (const name of readdirSync(top)) {
			if (name.endsWith("_meta.json")) addMetaUsage(join(top, name), totals, sessionId);
		}
	} catch {
		// no top-level artifacts yet
	}
	// nested children: everything under the session-stem dir (children of
	// subagents; their parentSessionId is the CHILD's session id, not ours)
	const nested: string[] = [];
	walkMetaFiles(join(slugDir, stem), nested);
	for (const f of nested) addMetaUsage(f, totals);
	return totals;
}

/** Cached wrapper (1s TTL) — the footer render path must stay cheap. */
export function subagentUsage(sessionFile: string | undefined, sessionId: string | undefined): SubagentUsageTotals {
	if (!sessionFile || !sessionId) return { input: 0, output: 0, cost: 0 };
	const key = `${sessionFile}|${sessionId}`;
	const now = Date.now();
	if (subagentUsageCache && subagentUsageCache.key === key && now - subagentUsageCache.at < SUBAGENT_USAGE_TTL_MS) {
		return subagentUsageCache.totals;
	}
	const totals = readSubagentUsage(sessionFile, sessionId);
	subagentUsageCache = { key, at: now, totals };
	return totals;
}

/** The installed pi release version, read once from the install manager's
 * authoritative marker (~/.pi/agent/install/current-version). Memoized —
 * the footer renders often and the version cannot change mid-session.
 * Undefined on any read failure: the prefix simply disappears, a footer
 * render never crashes over it. */
let piVersionCache: string | undefined;
function piVersionPrefix(): string {
	if (piVersionCache === undefined) {
		try {
			const v = readFileSync(`${homedir()}/.pi/agent/install/current-version`, "utf8").trim();
			piVersionCache = /^\d+\.\d+/.test(v) ? `pi v${v}` : "";
		} catch {
			piVersionCache = "";
		}
	}
	return piVersionCache;
}

/** Data the odin footer needs, gathered fresh on every render. `fleet` is
 * the SUBAGENT FLEET's pre-painted continuation lines for the rail footer's
 * two ALWAYS-BLANK rows (computed centrally by the pad monitor and passed
 * in — the footer factory stays free of monitor coupling): the fleet's
 * manager columns continue there when the worker rows outgrow the pad. The
 * statuses + stats rows (lines 3-4) NEVER yield to it; empty/absent = the
 * blanks stay blank (idle = today's look byte-for-byte). */
export interface OdinFooterInfo {
	input: number;
	output: number;
	cost: number;
	modelId: string;
	branch: string | null;
	statuses: readonly string[];
	fleet?: readonly string[];
}

/**
 * PLAIN narrow-pane footer (width < RAIL_MIN_WIDTH): the same info the rail
 * footer shows, with NO art, NO gutter padding and NO blank art rows — the
 * rail hides entirely on narrow panes. Statuses on the first line (when
 * any), token stats + model/branch right-aligned on the last line.
 */
export function odinPlainFooterLines(width: number, theme: Theme, info: OdinFooterInfo): string[] {
	const lines: string[] = [];
	const statusText = piVersionPrefix()
		? `${piVersionPrefix()}  ${info.statuses.join("  ")}`
		: info.statuses.join("  ");
	if (statusText) lines.push(truncateToWidth(statusText, width, theme.fg("dim", "…")));
	const stats = theme.fg("dim", `↑${fmtTokens(info.input)} ↓${fmtTokens(info.output)} $${info.cost.toFixed(3)}`);
	const right = theme.fg("dim", `${info.modelId}${info.branch ? ` (${info.branch})` : ""}`);
	const statsW = visibleWidth(stats);
	const rightW = visibleWidth(right);
	let bottom: string;
	if (statsW + 2 + rightW <= width) {
		bottom = stats + " ".repeat(width - statsW - rightW) + right;
	} else {
		const availRight = width - statsW - 2;
		const shownRight = availRight > 0 ? truncateToWidth(right, availRight, "") : "";
		bottom = stats + " ".repeat(Math.max(0, width - statsW - visibleWidth(shownRight))) + shownRight;
	}
	lines.push(truncateToWidth(bottom, width));
	return lines;
}

/**
 * Rail-mode footer: the overlay draws the art in the reserved left 20
 * columns (rows 0-3 of the rail overlap the footer rows), so the footer
 * renders ONLY the info block, right-aligned to the right of the gutter.
 * Lines 0-1 are the GLASS BLOCK continuation (userMessageBg fill, right of
 * the gutter — the colour block runs from the prompt box down to just before
 * the statuses line, the operator 2026-12-17) and carry the fleet continuation
 * lines when the monitor hands them over; line 2 carries the extension
 * statuses, line 3 the token stats + model/branch — info parity with the old
 * perch footer, shifted right of the rail.
 */
export function odinRailFooterLines(width: number, theme: Theme, info: OdinFooterInfo): string[] {
	const pad = " ".repeat(RAIL_COLS);
	const avail = Math.max(0, width - RAIL_COLS);
	const fit = (content: string): string => {
		if (!content || avail === 0) return "";
		const w = visibleWidth(content);
		const shown = w <= avail ? content : truncateToWidth(content, avail, theme.fg("dim", "…"));
		return pad + " ".repeat(Math.max(0, avail - visibleWidth(shown))) + shown;
	};
	// FLEET CONTINUATION + GLASS BLOCK: lines 0-1 sit directly under the pad
	// rows and directly above the statuses line — the operator (2026-12-17): the
	// colour block extends down to just before the pi version line. They
	// carry the same userMessageBg fill as the prompt box and pad rows (right
	// of the 20-col gutter — the overlay paints the art there); fleet
	// continuation lines render left-aligned ON that fill when the monitor
	// hands them over. Lines 2-3 (statuses + stats) untouched below.
	const glassFill = (n: number): string => {
		if (n <= 0) return "";
		const blank = " ".repeat(n);
		try {
			return theme.bg("userMessageBg", blank);
		} catch {
			return blank;
		}
	};
	const lines: string[] = ["", ""];
	const fleet = info.fleet ?? [];
	for (let i = 0; i < 2; i++) {
		if (avail === 0) {
			lines[i] = "";
			continue;
		}
		const text = i < fleet.length ? (fleet[i] ?? "") : "";
		const shown = text ? truncateToWidth(text, avail, theme.fg("dim", "…")) : "";
		lines[i] = pad + shown + glassFill(Math.max(0, avail - visibleWidth(shown)));
	}
	const statusesText = piVersionPrefix()
		? `${piVersionPrefix()}  ${info.statuses.join("  ")}`
		: info.statuses.join("  ");
	lines.push(fit(statusesText));
	const stats = theme.fg("dim", `↑${fmtTokens(info.input)} ↓${fmtTokens(info.output)} $${info.cost.toFixed(3)}`);
	const right = theme.fg("dim", `${info.modelId}${info.branch ? ` (${info.branch})` : ""}`);
	const statsW = visibleWidth(stats);
	const rightW = visibleWidth(right);
	let bottom: string;
	if (avail === 0 || statsW > avail) {
		// even the stats cannot fit right of the gutter — show them alone (truncated)
		bottom = fit(stats);
	} else if (statsW + 2 + rightW <= avail) {
		// stats sit just right of the gutter, model/branch right-aligned
		bottom = pad + stats + " ".repeat(avail - statsW - rightW) + right;
	} else {
		const availRight = avail - statsW - 2;
		const shownRight = availRight > 0 ? truncateToWidth(right, availRight, "") : "";
		bottom = pad + stats + " ".repeat(Math.max(0, avail - statsW - visibleWidth(shownRight))) + shownRight;
	}
	lines.push(bottom);
	return lines.map((l) => truncateToWidth(l, width));
}

/** What applyFooter needs from the extension closure (rail state + the TUI
 * capture used by the pad monitor and the DIALOG GATE). `fleetLines` is the
 * SUBAGENT FLEET's continuation provider — called per render with the region
 * width right of the gutter; the footer factory itself stays monitor-free
 * (oracle risk 4): it renders whatever pre-painted lines the provider hands
 * it into the two always-blank rows. */
export interface FooterDeps {
	/** The rail's single source of truth (editor gutter + overlay + footer
	 * all read the same predicate — they cannot disagree). */
	railWanted(): boolean;
	/** Capture the footer factory's TUI handle: the pad-monitor animation
	 * driver AND the DIALOG GATE's focus reader (same TUI as the overlay's). */
	setTui(tui: unknown): void;
	/** Fleet continuation lines at a region width (undefined = no fleet). */
	fleetLines?(regionWidth: number): readonly string[];
}

/**
 * (Re)set the footer: while odin is active and rail mode is on, the footer
 * renders the info block right of the reserved 20-col gutter (the overlay
 * draws the art there); below the rail's minimum width it falls back to
 * the PLAIN info footer (no art, no padding — the rail hides entirely),
 * and any other state restores pi's built-in footer.
 */
export function applyFooter(ctx: ExtensionContext, deps: FooterDeps): void {
	if (!ctx.hasUI) return;
	// railWanted() is the single source of truth (editor gutter + overlay +
	// footer all read the same predicate — they cannot disagree).
	if (deps.railWanted()) {
		ctx.ui.setFooter((tui, theme, footerData) => {
			deps.setTui(tui); // pad-monitor animation driver + DIALOG GATE focus reader
			// The canonical example's pattern: subscribe to git branch changes
			// and ask the TUI for a render; terminal resizes re-render with the
			// fresh width on their own. dispose (below) unsubscribes.
			const unsub = footerData.onBranchChange(() => tui.requestRender());
			return {
				dispose: unsub,
				invalidate() {},
				render(width: number): string[] {
					// Token stats from the session branch (the example's pattern).
					let input = 0,
						output = 0,
						cost = 0;
					for (const e of ctx.sessionManager.getBranch()) {
						if (e.type === "message" && e.message.role === "assistant") {
							const m = e.message as AssistantMessage;
							input += m.usage.input;
							output += m.usage.output;
							cost += m.usage.cost.total;
						}
					}
					// TRUE session price: add every spawned subagent session's usage
					// (top-level children filtered by parentSessionId + nested children)
					{
						const sm = ctx.sessionManager as unknown as {
							getSessionFile?: () => string | undefined;
							getSessionId?: () => string | undefined;
						};
						const sub = subagentUsage(sm.getSessionFile?.(), sm.getSessionId?.());
						input += sub.input;
						output += sub.output;
						cost += sub.cost;
					}
					const statuses = Array.from(footerData.getExtensionStatuses().entries())
						.sort(([a], [b]) => a.localeCompare(b))
						.map(([, text]) => text);
					const info = {
						input,
						output,
						cost,
						modelId: ctx.model?.id ?? "no-model",
						branch: footerData.getGitBranch(),
						statuses,
						// SUBAGENT FLEET: pre-painted continuation lines for the blank
						// rows (idle/undefined → the blanks stay blank)
						fleet: deps.fleetLines?.(width - RAIL_COLS) ?? [],
					};
					// rail up: info right of the reserved gutter; narrow: the PLAIN info
					// footer — the rail hides entirely below the threshold (no art, no
					// gutter padding anywhere; the old perch fallback is gone)
					if (width < RAIL_MIN_WIDTH) return odinPlainFooterLines(width, theme, info);
					return odinRailFooterLines(width, theme, info);
				},
			};
		});
	} else {
		ctx.ui.setFooter(undefined);
	}
}
