// Golden geometry. config-min is T1 (payload-level assertions). config-full is T2 under the locked caps (see the
// tier matrix), so its geometry is checked at the geometry-module level, which holds whatever the tier is.
// Both: lane order == numbering, alphabetical stations at the 136px pitch, bar numbering, determinism.

import { describe, expect, it } from "vitest";
import { buildPayload } from "../../src/shared/payload";
import { layoutTopology, layoutTopologyAsync } from "../../src/layout/index";
import { baselineColumns } from "../../src/layout/columns";
import { buildGeometry, tickX, laneY } from "../../src/layout/geometry";
import { buildModel } from "../../src/layout/model";
import { deriveFixture, FIXTURE_CASES } from "./helpers";
import { LANE_PITCH, LANE_Y0 } from "../../src/layout/constants";

const GENERATED_AT = "2026-01-01T00:00:00.000Z";
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

describe("config-min golden geometry (T0, the top of the ladder)", () => {
  const d = deriveFixture("config-min");
  it("payload: lanes drawn in R order; empty routes not drawn; alphabetical stations at pitch positions", async () => {
    const result = await layoutTopologyAsync(d.topology);
    expect(result.tier).toBe("T0");
    const p = buildPayload({ topology: d.topology, verification: d.verification, omissions: d.omissions, hashes: d.hashes }, GENERATED_AT, result.payload);
    const drawn = p.routes.filter((r) => r.lane !== null);
    expect(drawn.map((r) => r.id)).toEqual(p.routes.filter((r) => !r.empty).map((r) => r.id));
    drawn.forEach((r, i) => expect(r.lane!.y).toBe(LANE_Y0 + LANE_PITCH * i));
    for (const r of p.routes.filter((x) => x.empty)) expect(r.lane).toBeNull();
    for (const r of p.routes) {
      const idents = r.stations.map((s) => s.identity);
      expect(idents).toEqual([...idents].sort(cmp));
      r.stations.forEach((s, slot) => expect(s.tick!.x).toBe(tickX(slot)));
    }
  });

  it("two runs are byte-identical (async and sync)", async () => {
    const a = JSON.stringify((await layoutTopologyAsync(d.topology)).payload);
    const b = JSON.stringify((await layoutTopologyAsync(d.topology)).payload);
    expect(a).toBe(b);
    expect(JSON.stringify(layoutTopology(d.topology, { elk: null }).payload)).toBe(JSON.stringify(layoutTopology(d.topology, { elk: null }).payload));
  });
});

describe("config-full geometry-module golden (tier-independent)", () => {
  const d = deriveFixture("config-full", FIXTURE_CASES[1].evidence);
  const model = buildModel(d.topology);
  const geo = buildGeometry(model, baselineColumns(model));

  it("lane order equals numbering: y increases with R order, one lane per drawn route", () => {
    expect(geo.lanes.map((l) => l.routeId)).toEqual(model.lanes.map((l) => l.routeId));
    geo.lanes.forEach((l, i) => expect(l.y).toBe(laneY(i)));
    for (let i = 1; i < geo.lanes.length; i++) expect(geo.lanes[i].y).toBeGreaterThan(geo.lanes[i - 1].y);
  });

  it("stations alphabetical per lane, at the 136px pitch from the lane start", () => {
    for (const lane of geo.lanes) {
      const idents = lane.stations.map((s) => s.identity);
      expect(idents).toEqual([...idents].sort(cmp));
      lane.stations.forEach((s, slot) => expect(s.x).toBe(tickX(slot)));
    }
  });

  it("bars numbered I1..In in interchange order; every bar spans >= 2 lanes; users are on those lanes", () => {
    expect(geo.bars.map((b) => b.id)).toEqual(geo.bars.map((_, i) => `I${i + 1}`));
    for (const bar of geo.bars) {
      expect(bar.z).toBeGreaterThan(bar.a);
      for (const u of bar.users) {
        const st = geo.stationsById.get(u)!;
        expect(st.lane >= bar.a && st.lane <= bar.z).toBe(true);
      }
    }
  });

  it("ELK candidate is recorded with a deterministic reason (dense and full: elk-conflicts expected)", async () => {
    const { elkCandidateFromModel } = await import("../../src/layout/elk-order");
    const cand = await elkCandidateFromModel(model);
    expect(cand.attempted).toBe(true);
    expect(cand.accepted).toBe(false);
    expect(cand.reason).toBe("elk-conflicts");
    expect(cand.conflicts).toBeGreaterThan(0);
  });
});
