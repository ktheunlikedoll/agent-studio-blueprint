// Tier matrix (AC-8): the acceptance checks run on forced T0, forced T1 and forced T2 for config-min, config-full and
// config-dense, both arm views. Deterministic trigger: same config gives the same tier, reason and bytes on three runs.
// The default ladder is T0 → T1 → T2. The outcomes asserted here are the recorded, measured ones (not fudged).

import { describe, expect, it } from "vitest";
import { buildPayload, type Payload } from "../../src/shared/payload";
import { layoutTopology, layoutTopologyAsync, type LayoutResult } from "../../src/layout/index";
import { deriveFixture, FIXTURE_CASES } from "./helpers";
import { hashFull } from "../../src/shared/topology";

const GENERATED_AT = "2026-01-01T00:00:00.000Z";
const LONG = 240_000;
const REASONS = ["arm-unroutable", "bends-over-threshold", "crossings-over-threshold", "post-check-failed", "watchdog", "forced-t2"];
const REASON_RE = new RegExp(`^(${REASONS.join("|")})$`);

/** Cached per (fixture, forced tier, trunk mode): the dense fixture is the expensive one. */
const cache = new Map<string, LayoutResult>();
function forced(name: string, evidence: string | undefined, tier: "T0" | "T1" | "T2", trunkSharing = true): LayoutResult {
  const key = `${name}|${tier}|${trunkSharing}`;
  if (!cache.has(key)) cache.set(key, layoutTopology(deriveFixture(name, evidence).topology, { elk: null, forceTier: tier, trunkSharing, watchdogMs: 600_000 }));
  return cache.get(key)!;
}

function payloadOf(name: string, evidence: string | undefined, layout: LayoutResult): Payload {
  const d = deriveFixture(name, evidence);
  return buildPayload({ topology: d.topology, verification: d.verification, omissions: d.omissions, hashes: d.hashes }, GENERATED_AT, layout.payload);
}

/** Acceptance checks that hold on every tier (list data is identical; tier coherence). */
function commonChecks(p: Payload, name: string) {
  const d = deriveFixture(name, FIXTURE_CASES.find((c) => c.name === name)!.evidence);
  expect(p.routes.map((r) => r.id)).toEqual(d.topology.routes.map((r) => r.id).sort());
  expect(p.bars.map((b) => b.id)).toEqual(d.topology.interchanges.map((i) => i.id)); // the outline lists every bar
  const allStations = p.routes.flatMap((r) => r.stations);
  expect(allStations.length).toBe(d.topology.agents.length);
  for (const s of allStations) expect("state" in s).toBe(false);
  expect(p.omissions.who_commands_whom).toBe(true);
  if (p.meta.tier === "T2") {
    expect(p.geometry).toBeNull();
    expect(p.arms).toEqual([]);
    expect(p.meta.tier_reason).toMatch(REASON_RE);
    expect(p.omissions.labels_in_list).toBe(0);
  } else {
    expect(p.meta.tier_reason).toBeNull();
    expect(p.geometry).not.toBeNull();
  }
  expect(hashFull).toBeTypeOf("function");
}

/** Geometry checks on any tier that carries arms: the angle set is the tier's own. */
function angleChecks(p: Payload, allowed: number[]) {
  for (const arm of p.arms) {
    expect(arm.path.length).toBeGreaterThanOrEqual(2);
    expect(arm.angles.length).toBe(arm.path.length - 1);
    for (const a of arm.angles) expect(allowed).toContain(a);
    expect(arm.to).toMatch(/^I\d+$/);
  }
  for (const r of p.routes) {
    if (r.empty) continue;
    expect(r.lane).not.toBeNull();
    for (const h of [...r.hops_station, ...r.hops_lane]) expect(h.by === "arm" || h.by === "bar").toBe(true);
  }
}

