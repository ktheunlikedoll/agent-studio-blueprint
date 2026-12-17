// Contract addendum #2 (concept amendment, the operator 2026-12-01): hop geometry. Pins the hop-break rule, the
// payload shape, and the worked example from .studio/SLICE-hop-router.md.
//
// THE RULE (one sentence): at every crossing between two routed marks, the LOWER-precedence (later-drawn)
// mark yields the break. Precedence, highest first: lanes (route lines) → bars → arms (payload order, id
// ascending). So an arm breaks at every crossing it makes; between two arms the arm with the GREATER id breaks.

import { describe, expect, it } from "vitest";
import { layoutTopology } from "../../src/layout/index";
import { buildGeometry } from "../../src/layout/geometry";
import { buildModel } from "../../src/layout/model";
import { baselineColumns } from "../../src/layout/columns";
import { postCheck, type CheckArm, type ArmHopRec } from "../../src/layout/postcheck";
import { deriveFixture, FIXTURE_CASES, synthTopology } from "./helpers";

/** Segment index of a hop point along an arm's path (-1 when the point is not on the path). */
function segOf(path: [number, number][], x: number, y: number): number {
  for (let i = 0; i < path.length - 1; i++) {
    const [x0, y0] = path[i], [x1, y1] = path[i + 1];
    const inBox = x >= Math.min(x0, x1) - 1e-9 && x <= Math.max(x0, x1) + 1e-9 && y >= Math.min(y0, y1) - 1e-9 && y <= Math.max(y0, y1) + 1e-9;
    const collinear = (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0);
    if (inBox && Math.abs(collinear) < 1e-9) return i;
  }
  return -1;
}

describe("hop-break rule (contract addendum #2)", () => {
  // Two departments, one bar (I1 at x=248, span 48..176; lanes R1 y=48, R2 y=176 — LANE_PITCH 128 since the
  // 2026-12-01 token amendment). Real geometry, hand-written arms.
  const topo = synthTopology({
    depts: [{ name: "alpha", agents: [{ identity: "a1" }] }, { name: "beta", agents: [{ identity: "b1" }] }],
    bars: [{ name: "s1", users: ["alpha.a1", "beta.b1"] }],
  });
  const model = buildModel(topo);
  const geo = buildGeometry(model, baselineColumns(model));
  const bar = geo.bars[0];
  const mk = (id: string, corners: [number, number][]): CheckArm => ({
    id, routeId: id.split("|")[0], station: null, bar, corners,
    angles: corners.slice(1).map((c, i) => (c[1] === corners[i][1] ? 0 : 90)),
    start: corners[0], ownTick: null,
  });

  it("WORKED EXAMPLE: arm B (greater id) breaks where it crosses arm A; A carries no hop", () => {
    // A: vertical at x=400 (y 32..96), then its final approach into the bar at y=96.
    // B: vertical at x=432 (y 88..200, departing below its own R2 lane row at 176), then its final approach
    // at y=88, crossing A at exactly (400, 88).
    const a = mk("R1|alpha.a1|I1", [[400, 32], [400, 96], [bar.x, 96]]);
    const b = mk("R2|beta.b1|I1", [[432, 200], [432, 88], [bar.x, 88]]);
    const out = postCheck({ geo, arms: [a, b], ticks: [], labelBoxes: [] });
    expect(out.violations).toEqual([]);
    expect(out.crossings).toEqual([{ x: 400, y: 88, arms: ["R1|alpha.a1|I1", "R2|beta.b1|I1"] }]);
    // The later-drawn arm (greater id, payload order) yields: B breaks, A is continuous.
    const armHops = out.armHops.filter((h) => h.kind === "arm");
    expect(armHops).toEqual([
      { arm: "R2|beta.b1|I1", x: 400, y: 88, with: "R1|alpha.a1|I1", kind: "arm", seg: 1, along: 32 } as ArmHopRec,
    ]);
    // Both arms also cross lane rows on their vertical runs: the arm breaks, the lane is continuous.
    expect(out.armHops.some((h) => h.kind === "lane" && h.arm === "R1|alpha.a1|I1" && h.y === 48 && h.with === "R1")).toBe(true);
    expect(out.armHops.some((h) => h.kind === "lane" && h.x === 432 && h.y === 176 && h.with === "R2")).toBe(true);
  });

  it("the rule is id-order, not argument order: reversing the input gives the same breaker", () => {
    const a = mk("R1|alpha.a1|I1", [[400, 32], [400, 96], [bar.x, 96]]);
    const b = mk("R2|beta.b1|I1", [[432, 200], [432, 88], [bar.x, 88]]);
    const flipped = postCheck({ geo, arms: [b, a], ticks: [], labelBoxes: [] });
    expect(flipped.armHops.filter((h) => h.kind === "arm").map((h) => [h.arm, h.with, h.kind]))
      .toEqual([["R2|beta.b1|I1", "R1|alpha.a1|I1", "arm"]]);
  });

  it("an arm crossing a lane carries the break at the lane row; the lane registry entry is unchanged", () => {
    // Three departments so the bar spans three lanes; the arm dives from lane 0 across lane 1 to the bar.
    const topo3 = synthTopology({
      depts: [
        { name: "alpha", agents: [{ identity: "a1" }] },
        { name: "beta", agents: [{ identity: "b1" }] },
        { name: "gamma", agents: [{ identity: "g1" }] },
      ],
      bars: [{ name: "hub", users: ["alpha.a1", "gamma.g1"] }],
    });
    const geo3 = buildGeometry(buildModel(topo3), baselineColumns(buildModel(topo3)));
    const bar3 = geo3.bars[0];
    const laneY = geo3.lanes[1].y;
    const arm: CheckArm = {
      id: "R1|lane|I1", routeId: "R1", station: null, bar: bar3,
      corners: [[400, 56], [400, 200], [bar3.x, 200]], angles: [90, 0], start: [400, 56], ownTick: null,
    };
    const out = postCheck({ geo: geo3, arms: [arm], ticks: [], labelBoxes: [] });
    expect(out.violations).toEqual([]);
    expect(out.armHops).toEqual([
      { arm: "R1|lane|I1", x: 400, y: laneY, with: "R2", kind: "lane", seg: 0, along: laneY - 56 } as ArmHopRec,
    ]);
    expect(out.hops.filter((h) => h.by === "arm")).toEqual([{ lane: 1, x: 400, by: "arm", ref: "R1|lane|I1" }]);
  });

  it("a strictly interior perpendicular crossing of a foreign bar is a hop (config-full T1 carries kind=bar hops)", () => {
    const d = deriveFixture("config-full", FIXTURE_CASES.find((c) => c.name === "config-full")!.evidence);
    const r = layoutTopology(d.topology, { elk: null, forceTier: "T1", watchdogMs: 600_000 });
    expect(r.tier).toBe("T1");
    const barHops = r.payload.arms.flatMap((a) => a.hops).filter((h) => h.kind === "bar");
    expect(barHops.length).toBeGreaterThan(0);
    for (const h of barHops) expect(h.with).toMatch(/^I\d+$/);
  });
});

