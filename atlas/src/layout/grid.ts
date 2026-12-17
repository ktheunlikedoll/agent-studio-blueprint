// Point grid for arm routing (8px). A grid point is blocked for arms when it sits on an obstacle.
// Occupancy records arms that already use a point: H/V/D1/D2 = straight passage in that family, T = terminal
// or bend (blocks everything). A straight passage of the perpendicular family may be crossed (recorded), nothing
// else. Octilinear (T0) adds the two diagonal families; their separation is tracked by canonical move keys
// (the 8px rule for diagonal tracks, see router.ts) and their cell-centre crossings by per-cell flags.

import { GRID } from "./constants";
import type { Box } from "./shapes";

export const OCC_H = 1;
export const OCC_V = 2;
export const OCC_T = 4;
export const OCC_D1 = 8; // SE/NW moves: x − y constant
export const OCC_D2 = 16; // NE/SW moves: x + y constant

export const FAM_H = 0;
export const FAM_V = 1;
export const FAM_D1 = 2;
export const FAM_D2 = 3;
/** Occupancy bit of a family. */
export const FAM_BIT = [OCC_H, OCC_V, OCC_D1, OCC_D2] as const;
/** Bits that cross a family at a point (perpendicular families). */
export const FAM_PERP = [OCC_V, OCC_H, OCC_D2, OCC_D1] as const;

/** Cell flags (one diagonal per 8px cell): bit 1 = D1 move in the cell, bit 2 = D2 move. */
export const CELL_D1 = 1;
export const CELL_D2 = 2;

export class RouteGrid {
  readonly x0: number;
  readonly y0: number;
  readonly nx: number;
  readonly ny: number;
  readonly blocked: Uint8Array;
  readonly lane: Uint8Array;
  /** Bar index + 1 for points on a bar line, else 0. */
  readonly barAt: Int16Array;
  /** Static: D2 moves through this cell (lower-left corner) are forbidden (a diagonal bar lies in it). */
  readonly barCell: Uint8Array;
  /** Static: bar marker (bar index + 1) owning each bar cell (0 = no bar). Lets a D2 move tell a foreign bar
   *  (crossable, concept amendment 2026-12-01) from its own bar (never crossed). */
  readonly barCellBar: Int16Array;
  /** Dynamic occupancy bits (see OCC_*). Reset per routing pass. */
  readonly occ: Uint8Array;
  /** Dynamic: bar marker (bar index + 1) of the arm that set each passage, per point and family (point*4+family). */
  readonly owner: Int16Array;
  /** Dynamic: diagonal move owner by canonical key (point*2 + (family − 2)). Reset per pass. */
  readonly moveOwner: Int16Array;
  /** Dynamic: diagonal cell flags (CELL_*). Reset per pass. */
  readonly cellOcc: Uint8Array;

  constructor(gx0: number, gy0: number, gx1: number, gy1: number) {
    this.x0 = gx0;
    this.y0 = gy0;
    this.nx = (gx1 - gx0) / GRID + 1;
    this.ny = (gy1 - gy0) / GRID + 1;
    const n = this.nx * this.ny;
    this.blocked = new Uint8Array(n);
    this.lane = new Uint8Array(n);
    this.barAt = new Int16Array(n);
    this.barCell = new Uint8Array(n);
    this.barCellBar = new Int16Array(n);
    this.occ = new Uint8Array(n);
    this.owner = new Int16Array(n * 4);
    this.moveOwner = new Int16Array(n * 2);
    this.cellOcc = new Uint8Array(n);
  }

  get size(): number {
    return this.nx * this.ny;
  }

  /** Clears the per-pass dynamic occupancy. Static obstacles are untouched. */
  resetDynamic(): void {
    this.occ.fill(0);
    this.owner.fill(0);
    this.moveOwner.fill(0);
    this.cellOcc.fill(0);
  }

  inside(x: number, y: number): boolean {
    return x >= this.x0 && y >= this.y0 && x <= this.x0 + (this.nx - 1) * GRID && y <= this.y0 + (this.ny - 1) * GRID;
  }

  index(x: number, y: number): number {
    return ((y - this.y0) / GRID) * this.nx + (x - this.x0) / GRID;
  }

  xOf(p: number): number {
    return this.x0 + (p % this.nx) * GRID;
  }

  yOf(p: number): number {
    return this.y0 + Math.floor(p / this.nx) * GRID;
  }

  markBox(b: Box, arr: Uint8Array): void {
    for (let y = b.y0; y <= b.y1; y += GRID) {
      for (let x = b.x0; x <= b.x1; x += GRID) {
        if (this.inside(x, y)) arr[this.index(x, y)] = 1;
      }
    }
  }

  markVerticalLine(x: number, y0: number, y1: number, arr: Uint8Array): void {
    for (let y = y0; y <= y1; y += GRID) if (this.inside(x, y)) arr[this.index(x, y)] = 1;
  }

  markLaneRow(y: number, x0: number, x1: number): void {
    for (let x = x0; x <= x1; x += GRID) if (this.inside(x, y)) this.lane[this.index(x, y)] = 1;
  }
}
