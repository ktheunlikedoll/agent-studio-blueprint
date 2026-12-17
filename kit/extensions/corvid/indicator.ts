/**
 * indicator — the working indicator, ONE mode switch (2026-12-16 merge).
 *
 * MERGES the pre-merge corvid.ts odin static indicator (the operator's Artboard-3
 * frames) with the former glass-motion.ts sprite builder. Modes:
 *   pulse    breathing orb in the theme accent — the DEFAULT (preserves
 *            today's observed behavior: glass-motion was a separate
 *            alphabetically-later extension whose session_start overwrote
 *            corvid's odin indicator, so the live sprite was pulse; merged,
 *            the same outcome is the explicit default)
 *   orbit    rotating half-circle — dot orbiting a ring
 *   wave     classic braille spinner, accent-colored
 *   shimmer  two-tone sweep
 *   odin     corvid's static odin frames (Artboard-3 set, 180ms, the
 *            visibility-bumped grey paint — getIndicator)
 *   none     hide the indicator
 *   default  restore pi's stock spinner
 * /motion switches live; "odin" is the newly added mode.
 *
 * Sprite frames are colored with the ACTIVE theme's accent token at switch
 * time, so they follow the theme (ice in glass, amber in ember). No dynamic
 * probing inside render paths — colors are baked into frames when set (the
 * working indicator renders frames verbatim).
 *
 * The status line (the "corvid" slot) carries the compact resource summary —
 * see resources.ts (oracle finding 2: ExtensionContext has NO resourceLoader;
 * counts from pi.getCommands() + disk enumeration, drift ±1 acceptable).
 */

import type { ExtensionAPI, ExtensionContext, Theme, WorkingIndicatorOptions } from "@earendil-works/pi-coding-agent";
import { ODIN_FRAMES, odinIndicatorColorMap, renderGrid } from "./odin-art.ts";
import { corvidStatusLine } from "./resources.ts";

// ---------------------------------------------------------------------------
// ODIN STATIC INDICATOR (corvid's own — mode "odin")
// ---------------------------------------------------------------------------

/** Indicator interval: phase-shifting static at ~180ms. */
const ODIN_INDICATOR_INTERVAL_MS = 180;

/** Indicator frames: one rendered line each, identical display width. */
export function getIndicator(theme: Theme): WorkingIndicatorOptions {
	// the indicator uses the visibility-bumped grey paint (#757575 dark);
	// every other surface keeps its exact map.
	const colors = odinIndicatorColorMap(theme);
	const frames = ODIN_FRAMES
		.map((grid) => renderGrid(grid, theme, colors))
		.map((lines) => lines[0] ?? "");
	return { frames, intervalMs: ODIN_INDICATOR_INTERVAL_MS };
}

// ---------------------------------------------------------------------------
// GLASS-MOTION SPRITES (pulse | orbit | wave | shimmer | none | default)
// ---------------------------------------------------------------------------

/** All switchable modes, in /motion usage order. */
export type IndicatorMode = "pulse" | "orbit" | "wave" | "shimmer" | "odin" | "none" | "default";

export const INDICATOR_MODES: readonly IndicatorMode[] = [
	"pulse",
	"orbit",
	"wave",
	"shimmer",
	"odin",
	"none",
	"default",
];

/** The default mode — "pulse", today's observed behavior (see the header). */
export const DEFAULT_INDICATOR_MODE: IndicatorMode = "pulse";

/** The glass-motion sprite builder (moved verbatim; the odin frames live in
 * getIndicator above and are selected by applyIndicator's mode switch). */
export function buildMotionSprite(
	mode: Exclude<IndicatorMode, "odin">,
	accent: (s: string) => string,
): WorkingIndicatorOptions | undefined {
	const a = (s: string) => accent(s);
	switch (mode) {
		case "pulse":
			return {
				frames: [a("·"), a("∙"), a("•"), a("●"), a("•"), a("∙")],
				intervalMs: 110,
			};
		case "orbit":
			return {
				frames: [a("◐"), a("◓"), a("◑"), a("◒")],
				intervalMs: 140,
			};
		case "wave":
			return {
				frames: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"].map(a),
				intervalMs: 80,
			};
		case "shimmer":
			return {
				frames: [a("▖"), a("▘"), a("▝"), a("▗")],
				intervalMs: 120,
			};
		case "none":
			return { frames: [] };
		case "default":
			return undefined; // pi's stock spinner
	}
}

// ---------------------------------------------------------------------------
// APPLICATION + /motion
// ---------------------------------------------------------------------------

/** Apply the current mode's indicator + the "corvid" status line. The status
 * line is mode-independent (always the odin identity + resource summary).
 * REVERTED (2026-12-16): the CORVID pixel wordmark experiment on the status
 * line is undone — the "corvid: odin" text composition is restored, and the
 * wordmark relocated to the header (ONE line below the odin art, see
 * headerLines in odin-art.ts). */
export function applyIndicator(ctx: ExtensionContext, mode: IndicatorMode, pi: ExtensionAPI): void {
	const theme = ctx.ui.theme;
	const indicator =
		mode === "odin"
			? getIndicator(theme)
			: buildMotionSprite(mode, (s: string) => theme.fg("accent", s));
	ctx.ui.setWorkingIndicator(indicator);
	ctx.ui.setStatus("corvid", theme.fg("dim", corvidStatusLine(pi)));
}

/** Register /motion (glass-motion's command verbatim, with the odin mode
 * added to the usage line + validation list). */
export function registerMotionCommand(
	pi: ExtensionAPI,
	getMode: () => IndicatorMode,
	setMode: (mode: IndicatorMode) => void,
): void {
	pi.registerCommand("motion", {
		description: "Switch loading sprite: pulse | orbit | wave | shimmer | odin | none | default",
		handler: async (args, ctx) => {
			const next = args.trim().toLowerCase() as IndicatorMode;
			if (!(INDICATOR_MODES as string[]).includes(next)) {
				ctx.ui.notify(
					`Usage: /motion pulse|orbit|wave|shimmer|odin|none|default (current: ${getMode()})`,
				);
				return;
			}
			setMode(next);
			applyIndicator(ctx, next, pi);
			ctx.ui.notify(`Loading sprite: ${next}`);
		},
	});
}
