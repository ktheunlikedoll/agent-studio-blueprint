/**
 * odin-art — the frozen pixel grids, palette constants and paint logic.
 *
 * Moved verbatim from the pre-merge extensions/corvid.ts (2026-12-16
 * directory-extension merge; behavior parity is the prime directive — this
 * file carries the operator's exacting odin art laws).
 *
 * WHAT THE ART IS (the operator's canon, 2026-12-16 — see the corvid canon):
 * the wanderer IS Corvid. The robed figure = Corvid (the robe colour is the
 * runtime `robe` — Corvid's colour, the one overridable input); the crow on
 * the shoulder (grey+yellow, top of the robe section) = the constant
 * companion — crows are Corvid's subagents; the dissolving flying crow
 * (grey+yellow, top right) = a subagent sent to do bidding, dissolving into
 * the digital wasteland as it works; the yellow walking stick (bottom of
 * the robe section) = the wanderer's own. Beak/feet/stick yellow = the
 * fixed art yellow #FFA200.
 *
 * odin — the wanderer, derived from the operator's hand-drawn pixel-art artboards.
 * THE OPERATOR'S EXACT PALETTE (2026-12-14 recolor): the odin paint is not a theme
 * token — every cell paints one of the SEVEN colors of his hand-drawn
 * artboards, at the EXACT artboard rgb values (dark terminals): #000000 bg
 * (renders plain — the terminal background), #333333 grey, #662D91 purple,
 * #421366 deep purple, #FFA200 orange, #FFFFFF white (the eye/highlights,
 * kept as drawn) and #C2C2C2 light grey. Cell values are palette indices
 * 0-6. Light appearances adapt through a darker computed variant (OKLCH
 * lightness compression, documented at ODIN_FIXED_LIGHT_RGB).
 *
 * THEME SURFACE — one overridable paint input, registered under its named
 * role in ODIN_THEME_COLORS:
 *   robe       #662D91 — the body/accent purple
 * robeShadow #421366 is DERIVED from robe (OKLCH shade formula, see
 * deriveOdinRobeShadow): whatever robe resolves to — the artboard default
 * or a future theme override — the shadow tracks it with the pair's
 * measured lightness/chroma ratios and hue offset, so the pair always reads
 * exactly as the operator drew it. The paint path resolves robe (and its derived
 * shadow) through that single overridable table (read fresh on every paint;
 * setOdinThemeColors is the programmatic override hook) while everything
 * else — black bg, white eye/highlights, greys, orange — stays fixed art
 * and is NOT part of the override surface.
 *
 * The grids are THE OPERATOR'S OWN HAND-DRAWN ARTWORK, drawn at exact effective
 * resolution and frozen as assets/manual/odin-Artboard-8.png (50x38 header
 * scene — the 2026-12-15 RESIZE to the square-pixel terminal geometry
 * (Ubuntu Mono W410 @ 8, cell 6x12px, ratio 2.002); SUPERSEDES the 64x28
 * layout, which survives byte-identical in odin-Artboard-1.png as
 * provenance), odin-Artboard-9.png = odin-rail.png (20x20 rail, updated
 * art) and odin-Artboard-3*.png (four 18x2 indicator frames, RECOLORED to
 * #333333 + #000000 — geometry unchanged; re-saved byte-identical
 * 2026-12-15). Derivation is a LOSSLESS 1:1 color->index classification
 * (no dithering, no downsampling, no thresholding), re-runnable via
 * `node odin-derive.mjs --from-manual` (run from extensions/corvid/). The
 * old single-white-dot law is OBSOLETE; the new laws are
 * PALETTE-CONFORMANCE (every pixel EXACTLY one of the artboard colors, per
 * grid as drawn — the snap report must show zero off-palette pixels) and
 * WHITE-COUNT EQUALITY with the artboard (header 9, rail 9, indicator 0).
 *
 * RE-RUN: `node odin-derive.mjs --from-manual [--previews]` — reads the
 * artboards, asserts the palette + white-count laws, verifies the frame
 * phase order, round-trips the grids back to the artboards byte-for-byte,
 * prints the TS literals and regenerates the preview PNGs in the SHIPPED
 * dark paint (= the exact artboard values; --previews-light renders the
 * adapted light palette).
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";

// --- CORVID_DEBUG instrumentation -----------------------------------------

/** Debug log path: CORVID_DEBUG=1 makes every editor/overlay render append one
 * line here (ground truth from the next restart when a live bug survives the
 * audit). Unset = zero cost: the env check is cached and every helper
 * early-returns before formatting anything. */
export const CORVID_DEBUG_LOG = "/tmp/corvid-debug.log";

let corvidDebugOn: boolean | undefined;

/** Cheap gated logger. Never throws (a debug write must not kill a render). */
export function corvidDebugLog(message: string): void {
	try {
		if (corvidDebugOn === undefined) corvidDebugOn = process.env["CORVID_DEBUG"] === "1";
		if (!corvidDebugOn) return;
		appendFileSync(CORVID_DEBUG_LOG, `${new Date().toISOString()} ${message}\n`);
	} catch {
		// debugging must never break rendering
	}
}

/** Strip ANSI/OSC/APC so previews are readable in a text editor. */
function corvidDebugPlain(line: string): string {
	return line
		.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
		.replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, "")
		.replace(/\x1b_[^\x07]*(\x07|\x1b\\)/g, "");
}

/** One render's ground truth: component identity, height contract, line count,
 * first/last line previews. `lines` is the render OUTPUT; `widthInput` the
 * render INPUT. pi-tui 1.10.0 has no getHeight() — logged as "none" unless a
 * future version grows one (then the real value is logged). */
export function corvidDebugRender(
	kind: string,
	component: unknown,
	widthInput: number,
	lines: readonly string[] | undefined,
): void {
	if (corvidDebugOn === undefined) corvidDebugOn = process.env["CORVID_DEBUG"] === "1";
	if (!corvidDebugOn) return;
	const ctor = (component as { constructor?: { name?: string } } | undefined)?.constructor?.name ?? "?";
	let getHeight: string | number = "none"; // pi-tui 1.10.0: components have no getHeight
	const maybe = component as { getHeight?: () => number } | undefined;
	if (typeof maybe?.getHeight === "function") {
		try {
			getHeight = maybe.getHeight();
		} catch {
			getHeight = "threw";
		}
	}
	const count = lines?.length ?? -1;
	const first = lines?.[0] === undefined ? "" : corvidDebugPlain(lines[0]).slice(0, 60);
	const last = lines?.at(-1) === undefined ? "" : corvidDebugPlain(lines.at(-1) as string).slice(0, 60);
	corvidDebugLog(
		`${kind} component=${ctor} width_in=${widthInput} getHeight=${getHeight} lines=${count}` +
			` first=${JSON.stringify(first)} last=${JSON.stringify(last)}`,
	);
}

/** Render exception with stack (rethrown by the caller — this only records). */
export function corvidDebugRenderError(kind: string, component: unknown, error: unknown): void {
	if (corvidDebugOn === undefined) corvidDebugOn = process.env["CORVID_DEBUG"] === "1";
	if (!corvidDebugOn) return;
	const ctor = (component as { constructor?: { name?: string } } | undefined)?.constructor?.name ?? "?";
	const e = error as { message?: string; stack?: string } | undefined;
	corvidDebugLog(`${kind} component=${ctor} THREW: ${e?.message ?? String(error)}\n${e?.stack ?? "<no stack>"}`);
}

