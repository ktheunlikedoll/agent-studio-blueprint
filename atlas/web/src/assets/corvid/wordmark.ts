/*
 * CORVID wordmark, 21 columns x 2 rows, plus the D stem. DATA ONLY: no JSX, no Tailwind classes.
 * GENERATED from references/corvid/corvid-wordmark-21x2.json (one-off generator, not kept in the repo).
 *
 * User space 0 0 21 3: y=0 is the D stem row (column 20, robe), y=1 the top row, y=2 the bottom row.
 * Roles: robe -> var(--color-robe) (top) / var(--color-robe-shadow) (bottom); accent (the O, both rows) ->
 * var(--color-amber). Gap columns paint nothing. Same run-length rule as the character (runPath).
 */
import { runPath } from "./odin-grid";

export const WORDMARK_COLS = 21;
export const WORDMARK_ROWS = 3;

/** r = robe, s = robe shadow, a = amber accent, . = nothing painted. */
export const WORDMARK_GRID: readonly string[] = [
  "....................r",
  "rrr.aaa.rrr.r.r.r.rrr",
  "sss.aaa.s....s..s.sss",
];

export interface WordmarkPaint {
  role: string;
  fill: string;
  d: string;
}

const WORDMARK_ROLES: readonly { char: string; role: string; fill: string }[] = [
  { char: "r", role: "robe", fill: "var(--color-robe)" },
  { char: "s", role: "shadow", fill: "var(--color-robe-shadow)" },
  { char: "a", role: "accent", fill: "var(--color-amber)" },
];

/** One `<path>` per role, in role order. */
export const WORDMARK_PAINT: readonly WordmarkPaint[] = WORDMARK_ROLES.map((p) => ({
  role: p.role,
  fill: p.fill,
  d: runPath(WORDMARK_GRID, p.char),
})).filter((p) => p.d !== "");