describe("payload hop invariants (config-full)", () => {
  it("every arm-arm crossing lands as a hop on the greater-id arm only; hops are in path order; lane registry matches", () => {
    const full = FIXTURE_CASES.find((c) => c.name === "config-full")!;
    const d = deriveFixture(full.name, full.evidence);
    const r = layoutTopology(d.topology, { elk: null, watchdogMs: 600_000 });
    expect(r.payload.geometry).not.toBeNull();
    const arms = new Map(r.payload.arms.map((a) => [a.id, a]));
    for (const c of [...r.payload.geometry!.crossings.station, ...r.payload.geometry!.crossings.lane]) {
      const [aId, bId] = [...c.arms].sort();
      expect(bId > aId).toBe(true);
      const breaker = arms.get(bId)!;
      const other = arms.get(aId)!;
      // The breaker carries a break at the crossing point (when two marks cross at one point of an arm, one
      // break serves both — the hop's `with` names the first mark in path order, the point-level check holds).
      expect(breaker.hops.some((h) => h.x === c.x && h.y === c.y)).toBe(true);
      // The other arm carries no ARM-kind break AGAINST THE BREAKER at that point. A coincident break at the
      // same coordinate is legal when it names a DIFFERENT mark: three arms may cross at one point (or an
      // arm may cross a lane exactly where a second arm crosses both) — each pair settles independently by
      // the precedence rule, and the wider inter-tick spans of the 2026-12-01 pitch amendment make such
      // coincidences reachable on the real tree.
      expect(other.hops.some((h) => h.x === c.x && h.y === c.y && h.kind === "arm" && h.with === bId)).toBe(false);
    }
    // Path order: each arm's hops sit on non-decreasing path segments.
    for (const a of r.payload.arms) {
      let lastSeg = -1;
      for (const h of a.hops) {
        const s = segOf(a.path, h.x, h.y);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeGreaterThanOrEqual(lastSeg);
        lastSeg = s;
      }
    }
    // Lane crossings: every registry entry (by "arm") has the matching break on the arm, with the lane's route id.
    for (const [routeId, route] of Object.entries(r.payload.routes)) {
      if (!route.lane) continue;
      for (const h of route.hops_station) {
        if (h.by !== "arm") continue;
        const arm = arms.get(h.ref);
        expect(arm).toBeDefined();
        expect(arm!.hops.some((hh) => hh.x === h.x && hh.y === route.lane!.y && hh.with === routeId && hh.kind === "lane")).toBe(true);
      }
    }
    // Hop coordinates are exact px, multiples of 4 (45° crossings land on half-grid points).
    for (const a of r.payload.arms) {
      for (const h of a.hops) {
        expect(h.x % 4).toBe(0);
        expect(h.y % 4).toBe(0);
      }
    }
  });
});

describe("T0 bar-entry capacity (the structural ceiling the crossing amendment cannot lift)", () => {
  it("a 24px T0 bar has four lattice points: a bar with 5 users routes at most 4 station arms at T0, all 5 at T1", () => {
    const topo = synthTopology({
      depts: [
        { name: "alpha", agents: [{ identity: "a1" }, { identity: "a2" }, { identity: "a3" }] },
        { name: "beta", agents: [{ identity: "b1" }, { identity: "b2" }] },
      ],
      bars: [{ name: "hub", users: ["alpha.a1", "alpha.a2", "alpha.a3", "beta.b1", "beta.b2"] }],
    });
    const t0 = layoutTopology(topo, { elk: null, forceTier: "T0", watchdogMs: 600_000 });
    const t0s = t0.stats.ladder.t0!.station;
    expect(t0s.requested).toBe(5);
    expect(t0s.routed).toBeLessThanOrEqual(4);
    expect(t0.tier).toBe("T2");
    expect(t0.reason).toBe("arm-unroutable");
    const t1 = layoutTopology(topo, { elk: null, forceTier: "T1", watchdogMs: 600_000 });
    expect(t1.stats.ladder.t1!.station).toMatchObject({ requested: 5, routed: 5 });
  });
});