/** Frozen pixel grid: rows of cell-value digits (see the odin palette law). */
export type PixelGrid = string[];

/** null role = plain, uncolored text (body + background). */
type Role = "accent" | "text" | "dim" | "muted" | null;

// odin — THE OPERATOR'S EXACT PALETTE grids from his HAND-AUTHORED ARTBOARDS
// (2026-12-14 recolor). He drew the final art himself at exact effective
// resolution; the frozen source of record is assets/manual/odin-Artboard-*.png
// (byte-identical sha256 copies of the artwork source folder).
// Derivation is a LOSSLESS 1:1 mapping — each pixel classified by EXACT
// color, no dithering, no downsampling, no thresholding (the derive tool's
// snap report must show ZERO off-palette pixels). Cell values are indices
// into the 7-color artboard palette:
//   0 #000000 (terminal bg)  1 #333333 grey   2 #662D91 purple
//   3 #421366 deep purple    4 #FFA200 orange  5 #FFFFFF white (eye/highlights)
//   6 #C2C2C2 light grey
// Laws (the old single-white-dot law is OBSOLETE): palette-conformance
// (only artboard colors, per grid as drawn) + white-count equality with
// the artboard (header 9, rail 9, indicator 0). 2026-12-15:
// the operator re-saved Artboard-8 (redrawn scene, NINE whites — the raven's
// eye is now white too) and Artboard-9 (+23 grey px, two orange -> bg);
// the Artboard-3 frames were re-saved byte-identical. Later the same day
// he RESIZED the header to 50x38 for the square-pixel terminal geometry
// (Ubuntu Mono W410 @ 8, cell 6x12px, ratio 2.002 — half-block cells
// render as 6x6px squares, so the artboard is drawn 1:1 in cells) and
// re-touched Artboard-9's art; the 64x28 layout survives byte-identical
// in odin-Artboard-1.png as provenance.
//
// RE-RUN: `node odin-derive.mjs --from-manual [--previews]` — reads
// the artboards, asserts the palette + white-count laws, verifies the frame
// phase order, round-trips the grids back to the artboards byte-for-byte,
// prints the TS literals and regenerates the preview PNGs in the SHIPPED
// dark paint (= the exact artboard values; --previews-light renders the
// adapted light palette).

// odin header scene 50x38 px -> 19 terminal lines (the operator's Artboard-8,
// 2026-12-15 RESIZE for the square-pixel terminal geometry — Ubuntu Mono
// W410 @ size 8, cell 6x12px, ratio 2.002; half-block cells render 6x6px
// squares, so the artboard is drawn 1:1 in cells. SUPERSEDES the 64x28
// layout, which survives byte-identical in odin-Artboard-1.png as
// provenance): the raven bust lower-left (purple body, deep-purple
// shading, grey detail, orange beak accents), the white eyes + highlight
// tones, and the pixel-dissolve field above/right that he drew by hand.
// Artboard histogram (verified pixel-exact from the file): #000000 x1438,
// #333333 x202, #662D91 x204, #421366 x23, #FFA200 x22, #FFFFFF x9
// (the wanderer's eye block PLUS the raven's eye — nine whites),
// #C2C2C2 x2.
export const ODIN_GRID: PixelGrid = [
	"00000000000000000001010000000000000000000000000000",
	"00000000000000000000111110000000000000000000000000",
	"00000000000000000001010111110000000100000000000000",
	"00000000000000000100001101111100000000000000000000",
	"00000000000000000000100110101010001001100000000000",
	"00000000000001010000000000111101000010444000000001",
	"00000000000000001001001000011111110111400000001110",
	"00000000000000000000000010111011111111011111111111",
	"00000000000000010000010000011111011111110111111000",
	"00000000000100000101000010000111111111111110110100",
	"00000000000000000000001000100010111111111111000000",
	"00000000000001001000000000000011101100000000000000",
	"00000000000000000000100010000111111101000000000000",
	"00000000000000000000000000001114141000001000000000",
	"00000000000000000000000000010111404000000000000000",
	"00000000000000000000001001111111100000000000000000",
	"00022222220000011100000000010111000000000000000000",
	"00222222222000110444000000101010000000000000000000",
	"00002222230300111400000000000000000000000000000000",
	"00002222300031111000000000000000000000000000000000",
	"00002222350031111000000000000000000000000000000000",
	"00002222300031110000000000000000000000000000000000",
	"00000222300031100000000000000000000000000000000000",
	"00000222300311000000000000000000000000000000000000",
	"00000222300204000000000000000000000000000000000000",
	"00002222230220400000000000000000000000000000000000",
	"00023222220222222000000000000000000000000000000000",
	"00232222220222226200000000000000000000000000000000",
	"00232232220222225600000000000000000000000000000000",
	"00222232222322220550000000000000000000000000000000",
	"00222222222332220255500000000000000000000000000000",
	"00222222222223220254450000000000000000000000000000",
	"02222222222202220200400000000000000000000000000000",
	"02222222222200022000400000000000000000000000000000",
	"02222222222220002000400000000000000000000000000000",
	"02222222222220000000400000000000000000000000000000",
	"22222222222220000000400000000000000000000000000000",
	"22222222222220000000400000000000000000000000000000",
];

// indicator frames 18x2 px -> 1 line each (the operator's Artboard-3 set,
// RECOLORED 2026-12-14 to #333333 grey + #000000 bg — subtle grey static;
// geometry is byte-identical to the first artboard set). Four genuinely
// phase-shifted static fields, no white. The files were saved in arbitrary
// phase order; the shipping order below is the smoothest phase loop found
// by exhaustive adjacent-Hamming search (re-asserted by
// odin-derive.mjs --from-manual every run): base -> copy-copy -> copy ->
// copy-copy-copy gives steps 16 -> 14 -> 12 (wrap 18, cycle 60) where the
// raw file order jumps 16 -> 14 -> 20 (cycle 68).
export const ODIN_FRAMES: PixelGrid[] = [
	[
		"111110110101010110",
		"111001100110101101",
	],
	[
		"111011101001001010",
		"111101010101010101",
	],
	[
		"111001001001001101",
		"111101100110111010",
	],
	[
		"111011011010110101",
		"111100101101101010",
	],
];

// ---------------------------------------------------------------------------
// ODIN PAINT — THE OPERATOR'S EXACT PALETTE, painted through theme.style rgb
// (pi-tui's own color pipeline: truecolor out, 256-color degradation,
// proper resets — no hand-rolled ANSI). The DARK paint is the artboards'
// exact values, cell value -> artboard color:
//   0 #000000 bg — renders PLAIN (the terminal background, never painted)
//   1 #333333 grey detail        2 #662D91 purple (the body/accent)
//   3 #421366 deep purple        4 #FFA200 orange accents
//   5 #FFFFFF white (eye/highlights — kept as drawn)
//   6 #C2C2C2 light grey highlight tone
// The old theme-token paint (accent/text roles) is GONE: odin no longer
// follows the theme's accent — it IS the operator's palette.
// ---------------------------------------------------------------------------

