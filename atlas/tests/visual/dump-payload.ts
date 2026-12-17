// Dump full payload v1 JSON for a synthetic fixture (art lane, canvas QA).
// Usage: npx tsx tests/visual/dump-payload.ts <fixture-name|path> <out.json> [--tier t0|t1|t2]
// Deterministic output: generated_at is pinned so the JSON is byte-stable for captures.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { deriveTopology } from "../../src/derive/index";
import { layoutTopologyAsync, type LayoutTier } from "../../src/layout/index";
import { buildPayload } from "../../src/shared/payload";

const [fixture, out, tierFlag] = process.argv.slice(2, 5);
const tierArg = process.argv.includes("--tier") ? process.argv[process.argv.indexOf("--tier") + 1] : undefined;
void tierFlag;

const home = resolve(fixture.includes("/") ? fixture : `fixtures/${fixture}`);
const derived = deriveTopology(home);
const tier = tierArg ? (`${tierArg}`.toUpperCase() as LayoutTier) : undefined;
const laid = await layoutTopologyAsync(derived.topology, tier ? { forceTier: tier } : {});
const payload = buildPayload(
  { topology: derived.topology, verification: derived.verification, omissions: derived.omissions, hashes: derived.hashes },
  "2026-12-01T09:00:00Z",
  laid.payload,
);
writeFileSync(out, JSON.stringify(payload, null, 1));
console.error(
  `${fixture}: tier ${payload.meta.tier} (${payload.meta.tier_reason ?? "-"}), routes ${payload.routes.length}, ` +
    `arms ${payload.arms.length}, bars ${payload.bars.length}, geo ${payload.geometry ? `${payload.geometry.width}x${payload.geometry.height}` : "null"}`,
);
