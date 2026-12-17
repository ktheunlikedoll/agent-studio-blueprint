// E1/E2 measurement harness (V2). Runs the tiers on the config fixtures in both trunk modes and prints a Markdown
// table: routed/total, unroutable, crossings avg/max, bends max, expansions max, ms per arm, and the tier outcome.
// Diagnostics only: nothing here is in the payload. The watchdog is lifted so timings are never clipped.
//
//   npx tsx src/layout/measure.ts [--fixtures config-full,config-dense]
//
// Uses fixtures only (never an owner config home).

import { deriveTopology } from "../derive/index";
import { layoutTopology, type ArmSetStats, type LayoutResult, type TierAttempt } from "./index";
import { REPO } from "../../tests/derive/helpers";
import { join } from "node:path";

const FIXTURES: Record<string, { home: string; evidence?: string }> = {
  "config-min": { home: join(REPO, "fixtures", "config-min") },
  "config-full": { home: join(REPO, "fixtures", "config-full"), evidence: join(REPO, "fixtures", "evidence", "config-full.mcp-tools.json") },
  "config-dense": { home: join(REPO, "fixtures", "config-dense"), evidence: join(REPO, "fixtures", "evidence", "config-dense.mcp-tools.json") },
};

export interface MeasureRow {
  fixture: string;
  tier: "T0" | "T1";
  trunk: boolean;
  view: "station" | "lane";
  routed: number;
  requested: number;
  unroutable: number;
  expansionCap: number;
  crossingsAvg: number;
  crossingsMax: number;
  bendsMax: number;
  expansionsMax: number;
  msAvg: number;
  msMax: number;
  trunkOverlaps: number;
  junctions: number;
  violations: number;
  tierReason: string | null;
  tierOutcome: string;
}

function countReasons(v: ArmSetStats, reason: string): number {
  return v.failed.filter((f) => f.reason === reason).length;
}

function rowOf(fixture: string, attempt: TierAttempt, view: "station" | "lane", trunk: boolean, tierOutcome: string): MeasureRow {
  const v = view === "station" ? attempt.station : attempt.lane;
  return {
    fixture,
    tier: attempt.tier,
    trunk,
    view,
    routed: v.routed,
    requested: v.requested,
    unroutable: countReasons(v, "unroutable"),
    expansionCap: countReasons(v, "expansion-cap"),
    crossingsAvg: v.crossingsAvg,
    crossingsMax: v.crossingsMax,
    bendsMax: v.bendsMax,
    expansionsMax: v.expansionsAttemptMax,
    msAvg: v.armMsAvg,
    msMax: v.armMsMax,
    trunkOverlaps: v.trunkOverlaps,
    junctions: v.junctions,
    violations: v.violations.length,
    tierReason: attempt.reason,
    tierOutcome,
  };
}

/** Runs one tier forced on a fixture, in one trunk mode, and returns the per-view rows. */
export function measure(fixture: string, tier: "T0" | "T1", trunk: boolean): { rows: MeasureRow[]; result: LayoutResult } {
  const spec = FIXTURES[fixture];
  const d = deriveTopology(spec.home, spec.evidence ? { mcpToolEvidencePath: spec.evidence } : {});
  const result = layoutTopology(d.topology, { elk: null, forceTier: tier, trunkSharing: trunk, watchdogMs: 600_000 });
  const attempt = tier === "T0" ? result.stats.ladder.t0 : result.stats.ladder.t1;
  if (!attempt) return { rows: [], result };
  const outcome = result.tier === tier ? `${tier} honoured` : `T2 (${result.reason})`;
  const rows = (["station", "lane"] as const).map((view) => rowOf(fixture, attempt, view, trunk, outcome));
  return { rows, result };
}

export function toMarkdown(rows: MeasureRow[]): string {
  const head = [
    "| fixture | tier | trunk | view | routed/total | unroutable | exp-cap | cross avg/max | bends max | exp max | ms/arm avg/max | trunk overlaps | junctions | post-check viol. | tier outcome |",
    "|---|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---:|---|",
  ];
  const body = rows.map((r) =>
    `| ${r.fixture} | ${r.tier} | ${r.trunk ? "ON" : "off"} | ${r.view} | ${r.routed}/${r.requested} | ${r.unroutable} | ${r.expansionCap} | ${r.crossingsAvg.toFixed(2)} / ${r.crossingsMax} | ${r.bendsMax} | ${r.expansionsMax} | ${r.msAvg.toFixed(1)} / ${r.msMax.toFixed(1)} | ${r.trunkOverlaps} | ${r.junctions} | ${r.violations} | ${r.tierOutcome} |`,
  );
  return [...head, ...body].join("\n");
}

if (process.argv[1] && process.argv[1].endsWith("measure.ts")) {
  const arg = process.argv.find((a) => a.startsWith("--fixtures="));
  const fixtures = arg ? arg.slice("--fixtures=".length).split(",") : ["config-full", "config-dense"];
  const rows: MeasureRow[] = [];
  for (const f of fixtures) {
    for (const trunk of [true, false]) {
      for (const tier of ["T0", "T1"] as const) {
        const { rows: r } = measure(f, tier, trunk);
        rows.push(...r);
      }
    }
  }
  console.log(toMarkdown(rows));
}