/** rgb triple (artboard-exact unless noted). */
type Rgb = readonly [number, number, number];
/** How a cell paints: a theme role (UI chrome) or an exact rgb color (the art). */
type CellColor = Exclude<Role, null> | { readonly rgb: Rgb };
type ColorMap = Record<number, CellColor | null | undefined>;

/**
 * THE ODIN THEME SURFACE — the only color a future color-theme option may
 * change, registered under its named role (the operator's artboard value as the
 * default):
 *
 *   robe       #662D91 — the body/accent purple (cell value 2)
 *
 * robeShadow (#421366, cell value 3) is DERIVED, not independently
 * theme-able: it is computed from whatever robe resolves to through the
 * OKLCH shade formula (deriveOdinRobeShadow below), so a future theme
 * override that changes robe automatically shifts the shadow with it and
 * the pair keeps reading exactly as the operator drew it. Everything else in the
 * odin palette — the black bg (never painted), the white eye/highlights, the
 * greys, the orange — is FIXED art and is NOT part of this table. The
 * renderer (odinColorMap) reads this table fresh on EVERY paint, so
 * assigning robe (or calling setOdinThemeColors) re-colors BOTH purples
 * everywhere — header, rail and indicator surfaces, dark and light
 * appearance alike (the light adaptation flows the derived pair through;
 * see the OKLCH note below).
 */

// --- the robe -> robeShadow shade formula (OKLCH) --------------------------
// sRGB -> OKLCH -> sRGB via Bjorn Ottosson's OKLab reference constants.
// THE MEASURED RELATIONSHIP (from the operator's default pair, 2026-12-15):
//   robe   #662D91 -> OKLCH(L 0.426373, C 0.159558, h -53.003deg)
//   shadow #421366 -> OKLCH(L 0.312801, C 0.135745, h -54.628deg)
// The shadow keeps the pair's relationship exactly:
//   L_shadow = L_robe * 0.733633   (lightness scaled to ~73.4%)
//   C_shadow = C_robe * 0.850752   (chroma scaled to ~85.1%)
//   h_shadow = h_robe - 1.6247deg  (the pair's measured hue offset)
// Applied to the DEFAULT robe this reproduces #421366 BYTE-EXACTLY (the
// formula is calibrated on the pair — the default render is unchanged);
// applied to any future robe override it carries the hue over and keeps
// the same relative depth (verified: hue within ~2deg and the L ratio
// within ~0.005 for any robe with meaningful chroma).
const ODIN_SHADE = {
	kL: 0.7336326560374737,
	kC: 0.8507523725949698,
	dhDeg: -1.624662063732778,
} as const;

/** sRGB (0-255 gamma-encoded) -> OKLCH. */
function srgbToOkLch([r, g, b]: Rgb): { L: number; C: number; hDeg: number } {
	const lin = (c: number): number => {
		const x = c / 255;
		return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
	};
	const R = lin(r), G = lin(g), B = lin(b);
	const l = 0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B;
	const m = 0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B;
	const s = 0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B;
	const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
	const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
	const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
	const bAx = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
	return { L, C: Math.hypot(a, bAx), hDeg: (Math.atan2(bAx, a) * 180) / Math.PI };
}

/** OKLCH -> sRGB (0-255 gamma-encoded, gamut-clamped, rounded). The shade
 * only ever scales lightness/chroma DOWN from a valid robe, so the clamp
 * is belt-and-braces for extreme overrides. */
