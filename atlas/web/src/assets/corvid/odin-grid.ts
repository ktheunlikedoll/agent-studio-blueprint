/*
 * CORVID artboard 8, 50 x 38 artboard pixels. DATA ONLY: no JSX, no Tailwind classes.
 * ODIN_GRID is generated from references/corvid/odin-header-grid-50x38.json (one-off generator, not kept in
 * the repo). Do not hand-edit the rows; regenerate from the reference instead.
 *
 * Palette (art-direction spec, STRATEGY §8.5). Every artboard colour is realised through a theme token, so no
 * colour literal enters web/src (css_audit allowlist unchanged). Artboard greys and robe tones are the reference
 * values in the spec table; the runtime maps them onto the theme tokens below:
 *   0  artboard ground (black), NOT painted (transparent)
 *   1  raven and dissolve scatter (artboard grey)  -> var(--color-rule)        (decorative, 1.5:1 on substrate)
 *   2  robe (artboard purple)                       -> var(--color-robe)
 *   3  robe shadow (artboard deep purple)           -> var(--color-robe-shadow)
 *   4  amber (exact)                                -> var(--color-amber)
 *   5  eye and highlight (white)                    -> var(--color-ink)        (warm ink, 15.3:1)
 *   6  light grey                                   -> var(--color-ink-2)
 *
 * Artboard form: two-colour cells. EVERY inked artboard pixel is painted (no terminal half-block top-wins).
 * runPath() emits one run-length rectangle per horizontal run of one digit: `M{x} {y}h{w}v1h-{w}z`,
 * in user space `0 0 50 38`. Rectangles never overlap (one digit per cell), so nonzero fill is exact.
 */

export const ODIN_COLS = 50;
export const ODIN_ROWS = 38;

export const ODIN_GRID: readonly string[] = [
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

export interface InkPalette {
  /** Artboard digit as it appears in ODIN_GRID. */
  digit: string;
  /** Theme token, the only fill this artboard ever uses. */
  fill: string;
  /** Role, for the reader and for the tests. */
  role: string;
}

/** Inked digits only. Digit 0 (ground) is deliberately absent: it is never painted. */
export const ODIN_PALETTE: readonly InkPalette[] = [
  { digit: "1", fill: "var(--color-rule)", role: "raven and dissolve scatter" },
  { digit: "2", fill: "var(--color-robe)", role: "robe" },
  { digit: "3", fill: "var(--color-robe-shadow)", role: "robe shadow" },
  { digit: "4", fill: "var(--color-amber)", role: "amber beak" },
  { digit: "5", fill: "var(--color-ink)", role: "eye and highlight" },
  { digit: "6", fill: "var(--color-ink-2)", role: "light grey" },
];

/**
 * Run-length rectangle path for every cell of `rows` that holds `digit`. Pure; one `M h v h z` subpath per
 * horizontal run. Shared by the character (odin) and the wordmark, so the same geometry rule renders both.
 */
export function runPath(rows: readonly string[], digit: string): string {
  let d = "";
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y] ?? "";
    let x = 0;
    while (x < row.length) {
      if (row.charAt(x) !== digit) {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row.charAt(x) === digit) x++;
      const w = x - start;
      d += `M${start} ${y}h${w}v1h-${w}z`;
    }
  }
  return d;
}

/** One `<path>` per inked palette entry, in palette order. Empty runs are dropped. */
export interface InkPaint {
  fill: string;
  role: string;
  d: string;
}

export const ODIN_PAINT: readonly InkPaint[] = ODIN_PALETTE.map((p) => ({
  fill: p.fill,
  role: p.role,
  d: runPath(ODIN_GRID, p.digit),
})).filter((p) => p.d !== "");
