// Optional live-tree smoke. Skipped unless ATLAS_SMOKE_CONFIG_HOME is set.
// Read-only: derive never writes. Assertions are STRUCTURAL INVARIANTS only. No owner-tree counts are pinned,
// because the owner's tree changes; a count here would drift and fail for the wrong reason.

import { describe, expect, it } from "vitest";
import { deriveTopology } from "../../src/derive/index";

const home = process.env.ATLAS_SMOKE_CONFIG_HOME;
const SEVERITIES = new Set(["error", "warning", "info"]);

describe.skipIf(!home)("live config home smoke (read-only, opt-in)", () => {
  it("structural invariants hold on the live tree: parity runs, hashes well-formed, counts derived, ids consistent", () => {
    const r = deriveTopology(home!);
    const { topology, verification, hashes } = r;

    // Parity was attempted (not_run means the roster path was never evaluated).
    expect(verification.parity.status).not.toBe("not_run");

    // Hashes are 64-hex digests.
    expect(hashes.hStruct).toMatch(/^[0-9a-f]{64}$/);
    expect(hashes.hFull).toMatch(/^[0-9a-f]{64}$/);

    // Every issue carries a known severity, and each count equals the number of issues at that severity.
    for (const issue of verification.issues) {
      expect(SEVERITIES.has(issue.severity)).toBe(true);
    }
    const count = (sev: string) => verification.issues.filter((i) => i.severity === sev).length;
    expect(verification.errorCount).toBe(count("error"));
    expect(verification.warningCount).toBe(count("warning"));
    expect(verification.infoCount).toBe(count("info"));

    // Agent ids are unique (collisions are suffixed `#n`), and every agent sits on a route that exists.
    const agentIds = topology.agents.map((a) => a.id);
    expect(new Set(agentIds).size).toBe(agentIds.length);
    const routeIds = new Set(topology.routes.map((rt) => rt.id));
    for (const agent of topology.agents) {
      expect(routeIds.has(agent.routeId)).toBe(true);
      expect(typeof agent.express).toBe("boolean");
    }
  });
});
