// T0 octilinear tier (V2, AC-8). Properties are re-derived in the test from the emitted corners, independently of the
// router and of postcheck8.ts: angle set, obstacle clearance (sampled), separation with the trunk exemption, perpendicular
// bar approach, hops on lane crossings. Plus seeded negatives that the checker must catch.

import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { layoutTopology, tierViews } from "../../src/layout/index";
import { buildT0Context, type T0Bar } from "../../src/layout/t0";
import { postCheckOcto, type OctoArm, type OctoBar } from "../../src/layout/postcheck8";
import { TABLE_METRICS } from "../../src/layout/metrics";
import { buildModel } from "../../src/layout/model";
import { baselineColumns } from "../../src/layout/columns";
import { buildGeometry } from "../../src/layout/geometry";
import { deriveFixture, deriveCopy, FIXTURE_CASES, synthTopology } from "./helpers";
import { deriveTopology } from "../../src/derive/index";
import { HUB_CAP } from "../../src/layout/constants";

const LONG = 240_000;

/** Two departments, one shared bar: the smallest real T0 geometry. */
function twoLane() {
  return synthTopology({
    depts: [{ name: "alpha", agents: [{ identity: "a1" }] }, { name: "beta", agents: [{ identity: "b1" }] }],
    bars: [{ name: "s1", users: ["alpha.a1", "beta.b1"] }],
  });
}

/** Four departments, four bars: a non-trivial T0 fixture that routes on both tiers' planned rules. */
function fourBars() {
  return synthTopology({
    depts: [
      { name: "alpha", agents: [{ identity: "a1" }, { identity: "a2" }, { identity: "a3" }] },
      { name: "beta", agents: [{ identity: "b1" }, { identity: "b2" }] },
      { name: "gamma", agents: [{ identity: "g1" }, { identity: "g2" }] },
      { name: "delta", agents: [{ identity: "d1" }, { identity: "d2" }] },
    ],
    bars: [
      { name: "s1", users: ["alpha.a1", "beta.b1", "gamma.g1"] },
      { name: "s2", users: ["alpha.a2", "delta.d1"] },
      { name: "s3", users: ["beta.b2", "gamma.g2", "alpha.a3"] },
      { name: "s4", users: ["delta.d2", "beta.b1"] },
    ],
  });
}

type Fam = "H" | "V" | "D1" | "D2";
interface Seg {
  arm: string;
  bar: string;
  i: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fam: Fam;
  final: boolean;
}

function famOf(dx: number, dy: number): Fam | null {
  if (dy === 0 && dx !== 0) return "H";
  if (dx === 0 && dy !== 0) return "V";
  if (dx === dy && dx !== 0) return "D1";
  if (dx === -dy && dx !== 0) return "D2";
  return null;
}

/** All segments of a routed view, with the family derived from the corners (not from the router). */
function segmentsOf(arms: { id: string; corners: [number, number][]; bar: { id: string } }[]): Seg[] {
  const out: Seg[] = [];
  for (const a of arms) {
    for (let i = 0; i < a.corners.length - 1; i++) {
      const [x0, y0] = a.corners[i], [x1, y1] = a.corners[i + 1];
      const fam = famOf(x1 - x0, y1 - y0);
      if (!fam) throw new Error(`segment of ${a.id} is not 0/45/90`);
      out.push({ arm: a.id, bar: a.bar.id, i, x0, y0, x1, y1, fam, final: i === a.corners.length - 2 });
    }
  }
  return out;
}

/** Distance in px of the line of `s` from the line of `t` (parallel families only). */
function lineDistance(s: Seg, t: Seg): number {
  if (s.fam === "H") return Math.abs(s.y0 - t.y0);
  if (s.fam === "V") return Math.abs(s.x0 - t.x0);
  const key = (q: Seg) => (q.fam === "D1" ? q.x0 - q.y0 : q.x0 + q.y0);
  return Math.abs(key(s) - key(t)) / Math.SQRT2;
}