function okLchToSrgb({ L, C, hDeg }: { L: number; C: number; hDeg: number }): Rgb {
	const h = (hDeg * Math.PI) / 180;
	const ax = C * Math.cos(h);
	const bx = C * Math.sin(h);
	const l_ = L + 0.3963377774 * ax + 0.2158037573 * bx;
	const m_ = L - 0.1055613458 * ax - 0.0638541728 * bx;
	const s_ = L - 0.0894841775 * ax - 1.2914855480 * bx;
	const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
	const gam = (x: number): number => {
		const c = Math.min(1, Math.max(0, x));
		return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
	};
	return [
		gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		gam(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
	];
}

/** The DERIVED robe shadow: robe's hue carried over (plus the pair's
 * measured hue offset), lightness and chroma scaled by the measured pair
 * ratios. Calibrated to reproduce #421366 byte-exactly from the default
 * robe #662D91. */
export function deriveOdinRobeShadow(robe: Rgb): Rgb {
	const { L, C, hDeg } = srgbToOkLch(robe);
	return okLchToSrgb({ L: L * ODIN_SHADE.kL, C: C * ODIN_SHADE.kC, hDeg: hDeg + ODIN_SHADE.dhDeg });
}

const ODIN_THEME_COLOR_DEFAULTS = {
	// #313348 — the thinking-box violet: the glass theme's customMessageBg
	// token (okhsl(280 26% 23%)) resolved byte-exact through pi-tui — the
	// same token the thinking/memory/goal surfaces paint. 2026-12-16: the operator
	// KEPT this as the robe for the glass colour scheme ("after seeing it
	// for a while I think this robe colour is the keeper") after the amber
	// trials (#B6AA96 tan, #4A3125 brown-amber). The artboard's original
	// #662D91 remains the art source of record; the runtime default is now
	// this keeper value. Revert = one constant. The shadow derives from it
	// automatically (#313348 -> #1C1E2E through the calibrated pair formula
	// below).
	robe: [49, 51, 72] as Rgb,
};

/** The live theme-color table — the single overridable paint source.
 * `robe` is the ONLY overridable input; robeShadow is a derived getter
 * (see deriveOdinRobeShadow) so it always tracks whatever robe resolves
 * to. Starts at the artboard defaults. */
export const ODIN_THEME_COLORS: {
	robe: Rgb;
	readonly robeShadow: Rgb;
} = {
	robe: ODIN_THEME_COLOR_DEFAULTS.robe,
	get robeShadow(): Rgb {
		return deriveOdinRobeShadow(this.robe);
	},
};

export type OdinThemeColors = typeof ODIN_THEME_COLORS;

/** Programmatic override hook for a future color-theme option: set the
 * robe paint (an omitted/undefined robe resets to the artboard default)
 * and invalidate the render caches so the next paint picks the value up.
 * The robe shadow is re-derived automatically — there is deliberately no
 * way to override robeShadow or the fixed odin paints. */
export function setOdinThemeColors(override?: Partial<Pick<OdinThemeColors, "robe">>): void {
	ODIN_THEME_COLORS.robe = override?.robe ?? ODIN_THEME_COLOR_DEFAULTS.robe;
	invalidateOdinRailLines();
}

/** The FIXED odin paints (cell -> rgb) that no theme may change, dark
 * terminals: EXACT artboard values. Cell 0 (#000000 bg) renders PLAIN — the
 * terminal background, never painted — so it has no entry here. */
const ODIN_FIXED_DARK_RGB: Record<number, Rgb | undefined> = {
	1: [51, 51, 51], // #333333 grey detail
	4: [255, 162, 0], // #FFA200 orange
	5: [255, 255, 255], // #FFFFFF white — the eye/highlights, as drawn
	6: [194, 194, 194], // #C2C2C2 light grey
};

// Light-appearance adaptation (Theme.appearance === "light"): computed,
// not hand-tuned. METHOD — OKLCH lightness compression: each FIXED artboard
// color is converted sRGB -> OKLCH; colors already at L <= 0.55 (the dark
// inks: #333333) are kept EXACTLY as drawn; brighter colors have their
// lightness mapped linearly from [0.55, 1.0] onto [0.50, 0.70] while chroma
// and hue are preserved, then converted back to sRGB and rounded. This
// darkens exactly the colors that wash out on a light background (white,
// #C2C2C2, #FFA200) while keeping their relative order, saturation and hue —
// the purple/grey structure of the art survives intact. The theme-able
// purple (robe) and its DERIVED shadow flow through UNCHANGED from
// ODIN_THEME_COLORS in both appearances — the derivation (deriveOdinRobeShadow)
// runs FIRST, then the light adaptation reads the derived pair as-is: both
// are dark inks by construction (the shade formula only scales lightness
// down), so no compression applies to them and the light adaptation is
// chained after the derivation, never in place of it.
//   #FFA200 (L 0.787) -> #C16900   #FFFFFF (L 1.000) -> #9E9E9E
//   #C2C2C2 (L 0.814) -> #858585
const ODIN_FIXED_LIGHT_RGB: Record<number, Rgb | undefined> = {
	1: [51, 51, 51],
	4: [193, 105, 0], // #FFA200 darkened
	5: [158, 158, 158], // #FFFFFF darkened
	6: [133, 133, 133], // #C2C2C2 darkened
};

/** Cell -> paint map for odin: robe resolved through the ODIN_THEME_COLORS
 * table, robeShadow DERIVED from it (see deriveOdinRobeShadow), everything
 * else fixed per appearance. */
export function odinColorMap(theme: Theme): ColorMap {
	const fixed = theme.appearance === "light" ? ODIN_FIXED_LIGHT_RGB : ODIN_FIXED_DARK_RGB;
	const map: ColorMap = {
		2: { rgb: ODIN_THEME_COLORS.robe },
		3: { rgb: ODIN_THEME_COLORS.robeShadow },
	};
	for (const key of Object.keys(fixed)) {
		const v = fixed[Number(key)];
		if (v) map[Number(key)] = { rgb: v };
	}
	return map;
}

// WORKING-INDICATOR VISIBILITY FIX (2026-12-15) — PAINT-ONLY, NOT ART.
// the operator's Artboard-3 frames draw their ink as #333333 (cell 1) — a choice
// he made for subtlety. Painted literally on a dark terminal's raw
// background (the working indicator renders verbatim, NO background fill,
// on the status line above the editor), #333333 measures 1.66:1 contrast
// against pure black and 1.1-1.5:1 against the near-black backgrounds of
// common dark terminal themes — far below the WCAG 2.x 3:1 graphics
// minimum, i.e. the indicator animates but is EFFECTIVELY INVISIBLE
// (verified: WCAG relative-luminance math; the operator reported "the working
// indicator is not present while streaming").
//
// FIX: for the INDICATOR PAINT ONLY (never the header/rail, which
// keep the exact artboard values), the grey ink cell paints #757575 in the
// dark appearance — measured 4.56:1 vs #000000, 4.07:1 vs #121212,
// 3.78:1 vs #1a1a1a, 3.62:1 vs #1e1e1e, 3.04:1 vs #282c34: at-or-above
// the 3:1 floor on every common dark terminal background while staying a
// clearly subdued grey (the header's light grey #C2C2C2 measures 11.8:1
// and white 21:1 against black, so #757575 keeps the operator's subtle-grey
// intent — a minimal bump, documented, FLAGGED FOR THE OPERATOR'S VERDICT).
// Light appearance keeps the artboard #333333 exactly (12.6:1 against a
// light terminal background — already clearly visible).
const ODIN_INDICATOR_GREY_DARK: Rgb = [117, 117, 117]; // #757575

/** Cell -> paint map for the odin WORKING INDICATOR only: the artboard
 * palette with the grey ink bumped to #757575 on dark terminals (see the
 * visibility note above). The artboard files and every other odin surface
 * keep the exact #333333 as drawn. */
export function odinIndicatorColorMap(theme: Theme): ColorMap {
	const map = odinColorMap(theme);
	if (theme.appearance !== "light") map[1] = { rgb: ODIN_INDICATOR_GREY_DARK };
	return map;
}

// ---------------------------------------------------------------------------
// GRID HELPERS
// ---------------------------------------------------------------------------

/** Half-open crop [x0,y0) -> sub-grid. */
export function subGrid(grid: PixelGrid, x0: number, y0: number, x1: number, y1: number): PixelGrid {
	return grid.slice(y0, y1).map((row) => row.slice(x0, x1));
}

function cell(row: string, x: number): number {
	return Number(row[x] ?? "0");
}

/**
 * Render a pixel grid to half-block terminal lines (2 pixel rows per line).
 * Guaranteed rectangular: every line is exactly `width` glyphs (color maps
 * style through theme.style, whose escapes sit outside the glyph count in
 * identity/width terms — art width is measured unpainted in the harness).
 *
 * `colors` maps cell values to their paint — an exact rgb color for the odin
 * art (or a theme role for UI chrome).
 *
 * A terminal cell can only show one glyph in one color, so a column with
 * two ink cells of differing colors renders █ in the top-preferring color
 * (top wins, falling through to bottom when the top is plain body).
 */
export function renderGrid(grid: PixelGrid, theme: Theme, colors: ColorMap): string[] {
	const width = grid[0]?.length ?? 0;
	const paint = (text: string, color: CellColor | null): string => {
		if (!color) return text;
		if (typeof color === "string") return theme.fg(color, text);
		const [r, g, b] = color.rgb;
		return theme.style(text, { fg: { kind: "rgb", r, g, b } });
	};
	const out: string[] = [];
	for (let y = 0; y < grid.length; y += 2) {
		const top = grid[y] ?? "";
		const bottom = y + 1 < grid.length ? grid[y + 1] ?? "" : "";
		let line = "";
		let buf = "";
		let curColor: CellColor | null = null;
		const flush = () => {
			if (buf) {
				line += paint(buf, curColor);
				buf = "";
			}
		};
		for (let x = 0; x < width; x++) {
			const t = cell(top, x);
			const b = cell(bottom, x);
			let ch: string;
			let color: CellColor | null;
			if (!t && !b) {
				ch = " ";
				color = null;
			} else if (t && b) {
				ch = "█";
				color = colors[t] ?? colors[b] ?? null;
			} else if (t) {
				ch = "▀";
				color = colors[t] ?? null;
			} else {
				ch = "▄";
				color = colors[b] ?? null;
			}
			if (color !== curColor) {
				flush();
				curColor = color;
			}
			buf += ch;
		}
		flush();
		out.push(line);
	}
	return out;
}

// ---------------------------------------------------------------------------
// CORVID PIXEL WORDMARK — the status line's "corvid" slot (option 4 + stem)
// ---------------------------------------------------------------------------
// PROVENANCE: source of record is the operator's approved option 4 ("operator", his
// hand-typed half-block mockup 2026-12-15) — preview of record
// assets/wordmark-drafts/wordmark-option4.png, draft data
// assets/wordmark-drafts/wordmark-draft.py (option 4, GLYPHS_OPERATOR +
// O_YELLOW_DARK). Approved 2026-12-15 — final, do not redesign.
//
// STEM AMENDMENT (the operator, 2026-12-16 — "the D was bothering me"): preview of
// record assets/wordmark-drafts/d-options.png, PANEL B ("your sketch
// literal"), then refined the same day (the operator: "make the indicated block
// the darker tone"). Net result, both the operator-approved:
//   • the D's top row is fully filled (top 111 — the notch is gone);
//   • the stem is the OVERHANG above cap height only: corvidWordmarkStemLine
//     paints the bottom half of the spacer cell directly above the D's
//     corner column (fg=robe) — one pixel-row taller than the wordmark;
//   • the D's corner cell itself is STANDARD DUOTONE (robe top / shadow
//     bottom — the interim full-robe block was too heavy; its lower half
//     went to the darker tone, rejoining the duotone rhythm).
// All other letterforms, the duotone law and the amber O are unchanged.
//
// Six 2px-tall letters (top,bottom bit rows), 3px wide except I=1, one 1px
// gap between letters -> a 21-column, 2-row pixel grid. ALL wordmark colors
// adhere to the colour mechanism (the operator, 2026-12-16): letters C,R,V,I,D
// paint the duotone through odinColorMap's robe + DERIVED robeShadow
// (exactly like the header/rail/indicator surfaces — a robe override
// recolors the wordmark with the rest of the odin art), and the O derives
// per paint as ×0.80 of the scheme's BEAK paint (cell 4) — "the yellow and
// a shade darker", now a function of the scheme instead of a frozen
// literal: dark #FFA200 × 0.80 = #CC8200 (the originally sanctioned tint,
// byte-identical), light-adapted beak #C16900 × 0.80 = #9A5400. The ×0.80
// accent rule is the operator's, sanctioned 2026-12-15; the wordmark introduces
// no color the odin system doesn't already resolve.

/** The wordmark letters, in order: (top, bottom) bit rows, "1" = ink.
 * Copied from wordmark-draft.py option 4 (GLYPHS_OPERATOR), with the operator's
 * 2026-12-16 amendments: the D's top row is fully filled (the option-4
 * 110 notch is gone — see the provenance note above), and the stem is
 * carried entirely by corvidWordmarkStemLine's overhang cell — this table
 * stays pure bit rows, every cell standard duotone/accent. */
const WORDMARK_LETTERS: readonly (readonly [string, string])[] = [
	["111", "111"], // C
	["111", "111"], // O — solid derived beak accent (see the provenance note above)
	["111", "100"], // R — the operator's tweak: bottom-left leg only
	["101", "010"], // V
	["1", "1"], // I — 1px wide
	["111", "111"], // D — the operator 2026-12-16: top row fully filled (the notch is
	//     gone; was option-4's 110/111) + the corner-column stem override below
];

/** the operator's 2026-12-16 stem override ("the D was bothering me", preview of
 * record assets/wordmark-drafts/d-options.png panel B): the D's CORNER
 * column — its third and last column, wordmark column 21 (0-based index 20)
 * — paints FULL-ROBE, top pixel robe AND bottom pixel robe, deliberately
 * breaking the duotone at exactly this one column (a solid stem). The stem
 * rises above cap height via corvidWordmarkStemLine (the spacer cell
 * directly above). The column is a fixed 0-based status-line index (the
 * 21st cell) — the stem has lived at the D's corner through every
 * letterform revision; re-verify by eye if the letterforms change. */
const WORDMARK_STEM_COLUMN = 20;

/** Wordmark width in status-line cells (letters + the 1px letter gaps). */
export const WORDMARK_COLS = 21;

/** One wordmark column's paint: an exact rgb per pixel row, null = the
 * unpainted gap (renders as a plain space). */
export interface WordmarkColumn {
	top: Rgb | null;
	bottom: Rgb | null;
}

/** Resolve a ColorMap entry to its exact rgb (odin's map carries only rgb
 * paints; a role-string entry or a miss means unpainted). */
function wordmarkRgb(color: CellColor | null | undefined): Rgb | null {
	return typeof color === "object" && color !== null ? color.rgb : null;
}

/** The wordmark's accent (the O): the operator's "the yellow and a shade darker"
 * rule — ×0.80 of the scheme's BEAK paint (odinColorMap cell 4), applied
 * per paint so the accent adheres to the colour scheme's light/dark
 * adaptation instead of being a frozen literal. Dark appearance:
 * #FFA200 × 0.80 = #CC8200 (byte-identical to the originally sanctioned
 * tint); light appearance: #C16900 × 0.80 = #9A5400. */
function wordmarkAccentRgb(beak: CellColor | null | undefined): Rgb {
	const rgb = wordmarkRgb(beak) ?? [255, 162, 0]; // defensive: artboard beak
	return [
		Math.round(rgb[0] * 0.8),
		Math.round(rgb[1] * 0.8),
		Math.round(rgb[2] * 0.8),
	];
}

/** The wordmark as a 21-column paint grid: the duotone letters through
 * odinColorMap (robe top / DERIVED robeShadow bottom — the option-2
 * body-shading pair), the O solid in the derived beak accent, letter gaps
 * unpainted. */
export function corvidWordmarkColumns(theme: Theme): WordmarkColumn[] {
	const colors = odinColorMap(theme);
	const robe = wordmarkRgb(colors[2]);
	const shadow = wordmarkRgb(colors[3]);
	const accent = wordmarkAccentRgb(colors[4]);
	const columns: WordmarkColumn[] = [];
	WORDMARK_LETTERS.forEach(([top, bottom], letter) => {
		if (letter > 0) columns.push({ top: null, bottom: null }); // the 1px letter gap
		const isO = letter === 1; // the O — solid accent both rows
		for (let x = 0; x < top.length; x++) {
			columns.push({
				top: isO ? accent : top[x] === "1" ? robe : null,
				bottom: isO ? accent : bottom[x] === "1" ? shadow : null,
			});
		}
	});
	return columns;
}

/** Paint ONE wordmark cell through the odin pipeline (theme.style rgb —
 * pi-tui's own color path: truecolor out, 256-color degradation, proper
 * resets — no hand-rolled ANSI):
 *   top + bottom -> "▀" fg=top bg=bottom;  top only    -> "▀" fg=top;
 *   bottom only  -> "▄" fg=bottom;         neither     -> " " plain.
 * THE DEFENSIVE LAW (paintMonitorSegment precedent): a styling failure
 * degrades to the plain glyph — a render never crashes over styling. */
function paintWordmarkCell(theme: Theme, column: WordmarkColumn): string {
	const { top, bottom } = column;
	const glyph = top ? "▀" : bottom ? "▄" : " ";
	if (!top && !bottom) return glyph;
	const options: { fg?: { kind: "rgb"; r: number; g: number; b: number }; bg?: { kind: "rgb"; r: number; g: number; b: number } } = {};
	if (top) options.fg = { kind: "rgb", r: top[0], g: top[1], b: top[2] };
	if (bottom) {
		if (top) {
			options.bg = { kind: "rgb", r: bottom[0], g: bottom[1], b: bottom[2] }; // ▀ fg=top, bg=bottom
		} else {
			options.fg = { kind: "rgb", r: bottom[0], g: bottom[1], b: bottom[2] }; // ▄ fg=bottom, default bg
		}
	}
	try {
		const painted = theme.style(glyph, options);
		if (typeof painted === "string" && painted.length > 0) return painted;
	} catch {
		// style unavailable — fall through to the plain glyph
	}
	return glyph;
}

/** The spacer line between the odin art and the wordmark: 20 plain cells,
 * then the stem cell — wordmark column 21 (0-based index 20, the D's corner
 * column) RISES above cap height as "▄" fg=robe: the bottom half of the
 * spacer cell sits directly above the wordmark's top edge, making the stem
 * one pixel taller than the rest of the mark (the operator 2026-12-16, "the D was
 * bothering me" — preview of record assets/wordmark-drafts/d-options.png
 * panel B). Same defensive law as paintWordmarkCell: a styling failure
 * degrades to the bare glyph over plain spaces — never a crash. */
export function corvidWordmarkStemLine(theme: Theme): string {
	const spaces = " ".repeat(WORDMARK_STEM_COLUMN); // the 20 plain spacer cells
	const robe = wordmarkRgb(odinColorMap(theme)[2]);
	if (!robe) return `${spaces} `; // no resolvable robe — a fully plain spacer
	try {
		const painted = theme.style("▄", { fg: { kind: "rgb", r: robe[0], g: robe[1], b: robe[2] } });
		if (typeof painted === "string" && painted.length > 0) return `${spaces}${painted}`;
	} catch {
		// style unavailable — fall through to the bare glyph
	}
	return `${spaces}▄`;
}

/** The composed CORVID wordmark: WORDMARK_COLS status-line cells, every
 * painted cell one of exactly: the robe, its DERIVED shadow, or the derived
 * beak accent (all three flow through the colour mechanism). The D's corner
 * cell is standard duotone (2026-12-16 tweak: the full-robe break was too
 * heavy — its lower half went shadow); the stem lives in the overhang above
 * cap height (corvidWordmarkStemLine). */
export function renderCorvidWordmark(theme: Theme): string {
	return corvidWordmarkColumns(theme)
		.map((column) => paintWordmarkCell(theme, column))
		.join("");
}

// ---------------------------------------------------------------------------
// ODIN ART ASSEMBLY
// ---------------------------------------------------------------------------

/** Header art: odin's full 50x38 header scene + ONE spacer line + the CORVID
 * pixel wordmark (the wordmark took the old muted "corvid: odin" subtitle's
 * slot in the 2026-12-16 relocation off the status line; the operator then asked
 * for one line of space between art and mark — header is 21 lines total,
 * the only header-height consumer is the harness count itself). LEFT-ALIGNED
 * with the art's left edge (column 0 — the art is left-flush, the old
 * subtitle's 3-space indent is dropped), same approved option-4 data (plus
 * the operator's 2026-12-16 stem amendment), same half-block paint law
 * (renderCorvidWordmark above). The spacer line is NOT blank: the stem
 * rises through it — corvidWordmarkStemLine paints the D's corner column
 * (wordmark column 21) one cell above cap height; every other spacer cell
 * stays a plain space. */
export function headerLines(theme: Theme): string[] {
	const art = renderGrid(ODIN_GRID, theme, odinColorMap(theme));
	return [...art, corvidWordmarkStemLine(theme), renderCorvidWordmark(theme)];
}

// ---------------------------------------------------------------------------
// SHARED RAIL GEOMETRY + FORMAT HELPERS
// (used by footer.ts, editor.ts and index.ts — kept here so the module
// dependency graph stays acyclic: odin-art imports nothing internal)
// ---------------------------------------------------------------------------

/** 999 and below as-is, then 1.2k (the canonical custom-footer format). */
export function fmtTokens(n: number): string {
	return n < 1000 ? `${n}` : `${(n / 1000).toFixed(1)}k`;
}

// Rail geometry: the gutter is RAIL_COLS terminal columns wide; the art is
// a 20x20 px artboard -> RAIL_LINES half-block lines (2 px rows per line),
// bottom-anchored across the prompt-bar + footer region. Below
// RAIL_MIN_WIDTH the rail hides ENTIRELY (no gutter, no overlay, no
// footer-left padding — the plain info footer renders) so tiny terminals
// keep a usable prompt with nothing drawn over them. 48 keeps the editor
// 28 input columns wide, which is enough room, so the threshold stays at
// 48 (documented, not tuned per-terminal).
export const RAIL_COLS = 20;
export const RAIL_LINES = 10;
export const RAIL_MIN_WIDTH = 48;

/**
 * TOP-ALIGNMENT PADDING — the prompt bar raised to the art top.
 *
 * The rail art is bottom-anchored over the prompt+footer region: its BOTTOM
 * RAIL_FOOTER_LINES rows always land on the rail footer (odinRailFooterLines
 * renders a fixed 4-line block), so the art's TOP row reaches the editor box's
 * top border exactly when the box is RAIL_PROMPT_LINES tall:
 *
 *     RAIL_PROMPT_LINES = RAIL_LINES - RAIL_FOOTER_LINES = 10 - 4 = 6
 *
 * While the wrapped editor renders FEWER than RAIL_PROMPT_LINES lines (a short
 * input: top border + text row(s) + bottom border, typically 3), the wrapper
 * APPENDS (RAIL_PROMPT_LINES - n) BLANK rows AFTER the box's bottom border row
 * — BELOW the box. The wrapped editor's render passes through BYTE-IDENTICAL
 * (no rows inserted, none removed): the glass box keeps its natural styled
 * shape and the input row stays right where it is; the pad rows
 * between the box and the footer lift the block so the box's top border meets
 * the art's top. When the editor renders RAIL_PROMPT_LINES or more (a
 * multi-line input outgrowing the rail), NOTHING is padded: the box grows
 * upward past the art, which stays bottom-anchored in the overlay.
 *
 * (The refinement dispatch's formula said "pad to RAIL_LINES"; the real
 * geometry — art bottom-anchored over prompt+footer with the footer fixed at
 * 4 rows — makes exact top-alignment need RAIL_LINES - 4. the operator's goal, box
 * top IN LINE with art top, is the law; the footer rows are accounted here,
 * judged from the real overlay anchor + footer render structure.)
 *
 * Filler rows are WRAPPER-authored: the wrapped editor's own rows (glass
 * styling included) pass through untouched. The pad rows sit BELOW the box,
 * so they can never stripe the glass box's interior; they are still
 * best-effort painted with the wrapped editor's panel fill (the glass
 * editor's userMessageBg through its sessionCtx theme) so they blend with
 * the terminal instead of showing as a darker band; ANY failure falls back
 * to plain spaces — a render must never crash over styling.
 */
export const RAIL_FOOTER_LINES = 4;
export const RAIL_PROMPT_LINES = RAIL_LINES - RAIL_FOOTER_LINES;

/** Filler rows the wrapper appends after the box's bottom border for an
 * inner render of `innerLines` lines (0 once the box is at/over target
 * height). */
export function railPromptPadCount(innerLines: number): number {
	return Math.max(0, RAIL_PROMPT_LINES - innerLines);
}

/** Per-pad-row filler: `index` is the pad row's position (0 = the first row
 * below the box's bottom border). Legacy single-row fillers keep working —
 * they simply ignore the index. */
export type RailPadFiller = (innerWidth: number, index: number) => string;

/**
 * Pad the wrapped editor's render to RAIL_PROMPT_LINES lines when it is
 * shorter, by APPENDING blank rows AFTER the box. The wrapped render passes
 * through byte-identical — no structural knowledge of the box needed at all:
 * rows are never inserted or removed, only added after the last one (the
 * box's bottom border is last by pi's render structure, but the pad doesn't
 * even rely on that). At/over target height the input array is returned
 * untouched (zero-pad law). Callers compose this BEFORE withRailGutter so
 * every pad row carries the gutter too.
 */
export function withRailPromptPad(
	inner: readonly string[],
	innerWidth: number,
	filler: RailPadFiller = (w) => " ".repeat(Math.max(0, w)),
): string[] {
	const pad = railPromptPadCount(inner.length);
	if (pad === 0) return inner as string[];
	return [
		...(inner as string[]),
		...Array.from({ length: pad }, (_, index) => filler(innerWidth, index)),
	];
}

// ---------------------------------------------------------------------------
// RAIL ARTBOARD LOADER — decode + classify + cache (odin-rail.png)
// ---------------------------------------------------------------------------

/** The registered artboard spec the loader enforces (clear error if violated).
 * relDir is relative to THIS module's directory (extensions/corvid/) since
 * the 2026-12-16 directory-extension merge — the pre-merge corvid.ts lived
 * one level up and needed the "corvid/" prefix. */
export const ODIN_RAIL_SPEC = {
	fileName: "odin-rail.png",
	relDir: "assets/manual",
	pxWidth: 20,
	pxHeight: 20,
	lineCount: 10,
	palette:
		"#000000 -> 0 (terminal bg), #333333 -> 1 (grey), #662D91 -> 2 (purple), #421366 -> 3 (deep purple), #FFA200 -> 4 (orange), #FFFFFF -> 5 (white), #C2C2C2 -> 6 (light grey)",
	law: "exactly NINE #FFFFFF pixels (the eye block as the operator drew it) and ZERO off-palette pixels",
} as const;

/**
 * PLACEHOLDER rail — a 20x20 crop of the odin header scene (the operator's
 * Artboard-8): the bust [cols 4-24, rows 18-38), which keeps the hood, the
 * body and ALL NINE header whites (the eye block + the raven's eye)
 * intact — the bottom-anchored 20 rows of the 38-row resized scene, the
 * same relative window the 64x28 crop used. Renders while
 * assets/manual/odin-rail.png is absent, and doubles as the fallback for
 * invalid artboards. (Replaces the old centered perch crop — the perch is
 * gone; the header is the surviving art the placeholder can draw from.)
 */
export const ODIN_RAIL_PLACEHOLDER_GRID: PixelGrid = subGrid(ODIN_GRID, 4, 18, 24, 38);

// --- artboard loader -------------------------------------------------------

const PNG_SIGNATURE: readonly number[] = [137, 80, 78, 71, 13, 10, 26, 10];

function pngU32(b: Uint8Array, off: number): number {
	return (((b[off] ?? 0) << 24) | ((b[off + 1] ?? 0) << 16) | ((b[off + 2] ?? 0) << 8) | (b[off + 3] ?? 0)) >>> 0;
}

/**
 * Minimal PNG decode to raw RGB triplets — what the artboard classification
 * needs, nothing more. Supports 8-bit, non-interlaced, color types 0 (gray),
 * 2 (RGB), 3 (palette), 4 (gray+alpha), 6 (RGBA); all five scanline filters.
 * Alpha is ignored (artboards are opaque).
 */
export function decodePngPixels(bytes: Uint8Array): { width: number; height: number; rgb: Uint8Array } {
	const sigOk = bytes.length > 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
	if (!sigOk) throw new Error("not a PNG file (bad signature)");
	let off = 8;
	let width = 0;
	let height = 0;
	let bitDepth = -1;
	let colorType = -1;
	let interlace = -1;
	let plte: Uint8Array | undefined;
	const idat: Uint8Array[] = [];
	while (off + 8 <= bytes.length) {
		const len = pngU32(bytes, off);
		const type = String.fromCharCode(bytes[off + 4] ?? 0, bytes[off + 5] ?? 0, bytes[off + 6] ?? 0, bytes[off + 7] ?? 0);
		const data = bytes.subarray(off + 8, Math.min(off + 8 + len, bytes.length));
		if (type === "IHDR") {
			width = pngU32(data, 0);
			height = pngU32(data, 4);
			bitDepth = data[8] ?? -1;
			colorType = data[9] ?? -1;
			interlace = data[12] ?? -1;
		} else if (type === "PLTE") {
			plte = data;
		} else if (type === "IDAT") {
			idat.push(data);
		} else if (type === "IEND") {
			break;
		}
		off += 12 + len;
	}
	if (!width || !height) throw new Error("PNG missing IHDR");
	if (bitDepth !== 8) throw new Error(`unsupported bit depth ${bitDepth} (need 8)`);
	if (interlace !== 0) throw new Error("unsupported interlaced PNG (need non-interlaced)");
	const channels = colorType === 2 ? 3 : colorType === 6 ? 4 : colorType === 4 ? 2 : colorType === 0 || colorType === 3 ? 1 : -1;
	if (channels < 0) throw new Error(`unsupported PNG color type ${colorType}`);
	const packed = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
	let p = 0;
	for (const d of idat) {
		packed.set(d, p);
		p += d.length;
	}
	const raw = inflateSync(packed);
	const stride = width * channels;
	if (raw.length < height * (stride + 1)) throw new Error("truncated PNG pixel data");
	const img = new Uint8Array(height * stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)] ?? 0;
		const src = y * (stride + 1) + 1;
		const dst = y * stride;
		for (let x = 0; x < stride; x++) {
			const rb = raw[src + x] ?? 0;
			const a = x >= channels ? img[dst + x - channels] ?? 0 : 0;
			const b = y > 0 ? img[dst - stride + x] ?? 0 : 0;
			const c = x >= channels && y > 0 ? img[dst - stride + x - channels] ?? 0 : 0;
			let v: number;
			if (filter === 0) {
				v = rb;
			} else if (filter === 1) {
				v = rb + a;
			} else if (filter === 2) {
				v = rb + b;
			} else if (filter === 3) {
				v = rb + ((a + b) >> 1);
			} else if (filter === 4) {
				const pa = Math.abs(b - c);
				const pb = Math.abs(a - c);
				const pc = Math.abs(a + b - 2 * c);
				v = rb + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
			} else {
				throw new Error(`unsupported PNG filter ${filter}`);
			}
			img[dst + x] = v & 0xff;
		}
	}
	const rgb = new Uint8Array(width * height * 3);
	for (let i = 0; i < width * height; i++) {
		let r: number;
		let g: number;
		let b: number;
		if (colorType === 2) {
			r = img[i * 3] ?? 0;
			g = img[i * 3 + 1] ?? 0;
			b = img[i * 3 + 2] ?? 0;
		} else if (colorType === 0) {
			r = g = b = img[i] ?? 0;
		} else if (colorType === 3) {
			const idx = (img[i] ?? 0) * 3;
			if (!plte || idx + 2 >= plte.length) throw new Error("palette index out of range");
			r = plte[idx] ?? 0;
			g = plte[idx + 1] ?? 0;
			b = plte[idx + 2] ?? 0;
		} else if (colorType === 4) {
			r = g = b = img[i * 2] ?? 0;
		} else {
			r = img[i * 4] ?? 0;
			g = img[i * 4 + 1] ?? 0;
			b = img[i * 4 + 2] ?? 0;
		}
		rgb[i * 3] = r;
		rgb[i * 3 + 1] = g;
		rgb[i * 3 + 2] = b;
	}
	return { width, height, rgb };
}

