/**
 * corvid — the orchestrator's crow (directory extension).
 *
 * A Corvid TUI character for pi: ODIN, the wanderer, derived from the operator's
 * hand-drawn pixel-art artboards. CONSOLIDATED to a single character: odin
 * is the one character, applied automatically on session_start (header +
 * indicator + rail) — no variant state, no variant branches.
 *
 *   1. Custom header — odin's sprite (half-block pixel art, 50x38 px ->
 *      19 art terminal lines) replaces the pi mascot, with the CORVID pixel
 *      wordmark as ONE line directly below the art (relocated from the
 *      status line 2026-12-16).           (./header.ts, ./odin-art.ts)
 *
 *   2. Working indicator — ONE mode switch (./indicator.ts): the former
 *      glass-motion sprites (pulse|orbit|wave|shimmer|none|default, pulse
 *      the DEFAULT — today's observed behavior) plus corvid's odin static
 *      frames as the new "odin" mode. /motion switches live.
 *
 *   3. odin — THE OPERATOR'S EXACT PALETTE: every cell paints one of the SEVEN
 *      colors of his hand-drawn artboards at the exact artboard rgb values.
 *      Palette-conformance + white-count equality laws documented and
 *      enforced in ./odin-art.ts (header 9, rail 9, indicator 0 whites).
 *      Derivation tooling and source artboards are NOT bundled — the frozen
 *      grids in ./odin-art.ts are the source of record.
 *
 *   4. Pad agent monitor — while the agent is busy AND the odin rail is up,
 *      the working status relocates INTO the rail's pad rows (spinner +
 *      elapsed + activity / tokens + cost + thinking / subagent detail),
 *      with BACKGROUND-RUN AWARENESS and the pi-subagents native-card
 *      suppression marker.                       (./editor.ts)
 *
 *   5. odin rail — the rail owns the left column end-to-end: a reserved
 *      20-col gutter editor (the merged GLASS editor wrapped in ONE
 *      prototype layer — DIRECT SYNCHRONOUS COMPOSITION since the 2026-12-16
 *      merge; the pre-merge setImmediate capture-and-reclaim dance existed
 *      only because glass-editor.ts was a separate alphabetically-later
 *      extension), a non-capturing bottom-left art overlay gated by the
 *      DIALOG GATE (pi's own UI is never covered), and the info footer
 *      right of the gutter.                      (./editor.ts, ./footer.ts)
 *
 *   6. Tool chips — rounded glass boxes for read/write/edit/bash plus the
 *      FULL glass coverage resolver: amber delegation family (subagent,
 *      contact_supervisor, bg_wait, intercom, mcp + ALL mcp__* proxies via
 *      prefix rule), blue web/reference family, violet memory/goal family
 *      (the thinking-block family, the operator 2026-12-16), and a NEUTRAL glass
 *      fallback so every future tool is automatically glass-consistent
 *      (rendering only, behavior untouched).
 *                                                 (./tools.ts)
 *
 *   7. Resources — the status line carries a compact resource summary
 *      (`corvid: odin · N skills · N prompts · N ext`) and /corvid-resources
 *      renders the full detail listing. No resourceLoader exists in pi
 *      1.10.0 (oracle finding 2): counts come from pi.getCommands() + disk
 *      enumeration; drift ±1 documented in ./resources.ts.
 *
 * Commands:
 *   /corvid            status/info — odin is the one character, applied
 *                      automatically on session_start (header + indicator +
 *                      rail)
 *   /corvid-footer     toggle the odin rail (left gutter + crow overlay +
 *                      padded footer). Off is PLAIN mode: the glass editor
 *                      unwrapped, pi's built-in footer, no gutter, no rail
 *                      overlay.
 *   /corvid-reload     re-read the odin rail artboard PNG
 *                      (assets/manual/odin-rail.png = the operator's Artboard-9)
 *   /motion            switch the loading sprite:
 *                      pulse | orbit | wave | shimmer | odin | none | default
 *   /corvid-resources  full resource detail: context files, skills,
 *                      prompts, extensions
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { applyHeader } from "./header.ts";
import { applyFooter } from "./footer.ts";
import {
	DEFAULT_INDICATOR_MODE,
	applyIndicator,
	registerMotionCommand,
	type IndicatorMode,
} from "./indicator.ts";
import {
	createRailRuntime,
	mergeSubagentProgress,
	readSubagentProgress,
	subagentLabelFromArgs,
	subagentTaskFromArgs,
} from "./editor.ts";
import { registerToolChips } from "./tools.ts";
import { collectResources, formatResourceDetail } from "./resources.ts";
import { loadOdinRailArt, resetOdinRailArtCache } from "./odin-art.ts";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** True when the installed pi-subagents bundle carries the corvid widget-
 * suppression patch marker. A pi-subagents update can overwrite the patched
 * bundle (0.91.0 did, 2026-12-21) and silently bring back the async/fleet
 * widgets beside the pad — this check surfaces that at session start. */
