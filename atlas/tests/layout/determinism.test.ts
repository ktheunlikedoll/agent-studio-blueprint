// Determinism, watchdog-as-safety-net, no wall-clock in geometry, memo, CLI contract, and informational timing.

import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { layoutTopology, layoutTopologyAsync, clearLayoutMemo } from "../../src/layout/index";
import { deriveFixture, FIXTURE_CASES } from "./helpers";
import { REPO } from "../derive/helpers";

const TSX = join(REPO, "node_modules", ".bin", "tsx");
const CLI = join(REPO, "bin", "pi-atlas.ts");

describe("determinism", () => {
  it("layout output is identical across three runs (no clock, no randomness in geometry)", async () => {
    const d = deriveFixture("config-full", FIXTURE_CASES[1].evidence);
    const outs: string[] = [];
    for (let i = 0; i < 3; i++) outs.push(JSON.stringify((await layoutTopologyAsync(d.topology, { elk: null })).payload));
    expect(outs[1]).toBe(outs[0]);
    expect(outs[2]).toBe(outs[0]);
  }, 120_000);

  it("layout payload carries no generated_at or clock-derived field", () => {
    const d = deriveFixture("config-min");
    const text = JSON.stringify(layoutTopology(d.topology, { elk: null }).payload);
    expect(text).not.toMatch(/generated_at|T\d{2}:\d{2}:\d{2}/);
  });

  it("the H_struct memo returns the same object for the same structure", async () => {
    clearLayoutMemo();
    const d = deriveFixture("config-min");
    const a = await layoutTopologyAsync(d.topology);
    const b = await layoutTopologyAsync(d.topology);
    expect(b).toBe(a);
    clearLayoutMemo();
  });
});

describe("watchdog is a safety net, recorded as a reason, never a normal trigger", () => {
  it("an exhausted watchdog yields T2 with reason watchdog", () => {
    const d = deriveFixture("config-min");
    const r = layoutTopology(d.topology, { watchdogMs: -1, elk: null });
    expect(r.tier).toBe("T2");
    expect(r.reason).toBe("watchdog");
    expect(r.payload.geometry).toBeNull();
  });

  it("a generous watchdog never changes the tier of a fixture", () => {
    const d = deriveFixture("config-min");
    const base = layoutTopology(d.topology, { elk: null }).tier;
    expect(layoutTopology(d.topology, { watchdogMs: 60_000, elk: null }).tier).toBe(base);
  });
});

describe("pi-atlas layout CLI", () => {
  it("--tier t2 prints the list tier with a reason and exits 0", () => {
    const r = spawnSync(TSX, [CLI, "layout", "--config-home", join(REPO, "fixtures", "config-min"), "--tier", "t2"], { cwd: REPO, encoding: "utf8", timeout: 120_000 });
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.tier).toBe("T2");
    expect(out.reason).toBe("forced-t2");
    expect(out.geometry).toBeNull();
  });

  it("--tier t1 on config-min prints geometry and exits 0; output has no absolute path", () => {
    const r = spawnSync(TSX, [CLI, "layout", "--config-home", join(REPO, "fixtures", "config-min"), "--tier", "t1"], { cwd: REPO, encoding: "utf8", timeout: 120_000 });
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.tier).toBe("T1");
    expect(out.geometry.arm_sets.station.routed).toBe(0);
    expect(r.stdout).not.toContain(REPO);
  });

  it("a bad --tier value is a usage error (exit 2)", () => {
    const r = spawnSync(TSX, [CLI, "layout", "--config-home", join(REPO, "fixtures", "config-min"), "--tier", "t9"], { cwd: REPO, encoding: "utf8", timeout: 120_000 });
    expect(r.status).toBe(2);
  });
});

describe("informational timing (config-dense)", () => {
  it("reports layout time in ms (not an acceptance threshold)", async () => {
    const d = deriveFixture("config-dense", FIXTURE_CASES[2].evidence);
    const t0 = performance.now();
    const r = await layoutTopologyAsync(d.topology, { elk: null, forceTier: "T1" });
    const ms = Math.round(performance.now() - t0);
    console.log(`PERF config-dense forced-T1 layout: ${ms} ms (tier ${r.tier}, reason ${r.reason}, station ${r.stats.station?.routed}/${r.stats.station?.requested}, lane ${r.stats.lane?.routed}/${r.stats.lane?.requested})`);
    expect(ms).toBeLessThan(60_000);
  });
});