/** The lossless rail palette, mirroring `odin-derive.mjs --from-manual`. */
const RAIL_PALETTE: readonly (readonly [number, number, number, number])[] = [
	[0, 0, 0, 0], // #000000 -> 0 terminal bg
	[51, 51, 51, 1], // #333333 -> 1 grey detail
	[102, 45, 145, 2], // #662D91 -> 2 purple
	[66, 19, 102, 3], // #421366 -> 3 deep purple
	[255, 162, 0, 4], // #FFA200 -> 4 orange
	[255, 255, 255, 5], // #FFFFFF -> 5 white (the eye block)
	[194, 194, 194, 6], // #C2C2C2 -> 6 light grey
];

export type RailClassification =
	| { ok: true; grid: PixelGrid; snapped: number; whites: number }
	| { ok: false; message: string };

/**
 * Classify raw RGB pixels into rail cell values: exact palette colors map
 * 1:1 (the lossless --from-manual law); off-palette pixels SNAP to the
 * nearest palette color and are counted (the snap report — the operator's
 * artboard has ZERO). Enforces the registered spec: exact size +
 * white-count equality with the artboard (NINE whites — the eye block as
 * drawn; the old single-white-dot law is obsolete).
 */
export function classifyRailPixels(width: number, height: number, rgb: Uint8Array): RailClassification {
	if (width !== ODIN_RAIL_SPEC.pxWidth || height !== ODIN_RAIL_SPEC.pxHeight) {
		return {
			ok: false,
			message: `odin rail artboard: expected ${ODIN_RAIL_SPEC.pxWidth}x${ODIN_RAIL_SPEC.pxHeight} px (-> ${ODIN_RAIL_SPEC.lineCount} terminal lines), got ${width}x${height} — re-export at exact effective resolution`,
		};
	}
	const grid: PixelGrid = [];
	let snapped = 0;
	let whites = 0;
	for (let y = 0; y < height; y++) {
		let row = "";
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 3;
			const r = rgb[i] ?? 0;
			const g = rgb[i + 1] ?? 0;
			const b = rgb[i + 2] ?? 0;
			let value = -1;
			for (const c of RAIL_PALETTE) {
				if (r === c[0] && g === c[1] && b === c[2]) {
					value = c[3];
					break;
				}
			}
			if (value < 0) {
				snapped++;
				let best = RAIL_PALETTE[0];
				let bestD = Infinity;
				for (const c of RAIL_PALETTE) {
					const d = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2;
					if (d < bestD) {
						bestD = d;
						best = c;
					}
				}
				value = best?.[3] ?? 0;
			}
			if (value === 5) whites++;
			row += String(value);
		}
		grid.push(row);
	}
	if (whites !== 9) {
		return {
			ok: false,
			message: `odin rail artboard: white-count law violated — found ${whites} #FFFFFF pixel(s); the rail carries exactly NINE (the eye block as the operator drew it)`,
		};
	}
	return { ok: true, grid, snapped, whites };
}

