// Payload contract v1 (first cut). Compile-time typed through buildPayload, plus runtime smoke
// asserts over all four fixtures. Derive output in, payload out; no server involved.

import { describe, expect, it } from "vitest";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deriveTopology } from "../../src/derive/index";
import { codeCompare } from "../../src/shared/topology";
import {
  buildPayload,
  describePayload,
  PAYLOAD_SCHEMA,
  V0_TIER_REASON,
  type Payload,
  type PayloadRoute,
} from "../../src/shared/payload";
import { fixture, REPO, tmpCopyOf } from "./helpers";

const GENERATED_AT = "2026-01-01T00:00:00.000Z";
const FIXTURES = ["config-min", "config-full", "config-dense", "config-broken"] as const;

/** Compile-time typed assembly: the annotation is the contract check. */
function payloadFor(name: (typeof FIXTURES)[number]): Payload {
  const result = deriveTopology(fixture(name));
  const payload: Payload = buildPayload(
    { topology: result.topology, verification: result.verification, omissions: result.omissions, hashes: result.hashes },
    GENERATED_AT,
  );
  return payload;
}

/** Same assembly as payloadFor, from any config home (used for temp copies with edited agents). */
function payloadOfHome(home: string): Payload {
  const result = deriveTopology(home);
  return buildPayload(
    { topology: result.topology, verification: result.verification, omissions: result.omissions, hashes: result.hashes },
    GENERATED_AT,
  );
}

function stationOf(payload: Payload, id: string) {
  const station = payload.routes.flatMap((r) => r.stations).find((s) => s.id === id);
  if (!station) throw new Error(`no station ${id}`);
  return station;
}

function kindOrder(route: PayloadRoute): number {
  return route.kind === "dept" ? 0 : route.kind === "unpackaged" ? 1 : 2;
}