/** Overlap length (px, along the line) of two parallel segments. */
function alongOverlap(s: Seg, t: Seg): number {
  const range = (q: Seg): [number, number] => {
    const f = (x: number, y: number) => (q.fam === "H" ? x : q.fam === "V" ? y : q.fam === "D1" ? x + y : x - y);
    const a = f(q.x0, q.y0), b = f(q.x1, q.y1);
    return [Math.min(a, b), Math.max(a, b)];
  };
  const [a0, a1] = range(s), [b0, b1] = range(t);
  return Math.min(a1, b1) - Math.max(a0, b0);
}

/** Sampled points along a segment (0.25px). */
function samples(s: Seg): [number, number][] {
  const len = Math.hypot(s.x1 - s.x0, s.y1 - s.y0);
  const n = Math.max(2, Math.ceil(len / 0.25));
  const out: [number, number][] = [];
  for (let k = 0; k <= n; k++) out.push([s.x0 + ((s.x1 - s.x0) * k) / n, s.y0 + ((s.y1 - s.y0) * k) / n]);
  return out;
}

function pointSegDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

describe.each([
  ["config-min", undefined],
  ["config-full", FIXTURE_CASES[1].evidence],
  ["config-dense", FIXTURE_CASES[2].evidence],
] as const)("T0 geometry properties on %s (forced T0, both views)", (name, evidence) => {
  const d = deriveFixture(name, evidence);
  const v = tierViews(d.topology, "T0", { watchdogMs: 600_000 });
  const views = [v.station, v.lane];

  it("every segment is 0°, 45° or 90° within 0.01°, and angles match the geometry", () => {
    for (const view of views) {
      for (const arm of view.arms) {
        expect(arm.angles.length).toBe(arm.corners.length - 1);
        for (let i = 0; i < arm.corners.length - 1; i++) {
          const [x0, y0] = arm.corners[i], [x1, y1] = arm.corners[i + 1];
          const fam = famOf(x1 - x0, y1 - y0);
          expect(fam).not.toBeNull();
          const expected = fam === "H" ? 0 : fam === "V" ? 90 : 45;
          expect(Math.abs(arm.angles[i] - expected)).toBeLessThanOrEqual(0.01);
        }
      }
    }
  }, LONG);

  it("the router's own post-checks report no violation on any routed view", () => {
    for (const view of views) expect(view.violations).toEqual([]);
  }, LONG);

  it("final segment is perpendicular to its 45° bar and ends on one of the bar's four lattice points", () => {
    const bars = new Map(v.bars.map((b) => [b.id, b]));
    for (const view of views) {
      for (const arm of view.arms) {
        const c = arm.corners;
        const last = c[c.length - 1];
        const final = famOf(last[0] - c[c.length - 2][0], last[1] - c[c.length - 2][1]);
        expect(final).toBe("D2"); // perpendicular to a D1 bar
        const bar = v.geo.bars.find((b) => b.id === arm.bar.id) as T0Bar;
        expect(bar.points.some(([x, y]) => x === last[0] && y === last[1])).toBe(true);
        expect(bars.has(arm.bar.id)).toBe(true);
      }
    }
  }, LONG);

  it("obstacles: no arm segment meets a label box, a station tick (except its own at the start), or a foreign bar; own bar only at the endpoint", () => {
    for (const [level, view] of [["station", v.station], ["lane", v.lane]] as const) {
      const boxes = level === "station" ? [...v.stationLabelBoxes, ...v.barLabelBoxes] : v.barLabelBoxes;
      const armsById = new Map(view.arms.map((a) => [a.id, a]));
      for (const s of segmentsOf(view.arms)) {
        const arm = armsById.get(s.arm)!;
        for (const [px, py] of samples(s)) {
          for (const box of boxes) {
            const inside = px >= box.x0 - 1e-9 && px <= box.x1 + 1e-9 && py >= box.y0 - 1e-9 && py <= box.y1 + 1e-9;
            if (inside) throw new Error(`${s.arm} segment ${s.i} meets a label box at (${px},${py})`);
          }
          if (level === "station") {
            for (const t of v.ticks) {
              const onTick = Math.abs(px - t.x) < 1e-9 && py >= t.y - 8 - 1e-9 && py <= t.y + 8 + 1e-9;
              const own = t.station === arm.station; // its own tick may be touched only at the start of segment 0
              if (onTick && !(own && s.i === 0)) throw new Error(`${s.arm} segment ${s.i} meets tick ${t.station}`);
            }
          }
          for (const b of v.geo.bars as T0Bar[]) {
            const [p0, , , p3] = b.points;
            if (pointSegDist(px, py, p0[0], p0[1], p3[0], p3[1]) < 1e-6) {
              const last = arm.corners[arm.corners.length - 1];
              const endpointOfOwnFinal = b.id === s.bar && s.final && px === last[0] && py === last[1];
              if (endpointOfOwnFinal) continue;
              // Cross-allowed (concept amendment 2026-12-01): an arm may CROSS a foreign bar — a D2 segment
              // through the 45° bar at a cell centre, strictly inside both. Any other contact (the arm's own
              // bar away from its final endpoint, corner/end touches, parallel runs) stays an error.
              if (b.id !== s.bar && s.fam === "D2") {
                const strictlyInsideArm = px > Math.min(s.x0, s.x1) + 1e-9 && px < Math.max(s.x0, s.x1) - 1e-9 && py > Math.min(s.y0, s.y1) + 1e-9 && py < Math.max(s.y0, s.y1) - 1e-9;
                const strictlyInsideBar = px > Math.min(p0[0], p3[0]) + 1e-9 && px < Math.max(p0[0], p3[0]) - 1e-9 && py > Math.min(p0[1], p3[1]) + 1e-9 && py < Math.max(p0[1], p3[1]) - 1e-9;
                if (strictlyInsideArm && strictlyInsideBar) continue;
              }
              throw new Error(`${s.arm} segment ${s.i} meets bar ${b.id} at (${px},${py})`);
            }
          }
        }
      }
    }
  }, LONG);

  it("separation: parallel segments closer than 8px overlap only on identical lines of one bar, never on a final approach", () => {
    for (const view of views) {
      const segs = segmentsOf(view.arms);
      for (let a = 0; a < segs.length; a++) {
        for (let b = a + 1; b < segs.length; b++) {
          const s = segs[a], t = segs[b];
          if (s.arm === t.arm || s.fam !== t.fam) continue;
          const ov = alongOverlap(s, t);
          if (ov <= 0) continue;
          const dist = lineDistance(s, t);
          if (dist < 8 - 1e-9) {
            expect(dist).toBe(0);
            expect(s.bar).toBe(t.bar);
            expect(s.final || t.final).toBe(false);
          }
        }
      }
    }
  }, LONG);

  it("lanes: horizontal arm runs never lie on a lane; diagonal segments never touch a lane row; vertical crossings carry hops", () => {
    for (const view of views) {
      const laneYs = v.geo.lanes.map((l) => l.y);
      for (const arm of view.arms) {
        for (let i = 0; i < arm.corners.length - 1; i++) {
          const [x0, y0] = arm.corners[i], [x1, y1] = arm.corners[i + 1];
          const fam = famOf(x1 - x0, y1 - y0)!;
          if (fam === "H") expect(laneYs.includes(y0)).toBe(false);
          if (fam === "D1" || fam === "D2") expect(laneYs.includes(y0) || laneYs.includes(y1)).toBe(false);
          if (fam === "V") {
            for (const ly of laneYs) {
              if (ly > Math.min(y0, y1) && ly < Math.max(y0, y1)) {
                const lane = v.geo.lanes.find((l) => l.y === ly)!.index;
                expect(view.hops.some((h) => h.lane === lane && h.x === x0 && h.by === "arm" && h.ref === arm.id)).toBe(true);
              }
            }
          }
        }
      }
    }
  }, LONG);
});

