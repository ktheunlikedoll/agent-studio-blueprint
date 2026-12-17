// Pluggable label metrics (STRATEGY §4.1/§4.3: real font metrics come from the bundled font in a later slice).
// V1 ships a deterministic default: per-character advance tables in 1/1000 em, weight 600 and 400.
// These are APPROXIMATE grotesque advances, not measured from Public Sans. They are only used to decide
// identity truncation and label box width. Recorded as a V1 deviation; replace via LabelMetrics injection.

import { IDENTITY_MAX_TEXT_W } from "./constants";

export type FontWeight = 400 | 600;

export interface LabelMetrics {
  /** Advance width of `text` in px at `sizePx` and `weight`. Must be deterministic. */
  width(text: string, sizePx: number, weight: FontWeight): number;
  /** Stable name recorded in layout stats. */
  readonly name: string;
}

// Advances per 1000 em. Index by weight: [400, 600].
const LOWER = [540, 560] as const;
const UPPER = [640, 660] as const;
const DIGIT = [560, 560] as const; // tabular by definition: every digit has the same advance
const OVERRIDES: Record<string, readonly [number, number]> = {
  i: [250, 260], l: [250, 260], j: [250, 260], "'": [200, 210], "|": [260, 270],
  t: [330, 340], f: [320, 330], r: [370, 380], m: [840, 860], w: [760, 780],
  I: [270, 280], M: [800, 820], W: [900, 920], " ": [250, 260], ".": [250, 260], ",": [250, 260],
  "-": [330, 340], "_": [500, 500], "/": [420, 430], ":": [250, 260], "(": [330, 340], ")": [330, 340],
  "·": [250, 260], "…": [1000, 1000], "@": [900, 900], "#": [600, 600], "%": [800, 800],
};

function advance(ch: string, weightIndex: 0 | 1): number {
  const over = OVERRIDES[ch];
  if (over) return over[weightIndex];
  if (ch >= "a" && ch <= "z") return LOWER[weightIndex];
  if (ch >= "A" && ch <= "Z") return UPPER[weightIndex];
  if (ch >= "0" && ch <= "9") return DIGIT[weightIndex];
  return 560;
}

/** Default table-based provider. Pure function of its inputs. */
export const TABLE_METRICS: LabelMetrics = {
  name: "table-approx-grotesque-v1",
  width(text, sizePx, weight) {
    const idx = weight === 600 ? 1 : 0;
    let units = 0;
    for (const ch of text) units += advance(ch, idx);
    return (units * sizePx) / 1000;
  },
};

/** Round a width up to the 8px grid. */
export function gridCeil(px: number): number {
  return Math.ceil(px / 8) * 8;
}

/** Identity text as drawn on the label: unchanged when it fits the budget, else cut with an ellipsis. */
export function fitIdentity(identity: string, metrics: LabelMetrics, maxW = IDENTITY_MAX_TEXT_W): { text: string; truncated: boolean } {
  const sizePx = 13;
  if (metrics.width(identity, sizePx, 600) <= maxW) return { text: identity, truncated: false };
  let cut = identity;
  while (cut.length > 0 && metrics.width(`${cut}…`, sizePx, 600) > maxW) cut = cut.slice(0, -1);
  return { text: `${cut}…`, truncated: true };
}
