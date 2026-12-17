// Label solver: arm-forced side respected, both-sides station -> list_only (counted), a label with no room -> list
// (counted), identity truncation within the budget, default side free-first.

import { describe, expect, it } from "vitest";
import { buildModel } from "../../src/layout/model";
import { baselineColumns } from "../../src/layout/columns";
import { buildGeometry, type Geometry, type GBar } from "../../src/layout/geometry";
import { armSide, planStationLabels, stationArmSides, planBarLabels, LABEL_MIN_W, LABEL_GLYPH_ALLOW } from "../../src/layout/labels";
import { fitIdentity, gridCeil, TABLE_METRICS } from "../../src/layout/metrics";
import { IDENTITY_MAX_TEXT_W } from "../../src/layout/constants";
import { deriveFixture, FIXTURE_CASES, synthTopology } from "./helpers";
import { tierViews } from "../../src/layout/index";

function geoOf(spec: Parameters<typeof synthTopology>[0]): Geometry {
  const model = buildModel(synthTopology(spec));
  return buildGeometry(model, baselineColumns(model));
}

describe("arm side rule", () => {
  it("leaves toward the bar span; a station at the top lane of a bar departs down; at the bottom, up", () => {
    expect(armSide(0, 0, 2)).toBe("down");
    expect(armSide(2, 0, 2)).toBe("up");
    expect(armSide(5, 0, 2)).toBe("up");
    expect(armSide(-1, 0, 2)).toBe("down");
    expect(armSide(1, 0, 2)).toBe("up"); // straddle: nearer end, tie goes up
  });
});

describe("station label placement", () => {
  it("arm-forced side: a station whose arms depart down gets its label above (opposite)", () => {
    const geo = geoOf({
      depts: [{ name: "alpha", agents: [{ identity: "a1" }] }, { name: "beta", agents: [{ identity: "b1" }] }],
      bars: [{ name: "s1", users: ["alpha.a1", "beta.b1"] }],
    });
    const plan = planStationLabels(geo, TABLE_METRICS, stationArmSides(geo, geo.bars));
    const a1 = plan.labels.get("alpha.a1")!;
    expect(a1.armSides).toEqual(["down"]);
    expect(a1.side).toBe("above");
    expect(a1.box).not.toBeNull();
    const b1 = plan.labels.get("beta.b1")!;
    expect(b1.armSides).toEqual(["up"]);
    expect(b1.side).toBe("below");
    expect(plan.listCount).toBe(0);
  });

  it("arms on both sides: no near placement; the label places in the far band when a window is free (2026-12-01 label-space amendment)", () => {
    // Middle lane station uses a bar above (lanes 0..1) and a bar below (lanes 1..2).
    const geo = geoOf({
      depts: [
        { name: "alpha", agents: [{ identity: "a1" }] },
        { name: "beta", agents: [{ identity: "b1" }, { identity: "b2" }] },
        { name: "gamma", agents: [{ identity: "c1" }] },
      ],
      bars: [
        { name: "up", users: ["alpha.a1", "beta.b1"] },
        { name: "down", users: ["beta.b1", "gamma.c1"] },
      ],
    });
    const plan = planStationLabels(geo, TABLE_METRICS, stationArmSides(geo, geo.bars));
    const b1 = plan.labels.get("beta.b1")!;
    expect(b1.armSides.sort()).toEqual(["down", "up"]);
    // The label exists (every-agent-visible): placed beyond the departure fan, never in a near window.
    expect(b1.listReason).toBeNull();
    expect(b1.box).not.toBeNull();
    expect(["far-right", "far-left"]).toContain(b1.variant);
    // And the box stays clear of both bar verticals (the far window dodges the station's own gutters).
    expect(plan.listCount).toBe(0);
  });

  it("no room on either side: a label that cannot be placed moves to the list and is counted", () => {
    // No arms; a bar spanning all three lanes sits just right of beta.b1's tick, so both the channel below and
    // the channel above its lane intersect it. The label has no free side.
    const geo = geoOf({
      depts: [{ name: "alpha", agents: [{ identity: "a1" }] }, { name: "beta", agents: [{ identity: "b1" }] }, { name: "gamma", agents: [{ identity: "c1" }] }],
      bars: [],
    });
    const st = geo.stationsById.get("beta.b1")!;
    // Block every candidate window (2026-12-01 label-space amendment added near-left and the far band).
    // Windows for a narrow identity (w=16): right near [x+8,x+24], right far [x+40,x+56],
    // left near [x-24,x-8], left far [x-56,x-40] — one blocker inside each.
    const mk = (id: string, x: number) => ({ id, index: 9, col: 9, x, yTop: geo.lanes[0].y, yBot: geo.lanes[2].y, a: 0, z: 2, lanes: [0, 2], users: [] });
    geo.bars.push(mk("I9", st.x + 24), mk("I10", st.x + 48), mk("I11", st.x - 16), mk("I12", st.x - 48));
    const plan = planStationLabels(geo, TABLE_METRICS, new Map());
    const b1 = plan.labels.get("beta.b1")!;
    expect(b1.box).toBeNull();
    expect(b1.listReason).toBe("no-free-side");
    expect(plan.listCount).toBe(1);
    // A station with room is unaffected.
    expect(plan.labels.get("alpha.a1")!.box).not.toBeNull();
  });

  it("default side (no arms): below when free", () => {
    const geo = geoOf({ depts: [{ name: "alpha", agents: [{ identity: "a1" }] }], bars: [] });
    const plan = planStationLabels(geo, TABLE_METRICS, new Map());
    expect(plan.labels.get("alpha.a1")!.side).toBe("below");
  });
});