describe("trunk sharing: the exemption is exactly the shared trunk, and the plan rule holds when it is off", () => {
  const topo = fourBars();
  const off = tierViews(topo, "T0", { trunkSharing: false, watchdogMs: 600_000 });
  const on = tierViews(topo, "T0", { trunkSharing: true, watchdogMs: 600_000 });

  it("trunk OFF: no two parallel arm segments overlap at all closer than 8px (plan as written)", () => {
    for (const view of [off.station, off.lane]) {
      const segs = segmentsOf(view.arms);
      for (let a = 0; a < segs.length; a++) {
        for (let b = a + 1; b < segs.length; b++) {
          const s = segs[a], t = segs[b];
          if (s.fam !== t.fam || s.arm === t.arm) continue;
          if (alongOverlap(s, t) > 0) expect(lineDistance(s, t)).toBeGreaterThanOrEqual(8 - 1e-9);
        }
      }
    }
    expect(off.station.trunkOverlaps).toBe(0);
    expect(off.lane.trunkOverlaps).toBe(0);
  }, LONG);

  it("trunk ON: every overlap of arm segments is an exempt identical-line trunk; nothing else under 8px", () => {
    for (const view of [on.station, on.lane]) {
      const segs = segmentsOf(view.arms);
      let overlaps = 0;
      for (let a = 0; a < segs.length; a++) {
        for (let b = a + 1; b < segs.length; b++) {
          const s = segs[a], t = segs[b];
          if (s.fam !== t.fam || s.arm === t.arm) continue;
          if (alongOverlap(s, t) <= 0) continue;
          const dist = lineDistance(s, t);
          if (dist < 8 - 1e-9) {
            expect(dist).toBe(0);
            expect(s.bar).toBe(t.bar);
            expect(s.final || t.final).toBe(false);
            overlaps++;
          }
        }
      }
      expect(overlaps).toBe(view.trunkOverlaps);
    }
  }, LONG);

  it("trunk ON routes at least as many arms as trunk OFF on the same topology", () => {
    expect(on.station.arms.length).toBeGreaterThanOrEqual(off.station.arms.length);
    expect(on.lane.arms.length).toBeGreaterThanOrEqual(off.lane.arms.length);
  }, LONG);
});

