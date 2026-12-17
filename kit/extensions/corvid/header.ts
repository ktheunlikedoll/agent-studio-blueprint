/**
 * header — odin's header: the 50x38 sprite (19 art terminal lines) replaces
 * the pi mascot, with the CORVID pixel wordmark (the operator's approved option 4
 * + his 2026-12-16 stem amendment, d-options.png panel B — relocated here
 * from the status line 2026-12-16) as ONE line directly below the art —
 * left-aligned with the art's left edge, same half-block paint law (see
 * headerLines in odin-art.ts).
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { headerLines } from "./odin-art.ts";

/** Set the header to odin's sprite. */
export function applyHeader(ctx: ExtensionContext): void {
	if (ctx.mode !== "tui") return;
	ctx.ui.setHeader((_tui, theme) => ({
		render(_width: number): string[] {
			return headerLines(theme);
		},
		invalidate() {},
	}));
}
