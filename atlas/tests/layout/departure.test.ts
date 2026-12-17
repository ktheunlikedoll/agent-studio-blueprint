// Departure-fan regression (final tech slice, 2026-12-01). §4.6 gives a station's arm departure points beside the
// tick; the V1 starting set was only {x−8, x, x+8} per side, so a station with more than three arms on one side
// could never route (its remaining arms report `no-start` regardless of congestion — measured on the owner tree,
// where one builtin station uses six bars). The fan extends the same 8px lattice to ±4 GRID steps. These tests pin
// the capacity property: every arm of a multi-arm station routes on both tiers, each from its own departure track,
// with zero post-check violations.

import { describe, expect, it } from "vitest";
import { tierViews } from "../../src/layout/index";
import { synthTopology } from "./helpers";
import { GRID } from "../../src/layout/constants";

/** One station (alpha.a1) using six shared bars; every bar also serves another department (so all are interchanges).
 *  The six partner departments sit on their own lanes, so the six bars spread over channels 0-3 and the case isolates
 *  the departure capacity property from channel congestion. */
function sixArms() {
  const others = ["beta", "gamma", "delta", "epsilon", "zeta", "eta"];
  return synthTopology({
    depts: [{ name: "alpha", agents: [{ identity: "a1" }] }, ...others.map((n) => ({ name: n, agents: [{ identity: "x1" }] }))],
    bars: others.map((n, i) => ({ name: `s${i + 1}`, users: ["alpha.a1", `${n}.x1`] })),
  });
}

describe("departure fan: a station with six arms on one side routes on both tiers", () => {
  for (const tier of ["T0", "T1"] as const) {
    it(`${tier}: all six arms of alpha.a1 route, each from a distinct departure track, no violations`, () => {
      const topo = sixArms();
      const v = tierViews(topo, tier, { watchdogMs: 600_000 });
      expect(v.station.failed).toEqual([]);
      expect(v.lane.failed).toEqual([]);
      expect(v.station.violations).toEqual([]);
      const tickX = v.geo.lanes[0].stations.find((s) => s.id === "alpha.a1")!.x;
      const mine = v.station.arms.filter((a) => a.station === "alpha.a1");
      expect(mine).toHaveLength(6);
      // One departure point per arm, each on the 8px lattice beside the tick (the fan capacity property).
      const starts = mine.map((a) => `${a.corners[0][0]},${a.corners[0][1]}`).sort();
      expect(new Set(starts).size).toBe(6);
      for (const s of starts) {
        const [x] = s.split(",").map(Number);
        expect(Math.abs((x - tickX) % GRID)).toBe(0);
      }
      // Every arm still leaves vertically (§4.6), away from its tick band.
      for (const a of mine) {
        expect(a.angles[0]).toBe(90);
        expect(Math.abs(a.corners[0][0] - a.corners[1][0])).toBe(0);
      }
    });
  }
});