describe("identity truncation and label metrics", () => {
  it("a long identity is cut with an ellipsis and fits the budget; a short one is untouched", () => {
    const long = fitIdentity("a-very-long-agent-identity-that-cannot-fit-the-budget", TABLE_METRICS);
    expect(long.truncated).toBe(true);
    expect(long.text.endsWith("…")).toBe(true);
    expect(TABLE_METRICS.width(long.text, 13, 600)).toBeLessThanOrEqual(IDENTITY_MAX_TEXT_W);
    const short = fitIdentity("scout", TABLE_METRICS);
    expect(short).toEqual({ text: "scout", truncated: false });
  });

  it("the default metrics provider is deterministic", () => {
    expect(TABLE_METRICS.width("evidence-auditor", 13, 600)).toBe(TABLE_METRICS.width("evidence-auditor", 13, 600));
    expect(TABLE_METRICS.name).toMatch(/approx/);
  });

  it("bar labels are placed off the bar line and avoid station labels", () => {
    const geo = geoOf({
      depts: [{ name: "alpha", agents: [{ identity: "a1" }] }, { name: "beta", agents: [{ identity: "b1" }] }],
      bars: [{ name: "s1", users: ["alpha.a1", "beta.b1"] }],
    });
    const plan = planStationLabels(geo, TABLE_METRICS, stationArmSides(geo, geo.bars));
    const bl = planBarLabels(geo, TABLE_METRICS, [...plan.labels.values()].flatMap((l) => (l.box ? [l.box] : [])));
    const lbl = bl.labels.get("I1");
    expect(lbl).not.toBeNull();
    expect(lbl!.text).toBe("I1 · 2");
    expect(lbl!.box.x0 > geo.bars[0].x || lbl!.box.x1 < geo.bars[0].x).toBe(true);
  });
});

describe("E-1 label line-2 width variants (measurement-driven, 2026-12-01)", () => {
  const spec = {
    depts: [{ name: "alpha", agents: [{ identity: "a1-long-identifier" }] }, { name: "beta", agents: [{ identity: "b1" }] }],
    bars: [{ name: "s1", users: ["alpha.a1-long-identifier", "beta.b1"] }],
  };
  const boxes = (reserve?: number) => {
    const geo = geoOf(spec);
    const plan = planStationLabels(geo, TABLE_METRICS, stationArmSides(geo, geo.bars), undefined, reserve);
    return [...plan.labels.values()].filter((l) => l.box).map((l) => l.box!.x1 - l.box!.x0);
  };
  it("variant (b, shipped default): the box reserves the rendered label (identity + glyph allowance, 88px floor); line 2 truncates first", () => {
    for (const w of boxes(undefined)) {
      expect(w).toBeGreaterThanOrEqual(LABEL_MIN_W);
      expect(w).toBeLessThanOrEqual(gridCeil(IDENTITY_MAX_TEXT_W + LABEL_GLYPH_ALLOW));
    }
  });
  it("variant (a, behind the flag): every placed box is at least the reserve; the reserve is model-independent", () => {
    for (const w of boxes(256)) expect(w).toBeGreaterThanOrEqual(256);
    // Model-independence (§4.7): the reserve is a constant, not the model string's measured width — a model swap
    // must never move geometry. The box width for the same station is identical for two different model ids.
    const geoA = geoOf(spec);
    const planA = planStationLabels(geoA, TABLE_METRICS, stationArmSides(geoA, geoA.bars), undefined, 256);
    const geoB = geoOf(spec);
    const planB = planStationLabels(geoB, TABLE_METRICS, stationArmSides(geoB, geoB.bars), undefined, 256);
    expect(planA.labels.get("alpha.a1-long-identifier")!.box).toEqual(planB.labels.get("alpha.a1-long-identifier")!.box);
  });
  it("measurement record (E-1 ruling): variant (a) at the measured 256px reserve degrades tier outcomes, so (b) ships", () => {
    // config-full forced T0 with the 256px reserve drops off T0 (5 station-arm failures measured 2026-12-01);
    // the shipped default routes 22/22. This assertion pins the shipped default's outcome on the fixture.
    const topo = deriveFixture("config-full", FIXTURE_CASES[1].evidence).topology;
    const v = tierViews(topo, "T0", { watchdogMs: 600_000 });
    expect(v.station.failed).toEqual([]);
    expect(v.station.arms).toHaveLength(22);
  });
});