describe("seeded negatives: the octilinear checker catches what it must", () => {
  // Real geometry of the two-lane topology: one T0 bar and its four lattice points.
  const topo = twoLane();
  const model = buildModel(topo);
  const geo = buildGeometry(model, baselineColumns(model));
  const ctx = buildT0Context(geo, TABLE_METRICS);
  const bar = ctx.bars[0] as T0Bar;
  const [P0, P1, P2] = bar.points;
  const bx = P0[0];
  const lane0 = geo.lanes[0].y;
  const octoBar: OctoBar = { id: bar.id, index: bar.index, points: bar.points, a: bar.a, z: bar.z, x: bar.x };
  const laneYs = geo.lanes.map((l) => l.y);
  const laneIndexOfY = geo.laneIndexOfY;
  const base = (arms: OctoArm[], extra: Partial<Parameters<typeof postCheckOcto>[0]> = {}) =>
    postCheckOcto({ laneYs, laneIndexOfY, laneRouteIds: geo.lanes.map((l) => l.routeId), bars: [octoBar], arms, ticks: [], labelBoxes: [], bendCap: 3, trunk: false, ...extra });
  const arm = (id: string, corners: [number, number][], ownTick: { x: number; y: number } | null = null): OctoArm => {
    const angles = corners.slice(1).map((c, i) => {
      const fam = famOf(c[0] - corners[i][0], c[1] - corners[i][1]);
      return fam === "H" ? 0 : fam === "V" ? 90 : 45;
    });
    return { id, routeId: "R1", station: null, bar: octoBar, corners, angles, start: corners[0], ownTick };
  };
  // Final approach: vertical from lane 0, then SW into the bar's second lattice point from its upper-right side.
  const good = (): OctoArm => arm("A", [[bx + 16, lane0 + 8], [bx + 16, P1[1] - 8], [P1[0], P1[1]]]);

  it("positive: a correctly routed arm (vertical, then 45° final into the bar) has no violation", () => {
    const out = base([good()]);
    expect(out.violations).toEqual([]);
  });

  it("negative: a segment through a label box is caught", () => {
    const out = base([good()], { labelBoxes: [{ x0: bx + 8, y0: lane0 + 12, x1: bx + 24, y1: lane0 + 20 }] });
    expect(out.violations.some((v) => v.includes("crosses a label box"))).toBe(true);
  });

  it("negative: a segment through a station tick is caught", () => {
    const out = base([good()], { ticks: [{ station: "alpha.a9", x: bx + 16, y: lane0 + 16 }] });
    expect(out.violations.some((v) => v.includes("crosses the tick of alpha.a9"))).toBe(true);
  });

  it("negative: a segment through a foreign bar is caught", () => {
    const foreign: OctoBar = { id: "I99", index: 98, points: [[bx + 16, lane0 + 24], [bx + 24, lane0 + 32], [bx + 32, lane0 + 40], [bx + 40, lane0 + 48]], a: 0, z: 1, x: bx + 16 };
    const out = base([good()], { bars: [octoBar, foreign] });
    expect(out.violations.some((v) => v.includes("foreign bar I99"))).toBe(true);
  });

  it("negative: a horizontal final approach (not perpendicular to the 45° bar) is caught", () => {
    const flat = arm("B", [[bx + 16, lane0 + 8], [bx + 16, P1[1]], [P1[0], P1[1]]]);
    const out = base([flat]);
    expect(out.violations.some((v) => v.includes("not perpendicular to bar"))).toBe(true);
  });

  it("negative: two parallel diagonals on adjacent lattice tracks (5.7px apart) violate the 8px rule, even with trunk on", () => {
    const e = arm("E", [[bx + 24, lane0 + 8], [bx + 24, P1[1] - 8], [bx + 16, P1[1]]]);
    const out = base([good(), e], { trunk: true });
    expect(out.violations.some((v) => v.includes("parallel within 8px"))).toBe(true);
  });

  it("negative: a non-exempt identical-line overlap (trunk OFF) is caught; the same overlap passes with trunk ON", () => {
    const shared = arm("F", [[bx + 16, lane0 + 16], [bx + 16, P1[1] - 8], [bx + 24, P1[1]], [P2[0], P2[1]]]);
    const off = base([good(), shared], { trunk: false });
    expect(off.violations.some((v) => v.includes("overlap on one line"))).toBe(true);
    const on = base([good(), shared], { trunk: true });
    expect(on.violations.some((v) => v.includes("overlap on one line"))).toBe(false);
    expect(on.trunkOverlaps).toBeGreaterThanOrEqual(1);
  });

  it("negative: a 45° crossing that is not a right-angle crossing is caught", () => {
    // A horizontal arm meets the diagonal of `good` at a lattice point: a touch, not a perpendicular crossing.
    const h = arm("H", [[bx + 8, P1[1] - 8], [bx + 24, P1[1] - 8]]);
    const out = base([good(), h]);
    expect(out.violations.some((v) => v.includes("without a right-angle crossing") || v.includes("meet"))).toBe(true);
  });
});

