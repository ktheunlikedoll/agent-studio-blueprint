// Post-check property tests on routed geometry (§5.4): angle set, obstacle clearance, separation, hops present,
// lane order. Plus negative cases: the checker must catch a diagonal, an arm on a label, and parallel arms too close.

import { describe, expect, it } from "vitest";
import { layoutTopology } from "../../src/layout/index";
import { buildModel } from "../../src/layout/model";
import { baselineColumns } from "../../src/layout/columns";
import { buildGeometry, laneY } from "../../src/layout/geometry";
import { planStationLabels, stationArmSides, planBarLabels } from "../../src/layout/labels";
import { TABLE_METRICS } from "../../src/layout/metrics";
import { routeView, viewLabelBoxes, viewTicks, type ViewInput } from "../../src/layout/t1";
import { postCheck, type CheckArm } from "../../src/layout/postcheck";
import { deriveFixture, FIXTURE_CASES, synthTopology } from "./helpers";

function views(topologyName: string, evidence?: string) {
  const d = deriveFixture(topologyName, evidence);
  const model = buildModel(d.topology);
  const geo = buildGeometry(model, baselineColumns(model));
  const sl = planStationLabels(geo, TABLE_METRICS, stationArmSides(geo, geo.bars));
  const bl = planBarLabels(geo, TABLE_METRICS, [...sl.labels.values()].flatMap((l) => (l.box ? [l.box] : [])));
  const base = { geo, model, stationLabels: sl, barLabels: bl, deadline: Date.now() + 60000 };
  return {
    geo,
    station: routeView({ ...base, level: "station" } as ViewInput),
    lane: routeView({ ...base, level: "lane" } as ViewInput),
    stationInput: { ...base, level: "station" } as ViewInput,
    laneInput: { ...base, level: "lane" } as ViewInput,
  };
}

describe.each(["config-min", "config-full"] as const)("post-check properties on routed views of %s", (name) => {
  const evidence = FIXTURE_CASES.find((c) => c.name === name)!.evidence;
  const v = views(name, evidence);

  it("every routed view has zero post-check violations", () => {
    expect(v.station.violations).toEqual([]);
    expect(v.lane.violations).toEqual([]);
  });

  it("every segment is at 0 or 90 degrees, within 0.01", () => {
    for (const view of [v.station, v.lane]) {
      for (const arm of view.arms) {
        expect(arm.angles.length).toBe(arm.corners.length - 1);
        for (const a of arm.angles) expect(Math.min(Math.abs(a - 0), Math.abs(a - 90))).toBeLessThanOrEqual(0.01);
      }
    }
  });

  it("arms meet their bar at a right angle on a channel point, and leave a station vertically", () => {
    for (const arm of v.station.arms) {
      const c = arm.corners;
      expect(c[0][0]).toBe(c[1][0]); // first segment vertical
      const last = c[c.length - 1], prev = c[c.length - 2];
      expect(last[0]).toBe(arm.bar.x);
      expect(prev[1]).toBe(last[1]);
      expect(laneY(0)).toBeLessThan(last[1] + 1); // on the drawing
      expect(last[1]).toBeGreaterThan(arm.bar.yTop);
      expect(last[1]).toBeLessThan(arm.bar.yBot);
    }
  });

  it("every lane crossing records a hop at the crossing x (hops are present on every crossing)", () => {
    for (const view of [v.station, v.lane]) {
      for (const arm of view.arms) {
        for (let i = 0; i < arm.corners.length - 1; i++) {
          const [x0, y0] = arm.corners[i], [, y1] = arm.corners[i + 1];
          if (x0 !== arm.corners[i + 1][0]) continue; // horizontal
          for (const lane of v.geo.lanes) {
            const lo = Math.min(y0, y1), hi = Math.max(y0, y1);
            if (lane.y > lo && lane.y < hi) {
              expect(view.hops.some((h) => h.lane === lane.index && h.x === x0 && h.by === "arm" && h.ref === arm.id)).toBe(true);
            }
          }
        }
      }
    }
  });

  it("re-checking the emitted geometry with the independent checker reports no violation", () => {
    for (const [view, input] of [[v.station, v.stationInput], [v.lane, v.laneInput]] as const) {
      const checkArms: CheckArm[] = view.arms.map((a) => ({
        id: a.id, routeId: a.routeId, station: a.station, bar: a.bar, corners: a.corners, angles: a.angles,
        start: a.corners[0], ownTick: view.level === "station" ? { x: v.geo.stationsById.get(a.station!)!.x, y: laneY(v.geo.stationsById.get(a.station!)!.lane) } : null,
      }));
      const out = postCheck({ geo: v.geo, arms: checkArms, ticks: viewTicks(input), labelBoxes: viewLabelBoxes(input) });
      expect(out.violations).toEqual([]);
    }
  });

  it("the public tier is T1 or T2 with a reason, never a silent geometry failure", () => {
    const d = deriveFixture(name, evidence);
    const r = layoutTopology(d.topology, { elk: null, watchdogMs: 600_000 });
    if (r.tier !== "T2") expect(r.payload.geometry).not.toBeNull();
    else expect(r.reason).toMatch(/^(arm-unroutable|bends-over-threshold|crossings-over-threshold|post-check-failed|watchdog)$/);
  });
});