describe.each(FIXTURE_CASES.map((c) => [c.name, c.evidence] as const))("tier matrix over %s", (name, evidence) => {
  it("forced T2: list payload, geometry null, reason forced-t2, common checks hold", () => {
    const layout = forced(name, evidence, "T2");
    const p = payloadOf(name, evidence, layout);
    expect(p.meta.tier).toBe("T2");
    expect(p.meta.tier_reason).toBe("forced-t2");
    commonChecks(p, name);
  });

  it("forced T1: honoured → orthogonal geometry (0/90 only); not honoured → T2 with a reason, recorded", () => {
    const layout = forced(name, evidence, "T1");
    const p = payloadOf(name, evidence, layout);
    commonChecks(p, name);
    if (layout.tier === "T1") {
      angleChecks(p, [0, 90]);
      expect(layout.forcedHonoured).toBe(true);
    } else {
      expect(layout.tier).toBe("T2");
      expect(layout.forcedHonoured).toBe(false);
      expect(layout.reason).toMatch(REASON_RE);
    }
  }, LONG);

  it("forced T0: honoured → octilinear geometry (0/45/90 only); not honoured → T2 with a reason, recorded", () => {
    const layout = forced(name, evidence, "T0");
    const p = payloadOf(name, evidence, layout);
    commonChecks(p, name);
    if (layout.tier === "T0") {
      angleChecks(p, [0, 45, 90]);
      expect(layout.forcedHonoured).toBe(true);
      expect(p.meta.tier).toBe("T0");
    } else {
      expect(layout.tier).toBe("T2");
      expect(layout.forcedHonoured).toBe(false);
      expect(layout.reason).toMatch(REASON_RE);
    }
  }, LONG);

  it("deterministic trigger: the default ladder gives the same tier, reason and payload bytes on three runs", async () => {
    const d = deriveFixture(name, evidence);
    const runs: LayoutResult[] = [];
    for (let i = 0; i < 3; i++) runs.push(await layoutTopologyAsync(d.topology, { elk: null, watchdogMs: 600_000 }));
    expect(new Set(runs.map((r) => r.tier))).toEqual(new Set([runs[0].tier]));
    expect(new Set(runs.map((r) => r.reason))).toEqual(new Set([runs[0].reason]));
    const bytes = runs.map((r) => JSON.stringify(r.payload));
    expect(bytes[1]).toBe(bytes[0]);
    expect(bytes[2]).toBe(bytes[0]);
  }, LONG);
});

describe("recorded default outcomes (no forced tier, trunk sharing default ON)", () => {
  it("config-min: T0 honoured (vacuous: the fixture has no shared bars, so no arms)", async () => {
    const min = await layoutTopologyAsync(deriveFixture("config-min", undefined).topology, { elk: null });
    expect(min.tier).toBe("T0");
    expect(min.reason).toBeNull();
    expect(min.stats.ladder.t0!.station.requested).toBe(0);
  });

  it("config-full: T0 honoured (22/22 station, 22/22 lane, zero post-check violations)", () => {
    const r = forced("config-full", FIXTURE_CASES[1].evidence, "T0", true);
    expect(r.tier).toBe("T0");
    expect(r.stats.ladder.t0!.station).toMatchObject({ requested: 22, routed: 22 });
    expect(r.stats.ladder.t0!.lane).toMatchObject({ requested: 22, routed: 22 });
    expect(r.stats.ladder.t0!.station.violations).toEqual([]);
  }, LONG);

  it("config-full, plan-as-written separation (trunk sharing OFF): routes T0 via the departure-fan retry", () => {
    // Updated 2026-12-01 (final tech slice): this was the E2 measurement record — without the trunk exemption
    // config-full failed T0/T1 and landed at T2. The departure-fan retry (a capacity fix beside the tick, within
    // §4.6's rules; see tests/layout/departure.test.ts) now routes those arms without the exemption, so the
    // plan-as-written mode also reaches T0. Recorded here because the old expectation was the E2 evidence.
    const r = layoutTopology(deriveFixture("config-full", FIXTURE_CASES[1].evidence).topology, { elk: null, trunkSharing: false, watchdogMs: 600_000 });
    expect(r.tier).toBe("T0");
    expect(r.stats.ladder.t0!.station).toMatchObject({ requested: 22, routed: 22 });
    expect(r.stats.ladder.t0!.station.violations).toEqual([]);
  }, LONG);

  it("config-dense: T0 fails arm routing (arm-unroutable); the ladder lands at T1 — the 2026-12-01 lane-pitch amendment (96→128) made the dense fixture routable", () => {
    const r = forced("config-dense", FIXTURE_CASES[2].evidence, "T0", true);
    expect(r.tier).toBe("T2");
    expect(r.reason).toBe("arm-unroutable");
    const d = layoutTopology(deriveFixture("config-dense", FIXTURE_CASES[2].evidence).topology, { elk: null, watchdogMs: 600_000 });
    expect(d.tier).toBe("T1");
    expect(d.reason).toBeNull();
    expect(d.stats.ladder.t0!.reason).toBe("arm-unroutable");
    const t1 = d.stats.ladder.t1!;
    expect(t1.station.routed).toBe(t1.station.requested);
    expect(t1.lane.routed).toBe(t1.lane.requested);
    expect(d.tier).toBe("T1"); // a T1 verdict implies zero post-check violations (the ladder gates on them)
    expect(d.stats.bars).toBe(16); // HUB_CAP: 20 interchanges, 16 drawn
    expect(d.stats.barsCapped).toBe(4);
  }, LONG);
});