describe.each(FIXTURES)("payload v1 contract over %s", (name) => {
  const payload = payloadFor(name);
  const result = deriveTopology(fixture(name));

  it("meta: schema, tier, reason, label, hashes", () => {
    expect(payload.meta).toEqual({
      schema: PAYLOAD_SCHEMA,
      hash_struct: result.hashes.hStruct,
      hash_full: result.hashes.hFull,
      generated_at: GENERATED_AT,
      config_home_label: "config",
      tier: "T2",
      tier_reason: V0_TIER_REASON,
    });
    expect(V0_TIER_REASON).toBe("v0-list-milestone");
  });

  it("geometry is null and there are no arms at V0", () => {
    expect(payload.geometry).toBeNull();
    expect(payload.arms).toEqual([]);
  });

  it("live is the absent stub at V0", () => {
    expect(payload.live).toEqual({ status: "absent", at: null, states: {}, unmatched: 0 });
  });

  it("routes: numbered in order, kinds in order (dept, unpackaged, builtin), builtin always last", () => {
    expect(payload.routes.map((r) => r.id)).toEqual(payload.routes.map((_, i) => `R${i + 1}`));
    expect(payload.routes.map((r) => r.order)).toEqual(payload.routes.map((_, i) => i + 1));
    const kinds = payload.routes.map(kindOrder);
    expect([...kinds].sort((a, b) => a - b)).toEqual(kinds);
    expect(payload.routes[payload.routes.length - 1].kind).toBe("builtin");
    const depts = payload.routes.filter((r) => r.kind === "dept").map((r) => r.terminus);
    expect(depts).toEqual([...depts].sort(codeCompare));
  });

  it("stations: alphabetical by identity, counts agree, no state field, not list-only and no geometry at V0", () => {
    for (const route of payload.routes) {
      const identities = route.stations.map((s) => s.identity);
      expect(identities).toEqual([...identities].sort(codeCompare));
      expect(route.station_count).toBe(route.stations.length);
      expect(route.express_count).toBe(route.stations.filter((s) => s.express).length);
      for (const s of route.stations) {
        expect("state" in s).toBe(false); // G2 ruling 2: live state lives only in live.states
        expect(s.list_only).toBe(false);
        expect(s.tick).toBeNull();
        expect(s.label).toBeNull();
        expect(s.arms_station).toEqual([]);
        expect(s.provenance).toMatch(/\.md(:[a-z]+)?$/);
      }
    }
  });

  it("addendum #3: every station carries description, skills and tools, equal to its topology Agent", () => {
    const agentById = new Map(result.topology.agents.map((a) => [a.id, a]));
    for (const route of payload.routes) {
      for (const s of route.stations) {
        for (const key of ["description", "skills", "tools"]) expect(key in s).toBe(true);
        const a = agentById.get(s.id)!;
        expect(s.description).toBe(a.description ?? null);
        expect(s.skills).toEqual(a.skills);
        expect(s.tools).toBe(a.toolsRaw);
      }
    }
  });

  it("addendum #3: the new station fields are byte-identical across two builds", () => {
    const pick = (p: Payload) =>
      JSON.stringify(p.routes.flatMap((r) => r.stations.map((s) => [s.id, s.description, s.skills, s.tools])));
    expect(pick(payloadFor(name))).toBe(pick(payload));
  });

  it("station ids are unique across the payload", () => {
    const ids = payload.routes.flatMap((r) => r.stations.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("counts agree with the routes and the topology", () => {
    const allStations = payload.routes.flatMap((r) => r.stations);
    expect(payload.counts.express).toBe(allStations.filter((s) => s.express).length);
    expect(payload.counts.agents + payload.counts.builtins).toBe(allStations.length);
    expect(payload.counts.bars_drawn).toBe(payload.bars.length);
    expect(payload.counts.bars_total).toBe(result.topology.interchanges.length);
    expect(payload.counts.skills).toBe(result.topology.resources.filter((r) => r.kind === "skill").length);
    expect(payload.counts.mcp_servers).toBe(result.topology.mcpServers.length);
  });

  it("bars: numbered I1..In, counts match proven usage, names and kinds carried for the lens", () => {
    expect(payload.bars.map((b) => b.id)).toEqual(payload.bars.map((_, i) => `I${i + 1}`));
    for (const bar of payload.bars) {
      expect(["skill", "mcp"]).toContain(bar.kind);
      expect(bar.name.length).toBeGreaterThan(0);
      expect(bar.dept_count).toBeGreaterThanOrEqual(2);
    }
  });

  it("outline is complete: same routes and bars as the payload, same stations, in order", () => {
    expect(payload.outline.routes.map((r) => r.id)).toEqual(payload.routes.map((r) => r.id));
    for (const route of payload.routes) {
      const outline = payload.outline.routes.find((r) => r.id === route.id)!;
      expect(outline.station_ids).toEqual(route.stations.map((s) => s.id));
    }
    expect(payload.outline.bars.map((b) => b.id)).toEqual(payload.bars.map((b) => b.id));
    const allIds = new Set(payload.routes.flatMap((r) => r.stations.map((s) => s.id)));
    for (const bar of payload.outline.bars) {
      for (const id of bar.station_ids) expect(allIds.has(id)).toBe(true);
    }
  });

  it("omissions carry the locked who-commands-whom flag and no list-view-only counts", () => {
    expect(payload.omissions.who_commands_whom).toBe(true);
    expect(payload.omissions.bars_capped).toBe(0);
    expect(payload.omissions.labels_in_list).toBe(0);
    expect(payload.omissions.unreadable_files).toBe(result.topology.unreadable.length);
  });

  it("serialises losslessly and deterministically", () => {
    const once = JSON.stringify(payload);
    expect(JSON.parse(once)).toEqual(payload);
    expect(JSON.stringify(payloadFor(name))).toBe(once);
  });

  it("carries no absolute path, no home directory and no owner marker", () => {
    const text = JSON.stringify(payload);
    expect(text).not.toContain(REPO);
    expect(text).not.toMatch(/\/home\/|\/mnt\/|[A-Za-z]:\\/);
    expect(describePayload(payload)).not.toMatch(/\/home\/|\/mnt\//);
  });
});

describe("payload content for the designed fixtures", () => {
  it("config-full: eight routes, parity matches 55, two dangling-reference errors", () => {
    const p = payloadFor("config-full");
    expect(p.routes).toHaveLength(8);
    expect(p.verification.parity).toMatchObject({ status: "matches", matched: 55, mismatches: [] });
    expect(p.verification.errors).toHaveLength(2);
    expect(p.verification.errors.every((e) => e.startsWith("dangling-skill:"))).toBe(true);
  });

  it("config-broken: derivable routes survive, parity is not run with a reason, issues are listed", () => {
    const p = payloadFor("config-broken");
    expect(p.routes.map((r) => r.terminus)).toEqual(["pkgempty", "pkgone", "pkgtwo", "unpackaged", "builtin"]);
    expect(p.routes[0]).toMatchObject({ empty: true, station_count: 0, model_mix_line: "no agents" });
    expect(p.verification.parity.status).toBe("not_run");
    expect(p.verification.parity.reason).toMatch(/roster file absent/);
    expect(p.verification.unreadable.map((u) => u.path)).toEqual(["agents/broken-no-frontmatter.md", "agents/pkgempty/only-bad.md"]);
    expect(p.verification.errors.some((e) => e.startsWith("unreadable-file:"))).toBe(true);
    expect(p.verification.warnings.some((w) => w.startsWith("empty-package:"))).toBe(true);
    expect(p.verification.infos.some((n) => n.startsWith("agent-in-multiple-packages:"))).toBe(true);
    expect(p.verification.infos.some((n) => n.startsWith("override-targets-custom-agent:"))).toBe(true);
  });

  it("addendum #3 (config-full): lead-01 carries description, declared skills (dangling kept) and raw tools; review-38 has no tools and no skills", () => {
    const p = payloadFor("config-full");
    expect(stationOf(p, "pkgalpha.lead-01")).toMatchObject({
      description: "Synthetic fixture agent lead-01.",
      skills: ["syn-skill-01", "syn-skill-11", "syn-missing-skill"],
      tools: "read, bash, subagent",
      express: true,
    });
    expect(stationOf(p, "pkgdelta.review-38")).toMatchObject({
      description: "Synthetic fixture agent review-38.",
      skills: [],
      tools: null, // no tools: key, so inherit
      express: false,
    });
  });

  it("addendum #3 (config-full): a builtin station takes its description and raw tools from the builtin file", () => {
    const p = payloadFor("config-full");
    expect(stationOf(p, "oracle")).toMatchObject({
      description: "Synthetic builtin oracle.",
      tools: "read, grep, find, ls, bash",
    });
  });

  it("addendum #3: an agent without a description: line carries description null (temp copy, fixtures untouched)", () => {
    const { root, home } = tmpCopyOf("config-full");
    try {
      const path = join(home, "agents", "pkgalpha", "lead-01.md");
      writeFileSync(path, readFileSync(path, "utf8").replace(/^description:.*\n/m, ""));
      const s = stationOf(payloadOfHome(home), "pkgalpha.lead-01");
      expect(s.description).toBeNull();
      expect(s.tools).toBe("read, bash, subagent");
      expect(s.skills).toEqual(["syn-skill-01", "syn-skill-11", "syn-missing-skill"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("config-min: three agents, parity matches three, no issues", () => {
    const p = payloadFor("config-min");
    expect(p.verification.parity).toMatchObject({ status: "matches", matched: 3 });
    expect(p.verification.errors).toEqual([]);
    expect(p.counts.agents).toBe(3);
  });

  it("describePayload is one deterministic line with the tier and reason", () => {
    const line = describePayload(payloadFor("config-min"));
    expect(line).toMatch(
      /^routes 4 · stations 3 · bars 0 · tier T2 \(v0-list-milestone\) · parity matches 3 · errors 0 · infos 0 · warnings 0 · H_struct [0-9a-f]{12}$/,
    );
  });
});