/** What the rail renders from: the operator's artboard, the placeholder, or an error + placeholder. */
export type OdinRailArt =
	| { kind: "artboard"; grid: PixelGrid; snapped: number }
	| { kind: "placeholder"; grid: PixelGrid }
	| { kind: "error"; message: string; grid: PixelGrid };

/** Decode + classify raw PNG bytes through the rail spec (loader core, testable without the file). */
export function decodeRailArtboardBytes(bytes: Uint8Array): OdinRailArt {
	try {
		const png = decodePngPixels(bytes);
		const cls = classifyRailPixels(png.width, png.height, png.rgb);
		if (!cls.ok) return { kind: "error", message: cls.message, grid: ODIN_RAIL_PLACEHOLDER_GRID };
		return { kind: "artboard", grid: cls.grid, snapped: cls.snapped };
	} catch (e) {
		return {
			kind: "error",
			message: `odin rail artboard unreadable: ${e instanceof Error ? e.message : String(e)} — export an 8-bit non-interlaced PNG at ${ODIN_RAIL_SPEC.pxWidth}x${ODIN_RAIL_SPEC.pxHeight}`,
			grid: ODIN_RAIL_PLACEHOLDER_GRID,
		};
	}
}

let railArtCache: OdinRailArt | undefined;

/** Forget the cached artboard — /corvid-reload re-reads the PNG after this. */
export function resetOdinRailArtCache(): void {
	railArtCache = undefined;
}

