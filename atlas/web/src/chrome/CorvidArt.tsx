import { ODIN_COLS, ODIN_PAINT, ODIN_ROWS } from "../assets/corvid/odin-grid";
import { WORDMARK_COLS, WORDMARK_PAINT, WORDMARK_ROWS } from "../assets/corvid/wordmark";

/*
 * CORVID chrome art (art-direction spec, CORVID chrome layer). Inline SVG, no url(), no raster: export-safe.
 *   - Integer scale only: the character is 50 x 38 user units, drawn at scale px per unit (1 = the mark, 4 = the
 *     plate). Each unit is one whole CSS pixel, so the grid is never resampled.
 *   - shapeRendering="crispEdges" and style imageRendering="pixelated" keep every artboard pixel a sharp square.
 *   - max-w-none: the base reset clamps every svg to max-width: 100%, which would resample an integer grid.
 *   - Decorative: aria-hidden, not focusable. The name lives in the sr-only text the caller provides.
 *   - Fills are theme tokens only (var(--color-…)); no colour literal.
 */

export interface CorvidCharacterProps {
  /** Integer px per artboard pixel. Rounded and floored at 1. 1 = the mark (50 x 38), 4 = the plate (200 x 152 at md+, 100 x 76 below md). */
  scale: number;
}

export function CorvidCharacter({ scale }: CorvidCharacterProps) {
  const k = Math.max(1, Math.round(scale));
  // The plate is 2 px per artboard pixel below md and 4 px at md+: both whole numbers of the 50 x 38 grid, so it is
  // never resampled. The intrinsic width/height attributes stay at 4 px (200 x 152). The mark (k = 1) is fixed.
  return (
    <svg
      width={ODIN_COLS * k}
      height={ODIN_ROWS * k}
      viewBox={`0 0 ${ODIN_COLS} ${ODIN_ROWS}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
      className={scale === 4 ? "shrink-0 max-w-none w-[100px] h-[76px] md:w-[200px] md:h-[152px]" : "shrink-0 max-w-none"}
      style={{ imageRendering: "pixelated" }}
    >
      {ODIN_PAINT.map((p) => (
        <path key={p.role} d={p.d} fill={p.fill} />
      ))}
    </svg>
  );
}

/**
 * The CORVID wordmark: 21 x 3 artboard units (stem row + two letter rows). 3 px per unit below md (63 x 9, fits a
 * 390px bar), 4 px per unit at md and up (84 x 12). Both are whole numbers of the grid: never resampled.
 */
export function CorvidWordmark() {
  return (
    <svg
      width={WORDMARK_COLS * 4}
      height={WORDMARK_ROWS * 4}
      viewBox={`0 0 ${WORDMARK_COLS} ${WORDMARK_ROWS}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
      className="shrink-0 max-w-none w-[63px] h-[9px] md:w-[84px] md:h-[12px]"
      style={{ imageRendering: "pixelated" }}
    >
      {WORDMARK_PAINT.map((p) => (
        <path key={p.role} d={p.d} fill={p.fill} />
      ))}
    </svg>
  );
}
