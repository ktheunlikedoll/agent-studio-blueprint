// Provenance: every agent, resource and usage edge resolves to an existing file and key.
// No inferred edges: every usage edge is backed by a declared skill or a proven tool token.

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { deriveTopology } from "../../src/derive/index";
import { parseFrontMatter } from "../../src/derive/frontmatter";
import { fixture, EVIDENCE } from "./helpers";

function hasOwn(o: unknown, k: string): boolean {
  return typeof o === "object" && o !== null && Object.prototype.hasOwnProperty.call(o, k);
}

/** Dotted JSON key lookup that tolerates dots inside keys (e.g. server or agent names). */
function jsonHasDotted(node: unknown, dotted: string): boolean {
  if (dotted === "") return true;
  if (typeof node !== "object" || node === null) return false;
  if (hasOwn(node, dotted)) return true;
  const parts = dotted.split(".");
  for (let i = 1; i < parts.length; i++) {
    const head = parts.slice(0, i).join(".");
    if (hasOwn(node, head) && jsonHasDotted((node as Record<string, unknown>)[head], parts.slice(i).join("."))) return true;
  }
  return false;
}

function resolves(home: string, provenance: string): boolean {
  const colon = provenance.indexOf(":");
  const path = colon < 0 ? provenance : provenance.slice(0, colon);
  const key = colon < 0 ? null : provenance.slice(colon + 1);
  const abs = join(home, path);
  if (!existsSync(abs) || !statSync(abs).isFile()) return false;
  if (key === null) return true;
  if (path.endsWith(".md")) return parseFrontMatter(readFileSync(abs, "utf8")).keys.includes(key);
  if (path.endsWith(".json")) return jsonHasDotted(JSON.parse(readFileSync(abs, "utf8")), key);
  return false;
}

for (const [name, evidence] of [
  ["config-min", undefined],
  ["config-full", EVIDENCE.full],
  ["config-dense", EVIDENCE.dense],
  ["config-broken", undefined],
] as const) {
  describe(`provenance resolves in ${name}`, () => {
    const home = fixture(name);
    const r = deriveTopology(home, evidence ? { mcpToolEvidencePath: evidence } : {});

    it("every agent provenance resolves to a file and front-matter key (or settings key for builtins)", () => {
      const bad = r.topology.agents.filter((a) => !resolves(home, a.provenance)).map((a) => a.provenance);
      expect(bad).toEqual([]);
    });

    it("every resource provenance resolves (skill directory or mcp.json server key)", () => {
      const bad = r.topology.resources.filter((x) => !resolves(home, x.provenance)).map((x) => x.provenance);
      expect(bad).toEqual([]);
    });

    it("every usage edge provenance resolves", () => {
      const bad = r.topology.usage.filter((e) => !resolves(home, e.provenance)).map((e) => e.provenance);
      expect(bad).toEqual([]);
    });

    it("every usage edge is backed: a declared skill, or a proven MCP tool token", () => {
      const agents = new Map(r.topology.agents.map((a) => [a.id, a]));
      const evidenceTools: Record<string, string[]> = evidence ? JSON.parse(readFileSync(evidence, "utf8")) : {};
      for (const e of r.topology.usage) {
        const agent = agents.get(e.agentId)!;
        const res = r.topology.resources.find((x) => x.id === e.resourceId)!;
        if (res.kind === "skill") {
          expect(agent.skills).toContain(res.name);
        } else {
          const tokens = (agent.toolsRaw ?? "").split(/[,\s]+/).filter(Boolean);
          expect(tokens.some((t) => (evidenceTools[res.name] ?? []).includes(t))).toBe(true);
        }
      }
    });
  });
}