function odinRailArtboardPaths(): string[] {
	const rel = `${ODIN_RAIL_SPEC.relDir}/${ODIN_RAIL_SPEC.fileName}`;
	const candidates: string[] = [];
	// PRIMARY candidate: this module's own directory + relDir. Since the
	// 2026-12-16 directory-extension merge the module IS extensions/corvid/,
	// so the primary path is extensions/corvid/assets/manual/odin-rail.png
	// (pre-merge, corvid.ts lived one level up and prefixed "corvid/").
	try {
		const here = fileURLToPath(import.meta.url);
		const cut = here.lastIndexOf("/");
		if (cut > 0) candidates.push(`${here.slice(0, cut)}/${rel}`);
	} catch {
		// import.meta.url unavailable in this runtime — the home fallback applies
	}
	// FALLBACK ONLY (never masks the primary): the homedir path the loader
	// used before import.meta.url resolution existed.
	candidates.push(`${homedir()}/.pi/agent/extensions/corvid/${rel}`);
	return candidates;
}

/**
 * Load the rail art: the artboard PNG when present and valid, otherwise the
 * placeholder (absent file = silent placeholder — the operator hasn't landed it
 * yet; present-but-invalid = error art + message for the UI to surface).
 * Cached per session; /corvid-reload clears the cache.
 */
