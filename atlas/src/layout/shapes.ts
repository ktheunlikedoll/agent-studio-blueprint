// Axis-aligned boxes and segments on the px plane. All boxes are inclusive (a point on the edge is inside).

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}

/** Vertical bar segment at x from y0 to y1 (inclusive) against a box. */
export function vSegHitsBox(x: number, y0: number, y1: number, b: Box): boolean {
  return x >= b.x0 && x <= b.x1 && Math.max(y0, b.y0) <= Math.min(y1, b.y1);
}

export function hSegHitsBox(y: number, x0: number, x1: number, b: Box): boolean {
  return y >= b.y0 && y <= b.y1 && Math.max(x0, b.x0) <= Math.min(x1, b.x1);
}

/** Segment with integer endpoints (any of 0°, 45°, 90°). */
export interface Seg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Liang–Barsky clip of a segment against an inclusive box. True when they share any point. */
export function segHitsBox(s: Seg, b: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = s.x1 - s.x0;
  const dy = s.y1 - s.y0;
  const p = [-dx, dx, -dy, dy];
  const q = [s.x0 - b.x0, b.x1 - s.x0, s.y0 - b.y0, b.y1 - s.y0];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return true;
}