function piSubagentsWidgetPatchPresent(): boolean {
	try {
		const dir = process.env.PI_SUBAGENTS_DIR?.trim() || join(homedir(), ".pi/agent/npm/node_modules/pi-subagents");
		const bundleDir = join(dir, "bundle");
		return readdirSync(bundleDir)
			.filter((f) => f.endsWith(".js"))
			.some((f) => readFileSync(join(bundleDir, f), "utf8").includes("__CORVID_PAD_MONITOR"));
	} catch {
		return true; // absent/unreadable pi-subagents — nothing to check
	}
}

// Barrel re-exports: the public surface (tests and tooling import it from
// here — the pre-merge tests imported everything from extensions/corvid.ts).
export * from "./odin-art.ts";
export * from "./header.ts";
export * from "./footer.ts";
export * from "./indicator.ts";
export * from "./editor.ts";
export * from "./tools.ts";
export * from "./resources.ts";

export default function corvid(pi: ExtensionAPI): void {
	// Tool chips register at load time (rendering only — behavior untouched).
	registerToolChips(pi);

	// The rail runtime: rail mode, editor slot, overlay, pad monitor.
	const rt = createRailRuntime(pi);

	// Indicator mode — "pulse" DEFAULT (the merged indicator preserves
	// glass-motion's observed behavior; /motion switches it, "odin" restores
	// the odin static frames).
	let indicatorMode: IndicatorMode = DEFAULT_INDICATOR_MODE;

	rt.subscribeBackgroundRuns();

	pi.on("session_start", async (_event, ctx) => {
		rt.setLastCtx(ctx);
		// a fresh session starts idle: make sure no stale suppression survives.
		// Background runs are cleared BEFORE stopPadMonitor so a stale entry
		// cannot keep the monitor (or its timer) alive across sessions:
		// pi-subagents reassigns run ownership per session (ownerSessionIds),
		// and stale entries from a previous session must never light this
		// session's pad. Runs started AFTER this point arrive as fresh
		// async-started events.
		rt.restoreEmbeddedStatus();
		rt.monitor.backgroundRuns = [];
		rt.monitor.completionFlash = undefined; // a stale outcome flash must never light a fresh session's pad
		rt.stopPadMonitor();
		applyHeader(ctx);
		applyIndicator(ctx, indicatorMode, pi);
		applyFooter(ctx, { railWanted: rt.railWanted, setTui: rt.setTui, fleetLines: rt.fleetFooterLines });
		// Direct composition: the editor slot is wrapped synchronously (the
		// merged glass editor needs no deferred reclaim — no rival loads after
		// us any more).
		rt.applyRail(ctx);
		// Surface artboard problems once per session. A missing artboard is
		// SILENT (the placeholder rail is the documented until-file-lands
		// state); only a present-but-invalid artboard notifies.
		if (ctx.hasUI) {
			const art = loadOdinRailArt();
			if (art.kind === "error") ctx.ui.notify(art.message, "error");
			// pi-subagents widget-patch guard: an update can overwrite the
			// patched bundle (0.91.0, 2026-12-21) and the duplicate widgets
			// reappear in the chat area. Surface it + the one-line fix.
			if (!piSubagentsWidgetPatchPresent()) {
				ctx.ui.notify(
					"corvid: pi-subagents bundle is UNPATCHED (an update overwrote the widget patch) — async widgets will duplicate the pad. Run: node ~/.pi/agent/extensions/corvid/patch-pi-subagents-widget.mjs",
					"warning",
				);
			}
		}
	});

	pi.on("agent_start", async (_event, ctx) => {
		rt.setLastCtx(ctx);
		// rail mode: the working status relocates INTO the pad rows
		if (rt.railWanted()) rt.startPadMonitor();
	});

	// agent_end: the run is over — the pad returns to clean glass fill and the
	// host's embedded status is back for whatever comes next.
	pi.on("agent_end", async () => {
		rt.stopPadMonitor();
	});

	// Activity tracking: the latest tool call name wins; assistant streaming
	// marks the gaps between tools. Events re-render naturally (pi renders on
	// stream/tool updates); the monitor's own interval covers the quiet gaps.
	// session_shutdown: drop the bus subscriptions + the marker — a reload
	// generation must not leave a stale suppression behind.
	pi.on("session_shutdown", async () => {
		rt.shutdown();
	});

	pi.on("tool_call", async (event) => {
		if (rt.monitor.busy) rt.monitor.activity = event.toolName;
	});
	pi.on("tool_execution_start", async (event) => {
		if (!rt.monitor.busy) return;
		rt.monitor.activity = event.toolName;
		// SUBAGENT DETAIL: identity + task from the call args (the streamed
		// progress snapshots redact the task — this capture is the only source).
		if (event.toolName === "subagent") {
			const args = event.args as Record<string, unknown> | undefined;
			rt.monitor.completionFlash = undefined; // a new delegation supersedes the last outcome's flash
			rt.monitor.subagent = {
				agent: typeof args?.agent === "string" && args.agent ? args.agent : "subagent",
				status: "running",
				// pi-subagents' task label preferred for display; the raw spawn
				// prompt (task) is the truncated fallback.
				label: subagentLabelFromArgs(event.args),
				task: subagentTaskFromArgs(event.args),
			};
		}
	});
	// Subagent progress heartbeats: merge the live child fields (agent/model/
	// current tool/counters) into the monitor and re-render. Foreign payload
	// shapes are ignored (readSubagentProgress returns undefined) — only the
	// subagent tool's details.progress array is ever trusted.
	pi.on("tool_execution_update", async (event) => {
		if (!rt.monitor.busy || event.toolName !== "subagent") return;
		const next = readSubagentProgress(event.partialResult);
		if (!next) return;
		rt.monitor.subagent = mergeSubagentProgress(rt.monitor.subagent, next);
		rt.requestRender();
	});
	pi.on("tool_execution_end", async (event) => {
		if (!rt.monitor.busy || event.toolName !== "subagent") return;
		rt.monitor.subagent = undefined; // row 3 returns to spare/blank (async runs continue under bg_wait)
		rt.requestRender();
	});
	pi.on("message_start", async (event) => {
		if (rt.monitor.busy && event.message.role === "assistant") rt.monitor.activity = "streaming";
	});
	pi.on("thinking_level_select", async (event) => {
		rt.monitor.thinkingLevel = event.level;
	});

	// agent_settled: intentionally no clear — the pad monitor's lifecycle is
	// agent_start/agent_end only; nothing needs a settle hook.

	pi.registerCommand("corvid", {
		description: "corvid status/info — odin is the one character; /corvid-footer toggles the rail, /corvid-reload re-reads the artboard, /corvid-resources lists resources",
		handler: async (args, ctx) => {
			rt.setLastCtx(ctx);
			if (args.trim()) {
				// No variant switching remains: odin is the only character.
				ctx.ui.notify(
					"Usage: /corvid — status only. There is no variant switching: odin is the one character (/corvid-footer toggles the rail; /corvid-reload re-reads the artboard; /corvid-resources lists resources)",
					"error",
				);
				return;
			}
			ctx.ui.notify(`corvid: odin — the wanderer (rail ${rt.railWanted() ? "on" : "plain"})`, "info");
		},
	});

	pi.registerCommand("corvid-footer", {
		description:
			"Toggle the odin rail (left gutter + crow overlay + padded footer); off = PLAIN mode: glass editor unwrapped, pi's built-in footer, no gutter",
		handler: async (_args, ctx) => {
			rt.setLastCtx(ctx);
			rt.toggleRail();
			applyFooter(ctx, { railWanted: rt.railWanted, setTui: rt.setTui, fleetLines: rt.fleetFooterLines });
			rt.applyRail(ctx);
			if (!rt.railWanted()) rt.restoreEmbeddedStatus(); // plain mode mid-run: the border status must return
			ctx.ui.notify(
				rt.railWanted()
					? "Odin rail restored — 20-col gutter + crow overlay + padded footer"
					: "Plain mode — pi's built-in footer, no gutter, no rail overlay",
				"info",
			);
		},
	});

	pi.registerCommand("corvid-reload", {
		description: "Re-read the odin rail artboard PNG (assets/manual/odin-rail.png)",
		handler: async (_args, ctx) => {
			rt.setLastCtx(ctx);
			resetOdinRailArtCache();
			const art = loadOdinRailArt();
			if (art.kind === "artboard") {
				ctx.ui.notify(
					art.snapped > 0
						? `Odin rail artboard loaded (20x20; snapped ${art.snapped} off-palette px to the palette)`
						: "Odin rail artboard loaded (20x20, nine-white eye block, zero off-palette px)",
					"info",
				);
			} else if (art.kind === "placeholder") {
				ctx.ui.notify(
					"No odin rail artboard at corvid/assets/manual/odin-rail.png — rendering the placeholder rail",
					"info",
				);
			} else {
				ctx.ui.notify(art.message, "error");
			}
		},
	});

	// /motion — the merged indicator's sprite switch (pulse DEFAULT, odin added).
	registerMotionCommand(pi, () => indicatorMode, (mode) => {
		indicatorMode = mode;
	});

	// /corvid-resources — the full resource detail listing (one multi-line
	// notify; see resources.ts for the data sources + drift caveat).
	pi.registerCommand("corvid-resources", {
		description: "corvid resources — full detail: context files, skills, prompts, extensions",
		handler: async (_args, ctx) => {
			rt.setLastCtx(ctx);
			ctx.ui.notify(formatResourceDetail(collectResources(pi)), "info");
		},
	});
}