export function loadOdinRailArt(pathOverride?: string): OdinRailArt {
	if (!pathOverride && railArtCache) return railArtCache;
	const paths = pathOverride ? [pathOverride] : odinRailArtboardPaths();
	const found = paths.find((p) => existsSync(p));
	let art: OdinRailArt;
	if (!found) {
		art = { kind: "placeholder", grid: ODIN_RAIL_PLACEHOLDER_GRID };
	} else {
		const decoded = decodeRailArtboardBytes(readFileSync(found));
		art = decoded.kind === "error" ? { ...decoded, message: `${decoded.message} (${found})` } : decoded;
	}
	if (!pathOverride) railArtCache = art;
	return art;
}

let railLinesCache: { art: OdinRailArt; theme: Theme; lines: string[] } | undefined;

/** Invalidate the rendered rail lines (theme changes / art reloads). */
export function invalidateOdinRailLines(): void {
	railLinesCache = undefined;
}

/** The rail art as half-block terminal lines: RAIL_LINES lines x RAIL_COLS cols. */
export function odinRailLines(theme: Theme): { lines: string[]; source: OdinRailArt["kind"] } {
	const art = loadOdinRailArt();
	const hit = railLinesCache;
	if (hit && hit.art === art && hit.theme === theme) return { lines: hit.lines, source: art.kind };
	const lines = renderGrid(art.grid, theme, odinColorMap(theme)).map((l) => truncateToWidth(l, RAIL_COLS));
	railLinesCache = { art, theme, lines };
	return { lines, source: art.kind };
}
