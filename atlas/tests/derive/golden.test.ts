// Golden numbers per fixture. Every figure here was designed into the fixture (see fixtures/README.md).

import { describe, expect, it } from "vitest";
import { deriveTopology } from "../../src/derive/index";
import { fixture, EVIDENCE } from "./helpers";

const count = (xs: { severity: string; code: string }[], code: string) => xs.filter((i) => i.code === code).length;

describe("config-min golden", () => {
  const { topology, verification, omissions } = deriveTopology(fixture("config-min"));

  it("routes: two packages, unpackaged, empty builtin route last", () => {
    expect(topology.routes.map((r) => [r.id, r.name, r.kind, r.stationCount])).toEqual([
      ["R1", "pkgalpha", "package", 1],
      ["R2", "pkgbeta", "package", 1],
      ["R3", "unpackaged", "unpackaged", 1],
      ["R4", "builtin", "builtin", 0],
    ]);
    expect(topology.routes[3].empty).toBe(true);
  });

  it("no express, no interchanges, no resources, no omissions", () => {
    expect(topology.agents.filter((a) => a.express)).toHaveLength(0);
    expect(topology.interchanges).toHaveLength(0);
    expect(topology.resources).toHaveLength(0);
    expect(omissions).toEqual({
      whoCommandsWhom: true,
      singleDeptSkills: 0,
      singleDeptMcp: 0,
      definedUnusedSkills: 0,
      definedUnusedMcp: 0,
      definedUnused: 0,
      unreadableFiles: 0,
    });
  });

  it("roster parity matches all three rows; no issues", () => {
    expect(verification.parity.status).toBe("matches");
    expect(verification.parity.matched).toBe(3);
    expect(verification.issues).toHaveLength(0);
  });
});