describe("HUB_CAP: at most 16 bars drawn, the rest counted and not drawn", () => {
  it("18 bars: 16 drawn, 2 capped (the omission count), drawn set is the first 16 in interchange order", () => {
    const depts = [
      { name: "alpha", agents: [{ identity: "a1" }, { identity: "a2" }] },
      { name: "beta", agents: [{ identity: "b1" }, { identity: "b2" }] },
    ];
    const bars = Array.from({ length: 18 }, (_, i) => ({ name: `r${String(i).padStart(2, "0")}`, users: ["alpha.a1", "beta.b1"] }));
    const topo = synthTopology({ depts, bars });
    const v = tierViews(topo, "T0", { watchdogMs: 600_000 });
    expect(v.geo.bars.length).toBe(HUB_CAP);
    const r = layoutTopology(topo, { elk: null, forceTier: "T0", watchdogMs: 600_000 });
    expect(r.stats.barsCapped).toBe(2);
    expect(r.stats.bars).toBe(HUB_CAP);
    expect(v.geo.bars.map((b) => b.id)).toEqual(Array.from({ length: HUB_CAP }, (_, i) => `I${i + 1}`));
  }, LONG);
});

describe("stable position under T0: a model swap changes no coordinate", () => {
  it("config-full forced T0: swapping one agent's model in a temp copy leaves the layout payload byte-identical", () => {
    const ev = FIXTURE_CASES[1].evidence;
    const before = deriveFixture("config-full", ev);
    const { home } = deriveCopy("config-full", ev);
    const agentPath = join(home, "agents", "pkgalpha", "plan-07.md");
    writeFileSync(agentPath, readFileSync(agentPath, "utf8").replace(/^model: .*$/m, "model: fixture-provider/claude-opus-stable-swap"));
    const after = deriveTopology(home, { mcpToolEvidencePath: ev });
    expect(after.topology.agents.find((a) => a.id === "pkgalpha.plan-07")!.model).toBe("fixture-provider/claude-opus-stable-swap");
    const a = layoutTopology(after.topology, { elk: null, forceTier: "T0", watchdogMs: 600_000 });
    const b = layoutTopology(before.topology, { elk: null, forceTier: "T0", watchdogMs: 600_000 });
    expect(a.tier).toBe("T0");
    expect(JSON.stringify(a.payload)).toBe(JSON.stringify(b.payload));
  }, LONG);
});