describe("negative cases: the checker catches what it must", () => {
  // A two-department topology with one bar; geometry is real, arms are hand-written.
  const topo = synthTopology({ depts: [{ name: "alpha", agents: [{ identity: "a1" }] }, { name: "beta", agents: [{ identity: "b1" }] }], bars: [{ name: "s1", users: ["alpha.a1", "beta.b1"] }] });
  const model = buildModel(topo);
  const geo = buildGeometry(model, baselineColumns(model));
  const bar = geo.bars[0];
  const lane0 = geo.lanes[0];
  const y0 = lane0.y;

  it("flags a diagonal segment", () => {
    const arm: CheckArm = { id: "diag", routeId: "R1", station: null, bar, corners: [[lane0.x0, y0 - 8], [bar.x - 8, y0 - 16]], angles: [45], start: [lane0.x0, y0 - 8], ownTick: null };
    const out = postCheck({ geo, arms: [arm], ticks: [], labelBoxes: [] });
    expect(out.violations.some((v) => v.includes("not axis-aligned") || v.includes("angle"))).toBe(true);
  });

  it("flags an arm whose first segment is horizontal", () => {
    const arm: CheckArm = { id: "flat", routeId: "R1", station: null, bar, corners: [[lane0.x0, y0 - 16], [bar.x, y0 - 16]], angles: [0], start: [lane0.x0, y0 - 16], ownTick: null };
    const out = postCheck({ geo, arms: [arm], ticks: [], labelBoxes: [] });
    expect(out.violations.some((v) => v.includes("first segment is not vertical"))).toBe(true);
  });

  it("flags an arm that crosses a label box", () => {
    const arm: CheckArm = { id: "boxed", routeId: "R1", station: null, bar, corners: [[lane0.x0, y0 - 8], [lane0.x0, y0 - 24], [bar.x, y0 - 24]], angles: [90, 0], start: [lane0.x0, y0 - 8], ownTick: null };
    const box = { x0: lane0.x0 - 8, y0: y0 - 40, x1: lane0.x0 + 40, y1: y0 - 8 };
    const out = postCheck({ geo, arms: [arm], ticks: [], labelBoxes: [box] });
    expect(out.violations.some((v) => v.includes("crosses a label box"))).toBe(true);
  });

  it("flags two parallel arms closer than 8px (and an arm running along a lane)", () => {
    const a: CheckArm = { id: "p1", routeId: "R1", station: null, bar, corners: [[lane0.x0, y0 - 24], [lane0.x0, y0 - 40], [bar.x, y0 - 40]], angles: [90, 0], start: [lane0.x0, y0 - 24], ownTick: null };
    const b: CheckArm = { id: "p2", routeId: "R1", station: null, bar, corners: [[lane0.x0 + 8, y0 - 24], [lane0.x0 + 8, y0 - 36], [bar.x, y0 - 36]], angles: [90, 0], start: [lane0.x0 + 8, y0 - 24], ownTick: null };
    const out = postCheck({ geo, arms: [a, b], ticks: [], labelBoxes: [] });
    expect(out.violations.some((v) => v.includes("parallel within 8px"))).toBe(true);
    const lane: CheckArm = { id: "along", routeId: "R1", station: null, bar, corners: [[lane0.x0, y0 + 8], [lane0.x0, y0], [bar.x, y0]], angles: [90, 0], start: [lane0.x0, y0 + 8], ownTick: null };
    const out2 = postCheck({ geo, arms: [lane], ticks: [], labelBoxes: [] });
    expect(out2.violations.length).toBeGreaterThan(0);
  });
});

describe("crossings are recorded (positive case)", () => {
  it("a vertical arm passing straight through a horizontal arm is one recorded crossing, counted on both arms", () => {
    const topo = synthTopology({ depts: [{ name: "alpha", agents: [{ identity: "a1" }] }, { name: "beta", agents: [{ identity: "b1" }] }], bars: [{ name: "s1", users: ["alpha.a1", "beta.b1"] }] });
    const model = buildModel(topo);
    const geo = buildGeometry(model, baselineColumns(model));
    const bar = geo.bars[0];
    const lane0 = geo.lanes[0];
    const yH = lane0.y + 48; // channel between lane 0 and lane 1, inside the bar span
    const xV = lane0.x0 + 8; // left of the bar line, so the horizontal arm crosses it straight
    const h: CheckArm = { id: "h", routeId: "R1", station: null, bar, corners: [[lane0.x0, yH], [bar.x, yH]], angles: [0], start: [lane0.x0, yH], ownTick: null };
    const v: CheckArm = { id: "v", routeId: "R1", station: null, bar, corners: [[xV, lane0.y + 88], [xV, lane0.y + 8]], angles: [90], start: [xV, lane0.y + 88], ownTick: null };
    const out = postCheck({ geo, arms: [h, v], ticks: [], labelBoxes: [] });
    expect(out.crossings).toEqual([{ x: xV, y: yH, arms: ["h", "v"] }]);
    expect(out.crossingsByArm.get("h")).toBe(1);
    expect(out.crossingsByArm.get("v")).toBe(1);
  });
});
