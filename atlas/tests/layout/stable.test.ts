// Stable-position law (STRATEGY §4.7): geometry changes only when H_struct changes.
// Model swap -> zero coordinate diff. Live state has no input at all (type-level). Adding an agent -> geometry changes.
// Express flag change -> the V1 layout does not read it (allowed to change, asserted unchanged as a documented fact).

import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { layoutTopology } from "../../src/layout/index";
import { buildModel } from "../../src/layout/model";
import { baselineColumns } from "../../src/layout/columns";
import { buildGeometry } from "../../src/layout/geometry";
import { routeView } from "../../src/layout/t1";
import { planStationLabels, stationArmSides, planBarLabels } from "../../src/layout/labels";
import { TABLE_METRICS } from "../../src/layout/metrics";
import { deriveFixture, synthTopology } from "./helpers";
import { deriveTopology } from "../../src/derive/index";
import { tmpCopyOf } from "../derive/helpers";
import type { Topology } from "../../src/shared/topology";

/** Coordinates of every routed view, as plain numbers: the geometry a reader would see. */
function coordinates(topology: Topology) {
  const model = buildModel(topology);
  const geo = buildGeometry(model, baselineColumns(model));
  const sl = planStationLabels(geo, TABLE_METRICS, stationArmSides(geo, geo.bars));
  const bl = planBarLabels(geo, TABLE_METRICS, [...sl.labels.values()].flatMap((l) => (l.box ? [l.box] : [])));
  const views = (["station", "lane"] as const).map((level) => {
    const r = routeView({ level, geo, model, stationLabels: sl, barLabels: bl, deadline: Date.now() + 60000 });
    return r.arms.map((a) => [a.id, a.corners, a.angles]);
  });
  return {
    lanes: geo.lanes.map((l) => [l.routeId, l.y, l.x0, l.x1]),
    ticks: geo.lanes.flatMap((l) => l.stations.map((s) => [s.id, s.x, l.y])),
    bars: geo.bars.map((b) => [b.id, b.x, b.yTop, b.yBot]),
    labels: [...sl.labels.entries()].map(([id, l]) => [id, l.side, l.box]),
    barLabels: [...bl.labels.entries()].map(([id, l]) => [id, l?.box ?? null]),
    views,
  };
}

describe("model swap: zero coordinate diff", () => {
  it("config-full: swapping one agent's model in a temp copy changes no coordinate", () => {
    const { home, root } = tmpCopyOf("config-full");
    const ev = join(root, "fixtures", "evidence", "config-full.mcp-tools.json");
    const before = deriveTopology(home, { mcpToolEvidencePath: ev }).topology;
    const agentPath = join(home, "agents", "pkgalpha", "plan-07.md");
    const text = readFileSync(agentPath, "utf8");
    writeFileSync(agentPath, text.replace(/^model: .*$/m, "model: fixture-provider/claude-opus-stable-swap"));
    const after = deriveTopology(home, { mcpToolEvidencePath: ev }).topology;
    expect(after.agents.find((a) => a.id === "pkgalpha.plan-07")!.model).toBe("fixture-provider/claude-opus-stable-swap");
    expect(before.agents.find((a) => a.id === "pkgalpha.plan-07")!.model).not.toBe("fixture-provider/claude-opus-stable-swap");
    expect(coordinates(after)).toEqual(coordinates(before));
    expect(layoutTopology(after, { elk: null }).payload).toEqual(layoutTopology(before, { elk: null }).payload);
  }, 120_000);

  it("config-min: a model change alters the station model field but no coordinate of the layout payload", () => {
    const a = deriveFixture("config-min");
    const topo = structuredClone(a.topology);
    topo.agents[0].model = "fixture-provider/claude-other-model";
    expect(layoutTopology(topo, { elk: null }).payload).toEqual(layoutTopology(a.topology, { elk: null }).payload);
  });
});

describe("adding an agent changes geometry", () => {
  it("a new alphabetically-early agent shifts later stations on its lane", () => {
    const base = synthTopology({ depts: [{ name: "alpha", agents: [{ identity: "m" }, { identity: "z" }] }, { name: "beta", agents: [{ identity: "q" }] }], bars: [{ name: "s1", users: ["alpha.m", "beta.q"] }] });
    const more = synthTopology({ depts: [{ name: "alpha", agents: [{ identity: "a" }, { identity: "m" }, { identity: "z" }] }, { name: "beta", agents: [{ identity: "q" }] }], bars: [{ name: "s1", users: ["alpha.m", "beta.q"] }] });
    const c0 = coordinates(base), c1 = coordinates(more);
    expect(c1.ticks).not.toEqual(c0.ticks);
  });
});

describe("express flag: allowed to change geometry, V1 does not read it", () => {
  it("toggling express leaves the layout identical", () => {
    const base = deriveFixture("config-min").topology;
    const flipped = structuredClone(base);
    flipped.agents[0].express = !flipped.agents[0].express;
    expect(layoutTopology(flipped, { elk: null }).payload).toEqual(layoutTopology(base, { elk: null }).payload);
  });
});

describe("layout is a pure function of topology: no live input exists", () => {
  it("layoutTopology accepts Topology and options only; a live option is a type error", () => {
    const topo = deriveFixture("config-min").topology;
    // @ts-expect-error live state is not a layout input (stable-position law, STRATEGY §4.7)
    layoutTopology(topo, { live: { status: "present", states: {} } });
    // @ts-expect-error herdr/state is not a layout input
    layoutTopology(topo, { state: "running" });
    expect(layoutTopology(topo, { elk: null }).tier).toBe("T0");
  });
});