describe("four-bar synthetic fixture: T0 is honoured in both trunk modes, with the checks green", () => {
  it("forced T0 honoured, zero violations, angles 0/45/90 only", () => {
    for (const trunkSharing of [true, false]) {
      const r = layoutTopology(fourBars(), { elk: null, forceTier: "T0", trunkSharing, watchdogMs: 600_000 });
      expect(r.tier).toBe("T0");
      expect(r.forcedHonoured).toBe(true);
      for (const arm of r.payload.arms) for (const a of arm.angles) expect([0, 45, 90]).toContain(a);
      const t = r.stats.ladder.t0!;
      expect(t.station.violations).toEqual([]);
      expect(t.lane.violations).toEqual([]);
    }
  }, LONG);
});

describe("T1 with trunk sharing (V2 default): the orthogonal checks hold with the same exemption", () => {
  it("config-full forced T1, trunk ON: zero post-check violations on both views; overlaps are identical-line same-bar trunks", () => {
    const v1 = tierViews(deriveFixture("config-full", FIXTURE_CASES[1].evidence).topology, "T1", { trunkSharing: true, watchdogMs: 600_000 });
    for (const view of [v1.station, v1.lane]) {
      expect(view.violations).toEqual([]);
      for (const arm of view.arms) for (const a of arm.angles) expect([0, 90]).toContain(a);
      const segs = segmentsOf(view.arms);
      for (let a = 0; a < segs.length; a++) {
        for (let b = a + 1; b < segs.length; b++) {
          const s = segs[a], t = segs[b];
          if (s.fam !== t.fam || s.arm === t.arm || alongOverlap(s, t) <= 0) continue;
          const dist = lineDistance(s, t);
          if (dist < 8 - 1e-9) {
            expect(dist).toBe(0);
            expect(s.bar).toBe(t.bar);
            expect(s.final || t.final).toBe(false);
          }
        }
      }
    }
  }, LONG);
});