describe("config-full golden", () => {
  const { topology, verification, omissions, hashes } = deriveTopology(fixture("config-full"));

  it("route order is alphabetical packages, unpackaged last among departments, builtin R8", () => {
    expect(topology.routes.map((r) => r.name)).toEqual([
      "pkgalpha",
      "pkgbeta",
      "pkgdelta",
      "pkgepsilon",
      "pkggamma",
      "pkgzeta",
      "unpackaged",
      "builtin",
    ]);
    expect(topology.routes.map((r) => r.id)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"]);
  });

  it("station counts per route match the designed package sizes", () => {
    expect(topology.routes.map((r) => r.stationCount)).toEqual([17, 12, 9, 4, 3, 2, 6, 2]);
  });

  it("stations sit in alphabetical order by identity on every route (order is not rank)", () => {
    for (const route of topology.routes) {
      const identities = route.agentIds.map((id) => topology.agents.find((a) => a.id === id)!.identity);
      expect(identities).toEqual([...identities].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
    }
  });

  it("express counts per route; 7 custom express agents; spawn is not command authority", () => {
    expect(topology.routes.map((r) => r.expressCount)).toEqual([2, 1, 1, 1, 1, 0, 1, 0]);
    expect(topology.agents.filter((a) => a.kind === "custom" && a.express)).toHaveLength(7);
    expect(topology.agents.filter((a) => a.kind === "custom")).toHaveLength(53);
  });

  it("builtin route: two enabled pinned builtins, seven builtin files without an override are not drawn", () => {
    const builtins = topology.agents.filter((a) => a.kind === "builtin").map((a) => a.id).sort();
    expect(builtins).toEqual(["oracle", "reviewer"]);
    expect(topology.builtinsWithoutOverride).toHaveLength(7);
    expect(topology.routes[7].modelMixLine).toBe("haiku 2");
  });

  it("model-mix lines follow the family rule (D-B)", () => {
    expect(topology.routes[0].modelMixLine).toMatch(/^opus 5 · /);
    expect(topology.routes[6].modelMixLine).toBe("gpt-6-mini 2 · opus 2 · glm-3-flash 1 · haiku 1");
  });

  it("exactly 68 skill resources (60 real directories + 8 external symlinks) and 8 MCP servers", () => {
    expect(topology.resources.filter((r) => r.kind === "skill")).toHaveLength(68);
    expect(topology.resources.filter((r) => r.kind === "skill" && r.external)).toHaveLength(8);
    expect(topology.resources.filter((r) => r.kind === "mcp")).toHaveLength(8);
  });

  it("interchanges: 10 shared skills, sorted by agent count desc then name asc", () => {
    expect(topology.interchanges.map((i) => i.id)).toEqual(
      ["I1", "I2", "I3", "I4", "I5", "I6", "I7", "I8", "I9", "I10"],
    );
    expect(topology.interchanges.map((i) => [i.name, i.agentCount])).toEqual([
      ["syn-skill-03", 3],
      ["syn-skill-07", 3],
      ["syn-skill-01", 2],
      ["syn-skill-02", 2],
      ["syn-skill-04", 2],
      ["syn-skill-05", 2],
      ["syn-skill-06", 2],
      ["syn-skill-08", 2],
      ["syn-skill-09", 2],
      ["syn-skill-10", 2],
    ]);
    expect(topology.interchanges.every((i) => i.routeIds.length >= 2)).toBe(true);
  });

  it("omission counts: 36 single-department skills; 22 + 8 defined but unused (no MCP evidence)", () => {
    expect(omissions).toEqual({
      whoCommandsWhom: true,
      singleDeptSkills: 36,
      singleDeptMcp: 0,
      definedUnusedSkills: 22,
      definedUnusedMcp: 8,
      definedUnused: 30,
      unreadableFiles: 0,
    });
  });

  it("validation: exactly two config-broken errors (dangling refs); 1 empty-tools and 8 external-symlink warnings", () => {
    const errors = verification.issues.filter((i) => i.severity === "error");
    expect(errors.map((i) => i.code)).toEqual(["dangling-skill", "dangling-skill"]);
    expect(errors.map((i) => i.reference).sort()).toEqual(["syn-data-visualization", "syn-missing-skill"]);
    expect(count(verification.issues, "empty-tools-value")).toBe(1);
    expect(count(verification.issues, "symlink-outside-home")).toBe(8);
    expect(count(verification.issues, "mcp-unprobed")).toBe(1);
    expect(verification.errorCount).toBe(2);
  });

  it("roster parity matches all 55 rows (53 custom + 2 enabled builtins)", () => {
    expect(verification.parity.status).toBe("matches");
    expect(verification.parity.matched).toBe(55);
    expect(verification.parity.rosterRows).toBe(55);
    expect(verification.parity.derivedRows).toBe(55);
  });

  it("with supplied MCP evidence (no usage), all 8 servers are probed and still unused", () => {
    const withEvidence = deriveTopology(fixture("config-full"), { mcpToolEvidencePath: EVIDENCE.full });
    expect(withEvidence.verification.mcp.evidence).toBe("supplied");
    expect(withEvidence.verification.mcp.probedServers).toHaveLength(8);
    expect(withEvidence.omissions.definedUnusedMcp).toBe(8);
    expect(count(withEvidence.verification.issues, "mcp-unprobed")).toBe(0);
  });

  it("hashes are produced", () => {
    expect(hashes.hStruct).toMatch(/^[0-9a-f]{64}$/);
    expect(hashes.hFull).toMatch(/^[0-9a-f]{64}$/);
    expect(hashes.hStruct).not.toBe(hashes.hFull);
  });
});

describe("config-dense golden", () => {
  const { topology, verification, omissions } = deriveTopology(fixture("config-dense"), {
    mcpToolEvidencePath: EVIDENCE.dense,
  });

  it("66 stations: seven department lanes of 9,8,10,7,6,11,5 plus a 10-station builtin lane", () => {
    expect(topology.routes.map((r) => r.stationCount)).toEqual([9, 8, 10, 7, 6, 11, 5, 10]);
    expect(topology.agents).toHaveLength(66);
  });

  it("four express stations, one per even department lane", () => {
    expect(topology.agents.filter((a) => a.express)).toHaveLength(4);
    expect(topology.routes.map((r) => r.expressCount)).toEqual([1, 0, 1, 0, 1, 0, 1, 0]);
  });

  it("20 multi-route interchanges once MCP evidence is supplied, with non-increasing agent counts", () => {
    expect(topology.interchanges).toHaveLength(20);
    const counts = topology.interchanges.map((i) => i.agentCount);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
    expect(topology.interchanges.filter((i) => i.kind === "mcp")).toHaveLength(4);
  });

  it("no single-department resources and nothing defined but unused", () => {
    expect(omissions.singleDeptSkills).toBe(0);
    expect(omissions.singleDeptMcp).toBe(0);
    expect(omissions.definedUnused).toBe(0);
  });

  it("no errors; roster parity matches all 66 rows", () => {
    expect(verification.errorCount).toBe(0);
    expect(verification.parity.status).toBe("matches");
    expect(verification.parity.matched).toBe(66);
  });

  it("without MCP evidence, the four MCP bars disappear and are reported as unprobed", () => {
    const bare = deriveTopology(fixture("config-dense"));
    expect(bare.topology.interchanges).toHaveLength(16);
    expect(bare.verification.mcp.unprobedServers).toHaveLength(4);
    expect(count(bare.verification.issues, "mcp-unprobed")).toBe(1);
    expect(bare.verification.errorCount).toBe(0);
  });
});

describe("config-broken golden", () => {
  const { topology, verification, omissions } = deriveTopology(fixture("config-broken"));
  const codes = (sev: "error" | "warning" | "info") =>
    verification.issues.filter((i) => i.severity === sev).map((i) => i.code).sort();
  const identities = (sev: "error" | "warning" | "info", code: string) =>
    verification.issues.filter((i) => i.severity === sev && i.code === code).map((i) => i.identity).sort();

  it("error codes are the config-broken class, with the designed multiplicities", () => {
    expect(codes("error")).toEqual([
      "agent-in-multiple-packages",
      "dangling-skill",
      "dangling-skill",
      "duplicate-runtime-name",
      "override-targets-custom-agent",
      "override-targets-custom-agent",
      "unreadable-file",
      "unreadable-file",
    ]);
  });

  it("the remaining errors are the true-ambiguity cases: package-less collision and field-carrying overrides", () => {
    expect(identities("error", "agent-in-multiple-packages")).toEqual(["root-agent"]);
    expect(identities("error", "override-targets-custom-agent")).toEqual(["pkgone.dup-alpha", "shared-role"]);
  });

  it("documented mechanisms are informational: namespaced dup and disabled-only override", () => {
    expect(codes("info")).toEqual(["agent-in-multiple-packages", "override-targets-custom-agent"]);
    expect(identities("info", "agent-in-multiple-packages")).toEqual(["shared-role"]);
    expect(identities("info", "override-targets-custom-agent")).toEqual(["lone-bare"]);
    expect(verification.infoCount).toBe(2);
    expect(verification.errorCount).toBe(8);
  });

  it("warnings: unknown key, external symlink, empty package, enabled override without a builtin file", () => {
    expect(codes("warning")).toEqual([
      "empty-package",
      "override-without-builtin-file",
      "symlink-outside-home",
      "unknown-frontmatter-key",
    ]);
  });

  it("unreadable files are counted and listed", () => {
    expect(omissions.unreadableFiles).toBe(2);
    expect(topology.unreadable.map((u) => u.provenance).sort()).toEqual([
      "agents/broken-no-frontmatter.md",
      "agents/pkgempty/only-bad.md",
    ]);
  });

  it("the package claimed only by an unreadable file is an empty route, listed not drawn", () => {
    const empty = topology.routes.find((r) => r.name === "pkgempty");
    expect(empty).toBeDefined();
    expect(empty!.empty).toBe(true);
    expect(empty!.stationCount).toBe(0);
  });

  it("duplicate runtime name is kept as a suffixed station, never dropped", () => {
    expect(topology.agents.map((a) => a.id)).toContain("pkgone.dup-alpha#2");
  });

  it("roster absent: parity is not_run, never a crash", () => {
    expect(verification.parity.status).toBe("not_run");
    expect(verification.parity.reason).toMatch(/roster file absent/);
  });
});
